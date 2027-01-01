// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "kvminput.h"
#include <tuple>
#ifdef __linux__
#include "desktopinput.h"
#include <fstream>
#include <iterator>
#endif

namespace td {

struct KvmInput::There {
  KvmInput &out; // only its h_, seen_ and alive_, and only inside tell
  Input &input;
  const Options o;
  State state;
  Json settings;
  Json displays;
  std::map<std::string, std::shared_ptr<Line>> lines;
  int drags = 0;
  bool changing = false;
  std::shared_ptr<bool> here = std::make_shared<bool>(true); // what's left for later here finds nobody
  const std::unique_ptr<Helper> own;
  Helper &help = *own;
#ifdef __linux__
  InputMethods methods; // the crossing's go before it
  Json accel = kNone;
#endif
  LanePool pool;
  std::unique_ptr<LayoutSync> layout; // the crossing's go before it
  std::unique_ptr<MeshKvm> mesh;
  std::unique_ptr<Kvm> one;
  Options::Bridge bridge; // the crossing's go before it

  // fn(hooks, seen) on the main thread.
  template <class F> void tell(F fn) {
    input.tell([alive = std::weak_ptr<bool>(out.alive_), &out = out, fn = std::move(fn)]() mutable { if (!alive.expired()) fn(out.h_, out.seen_); });
  }
  // A hook that's only told: its arguments go along as they are now.
  template <class... A> std::function<void(A...)> told(std::function<void(A...)> Hooks::*hook) {
    return [this, hook](A... a) {
      tell([hook, args = std::tuple<std::decay_t<A>...>(a...)](Hooks &h, Seen &) { if (h.*hook) std::apply(h.*hook, args); });
    };
  }

  There(KvmInput &k, Options opts)
      : out(k), input(k.input_), o(std::move(opts)), state(o.state), settings(o.settings), displays(o.displays), own(o.makeHelper ? o.makeHelper(input.loop(), o.helper) : std::make_unique<Helper>(input.loop(), o.helper)),
#ifdef __linux__
        methods(input.loop(), accel::programs(input.loop(), here)),
#endif
        pool([this] { return input.lane(); }) {
    help.onReady.push_back([this] {
      tell([](Hooks &h, Seen &) { if (h.helper) h.helper(true, ""); });
      mesh ? mesh->helperReady() : one->helperReady();
    });
    help.onExit.push_back([this] {
      tell([why = help.error()](Hooks &h, Seen &) { if (h.helper) h.helper(false, why); });
      mesh ? mesh->helperExit() : one->helperExit();
    });
    help.onEvent.push_back([this](const std::string &name, const Json &m) {
      mesh ? mesh->helperEvent(name, m) : one->helperEvent(name, m);
      if (name != "ev" && name != "local") tell([name, m](Hooks &h, Seen &) { if (h.event) h.event(name, m); });
    });
    if (o.phone) bridge = o.phone(input.loop(), [this](const Json &m, const std::string &id) {
      input.post([this, m, id, alive = std::weak_ptr<bool>(here)] { if (!alive.expired()) mesh ? mesh->message(m, id) : one->message(m); });
    });
    o.several ? several() : single();
    changed();
  }

  const Device &device(const std::string &id) const {
    static const Device none;
    const auto x = state.devices.find(id);
    return x == state.devices.end() ? none : x->second;
  }
  const Line &line(const std::string &id) const {
    static const Line none;
    const auto x = lines.find(id);
    return x == lines.end() ? none : *x->second;
  }

  // When it last said something. It's the main thread that hears it: while that one is stuck, the silence is ours and not the
  // other computer's, as long as its lane answers.
  double heard(const std::string &id) {
    const bool stuck = beat && !*beat;
    if (!stuck) {
      beat = std::make_shared<std::atomic<bool>>(false);
      input.tell([b = beat] { *b = true; });
    } else if ((mesh ? mesh->laneRtt() : one->laneRtt()) >= 0) return ours -= 1;
    return line(id).heard;
  }
  std::shared_ptr<std::atomic<bool>> beat; // set by the main thread as soon as it can
  double ours = 0; // another number every time, and none a clock has

  // How it is now, once for everything that changed in one go.
  void changed() {
    if (std::exchange(changing, true)) return;
    input.post([this, alive = std::weak_ptr<bool>(here)] {
      if (alive.expired()) return;
      changing = false;
      Seen s;
      const auto read = [&](auto &k) {
        s.mode = k.mode(), s.keyboardOnly = k.keyboardOnly(), s.linked = k.linked(), s.paused = k.paused(), s.locked = k.locked();
        s.peerDrags = k.peerDrags(), s.rtt = k.laneRtt(), s.view = k.view();
      };
      if (mesh) read(*mesh), s.partner = mesh->partner(), s.passing = mesh->passing();
      else read(*one);
      tell([s = std::move(s)](Hooks &h, Seen &seen) mutable {
        s.layout = std::move(seen.layout); // it comes by itself
        seen = std::move(s);
        if (h.change) h.change(seen);
      });
    });
  }
  void mapped() {
    tell([m = layout->state()](Hooks &h, Seen &seen) {
      seen.layout = m;
      if (h.change) h.change(seen);
    });
    changed(); // which device is over which side
  }

  template <class H> void hooks(H &h) {
    h.send = told(&Hooks::send);
    h.save = [this](const Json &kvm) {
      settings.set("kvm", kvm);
      tell([kvm](Hooks &h, Seen &) { if (h.save) h.save("kvm", kvm); });
    };
    h.select = told(&Hooks::select);
    h.allowed = [this](const std::string &id, bool out) { return out ? device(id).out : device(id).in; };
    h.busy = told(&Hooks::busy);
    h.heard = [this](const std::string &id) { return heard(id); };
    h.queued = [this](const std::string &id) { return line(id).queued.load(); };
    h.bleQueued = [this] { return line("").queued.load(); };
    h.request = [this](const std::string &cmd, Json args, int ms, std::function<void(bool, const Json &)> done) {
      help.request(cmd, std::move(args), [done = std::move(done), alive = std::weak_ptr<bool>(here)](const std::string &why, const Json &m) {
        if (!alive.expired() && done) done(why.empty(), why.empty() ? m : Json(why));
      }, ms);
    };
    h.helper = [this](const std::string &cmd, Json args) { help.send(cmd, std::move(args)); };
#ifdef __linux__
    if (o.os == MeshKvm::Linux) { // the input methods here are Fcitx 5's or IBus's, which the helper doesn't see
      const HelperCalls c = methods.wrap({[ask = h.request](const std::string &cmd, Json args, std::function<void(bool, const Json &)> done) { ask(cmd, std::move(args), Helper::kRequestMs, std::move(done)); }, h.helper});
      h.request = [ask = h.request, c](const std::string &cmd, Json args, int ms, std::function<void(bool, const Json &)> done) {
        cmd == "keyLayout" ? c.request(cmd, std::move(args), std::move(done)) : ask(cmd, std::move(args), ms, std::move(done));
      };
      h.helper = c.send;
    }
    h.accel = [this] { return state.accel.map().empty() ? accel : state.accel; };
#else
    h.accel = [this] { return state.accel; };
#endif
    h.inject = [this](double x, double y) { help.send("inject", Json{{"ev", Json{{"t", "k.mm"}, {"dx", x}, {"dy", y}}}}); };
    h.direct = [this]() -> std::function<bool(double, double)> {
      auto say = help.quick();
      if (!say) return nullptr;
      return [say = std::move(say)](double x, double y) {
        char b[128];
        snprintf(b, sizeof b, "{\"cmd\":\"inject\",\"ev\":{\"t\":\"k.mm\",\"dx\":%.17g,\"dy\":%.17g}}\n", x, y);
        KvmMoves::count++;
        return say(b);
      };
    };
    h.phoneOf = [this](const std::string &id) { return device(id).phone; };
    h.phoneReady = [this](const std::string &id) { return device(id).phoneReady; };
    if (bridge) h.phone = [this](const Json &m, const std::string &id) { bridge(m, id); };
    else h.phone = told(&Hooks::phone);
    h.prepare = [this](const std::vector<std::string> &paths, const std::string &to) -> std::optional<MeshKvm::Drag> {
      if (paths.empty()) return std::nullopt;
      MeshKvm::Drag d;
      d.id = std::to_string(input.loop().now()) + "-" + std::to_string(++drags), d.count = int(paths.size());
      prepared = {paths, mesh && o.os == MeshKvm::Mac && to.empty() ? mesh->partner() : to};
      return d;
    };
    h.begin = [this](const MeshKvm::Drag &d) {
      tell([d, p = std::exchange(prepared, {})](Hooks &h, Seen &) { if (h.begin) h.begin(d, p.first, p.second); });
    };
    h.unsent = told(&Hooks::unsent);
    h.takesDrags = [this](const std::string &id) { return device(id).takesDrags; };
    h.dragSides = [this] { return state.dragSides; };
    h.carried = [this] { return state.carried; };
    h.dragHere = told(&Hooks::dragHere), h.dragPlaced = told(&Hooks::dragPlaced), h.dragBack = told(&Hooks::dragBack);
    h.dragCancel = told(&Hooks::dragCancel), h.dragDrop = told(&Hooks::dragDrop), h.dragGone = told(&Hooks::dragGone);
    h.blocked = [this](const std::string &side) { return state.blocked.count(side) > 0; };
    if (o.fileKeys) h.fileKeys = o.fileKeys;
    if (o.fileKeysReset) h.fileKeysReset = o.fileKeysReset;
    else h.fileKeysReset = told(&Hooks::fileKeysReset);
    h.clipboard = told(&Hooks::clipboard), h.moveWindow = told(&Hooks::moveWindow);
    h.flick = told(&Hooks::flick), h.strip = told(&Hooks::strip), h.flash = told(&Hooks::flash), h.releaseInput = told(&Hooks::releaseInput);
    h.missionControl = told(&Hooks::missionControl);
    h.launcher = [this](std::function<void()> none) {
      // `none` is of this thread: from the main one it's sent back to it, and finds nobody once this is gone.
      auto back = [none = std::make_shared<std::function<void()>>(std::move(none)), alive = std::weak_ptr<bool>(here), main = std::weak_ptr<bool>(out.alive_), &input = input] {
        if (!main.expired()) input.post([none, alive] { if (!alive.expired()) (*none)(); });
      };
      tell([back = std::move(back)](Hooks &h, Seen &) { h.launcher ? h.launcher(back) : back(); });
    };
    h.change = [this] { changed(); };
    h.linked = told(&Hooks::linked), h.lock = told(&Hooks::lock), h.where = told(&Hooks::where), h.log = told(&Hooks::log);
  }
  std::pair<std::vector<std::string>, std::string> prepared; // from prepare to begin, which comes in the same go

  std::function<void(std::function<void()>)> soon() {
    return [this](std::function<void()> fn) {
      input.post([fn = std::move(fn), alive = std::weak_ptr<bool>(here)] { if (!alive.expired()) fn(); });
    };
  }

  void several() {
    LayoutSync::Options l;
    l.self = o.self, l.start = input.loop().now(), l.stored = settings["layout"], l.keptDisplays = settings["layoutDisplays"], l.legacyEdges = settings["kvm"]["edges"];
    l.peers = [this] {
      std::vector<clip::PoolPeer> list;
      for (const auto &[id, d] : state.devices) {
        if (!d.connected || !d.mesh) continue;
        clip::PoolPeer p;
        p.id = id, p.mesh = true;
        p.send = [this, id = id](const Json &m) {
          tell([id, m](Hooks &h, Seen &) { if (h.send) h.send(id, m); });
          return true;
        };
        list.push_back(std::move(p));
      }
      return list;
    };
    l.store = [this](const Json &m) { tell([m](Hooks &h, Seen &) { if (h.save) h.save("layout", m); }); };
    l.keepDisplays = [this](const Json &m) { tell([m](Hooks &h, Seen &) { if (h.save) h.save("layoutDisplays", m); }); };
    l.knownIds = [this] {
      Ids ids;
      for (const auto &x : state.devices) ids.push_back(x.first);
      return ids;
    };
    l.canDrive = [this](const std::string &id) { return device(id).connected; };
    l.endsChain = [this](const std::string &id) { return device(id).endsChain; };
    l.online = [this](const std::string &id) { return device(id).connected || device(id).online; };
    l.myDisplays = [this] { return displays; };
    l.phoneDisplays = [this] { return state.phones; };
    l.onChange = [this] {
      if (mesh) mesh->layoutChanged();
      if (layout) mapped();
    };
    layout = std::make_unique<LayoutSync>(std::move(l));
    MeshKvm::Options k;
    k.os = o.os, k.self = o.self, k.settings = settings, k.selected = o.selected, k.soon = k.later = soon();
    k.flickOff = [this] { return state.flickOff; }, k.dockSwipes = o.dockSwipes, k.gestureKeys = o.gestureKeys;
    MeshKvm::Hooks h;
    hooks(h);
    mesh = std::make_unique<MeshKvm>(input.loop(), *layout, std::move(k), std::move(h));
    mapped();
  }
  void single() {
    Kvm::Options k;
    k.os = o.os, k.settings = settings, k.displays = displays, k.soon = k.later = soon();
    k.flickOff = [this] { return state.flickOff; }, k.dockSwipes = o.dockSwipes, k.gestureKeys = o.gestureKeys;
    Kvm::Hooks h;
    hooks(h);
    h.forgetDrag = told(&Hooks::forgetDrag);
    h.arming = [this] { return state.arming; };
    h.numbers = told(&Hooks::numbers);
    one = std::make_unique<Kvm>(input.loop(), std::move(k), std::move(h));
  }

  void know(State s) {
    std::swap(state, s); // s: as it was
    if (one && state.arming != s.arming) state.arming ? one->dragArming() : one->dragStarted();
    if (!layout) return;
    const auto same = [](const Device &a, const Device &b) { return a.connected == b.connected && a.mesh == b.mesh && a.online == b.online && a.endsChain == b.endsChain; };
    const bool map = s.devices.size() != state.devices.size() || std::any_of(state.devices.begin(), state.devices.end(), [&](const auto &x) {
      const auto was = s.devices.find(x.first);
      return was == s.devices.end() || !same(was->second, x.second);
    });
    if (s.phones.text() != state.phones.text()) layout->phonesChanged();
    if (map) mapped(); // drawn anew: who's here
  }
};

KvmInput::KvmInput(Loop &main, Options o, Hooks h) : h_(std::move(h)), input_(main) {
  input_.ask([&] { there_ = std::make_unique<There>(*this, std::move(o)); });
#ifdef __linux__
  const auto told = [this](const Json &m) {
    input_.post([t = there_.get(), m] { t->accel = m, t->mesh ? t->mesh->config() : t->one->config(); });
  };
  const auto env = [](const char *name) { const char *v = getenv(name); return std::string(v ? v : ""); };
  accel_ = std::make_unique<PointerAccel>(main, env, accel::programs(main, alive_), [](const std::string &path) -> std::optional<std::string> {
    std::ifstream f(path, std::ios::binary);
    if (!f) return {};
    return std::string((std::istreambuf_iterator<char>(f)), {});
  }, told);
  input_.ask([&] { there_->accel = accel_->get(); });
#endif
}
KvmInput::~KvmInput() {
#ifdef __linux__
  accel_.reset();
#endif
  input_.ask([&] {
    there_->help.stop();
    there_->here = nullptr;
    there_ = nullptr;
  });
}

void KvmInput::start() { input_.post([t = there_.get()] { t->help.start(); }); }
void KvmInput::stop() { input_.post([t = there_.get()] { t->help.stop(); }); }

void KvmInput::shutdown(std::function<void()> then) {
  input_.post([t = there_.get(), then = std::move(then)] {
    t->mesh ? t->mesh->shutdown() : t->one->shutdown();
    t->help.stop();
    t->tell([then](Hooks &, Seen &) { if (then) then(); });
  });
}

LanePtr KvmInput::lane(Json &field) {
  LanePtr l;
  input_.ask([&] { l = input_.lane(), field = l->helloField(); });
  if (field.kind() == Json::Object) field.set("cross", 1), field.set("v3", 1); // the crossing goes on the lane too (Lane::cross); tdv3 (Lane::v3)
  return field.kind() == Json::Null ? nullptr : l;
}
LanePtr KvmInput::offer(const Json &il, const std::string &ip, Json &field) {
  LanePtr l;
  input_.ask([&] {
    l = there_->pool.offer(il, ip, field);
    if (l && il["cross"].is(1)) l->crossings(true), field.set("cross", 1);
    if (l && il["v3"].is(1)) l->v3(), field.set("v3", 1);
  });
  return l;
}
bool KvmInput::accept(const LanePtr &l, const Json &il, const std::string &ip) {
  bool ok = false;
  if (l) input_.ask([&] { ok = l->accept(il, ip), l->crossings(il["cross"].is(1)), il["v3"].is(1) ? l->v3() : void(); });
  return ok;
}
std::shared_ptr<KvmInput::Line> KvmInput::line(const std::string &id) {
  auto &l = lines_[id];
  if (!l) l = std::make_shared<Line>(), input_.post([t = there_.get(), id, l = l] { t->lines[id] = l; });
  return l;
}
void KvmInput::up(MeshKvm::Peer p) {
  input_.post([t = there_.get(), p = std::move(p)]() mutable {
    if (!t->mesh) return t->one->up({p.id, p.name, p.os, p.ble, p.dialled, p.lane});
    const std::string id = p.id;
    t->layout->onWelcome(id);
    t->mesh->up(std::move(p));
  });
}
void KvmInput::down(const std::string &id) {
  input_.post([t = there_.get(), id] { t->mesh ? t->mesh->down(id) : t->one->down(); });
}
void KvmInput::message(const Json &m, const std::string &from) {
  input_.post([t = there_.get(), m, from] {
    if (!t->mesh) return t->one->message(m);
    if (m["t"].is("layout")) return t->layout->onLayout(m, from);
    if (m["t"].is("layout.displays")) return t->layout->onDisplays(m, from);
    t->mesh->message(m, from);
  });
}

void KvmInput::know(State s) {
  input_.post([t = there_.get(), s = std::move(s)]() mutable { t->know(std::move(s)); });
}
void KvmInput::displays(Json mine) {
  input_.post([t = there_.get(), mine = std::move(mine)]() mutable {
    t->displays = std::move(mine);
    t->layout ? t->layout->displaysChanged() : t->one->displays(t->displays);
  });
}
// Input's thread has the settings it stands on: what's changed here and what it changes itself at the same moment both stay.
void KvmInput::change(const std::string &section, const Json &patch) {
  input_.post([t = there_.get(), section, patch] {
    Json s = t->settings[section];
    for (const auto &[k, v] : patch.map()) s.set(k, v);
    t->settings.set(section, s);
    t->mesh ? t->mesh->settings(t->settings) : t->one->settings(t->settings);
    if (section == "kvm") t->tell([s](Hooks &h, Seen &) { if (h.save) h.save("kvm", s); });
    t->changed();
  });
}
void KvmInput::config() {
  input_.post([t = there_.get()] { t->mesh ? t->mesh->config() : t->one->config(); });
}

void KvmInput::mesh(const std::function<void(MeshKvm &, LayoutSync &)> &fn) {
  input_.ask([&] { if (there_->mesh) fn(*there_->mesh, *there_->layout); });
}
void KvmInput::one(const std::function<void(Kvm &)> &fn) {
  input_.ask([&] { if (there_->one) fn(*there_->one); });
}
void KvmInput::windowTo(const std::string &side, double offset, std::function<void(std::optional<WindowTo>)> done) {
  input_.post([t = there_.get(), side, offset, done = std::move(done)] {
    t->tell([done, w = t->mesh ? t->mesh->windowTo(side, offset) : t->one->windowTo(side, offset)](Hooks &, Seen &) { done(w); });
  });
}
void KvmInput::windowGo(const std::string &side, double offset, std::function<void(bool)> done) {
  input_.post([t = there_.get(), side, offset, done = std::move(done)] {
    const bool ok = t->help.send("capture", Json{{"on", true}, {"mouse", true}, {"keyboard", js::truthy(t->settings["kvm"]["keyboard"])}});
    if (const Json m{{"side", side}, {"offset", offset}}; ok) t->mesh ? t->mesh->helperEvent("edge", m) : t->one->helperEvent("edge", m);
    t->tell([done, ok](Hooks &, Seen &) { done(ok); });
  });
}
void KvmInput::helper(const std::string &cmd, Json args) {
  input_.post([t = there_.get(), cmd, args = std::move(args)]() mutable { t->help.send(cmd, std::move(args)); });
}
void KvmInput::request(const std::string &cmd, Json args, Helper::Reply done, int ms) {
  input_.post([t = there_.get(), cmd, args = std::move(args), done = std::move(done), ms]() mutable {
    t->help.request(cmd, std::move(args), [t, done = std::move(done)](const std::string &why, const Json &m) {
      t->tell([done, why, m](Hooks &, Seen &) { done(why, m); });
    }, ms);
  });
}

} // namespace td
