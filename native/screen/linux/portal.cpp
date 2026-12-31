// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "portal.h"
#include "../../engine/json.h"
#include "../screen.h"
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <functional>
#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <iostream>
#include <list>
#include <map>
#include <mutex>
#include <poll.h>
#include <random>
#include <sys/socket.h>
#include <sys/un.h>
#include <thread>
#include <unistd.h>

namespace td {
namespace {

constexpr const char *kPortal = "org.freedesktop.portal.Desktop", *kPath = "/org/freedesktop/portal/desktop", *kCast = "org.freedesktop.portal.ScreenCast";
constexpr int kKeep = 10000; // ms a session just picked waits for its capture; later it starts again by itself

using Stop = std::function<bool()>;
std::atomic<bool> g_over{false};

std::string random16() {
  std::random_device r;
  char b[33];
  snprintf(b, sizeof b, "%08x%08x%08x%08x", r(), r(), r(), r());
  return b;
}
std::string text(GVariant *dict, const char *key) {
  const char *s = nullptr;
  return g_variant_lookup(dict, key, "&s", &s) && s ? s : "";
}

GDBusConnection *bus() {
  static GDBusConnection *const c = [] {
    GDBusConnection *b = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, nullptr);
    if (b) g_dbus_connection_set_exit_on_close(b, FALSE);
    return b;
  }();
  return c;
}

struct Stream {
  std::string session; // "": none
  uint32_t node = 0;
};
void close(const Stream &s) {
  if (!s.session.empty()) g_dbus_connection_call(bus(), kPortal, s.session.c_str(), "org.freedesktop.portal.Session", "Close", nullptr, nullptr, G_DBUS_CALL_FLAGS_NONE, -1, nullptr, nullptr, nullptr);
}

// One asking of the portal, on the thread that wants it: each request's answer comes later, as a signal.
class Asking {
public:
  explicit Asking(Stop stop) : stop_(std::move(stop)), context_(g_main_context_new()) {
    g_main_context_push_thread_default(context_);
    said_ = g_dbus_connection_signal_subscribe(bus(), kPortal, "org.freedesktop.portal.Request", "Response", nullptr, nullptr, G_DBUS_SIGNAL_FLAGS_NONE,
      [](GDBusConnection *, const char *, const char *path, const char *, const char *, GVariant *v, gpointer me) {
        auto &a = static_cast<Asking *>(me)->answers_;
        if (!g_variant_is_of_type(v, G_VARIANT_TYPE("(ua{sv})"))) return;
        if (GVariant *&was = a[path]; !was) was = g_variant_ref(v);
      }, this, nullptr);
    gone_ = g_dbus_connection_signal_subscribe(bus(), "org.freedesktop.DBus", "org.freedesktop.DBus", "NameOwnerChanged", "/org/freedesktop/DBus", kPortal, G_DBUS_SIGNAL_FLAGS_NONE,
      [](GDBusConnection *, const char *, const char *, const char *, const char *, GVariant *v, gpointer me) {
        const char *now = nullptr;
        if (!g_variant_is_of_type(v, G_VARIANT_TYPE("(sss)"))) return;
        g_variant_get(v, "(&s&s&s)", nullptr, nullptr, &now);
        if (now && !*now) static_cast<Asking *>(me)->lost_ = true;
      }, this, nullptr);
  }
  ~Asking() {
    g_dbus_connection_signal_unsubscribe(bus(), said_), g_dbus_connection_signal_unsubscribe(bus(), gone_);
    while (g_main_context_iteration(context_, FALSE)) {} // what was on its way to us
    for (auto &[k, v] : answers_) g_variant_unref(v);
    g_main_context_pop_thread_default(context_);
    g_main_context_unref(context_);
  }

  // A stream of the screen the person picks, or without asking when `token` still holds. Another token comes back.
  bool open(std::string &token, Stream &to, std::string &why, bool window) {
    const uint32_t version = property("version"), cursors = property("AvailableCursorModes");
    if (lost_) return why = "This desktop has no screen picker (its portal)", false;
    GVariantBuilder o;
    begin(o);
    g_variant_builder_add(&o, "{sv}", "session_handle_token", g_variant_new_string(name().c_str()));
    GVariant *r = ask("CreateSession", g_variant_new("(a{sv})", &o), why);
    if (!r) return false;
    to.session = text(r, "session_handle");
    g_variant_unref(r);
    if (!g_variant_is_object_path(to.session.c_str())) return to = {}, why = "The desktop’s screen picker didn’t open", false;
    begin(o);
    g_variant_builder_add(&o, "{sv}", "types", g_variant_new_uint32(window ? 2 : 1));
    g_variant_builder_add(&o, "{sv}", "multiple", g_variant_new_boolean(FALSE));
    if (cursors & 2) g_variant_builder_add(&o, "{sv}", "cursor_mode", g_variant_new_uint32(2)); // in the picture
    if (version >= 4) {
      g_variant_builder_add(&o, "{sv}", "persist_mode", g_variant_new_uint32(1)); // until this program ends
      if (!token.empty()) g_variant_builder_add(&o, "{sv}", "restore_token", g_variant_new_string(token.c_str()));
    }
    r = ask("SelectSources", g_variant_new("(oa{sv})", to.session.c_str(), &o), why);
    if (!r) return fail(to);
    g_variant_unref(r);
    begin(o);
    // With a token it answers by itself, and has spent it: the next one is in the answer, also when the capture hung up meanwhile.
    r = ask("Start", g_variant_new("(osa{sv})", to.session.c_str(), "", &o), why, token.empty() ? 0 : 5000);
    if (!r) return fail(to);
    token = text(r, "restore_token"); // each is good once
    GVariant *streams = g_variant_lookup_value(r, "streams", G_VARIANT_TYPE("a(ua{sv})"));
    bool any = streams && g_variant_n_children(streams) > 0;
    if (any) {
      GVariant *details = nullptr;
      g_variant_get_child(streams, 0, "(u@a{sv})", &to.node, &details);
      // A restored session must still be a single window. Never take a monitor in its place.
      if (window) {
        guint32 type = 0;
        any = g_variant_n_children(streams) == 1 && g_variant_lookup(details, "source_type", "u", &type) && type == 2;
      }
      g_variant_unref(details);
    }
    if (streams) g_variant_unref(streams);
    g_variant_unref(r);
    return any || (why = "No screen was picked", fail(to));
  }

private:
  static void begin(GVariantBuilder &o) {
    g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
  }
  static bool fail(Stream &s) { return close(s), s = {}, false; }
  static std::string name() {
    static std::atomic<int> n{0};
    return "twindesk" + std::to_string(getpid()) + "_" + std::to_string(++n);
  }
  uint32_t property(const char *what) {
    GVariant *v = g_dbus_connection_call_sync(bus(), kPortal, kPath, "org.freedesktop.DBus.Properties", "Get", g_variant_new("(ss)", kCast, what), G_VARIANT_TYPE("(v)"), G_DBUS_CALL_FLAGS_NONE, 15000, nullptr, nullptr);
    if (!v) return lost_ = true, 0;
    GVariant *in = nullptr;
    g_variant_get(v, "(v)", &in);
    const uint32_t n = g_variant_is_of_type(in, G_VARIANT_TYPE_UINT32) ? g_variant_get_uint32(in) : 0;
    g_variant_unref(in), g_variant_unref(v);
    return n;
  }
  // The answer's dictionary; null: no, with why. Takes `args`, whose last is its options.
  GVariant *ask(const char *method, GVariant *args, std::string &why, int least = 0) { // least: ms it waits whatever `stop_` says
    // Its name for the answer, before the answer can come.
    g_variant_ref_sink(args);
    const gsize n = g_variant_n_children(args);
    std::vector<GVariant *> parts;
    for (gsize k = 0; k + 1 < n; k++) parts.push_back(g_variant_get_child_value(args, k));
    GVariant *had = g_variant_get_child_value(args, n - 1);
    GVariantBuilder o;
    begin(o);
    GVariantIter i;
    g_variant_iter_init(&i, had);
    while (GVariant *e = g_variant_iter_next_value(&i)) g_variant_builder_add_value(&o, e), g_variant_unref(e);
    const std::string token = name();
    g_variant_builder_add(&o, "{sv}", "handle_token", g_variant_new_string(token.c_str()));
    parts.push_back(g_variant_ref_sink(g_variant_builder_end(&o)));
    GVariant *all = g_variant_new_tuple(parts.data(), parts.size());
    GError *e = nullptr;
    GVariant *r = g_dbus_connection_call_sync(bus(), kPortal, kPath, kCast, method, all, G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE, 30000, nullptr, &e);
    for (GVariant *p : parts) g_variant_unref(p);
    g_variant_unref(had), g_variant_unref(args);
    if (!r) {
      g_dbus_error_strip_remote_error(e);
      why = std::string("The desktop’s screen picker: ") + e->message;
      g_error_free(e);
      return nullptr;
    }
    const char *path = nullptr;
    g_variant_get(r, "(&o)", &path);
    const std::string at = path;
    g_variant_unref(r);
    // As long as the person needs.
    GSource *t = g_timeout_source_new(100);
    g_source_set_callback(t, [](gpointer) -> gboolean { return G_SOURCE_CONTINUE; }, nullptr, nullptr);
    g_source_attach(t, context_);
    const uint64_t until = clockUs() + uint64_t(least) * 1000;
    while (!answers_.count(at) && !lost_ && (!stop_() || (!g_over && clockUs() < until))) g_main_context_iteration(context_, TRUE);
    g_source_destroy(t), g_source_unref(t);
    const auto got = answers_.find(at);
    if (got == answers_.end()) {
      why = lost_ ? "The desktop’s screen picker went away" : "stopped";
      if (!lost_) g_dbus_connection_call(bus(), kPortal, at.c_str(), "org.freedesktop.portal.Request", "Close", nullptr, nullptr, G_DBUS_CALL_FLAGS_NONE, -1, nullptr, nullptr, nullptr);
      return nullptr;
    }
    uint32_t code = 0;
    GVariant *dict = nullptr;
    g_variant_get(got->second, "(u@a{sv})", &code, &dict);
    if (!code) return dict;
    g_variant_unref(dict);
    why = "No screen was picked"; // 1: by the person; 2: it ended otherwise
    return nullptr;
  }

  const Stop stop_;
  GMainContext *const context_;
  guint said_ = 0, gone_ = 0;
  bool lost_ = false;
  std::map<std::string, GVariant *> answers_;
};

// The desktop ended it: "Stop sharing" in GNOME's bar.
class Ended {
public:
  explicit Ended(const Stream &s) : context_(g_main_context_new()) {
    g_main_context_push_thread_default(context_);
    id_ = g_dbus_connection_signal_subscribe(bus(), kPortal, "org.freedesktop.portal.Session", "Closed", s.session.c_str(), nullptr, G_DBUS_SIGNAL_FLAGS_NONE,
      [](GDBusConnection *, const char *, const char *, const char *, const char *, GVariant *, gpointer me) { static_cast<Ended *>(me)->yes_ = true; }, this, nullptr);
  }
  ~Ended() {
    g_dbus_connection_signal_unsubscribe(bus(), id_);
    while (g_main_context_iteration(context_, FALSE)) {}
    g_main_context_pop_thread_default(context_);
    g_main_context_unref(context_);
  }
  bool yes() {
    while (g_main_context_iteration(context_, FALSE)) {}
    return yes_;
  }

private:
  GMainContext *const context_;
  guint id_ = 0;
  bool yes_ = false;
};

struct Pick {
  bool window = false;
  std::mutex m; // one capture of it at a time asks: each token is good once
  std::string token;
  std::mutex held;
  std::condition_variable took;
  Stream first; // the session it was picked in, for the first capture
};

class Portal {
public:
  Portal() : at_("twindesk-portal-" + random16()) {
    sockaddr_un a{};
    a.sun_family = AF_UNIX;
    memcpy(a.sun_path + 1, at_.data(), at_.size());
    socket_ = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (socket_ >= 0 && (bind(socket_, reinterpret_cast<sockaddr *>(&a), socklen_t(offsetof(sockaddr_un, sun_path) + 1 + at_.size())) < 0 || listen(socket_, 8) < 0)) ::close(std::exchange(socket_, -1));
    if (socket_ >= 0) run([this] { serve(); });
  }
  ~Portal() {
    g_over = true;
    for (;;) { // one may have started another
      std::list<Thread> all;
      {
        std::lock_guard<std::mutex> l(m_);
        all.swap(threads_);
      }
      if (all.empty()) break;
      for (auto &t : all) t.it.join();
    }
    if (socket_ >= 0) ::close(socket_);
    if (bus()) g_dbus_connection_flush_sync(bus(), nullptr, nullptr);
  }

  void pick(int n, bool window) {
    run([this, n, window] {
      const auto p = std::make_shared<Pick>();
      p->window = window;
      Stream s;
      std::string why = "This desktop has no screen picker (no session bus)";
      const bool ok = bus() && socket_ >= 0 && Asking([] { return g_over.load(); }).open(p->token, s, why, p->window);
      if (!ok) return say({{"say", "picked"}, {"n", n}, {"why", why}});
      std::string id;
      {
        std::lock_guard<std::mutex> l(m_);
        picks_[id = (window ? "portal:window:" : "portal:") + std::to_string(++last_)] = p;
      }
      std::unique_lock<std::mutex> l(p->held);
      p->first = s;
      say({{"say", "picked"}, {"n", n}, {"at", at_}, {"id", id}, {"name", window ? "Window" : "Screen"}});
      for (int k = 0; k < kKeep / 100 && !g_over && !p->first.session.empty(); k++) p->took.wait_for(l, std::chrono::milliseconds(100));
      close(std::exchange(p->first, {}));
    });
  }

private:
  struct Thread {
    std::thread it;
    std::shared_ptr<std::atomic<bool>> done;
  };
  static void say(const Json &m) {
    static std::mutex one;
    std::lock_guard<std::mutex> l(one);
    std::cout << m.text() << std::endl;
  }
  void run(std::function<void()> f) {
    std::lock_guard<std::mutex> l(m_);
    for (auto t = threads_.begin(); t != threads_.end();) t = *t->done ? t->it.join(), threads_.erase(t) : std::next(t);
    const auto done = std::make_shared<std::atomic<bool>>(false);
    threads_.push_back({std::thread([f = std::move(f), done] { f(), *done = true; }), done});
  }

  void serve() {
    while (!g_over) {
      pollfd p{socket_, POLLIN, 0};
      if (poll(&p, 1, 100) <= 0) continue;
      const int fd = accept4(socket_, nullptr, nullptr, SOCK_CLOEXEC);
      if (fd < 0) continue;
      ucred who{};
      socklen_t n = sizeof who;
      if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &who, &n) < 0 || who.uid != getuid()) ::close(fd);
      else run([this, fd] { capture(fd), ::close(fd); });
    }
  }
  static bool hungUp(int fd, int ms) {
    pollfd p{fd, POLLRDHUP, 0};
    return poll(&p, 1, ms) > 0;
  }

  void capture(int fd) {
    std::string id;
    for (int k = 0; k < 50 && !g_over && id.find('\n') == std::string::npos && id.size() < 64;) { // 5 s
      pollfd p{fd, POLLIN, 0};
      if (poll(&p, 1, 100) <= 0) { k++; continue; }
      char b[64];
      const ssize_t n = read(fd, b, sizeof b);
      if (n <= 0) return;
      id.append(b, size_t(n));
    }
    if (id.empty() || id.back() != '\n') return;
    id.pop_back();
    std::shared_ptr<Pick> p;
    {
      std::lock_guard<std::mutex> l(m_);
      const auto i = picks_.find(id);
      if (i != picks_.end()) p = i->second;
    }
    std::string why = "it has to be picked again";
    Stream s;
    if (p) {
      std::lock_guard<std::mutex> one(p->m);
      {
        std::lock_guard<std::mutex> l(p->held);
        s = std::exchange(p->first, {});
      }
      p->took.notify_all();
      if (s.session.empty()) Asking([fd] { return g_over || hungUp(fd, 0); }).open(p->token, s, why, p->window);
    }
    if (s.session.empty()) return answer(fd, -1, 0, why);
    Ended ended(s);
    const int pipewire = remote(s, why);
    answer(fd, pipewire, s.node, why);
    if (pipewire >= 0) {
      ::close(pipewire);
      while (!g_over && !ended.yes() && !hungUp(fd, 100)) {}
    }
    close(s);
  }

  static int remote(const Stream &s, std::string &why) {
    GVariantBuilder o;
    g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
    GUnixFDList *l = nullptr;
    GError *e = nullptr;
    GVariant *r = g_dbus_connection_call_with_unix_fd_list_sync(bus(), kPortal, kPath, kCast, "OpenPipeWireRemote", g_variant_new("(oa{sv})", s.session.c_str(), &o), G_VARIANT_TYPE("(h)"), G_DBUS_CALL_FLAGS_NONE, 30000, nullptr, &l, nullptr, &e);
    int fd = -1;
    if (r) {
      gint32 k = -1;
      g_variant_get(r, "(h)", &k);
      if (l && k >= 0 && k < g_unix_fd_list_get_length(l)) fd = g_unix_fd_list_get(l, k, nullptr);
      g_variant_unref(r);
    }
    if (l) g_object_unref(l);
    if (fd < 0) why = std::string("PipeWire: ") + (e ? (g_dbus_error_strip_remote_error(e), e->message) : "no connection");
    if (e) g_error_free(e);
    return fd;
  }

  static void answer(int to, int pipewire, uint32_t node, const std::string &why) {
    const std::string line = (pipewire >= 0 ? Json{{"node", double(node)}} : Json{{"error", why}}).text() + "\n";
    iovec v{const_cast<char *>(line.data()), line.size()};
    msghdr m{};
    m.msg_iov = &v, m.msg_iovlen = 1;
    alignas(cmsghdr) char c[CMSG_SPACE(sizeof(int))] = {};
    if (pipewire >= 0) {
      m.msg_control = c, m.msg_controllen = sizeof c;
      cmsghdr *h = CMSG_FIRSTHDR(&m);
      h->cmsg_level = SOL_SOCKET, h->cmsg_type = SCM_RIGHTS, h->cmsg_len = CMSG_LEN(sizeof(int));
      memcpy(CMSG_DATA(h), &pipewire, sizeof(int));
    }
    sendmsg(to, &m, MSG_NOSIGNAL);
  }

  const std::string at_;
  int socket_ = -1, last_ = 0;
  std::mutex m_;
  std::map<std::string, std::shared_ptr<Pick>> picks_;
  std::list<Thread> threads_;
};

} // namespace

int runPortal() {
  Portal p;
  runProgram([&](const std::string &l) {
    Json m;
    if (Json::parse(l, m) && m["op"].is("pick")) p.pick(m["n"].i(), m["window"].yes());
  }, [] {}, [] { return false; });
  return 0;
}

} // namespace td
