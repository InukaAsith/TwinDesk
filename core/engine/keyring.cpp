// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where Electron keeps safeStorage's password on Linux, for safe.h without the window: KWallet on KDE, elsewhere the Secret
// Service (GNOME's keyring and others). Both through the system's own libraries when they're there; without them, no keyring.
// What Electron asks of each was watched on the bus: test/safe-real.sh.
#ifdef __linux__
#include "safe.h"
#include "js.h"
#include <climits>
#include <cstdlib>
#include <dlfcn.h>
#include <openssl/rand.h>

namespace td {
namespace {

using Text = std::optional<std::string>; // none: it couldn't be asked, or the person said no

// glib.h, gio.h and libsecret's, as much as is used
struct GError { uint32_t domain; int code; char *message; };
struct Schema {
  const char *name;
  int flags;
  struct { const char *name; int type; } attributes[32];
  int reserved;
  void *more[7];
};
const Schema kSchema{"chrome_libsecret_os_crypt_password_v2", 2 /* the name doesn't have to match */, {{"application", 0}}, 0, {}};
constexpr const char *kFolder = "Chromium Keys", *kEntry = "Chromium Safe Storage"; // Electron's too: it doesn't rename them

struct Gio {
  void *(*bus)(int, void *, GError **) = nullptr;
  void (*exitOnClose)(void *, int) = nullptr;
  void *(*call)(void *, const char *, const char *, const char *, const char *, void *, const void *, int, int, void *, GError **) = nullptr;
  void *(*make)(const char *, ...) = nullptr;
  void (*get)(void *, const char *, ...) = nullptr;
  int (*is)(void *, const void *) = nullptr;
  void (*unref)(void *) = nullptr, (*freeError)(GError *) = nullptr;
  void *session = nullptr; // the session's bus, kept
  char *(*lookup)(const Schema *, void *, GError **, ...) = nullptr;
  int (*store)(const Schema *, const char *, const char *, const char *, void *, GError **, ...) = nullptr;
  void (*free)(char *) = nullptr;
  bool secrets = false;

  static const Gio &here() {
    static const Gio g = [] {
      Gio g;
      const auto name = [](void *lib, auto &fn, const char *n) { return (fn = reinterpret_cast<std::decay_t<decltype(fn)>>(dlsym(lib, n))) != nullptr; };
      void *l = dlopen("libgio-2.0.so.0", RTLD_NOW | RTLD_LOCAL);
      if (!l || !(name(l, g.bus, "g_bus_get_sync") && name(l, g.exitOnClose, "g_dbus_connection_set_exit_on_close") && name(l, g.call, "g_dbus_connection_call_sync") &&
                  name(l, g.make, "g_variant_new") && name(l, g.get, "g_variant_get") && name(l, g.is, "g_variant_is_of_type") && name(l, g.unref, "g_variant_unref") && name(l, g.freeError, "g_error_free")))
        return g;
      GError *e = nullptr;
      g.session = g.bus(2, nullptr, &e);
      if (e) g.freeError(e);
      if (!g.session) return g;
      g.exitOnClose(g.session, 0); // else GLib ends a program that runs its loop with the session's bus. libsecret uses this same connection
      if (void *s = dlopen("libsecret-1.so.0", RTLD_NOW | RTLD_LOCAL))
        g.secrets = name(s, g.lookup, "secret_password_lookup_sync") && name(s, g.store, "secret_password_store_sync") && name(s, g.free, "secret_password_free");
      return g;
    }();
    return g;
  }
};

std::string made() {
  std::string r(16, 0);
  return RAND_bytes(reinterpret_cast<unsigned char *>(r.data()), 16) == 1 ? js::base64(r) : "";
}
std::string env(const char *n) {
  const char *v = std::getenv(n);
  return v ? v : "";
}

// ---- the Secret Service ----

Text lookup(const Gio &g, const std::string &app) { // "": there's none
  GError *e = nullptr;
  char *p = g.lookup(&kSchema, nullptr, &e, "application", app.c_str(), nullptr);
  const std::string s = p ? p : "";
  if (p) g.free(p);
  if (!e) return s;
  g.freeError(e);
  return std::nullopt;
}
std::string store(const Gio &g, const std::string &app) {
  const std::string p = made();
  GError *e = nullptr;
  const bool ok = !p.empty() && g.store(&kSchema, "default", kEntry, p.c_str(), nullptr, &e, "application", app.c_str(), nullptr);
  if (e) g.freeError(e);
  return ok ? p : "";
}

// ---- KWallet ----

class Wallet {
public:
  Wallet(const Gio &g, const std::string &app) : g_(g), app_(app), name_(env("KDE_SESSION_VERSION") == "5" ? "kwalletd5" : "kwalletd6") {}

  Text password(bool make) {
    int on = 0, handle = -1;
    char *wallet = nullptr;
    if (!ask("isEnabled", nullptr, "(b)", &on) || !on || !ask("networkWallet", nullptr, "(&s)", &wallet)) return std::nullopt;
    // The person may be asked to open it: as long as they need.
    if (!ask("open", g_.make("(sxs)", kept_.c_str(), int64_t(0), app_.c_str()), "(i)", &handle, INT_MAX) || handle < 0) return std::nullopt;
    const Text p = in(handle, make);
    int closed = 0;
    ask("close", g_.make("(ibs)", handle, 0, app_.c_str()), "(i)", &closed);
    return p;
  }

private:
  Text in(int h, bool make) {
    int there = 0, wrote = -1;
    char *p = nullptr;
    if (!ask("hasFolder", g_.make("(iss)", h, kFolder, app_.c_str()), "(b)", &there)) return std::nullopt;
    if (there && !ask("hasEntry", g_.make("(isss)", h, kFolder, kEntry, app_.c_str()), "(b)", &there)) return std::nullopt;
    if (there) {
      if (!ask("readPassword", g_.make("(isss)", h, kFolder, kEntry, app_.c_str()), "(&s)", &p)) return std::nullopt;
      if (!kept_.empty()) return kept_;
    }
    if (!make) return "";
    const std::string fresh = made();
    if (fresh.empty() || !ask("hasFolder", g_.make("(iss)", h, kFolder, app_.c_str()), "(b)", &there)) return std::nullopt;
    if (!there && (!ask("createFolder", g_.make("(iss)", h, kFolder, app_.c_str()), "(b)", &there) || !there)) return std::nullopt;
    if (!ask("writePassword", g_.make("(issss)", h, kFolder, kEntry, fresh.c_str(), app_.c_str()), "(i)", &wrote) || wrote != 0) return std::nullopt;
    return fresh;
  }
  // One answer. A text's is in kept_ from then on: what `to` points at goes with the answer.
  template <class T> bool ask(const char *method, void *args, const char *type, T *to, int ms = 30000) {
    GError *e = nullptr;
    void *r = g_.call(g_.session, ("org.kde." + name_).c_str(), ("/modules/" + name_).c_str(), "org.kde.KWallet", method, args, nullptr, 0, ms, nullptr, &e);
    if (e) g_.freeError(e);
    if (!r) return false;
    const std::string plain = std::string(type) == "(&s)" ? "(s)" : type;
    const bool ok = g_.is(r, plain.c_str());
    if (ok) g_.get(r, type, to);
    if constexpr (std::is_same_v<T, char *>) kept_ = ok && *to ? *to : "", *to = nullptr;
    g_.unref(r);
    return ok;
  }

  const Gio &g_;
  const std::string app_, name_;
  std::string kept_;
};

bool kde() {
  const std::string now = ":" + env("XDG_CURRENT_DESKTOP") + ":";
  return now.find(":KDE:") != std::string::npos || (now == "::" && !env("KDE_FULL_SESSION").empty());
}

} // namespace

// Ours first, made if there's none. On KDE that's the wallet's; what the Secret Service has is only read there: the native
// window's previews kept theirs in it on KDE too.
Safe::System Safe::here(const std::string &app, const std::filesystem::path &) {
  System s{Kind::Linux, {}, {}, {}, {}};
  s.passwords = [app](bool make) {
    std::vector<std::string> l;
    const Gio &g = Gio::here();
    if (!g.session) return l;
    const auto add = [&l](const Text &p) { if (p && !p->empty()) l.push_back(*p); };
    const bool wallet = kde();
    if (wallet) add(Wallet(g, app).password(make));
    if (!g.secrets) return l;
    Text mine = lookup(g, app);
    if (!mine) return l; // no such service, or the person left it locked: not asked for every name, and nothing new in its place
    if (mine->empty() && make && !wallet) mine = store(g, app);
    add(mine);
    for (const char *other : {"macshare-linux", "twindesk", "TwinDesk", "chromium", "Electron"}) // the names Electron may have used
      if (app != other) add(lookup(g, other));
    return l;
  };
  return s;
}

} // namespace td
#endif
