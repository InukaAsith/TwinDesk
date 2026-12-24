// SPDX-License-Identifier: GPL-3.0-only
#include <plugin.h>
#include <scene/windowitem.h>
#include <scene/shadowitem.h>
#include <input.h>
#include <pointer_input.h>
#include <keyboard_input.h>
#include <wayland/display.h>
#include <wayland-server-protocol.h>
#include <wayland/seat.h>
#include <wayland/surface.h>
#include <wayland_server.h>
#include <window.h>
#include <workspace.h>
#include <xkb.h>

#include <QDBusConnection>
#include <QDBusContext>
#include <QDBusMessage>
#include <QJsonObject>
#include <QJsonDocument>
#include <QPointer>
#include <QSet>
#include <algorithm>
#include <chrono>
#include <utility>
#include <cstring>
#include <linux/input-event-codes.h>

extern "C" int key_evdev(const char *code);

namespace KWin {
class TwinDeskInput final : public Plugin, protected QDBusContext
{
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.twindesk.Input")
public:
    TwinDeskInput()
    {
        connect(waylandServer(), &WaylandServer::lockStateChanged, this, &TwinDeskInput::reset);
        connect(waylandServer()->seat(), &SeatInterface::focusedKeyboardSurfaceAboutToChange, this,
                [this](SurfaceInterface *next) {
                    if (!surface || !next || next->client() != surface->client()) return;
                    if (ownsPopup(waylandServer()->findWindow(next))) keyboardOnPopup = true;
                    else reset();
                });
        connect(workspace(), &Workspace::windowAdded, this, [this](Window *w) {
            if (!ownsPopup(w)) return;
            // Offscreen window capture still draws the popup. Keep it off the local desktop.
            if (!w->isHidden()) {
                hiddenMenus.append(w);
                // The receiver draws its own shadow. A source shadow would
                // spill beyond the crop into the main window's picture.
                auto *item = w->windowItem();
                auto *shadow = item ? item->shadowItem() : nullptr;
                if (shadow && shadow->explicitVisible()) {
                    hiddenShadows.insert(w, shadow);
                    shadow->setVisible(false);
                }
                w->setHidden(true);
                // KWin may already have entered the popup under the local
                // cursor before windowAdded reached us. Re-test in place.
                auto *pointer = input()->pointer();
                if (pointer->focus() == w || pointer->hover() == w) {
                    pointerNeedsEnter = true;
                    pointer->update();
                }
            }
        });
        connect(workspace(), &Workspace::windowRemoved, this, [this](Window *w) {
            hiddenMenus.removeAll(w);
            hiddenShadows.remove(w);
            if (w == target) reset();
            else if (w == pointed) {
                leavePointer();
                buttons.clear();
            }
        });
        QDBusConnection::sessionBus().registerObject(QStringLiteral("/TwinDeskInput"), this,
                                                    QDBusConnection::ExportScriptableSlots);
    }

    ~TwinDeskInput() override
    {
        reset();
    }

public Q_SLOTS:
    Q_SCRIPTABLE bool Send(const QString &id, const QString &json)
    {
        // Only KWin's own script may forward input for a claimed window.
        if (!calledFromDBus() || message().service() != connection().baseService() || json.size() > 512) return false;
        const auto event = QJsonDocument::fromJson(json.toUtf8()).object();
        const auto type = event.value("t").toString();
        auto *w = workspace()->findWindow(QUuid(id));
        if (type == "release") {
            if (w == target) reset();
            return true;
        }
        if (!w || waylandServer()->isScreenLocked() || w->isDeleted() || !w->isNormalWindow()
            || w->isSpecialWindow() || !w->isMinimized() || !w->surface()
            || w->surface()->client() == waylandServer()->xWaylandConnection()) return false;
        auto *root = w->surface();
        if (type == "prepare") return waylandServer()->display()->seats().size() == 1;
        // A Wayland client routes input through its own seat objects. Do not
        // compete with a local focus in another window of the same client.
        auto *seat = waylandServer()->seat();
        const auto local = [root](SurfaceInterface *s) { return s && s->client() == root->client(); };
        auto *keyboard = seat->focusedKeyboardSurface();
        const bool menuFocus = target == w && local(keyboard) && ownsPopup(waylandServer()->findWindow(keyboard));
        if (local(seat->focusedPointerSurface()) || (local(keyboard) && !menuFocus)
            || !root->isMapped() || (w == target && root != surface)
            || waylandServer()->display()->seats().size() != 1) {
            reset();
            return false;
        }
        if (target == w && keyboardOnPopup && !menuFocus) enterKeyboard();
        if (type == "in.kd" || type == "in.ku") {
            const auto code = key_evdev(event.value("code").toString().toLatin1().constData());
            if (w != target || code <= 0) return false;
            key(code, type == "in.kd");
            return true;
        }
        if (type == "in.wh") {
            if (w != target) return false;
            scroll(event.value("dx").toDouble(), event.value("dy").toDouble());
            return true;
        }
        if (type != "in.md" && type != "in.mu" && type != "in.mm") return false;
        const double x = event.value("x").toDouble(-1), y = event.value("y").toDouble(-1);
        if (x < 0 || x > 1 || y < 0 || y > 1) return false;
        Window *menu = nullptr;
        if (event.contains("popup")) {
            menu = workspace()->findWindow(QUuid(event.value("popup").toString()));
            // A late packet from a destroyed menu must not click the parent.
            if (target != w || !ownsPopup(menu) || !menu->surface()->isMapped() || !hiddenMenus.contains(menu)) return false;
        }
        const auto bounds = (menu ? menu : w)->frameGeometry();
        const QPointF global(bounds.x() + x * (bounds.width() - 1), bounds.y() + y * (bounds.height() - 1));
        if (type == "in.md" && target != w) {
            if (root->inputSurfaceAt(w->mapToLocal(global)) != root || !attach(w)) return false;
        }
        if (w != target) return false;
        Window *recipient = buttons.empty() ? menu : pointed.data();
        if (!recipient && buttons.empty()) {
            if (hasGrab()) {
                if (type == "in.md") dismissMenus();
                return true;
            }
            recipient = w;
        }
        if (!recipient) return true;
        if (recipient->isDeleted() || !recipient->surface() || recipient->surface()->tearingDown()) return false;
        const auto pos = recipient->mapToLocal(global);
        if (buttons.empty() && recipient->surface()->inputSurfaceAt(pos) != recipient->surface()) return false;
        if (pointerNeedsEnter || recipient != pointed) enterPointer(recipient, pos);
        const auto time = now();
        pointers([&](auto *p) { wl_pointer_send_motion(p, time, coord(pos.x()), coord(pos.y())); });
        if (type == "in.md" || type == "in.mu") {
            constexpr quint32 codes[]{BTN_LEFT, BTN_RIGHT, BTN_MIDDLE, BTN_SIDE, BTN_EXTRA};
            const int index = event.value("b").toInt(-1);
            if (index < 0 || index >= int(std::size(codes))) return false;
            button(codes[index], type == "in.md");
        }
        return true;
    }

private:
    static quint32 now()
    {
        using namespace std::chrono;
        return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
    }
    static quint32 serial() { return waylandServer()->display()->nextSerial(); }
    static wl_fixed_t coord(double v) { return wl_fixed_from_double(v); }

    // KWin includes popup descendants in the same screencast. A sibling
    // window of the same process must never receive this window's input.
    bool ownsPopup(Window *w) const
    {
        if (!target || target->isDeleted() || !surface || !target->isMinimized() || !w || w == target) return false;
        while (w && w != target) {
            if (w->isDeleted() || !w->isPopupWindow() || !w->surface() || w->surface()->client() != surface->client()) return false;
            w = w->transientFor();
        }
        return w == target;
    }

    bool hasGrab() const
    {
        return std::any_of(hiddenMenus.cbegin(), hiddenMenus.cend(), [this](const auto &popup) {
            return ownsPopup(popup) && popup->surface()->isMapped() && popup->hasPopupGrab();
        });
    }

    void dismissMenus()
    {
        const auto menus = hiddenMenus;
        for (auto it = menus.crbegin(); it != menus.crend(); ++it) {
            if (*it && !(*it)->isDeleted() && (*it)->hasPopupGrab()) (*it)->popupDone();
        }
    }

    void leavePointer()
    {
        if (!pointerNeedsEnter && pointed && !pointed->isDeleted() && pointed->surface() && !pointed->surface()->tearingDown() && surface) {
            const auto leave = serial();
            pointers([&](auto *p) { wl_pointer_send_leave(p, leave, pointed->surface()->resource()); });
        }
        pointed.clear();
        pointerNeedsEnter = false;
    }

    void enterPointer(Window *w, const QPointF &pos)
    {
        leavePointer();
        pointed = w;
        const auto enter = serial();
        pointers([&](auto *p) { wl_pointer_send_enter(p, enter, w->surface()->resource(), coord(pos.x()), coord(pos.y())); });
    }

    bool attach(Window *w)
    {
        reset();
        auto *layout = input()->keyboard()->xkb();
        if (!layout->keymap()) return false;
        state.reset(xkb_state_new(layout->keymap()));
        if (!state) return false;
        xkb_state_update_mask(state.get(), 0, 0, 0, 0, 0, layout->currentLayout());
        surface = w->surface();
        wl_client_for_each_resource(client(), [](wl_resource *r, void *data) {
            auto *self = static_cast<TwinDeskInput *>(data);
            const auto name = wl_resource_get_class(r);
            if (!strcmp(name, wl_pointer_interface.name)) self->pointerIds.append(wl_resource_get_id(r));
            if (!strcmp(name, wl_keyboard_interface.name)) self->keyboardIds.append(wl_resource_get_id(r));
            return WL_ITERATOR_CONTINUE;
        }, this);
        if (pointerIds.empty()) {
            reset();
            return false;
        }
        target = w;
        connect(w, &Window::minimizedChanged, this, &TwinDeskInput::reset);
        dying = connect(surface, &SurfaceInterface::aboutToBeDestroyed, this, [this] {
            surface.clear();
            reset();
        });
        enterKeyboard();
        return true;
    }

    void enterKeyboard()
    {
        keyboardOnPopup = false;
        const auto enter = serial();
        wl_array held{};
        keyboards([&](auto *k) { wl_keyboard_send_enter(k, enter, surface->resource(), &held); });
        modifiers();
    }

    wl_client *client() const { return wl_resource_get_client(surface->resource()); }

    template<class F> void pointers(F send)
    {
        for (auto id : pointerIds) {
            auto *r = wl_client_get_object(client(), id);
            if (!r || strcmp(wl_resource_get_class(r), wl_pointer_interface.name)) continue;
            send(r);
            if (wl_resource_get_version(r) >= WL_POINTER_FRAME_SINCE_VERSION) wl_pointer_send_frame(r);
        }
    }

    template<class F> void keyboards(F send)
    {
        for (auto id : keyboardIds) {
            auto *r = wl_client_get_object(client(), id);
            if (r && !strcmp(wl_resource_get_class(r), wl_keyboard_interface.name)) send(r);
        }
    }

    void button(quint32 code, bool down)
    {
        if (buttons.contains(code) == down) return;
        if (down) buttons.insert(code);
        else buttons.remove(code);
        const auto s = serial(), time = now();
        pointers([&](auto *p) {
            wl_pointer_send_button(p, s, time, code, down ? WL_POINTER_BUTTON_STATE_PRESSED : WL_POINTER_BUTTON_STATE_RELEASED);
        });
    }

    void scroll(double dx, double dy)
    {
        const auto time = now();
        pointers([&](auto *p) {
            if (wl_resource_get_version(p) >= WL_POINTER_AXIS_SOURCE_SINCE_VERSION)
                wl_pointer_send_axis_source(p, WL_POINTER_AXIS_SOURCE_CONTINUOUS);
            auto axis = [&](quint32 dir, double pixels) {
                if (pixels) wl_pointer_send_axis(p, time, dir, coord(std::clamp(pixels, -2000., 2000.)));
            };
            axis(WL_POINTER_AXIS_HORIZONTAL_SCROLL, dx);
            axis(WL_POINTER_AXIS_VERTICAL_SCROLL, dy);
        });
    }

    void modifiers()
    {
        const auto s = serial();
        keyboards([&](auto *k) {
            wl_keyboard_send_modifiers(k, s, xkb_state_serialize_mods(state.get(), XKB_STATE_MODS_DEPRESSED),
                xkb_state_serialize_mods(state.get(), XKB_STATE_MODS_LATCHED),
                xkb_state_serialize_mods(state.get(), XKB_STATE_MODS_LOCKED),
                xkb_state_serialize_layout(state.get(), XKB_STATE_LAYOUT_EFFECTIVE));
        });
    }

    void key(quint32 code, bool down)
    {
        if (keys.contains(code) == down) return;
        if (down) keys.insert(code);
        else keys.remove(code);
        const auto s = serial(), time = now();
        keyboards([&](auto *k) {
            wl_keyboard_send_key(k, s, time, code, down ? WL_KEYBOARD_KEY_STATE_PRESSED : WL_KEYBOARD_KEY_STATE_RELEASED);
        });
        if (xkb_state_update_key(state.get(), code + 8, down ? XKB_KEY_DOWN : XKB_KEY_UP)) modifiers();
    }

    void reset()
    {
        if (target) disconnect(target, &Window::minimizedChanged, this, &TwinDeskInput::reset);
        disconnect(dying);
        if (target && surface && !surface->tearingDown()) {
            for (auto code : buttons.values()) button(code, false);
            for (auto code : keys.values()) key(code, false);
            const auto leave = serial();
            leavePointer();
            dismissMenus();
            keyboards([&](auto *k) { wl_keyboard_send_leave(k, leave, surface->resource()); });
        }
        const auto menus = std::exchange(hiddenMenus, {});
        for (const auto &menu : menus) {
            if (!menu || menu->isDeleted()) continue;
            if (auto shadow = hiddenShadows.take(menu)) shadow->setVisible(true);
            menu->setHidden(false);
        }
        keyboardOnPopup = false;
        pointed.clear();
        target.clear();
        surface.clear();
        keys.clear();
        buttons.clear();
        keyboardIds.clear();
        pointerIds.clear();
        state.reset();
    }

    bool keyboardOnPopup = false;
    bool pointerNeedsEnter = false;
    QMetaObject::Connection dying;
    QPointer<Window> target, pointed;
    QList<QPointer<Window>> hiddenMenus;
    QHash<Window *, QPointer<ShadowItem>> hiddenShadows;
    QPointer<SurfaceInterface> surface;
    std::unique_ptr<xkb_state, decltype(&xkb_state_unref)> state{nullptr, xkb_state_unref};
    QSet<quint32> keys, buttons;
    QList<quint32> pointerIds, keyboardIds;
};

class Factory final : public PluginFactory
{
    Q_OBJECT
    Q_PLUGIN_METADATA(IID PluginFactory_iid FILE "input.json")
    Q_INTERFACES(KWin::PluginFactory)
public:
    std::unique_ptr<Plugin> create() const override
    {
        return std::make_unique<TwinDeskInput>();
    }
};
}
#include "input.moc"
