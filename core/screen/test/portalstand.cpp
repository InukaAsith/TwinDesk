// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A desktop's portal for portal.js: org.freedesktop.portal.ScreenCast with a real PipeWire screen of the four colours. Its
// rules are the portal's: a token is good once, and only for the connection it was given to. Says what it did, a JSON line
// each: ["ready"], ["asked", with what], ["restored"], ["closed", how many sessions are left].
// Told a line: yes (picked at once), no (dismissed), wait (nobody answers; go: now), old (version 3, no tokens), forget (its tokens),
// end (every session, as "Stop sharing" in the desktop's bar).
#include "../../engine/json.h"
#include <chrono>
#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <pipewire/pipewire.h>
#include <set>
#include <spa/param/video/format-utils.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

using td::Json;

namespace {
const char *kXml = R"(<node><interface name="org.freedesktop.portal.ScreenCast">
<method name="CreateSession"><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
<method name="SelectSources"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
<method name="Start"><arg type="o" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
<method name="OpenPipeWireRemote"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/><arg type="h" direction="out"/></method>
<property name="AvailableCursorModes" type="u" access="read"/><property name="AvailableSourceTypes" type="u" access="read"/><property name="version" type="u" access="read"/>
</interface><interface name="org.freedesktop.portal.Session"><method name="Close"/></interface>
<interface name="org.freedesktop.portal.Request"><method name="Close"/></interface></node>)";

void say(const Json &m) { std::cout << m.text() << std::endl; }

// ---- the screen ----
constexpr int W = 1280, H = 720;
struct Screen {
  pw_thread_loop *loop = nullptr;
  pw_stream *stream = nullptr;
  spa_hook hook{};
  int n = 0;
  uint32_t id = PW_ID_ANY;
  bool linked = false;
  // What the desktop's session manager does (wireplumber doesn't start without logind): the next one that takes a video gets it.
  static std::set<std::string> &had() { static std::set<std::string> s; return s; }
  static std::mutex &one() { static std::mutex m; return m; }
  pw_core *core = nullptr;
  pw_registry *all = nullptr;
  spa_hook there{};
  pw_context *context = nullptr;
  std::set<std::string> takers;
  void links() {
    context = pw_context_new(pw_thread_loop_get_loop(loop), nullptr, 0);
    core = pw_context_connect(context, nullptr, 0);
    if (!core) return;
    all = pw_core_get_registry(core, PW_VERSION_REGISTRY, 0);
    static pw_registry_events e{};
    e.version = PW_VERSION_REGISTRY_EVENTS;
    e.global = [](void *p, uint32_t id, uint32_t, const char *type, uint32_t, const spa_dict *d) {
      auto &s = *static_cast<Screen *>(p);
      const auto prop = [&](const char *k) { const char *v = d ? spa_dict_lookup(d, k) : nullptr; return std::string(v ? v : ""); };
      if (!strcmp(type, PW_TYPE_INTERFACE_Node) && prop(PW_KEY_MEDIA_CLASS) == "Stream/Input/Video") s.takers.insert(std::to_string(id));
      if (strcmp(type, PW_TYPE_INTERFACE_Port) || prop(PW_KEY_PORT_DIRECTION) != "in" || !s.takers.count(prop(PW_KEY_NODE_ID)) || s.linked) return;
      std::lock_guard<std::mutex> l(one());
      if (!had().insert(prop(PW_KEY_NODE_ID) + " " + prop(PW_KEY_OBJECT_SERIAL)).second) return;
      s.linked = true;
      pw_properties *o = pw_properties_new(PW_KEY_LINK_OUTPUT_NODE, std::to_string(s.id).c_str(), PW_KEY_LINK_INPUT_NODE, prop(PW_KEY_NODE_ID).c_str(), PW_KEY_LINK_INPUT_PORT, std::to_string(id).c_str(), nullptr);
      pw_core_create_object(s.core, "link-factory", PW_TYPE_INTERFACE_Link, PW_VERSION_LINK, &o->dict, 0);
      pw_properties_free(o);
    };
    pw_registry_add_listener(all, &there, &e, this);
  }
  static void process(void *p) {
    auto &s = *static_cast<Screen *>(p);
    pw_buffer *b = pw_stream_dequeue_buffer(s.stream);
    if (!b) return;
    spa_data &d = b->buffer->datas[0];
    if (auto *at = static_cast<uint32_t *>(d.data); at && d.maxsize >= W * H * 4) {
      static const uint32_t c[4] = {0xc02020, 0x20a040, 0x2040c0, 0xd0c020};
      for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) at[y * W + x] = c[(y >= H / 2) * 2 + (x >= W / 2)];
      for (int y = 0; y < 20; y++) for (int x = 0; x < 20; x++) at[y * W + x] = uint32_t(s.n * 0x10305);
      s.n++;
      d.chunk->offset = 0, d.chunk->stride = W * 4, d.chunk->size = W * H * 4;
    }
    pw_stream_queue_buffer(s.stream, b);
  }
  uint32_t start() {
    pw_init(nullptr, nullptr);
    loop = pw_thread_loop_new("screen", nullptr);
    pw_thread_loop_lock(loop);
    pw_thread_loop_start(loop);
    static pw_stream_events e{};
    e.version = PW_VERSION_STREAM_EVENTS, e.process = process;
    e.param_changed = [](void *p, uint32_t id, const spa_pod *f) {
      if (!f || id != SPA_PARAM_Format) return;
      uint8_t mem[512];
      spa_pod_builder b = SPA_POD_BUILDER_INIT(mem, sizeof mem);
      const spa_pod *all[1] = {static_cast<const spa_pod *>(spa_pod_builder_add_object(&b, SPA_TYPE_OBJECT_ParamBuffers, SPA_PARAM_Buffers, SPA_PARAM_BUFFERS_buffers, SPA_POD_CHOICE_RANGE_Int(4, 2, 8),
        SPA_PARAM_BUFFERS_blocks, SPA_POD_Int(1), SPA_PARAM_BUFFERS_size, SPA_POD_Int(W * H * 4), SPA_PARAM_BUFFERS_stride, SPA_POD_Int(W * 4)))};
      pw_stream_update_params(static_cast<Screen *>(p)->stream, all, 1);
    };
    stream = pw_stream_new_simple(pw_thread_loop_get_loop(loop), "a screen", pw_properties_new(PW_KEY_MEDIA_CLASS, "Video/Source", PW_KEY_NODE_NAME, "a-screen", nullptr), &e, this);
    uint8_t mem[512];
    spa_pod_builder b = SPA_POD_BUILDER_INIT(mem, sizeof mem);
    const spa_rectangle size = SPA_RECTANGLE(W, H);
    // As Mutter and KWin offer it, or (FIXED) with a rate of its own.
    const bool fixed = getenv("FIXED") != nullptr;
    const spa_fraction rate = fixed ? SPA_FRACTION(30, 1) : SPA_FRACTION(0, 1), least = SPA_FRACTION(1, 1), most = SPA_FRACTION(60, 1);
    const spa_pod *all[1] = {static_cast<const spa_pod *>(spa_pod_builder_add_object(&b, SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat, SPA_FORMAT_mediaType, SPA_POD_Id(SPA_MEDIA_TYPE_video),
      SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw), SPA_FORMAT_VIDEO_format, SPA_POD_Id(SPA_VIDEO_FORMAT_BGRx), SPA_FORMAT_VIDEO_size, SPA_POD_Rectangle(&size), SPA_FORMAT_VIDEO_framerate, SPA_POD_Fraction(&rate), fixed ? 0 : SPA_FORMAT_VIDEO_maxFramerate, SPA_POD_CHOICE_RANGE_Fraction(&most, &least, &most)))};
    pw_stream_connect(stream, PW_DIRECTION_OUTPUT, PW_ID_ANY, pw_stream_flags(PW_STREAM_FLAG_DRIVER | PW_STREAM_FLAG_MAP_BUFFERS), all, 1);
    spa_source *t = pw_loop_add_timer(pw_thread_loop_get_loop(loop), [](void *p, uint64_t) {
      auto *s = static_cast<Screen *>(p)->stream;
      if (pw_stream_get_state(s, nullptr) == PW_STREAM_STATE_STREAMING) pw_stream_trigger_process(s);
    }, this);
    timespec gap{0, 33000000};
    pw_loop_update_timer(pw_thread_loop_get_loop(loop), t, &gap, &gap, false);
    for (int k = 0; k < 100 && (id = pw_stream_get_node_id(stream)) == PW_ID_ANY; k++) pw_thread_loop_unlock(loop), usleep(50000), pw_thread_loop_lock(loop);
    links();
    pw_thread_loop_unlock(loop);
    return id;
  }
  ~Screen() {
    if (!loop) return;
    pw_thread_loop_stop(loop);
    pw_stream_destroy(stream);
    if (core) pw_proxy_destroy(reinterpret_cast<pw_proxy *>(all)), pw_core_disconnect(core);
    if (context) pw_context_destroy(context);
    pw_thread_loop_destroy(loop);
  }
};

// ---- the portal ----
struct Session {
  std::string owner, token, wrong;
  bool persist = false, started = false, window = false;
  std::unique_ptr<Screen> screen; // each has its own stream, as desktops do it
};
std::map<std::string, Session> sessions;
std::map<std::string, std::string> tokens; // whose
std::string mode = "yes";
bool old = false;
int given = 0;
GDBusConnection *bus;
GDBusNodeInfo *info;
extern const GDBusInterfaceVTable kTable;
std::vector<std::pair<std::string, std::string>> waiting; // request, session

std::string of(GVariant *o, const char *k) {
  const char *s = nullptr;
  return g_variant_lookup(o, k, "&s", &s) ? s : "";
}
uint32_t number(GVariant *o, const char *k) {
  uint32_t n = 0;
  g_variant_lookup(o, k, "u", &n);
  return n;
}
std::string path(const char *kind, const std::string &who, const std::string &token) {
  std::string w = who.substr(1);
  for (char &c : w) if (c == '.') c = '_';
  return std::string("/org/freedesktop/portal/desktop/") + kind + "/" + w + "/" + token;
}
void respond(const std::string &to, const std::string &request, uint32_t code, GVariantBuilder *b) {
  g_dbus_connection_emit_signal(bus, to.c_str(), request.c_str(), "org.freedesktop.portal.Request", "Response", g_variant_new("(ua{sv})", code, b), nullptr);
}
void started(const std::string &request, const std::string &id, bool yes) {
  Session &s = sessions[id];
  GVariantBuilder b;
  g_variant_builder_init(&b, G_VARIANT_TYPE("a{sv}"));
  if (yes) {
    s.started = true;
    s.screen = std::make_unique<Screen>();
    const uint32_t node = s.screen->start();
    GVariantBuilder all, one;
    g_variant_builder_init(&all, G_VARIANT_TYPE("a(ua{sv})")), g_variant_builder_init(&one, G_VARIANT_TYPE("a{sv}"));
    g_variant_builder_add(&one, "{sv}", "source_type", g_variant_new_uint32(s.window && mode != "wrong" ? 2 : 1));
    g_variant_builder_add(&all, "(ua{sv})", node, &one);
    g_variant_builder_add(&b, "{sv}", "streams", g_variant_builder_end(&all));
    if (s.persist) {
      const std::string t = "it's \"token\" " + std::to_string(++given);
      tokens[t] = s.owner;
      g_variant_builder_add(&b, "{sv}", "restore_token", g_variant_new_string(t.c_str()));
    }
  }
  respond(s.owner, request, yes ? 0 : 1, &b);
}
void closed(const std::string &id) {
  if (sessions.erase(id)) say(Json::List{"closed", int(sessions.size())});
}

void call(GDBusConnection *, const char *who, const char *at, const char *interface, const char *method, GVariant *a, GDBusMethodInvocation *i, gpointer) {
  const std::string m = method;
  if (m == "Close") {
    if (!strcmp(interface, "org.freedesktop.portal.Session")) closed(at);
    else for (auto w = waiting.begin(); w != waiting.end(); ++w) if (w->first == at) { waiting.erase(w), say(Json::List{"withdrawn"}); break; }
    return g_dbus_method_invocation_return_value(i, nullptr);
  }
  GVariant *o = g_variant_get_child_value(a, g_variant_n_children(a) - 1);
  std::string id;
  if (m != "CreateSession") {
    const char *s = nullptr;
    g_variant_get_child(a, 0, "&o", &s);
    id = s;
    if (!sessions.count(id) || sessions[id].owner != who) return g_dbus_method_invocation_return_dbus_error(i, "org.freedesktop.DBus.Error.AccessDenied", "Invalid session");
  }
  if (m == "OpenPipeWireRemote") {
    if (!sessions[id].started) return g_dbus_method_invocation_return_dbus_error(i, "org.freedesktop.DBus.Error.Failed", "not started");
    sockaddr_un u{};
    u.sun_family = AF_UNIX;
    snprintf(u.sun_path, sizeof u.sun_path, "%s/pipewire-0", getenv("XDG_RUNTIME_DIR"));
    const int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (connect(fd, reinterpret_cast<sockaddr *>(&u), sizeof u) < 0) return g_dbus_method_invocation_return_dbus_error(i, "org.freedesktop.DBus.Error.Failed", "no PipeWire");
    GUnixFDList *l = g_unix_fd_list_new_from_array(&fd, 1);
    g_dbus_method_invocation_return_value_with_unix_fd_list(i, g_variant_new("(h)", 0), l);
    return g_object_unref(l);
  }
  const std::string request = path("request", who, of(o, "handle_token"));
  g_dbus_connection_register_object(bus, request.c_str(), info->interfaces[2], &kTable, nullptr, nullptr, nullptr);
  GVariantBuilder b;
  g_variant_builder_init(&b, G_VARIANT_TYPE("a{sv}"));
  // The answer comes before the call's own, as it may.
  if (m == "CreateSession") {
    id = path("session", who, of(o, "session_handle_token"));
    sessions[id].owner = who;
    g_dbus_connection_register_object(bus, id.c_str(), info->interfaces[1], &kTable, nullptr, nullptr, nullptr);
    g_variant_builder_add(&b, "{sv}", "session_handle", g_variant_new_string(id.c_str()));
    respond(who, request, 0, &b);
  } else if (m == "SelectSources") {
    Session &s = sessions[id];
    s.token = of(o, "restore_token"), s.persist = number(o, "persist_mode") == 1;
    s.window = number(o, "types") == 2;
    if ((!s.window && number(o, "types") != 1) || number(o, "cursor_mode") != 2 || (old && (s.persist || !s.token.empty()))) s.wrong = "not as asked";
    respond(who, request, 0, &b);
  } else { // Start
    Session &s = sessions[id];
    const auto t = tokens.find(s.token);
    const bool known = t != tokens.end() && t->second == who;
    if (known) tokens.erase(t);
    say(known ? Json(Json::List{"restored"}) : Json(Json::List{"asked", s.wrong.empty() ? s.token.empty() ? "nothing" : "an old token" : s.wrong}));
    if (!known && mode == "wait") waiting.emplace_back(request, id);
    else started(request, id, known || mode == "yes" || mode == "wrong");
  }
  g_dbus_method_invocation_return_value(i, g_variant_new("(o)", request.c_str()));
  g_variant_unref(o);
}
const GDBusInterfaceVTable kTable = {call, [](GDBusConnection *, const char *, const char *, const char *, const char *name, GError **, gpointer) { return g_variant_new_uint32(!strcmp(name, "version") ? old ? 3 : 5 : 7); }, nullptr, {}};
} // namespace

int main() {
  bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, nullptr);
  if (!bus) return std::cerr << "no bus\n", 1;
  info = g_dbus_node_info_new_for_xml(kXml, nullptr);
  g_dbus_connection_register_object(bus, "/org/freedesktop/portal/desktop", info->interfaces[0], &kTable, nullptr, nullptr, nullptr);
  g_bus_own_name_on_connection(bus, "org.freedesktop.portal.Desktop", G_BUS_NAME_OWNER_FLAGS_NONE, [](GDBusConnection *, const char *, gpointer) { say(Json::List{"ready"}); }, nullptr, nullptr, nullptr);
  // A capture's program that is gone takes its sessions with it.
  g_dbus_connection_signal_subscribe(bus, "org.freedesktop.DBus", "org.freedesktop.DBus", "NameOwnerChanged", nullptr, nullptr, G_DBUS_SIGNAL_FLAGS_NONE, [](GDBusConnection *, const char *, const char *, const char *, const char *, GVariant *v, gpointer) {
    const char *name, *now;
    g_variant_get(v, "(&s&s&s)", &name, nullptr, &now);
    if (*now) return;
    std::vector<std::string> gone;
    for (const auto &[id, s] : sessions) if (s.owner == name) gone.push_back(id);
    for (const auto &id : gone) closed(id);
  }, nullptr, nullptr);
  GMainLoop *loop = g_main_loop_new(nullptr, FALSE);
  GIOChannel *in = g_io_channel_unix_new(0);
  g_io_add_watch(in, GIOCondition(G_IO_IN | G_IO_HUP), [](GIOChannel *c, GIOCondition, gpointer l) -> gboolean {
    char *text = nullptr;
    if (g_io_channel_read_line(c, &text, nullptr, nullptr, nullptr) != G_IO_STATUS_NORMAL) return g_main_loop_quit(static_cast<GMainLoop *>(l)), G_SOURCE_REMOVE;
    const std::string t = g_strstrip(text);
    g_free(text);
    if (t == "go") for (const auto &[r, s] : std::exchange(waiting, {})) started(r, s, true);
    else if (t == "forget") tokens.clear();
    else if (t == "end") { // by the person, in the desktop's bar
      std::vector<std::string> all;
      for (const auto &[id, s] : sessions) g_dbus_connection_emit_signal(bus, s.owner.c_str(), id.c_str(), "org.freedesktop.portal.Session", "Closed", g_variant_new("(a{sv})", nullptr), nullptr), all.push_back(id);
      for (const auto &id : all) closed(id);
    }
    else if (t == "old") old = true;
    else if (t == "wrong") mode = t, say(Json::List{"wrong"});
    else mode = t;
    return G_SOURCE_CONTINUE;
  }, loop);
  g_main_loop_run(loop);
  _exit(0);
}
