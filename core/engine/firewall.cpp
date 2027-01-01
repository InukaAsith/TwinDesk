// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "firewall.h"
#include "fetch.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include "program.h"
#ifdef __linux__
#include "kdemoves.h"
#endif
#ifdef _WIN32
#include "windows/text.h"
#endif
#include <algorithm>
#include <cmath>

namespace td {
namespace {

constexpr int kUdp = 47801, kQr = 47802; // the standard one, which stays open beside ours; Share by QR code's page

bool in(const std::vector<std::string> &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
bool says(const std::string &text, const char *what) { return js::lower(text).find(what) != std::string::npos; } // /what/i
bool alike(const std::string &text, const char *what) { return js::lower(text) == what; }
std::string line(const std::string &s) { return s.substr(0, s.find('\n')); }
std::vector<Json> all(const Json &v) { return v.kind() == Json::Array ? v.list() : js::truthy(v) ? std::vector<Json>{v} : std::vector<Json>{}; }

// Every profile: none.
std::optional<std::vector<std::string>> profiles(const Json &v) {
  const std::string s = js::truthy(v) ? js::str(v) : "";
  if (s.empty() || says(s, "any")) return std::nullopt;
  std::vector<std::string> o;
  for (size_t at = 0;;) {
    const size_t e = s.find(',', at);
    o.push_back(s.substr(at, e == s.npos ? e : e - at));
    if (e == s.npos) return o;
    size_t len = 0;
    for (at = e + 1; at < s.size() && js::space(js::letter(s, at, len));) at += len;
  }
}
bool touches(const std::optional<std::vector<std::string>> &set, const std::vector<std::string> &wanted) {
  return !set || std::any_of(wanted.begin(), wanted.end(), [&](const auto &w) { return in(*set, w); });
}
// A network's category (Get-NetConnectionProfile) names the domain profile DomainAuthenticated; a rule's profile (Get-NetFirewallRule) names it
// Domain. Both read as the rule's name.
std::vector<std::string> categories(const std::vector<Json> &nets) {
  std::vector<std::string> o;
  for (const Json &n : nets) {
    const std::string p = n["category"].is("DomainAuthenticated") ? "Domain" : n["category"].s();
    if (!p.empty() && !in(o, p)) o.push_back(p);
  }
  return o;
}

} // namespace

// ---- PowerShell ----

namespace ps {

std::vector<std::string> argv(const Args &args) {
  std::vector<std::string> o;
  for (const auto &[k, v] : args) {
    if (v.yes()) o.push_back("-" + k);
    else if (v.kind() != Json::Null && v.kind() != Json::Bool && !(v.kind() == Json::String && v.s().empty())) o.push_back("-" + k), o.push_back(js::str(v));
  }
  return o;
}

std::string quote(const std::string &a) {
  bool plain = !a.empty();
  for (size_t k = 0; k < a.size() && plain;) {
    const uint32_t u = js::letter(a, k);
    plain = u != '"' && !js::space(u);
  }
  if (plain) return a;
  std::string o = "\"";
  size_t back = 0;
  for (const char c : a) {
    if (c == '\\') { back++; continue; }
    o.append(c == '"' ? back * 2 + 1 : back, '\\'), back = 0;
    o += c;
  }
  return o.append(back * 2, '\\') + '"';
}

std::string refuse(const Portable &p, const std::string &name) {
  if (!p.on) return "";
  if (in({"vdd-install", "vcam-install", "vigem-install", "sshd-setup"}, name)) return "Not in TwinDesk Portable: this installs a part of TwinDesk on the PC. Use the installed TwinDesk for it.";
  return p.admin ? "" : "TwinDesk Portable is running without administrator rights. Run it as administrator for this.";
}

std::vector<std::string> script(const std::string &folder, const std::string &name, const Args &args) {
  std::vector<std::string> o{"-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", folder + (folder.find('/') == folder.npos ? "\\" : "/") + name + ".ps1"};
  for (auto &a : argv(args)) o.push_back(std::move(a));
  return o;
}
std::vector<std::string> elevated(const std::string &folder, const std::string &name, const Args &args) {
  std::string line;
  for (const auto &a : script(folder, name, args)) line += (line.empty() ? "" : " ") + quote(a);
  return script(folder, "elevate", {{"ArgLine", line}});
}

Run real(Loop &loop) {
  return [&loop](const std::vector<std::string> &command, int ms, Done done) {
    const char *const windows = std::getenv("SystemRoot");
    std::vector<std::string> c{std::string(windows ? windows : "C:\\Windows") + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"};
    c.insert(c.end(), command.begin(), command.end());
#ifdef _WIN32
    _putenv_s("PSModulePath", ""); // from a PowerShell 7 terminal, Windows' own would load the wrong modules
#endif
    const bool up = std::any_of(command.begin(), command.end(), [](const auto &a) { return places::base(a, true) == "elevate.ps1"; });
    Program::Options o;
    o.ms = ms, o.most = 4 * 1024 * 1024;
    const auto p = std::make_shared<std::unique_ptr<Program>>();
    *p = std::make_unique<Program>(loop, c, std::move(o), [&loop, p, up, done = std::move(done)](const Program::Result &r) {
      loop.post([p] { p->reset(); });
      if (r.code == 0) return done("", r.out);
      const std::string said = r.err.rfind("Command failed: ", 0) == 0 ? "" : line(js::trim(r.err));
      done(!said.empty() ? said : r.code < 0 ? std::string("Timed out") + (up ? " waiting for the administrator prompt (it may be behind other windows)" : "") : "PowerShell exited with " + std::to_string(r.code), "");
    });
  };
}

bool admin() {
#ifdef _WIN32
  HANDLE t = nullptr;
  TOKEN_ELEVATION e{};
  DWORD n = 0;
  const bool ok = OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &t) && GetTokenInformation(t, TokenElevation, &e, sizeof e, &n) && e.TokenIsElevated;
  if (t) CloseHandle(t);
  return ok;
#else
  return false;
#endif
}

std::string reason(const std::string &m, const std::string &host) {
  const std::string l = js::lower(m);
  const auto any = [&](std::initializer_list<const char *> w) { return std::any_of(w.begin(), w.end(), [&](const char *x) { return l.find(x) != l.npos; }); };
  if (any({"err_name_not_resolved", "enotfound", "eai_again"})) return "couldn’t reach " + host + " (its name doesn’t resolve). Check the internet connection, or a proxy, and try again";
  if (any({"err_connection", "econnre", "etimedout", "err_timed_out", "timeout", "err_proxy", "err_tunnel", "err_ssl", "abort"}))
    return "couldn’t download from " + host + " (" + js::cut(m.compare(0, 5, "net::") ? m : m.substr(5), 80) + "). Check the internet connection, or a proxy, and try again";
  return m;
}

void fetch(Loop &loop, const std::string &url, const std::string &sha256, const std::string &file, std::function<void(const std::string &)> done) {
  std::string host = url.substr(url.find("//") + 2);
  host = host.substr(0, host.find('/'));
  Fetch::Ask a;
  a.url = url, a.ms = 240000, a.file = file;
  const auto f = std::make_shared<std::unique_ptr<Fetch>>();
  *f = std::make_unique<Fetch>(loop, a, nullptr, [&loop, f, host, file, sha256, done = std::move(done)](const Fetch::Answer &r) {
    loop.post([f] { f->reset(); });
    std::string why;
    if (r.status && (r.status < 200 || r.status > 299)) why = "couldn’t download from " + host + " (HTTP " + std::to_string(r.status) + ")";
    else if (!r.ok()) {
      why = reason(r.error, host);
      if (why == r.error) why = "couldn’t download from " + host + " (" + r.error + "). Check the internet connection, or a proxy, and try again";
    } else if (js::lower(r.sha256) != js::lower(sha256)) why = "the download has the wrong checksum";
    if (!why.empty()) places::remove(file);
    done(why);
  });
}

std::string result(const std::string &file, const std::string &missing) {
  if (!places::taken(file)) return missing;
  return js::trim(places::read(file)); // Set-Content -Encoding UTF8 puts a mark before it: a space to JavaScript's trim too
}

} // namespace ps

// ---- Windows ----

// A block rule on a connected profile wins over allows.
Json Firewall::interpret(const Json &p) {
  std::vector<Json> rules, lan;
  for (const Json &r : all(p["rules"])) {
    const std::string protocol = js::truthy(r["protocol"]) ? js::str(r["protocol"]) : "Any";
    if (says(js::str(r["enabled"]), "true") && (alike(protocol, "any") || alike(protocol, "udp"))) rules.push_back(r);
  }
  const std::vector<Json> nets = all(p["networks"]);
  // The LAN is the internet-connected interface(s); else every connected one.
  for (const Json &n : nets) if (says(js::str(n["ipv4"]), "internet")) lan.push_back(n);
  if (lan.empty()) lan = nets;
  std::vector<std::optional<std::vector<std::string>>> allows, blocks;
  for (const Json &r : rules) {
    if (says(js::str(r["action"]), "allow")) allows.push_back(profiles(r["profile"]));
    if (says(js::str(r["action"]), "block")) blocks.push_back(profiles(r["profile"]));
  }
  const auto some = [](const auto &l, const std::vector<std::string> &wanted) { return std::any_of(l.begin(), l.end(), [&](const auto &x) { return touches(x, wanted); }); };
  std::vector<std::string> active = categories(nets);
  if (active.empty()) active = {"Domain", "Private", "Public"};
  const bool blocked = some(blocks, active);
  // Rules a standard account can't read (some managed PCs): the installer added them, so trust it rather than ask for a Fix that account can't do.
  const bool unread = p["readable"].is(false);
  const auto wanted = categories(lan);
  const bool covered = unread || (!allows.empty() && std::all_of(wanted.begin(), wanted.end(), [&](const auto &w) { return some(allows, {w}); }));
  // A Public network only matters when no allow rule covers Public (the installer's rule does).
  Json open = Json::List{};
  for (const Json &n : lan) if (n["category"].is("Public") && !unread && !some(allows, {"Public"})) {
    Json x;
    for (const char *k : {"index", "alias"}) if (n.has(k)) x.set(k, n[k]);
    open.push(x);
  }
  const std::string message = lan.empty() ? "No network connection." : !open.list().empty() ? "The network \"" + js::str(open.at(0)["alias"]) + "\" is Public, so Windows blocks {name}’s broadcasts."
    : blocked ? "A Windows Firewall rule blocks TwinDesk." : !covered ? "TwinDesk isn’t allowed through Windows Firewall on this network." : "OK";
  return Json{{"ok", !lan.empty() && open.list().empty() && !blocked && covered}, {"message", message}, {"publicNets", open}, {"blocked", blocked}, {"covered", covered}, {"admin", !p["admin"].is(false)}, {"unread", unread}};
}

void Firewall::windows(std::function<void(const Json &)> done) {
  h_.ps(ps::script(h_.scripts, "firewall-status", {{"Exe", h_.exe}}), 60000, mine([this, done = std::move(done)](const std::string &why, const std::string &out) {
    Json p, r;
    if (why.empty() && Json::parse(js::trim(out).empty() ? "{}" : js::trim(out), p)) r = interpret(p);
    else r = Json{{"ok", false}, {"message", "Couldn’t check the firewall: " + (why.empty() ? "not understood" : why)}, {"error", true}};
    r.set("checkedAt", clock_.now());
    done(r);
  }));
}

// One elevated PowerShell: Public LAN interfaces become Private, our block rules go, the allow rule is added. The rules cover every profile, so a
// Public network works too (TwinDesk's link is TLS, pinned to the pair, and a new pairing needs Allow on both sides). A standard account's prompt
// asks for an administrator's password.
void Firewall::fixWindows() {
  const auto declined = [this](const std::string &why) { failed(says(why, "cancel") ? "the administrator prompt was declined" : why); };
  const std::string help = "it needs an administrator’s password. Ask someone with one to click Fix, or to reinstall TwinDesk (the installer adds the rule)";
  const std::string no = ps::refuse(h_.portable ? h_.portable() : ps::Portable{}, "firewall-fix");
  if (!no.empty()) return declined(fw_["admin"].is(false) ? help : no);
  std::string nets;
  for (const Json &n : fw_["publicNets"].list()) {
    const Json &x = n["index"];
    const double d = js::number(x);
    if (!n.has("index") || (d == 0 && x.kind() == Json::String && !js::trim(x.s()).empty() && js::trim(x.s()) != "0") || d != std::trunc(d)) continue;
    nets += (nets.empty() ? "" : ",") + Json::number(d);
  }
  h_.ps(ps::elevated(h_.scripts, "firewall-fix", {{"Exe", h_.exe}, {"PublicIndexes", nets}, {"Blocked", js::truthy(fw_["blocked"])}}), 120000, mine([this, declined, help](const std::string &why, const std::string &) {
    if (!why.empty()) return declined(fw_["admin"].is(false) ? help : why);
    windows([this](const Json &r) { found(r); });
  }));
}

// ---- Linux ----

// "FedoraWorkstation (default)\n  interfaces: wlp2s0\n": the lines that don't start with a space, without what newer firewalld adds after the name (#509).
std::vector<std::string> Firewall::zones(const std::string &out) {
  std::vector<std::string> o;
  for (size_t at = 0; at < out.size();) {
    size_t e = std::min(out.find('\n', at), out.size()), len = 0;
    const std::string l = out.substr(at, e - at);
    at = e + 1;
    if (l.empty() || js::space(js::letter(l, 0, len))) continue;
    size_t k = 0;
    while (k < l.size() && !js::space(js::letter(l, k, len))) k += len;
    o.push_back(l.substr(0, k));
  }
  return o;
}

bool Firewall::covers(const std::string &list, int port, const std::string &proto) {
  const std::string l = js::flat(list) + " ";
  for (size_t at = 0, e; (e = l.find(' ', at)) != l.npos; at = e + 1) { // from[-to]/proto
    const std::string p = l.substr(at, e - at);
    size_t k = 0;
    const auto number = [&] {
      double d = -1;
      for (; k < p.size() && p[k] >= '0' && p[k] <= '9'; k++) d = std::max(d, 0.0) * 10 + (p[k] - '0');
      return d;
    };
    const double from = number();
    double to = from;
    if (from < 0) continue;
    if (k < p.size() && p[k] == '-' && (k++, to = number()) < 0) continue;
    if (k < p.size() && p[k] == '/' && p.substr(k + 1) == proto && port >= from && port <= (to ? to : from)) return true;
  }
  return false;
}

// The zones firewalld uses now (each network interface's, else the default one).
void Firewall::active(Zones done) {
  h_.run({"firewall-cmd", "--get-active-zones"}, 8000, mine([this, done = std::move(done)](const Ran &r) {
    const auto l = r.code == 0 ? zones(r.out) : std::vector<std::string>{};
    if (!l.empty()) return done(l);
    h_.run({"firewall-cmd", "--get-default-zone"}, 8000, mine([done](const Ran &r) { done(r.code == 0 && !r.out.empty() ? std::vector<std::string>{r.out} : std::vector<std::string>{}); }));
  }));
}

// Both ports open in every active zone, as a port or inside a range (Fedora Workstation's zone opens 1025-65535, which --query-port doesn't count) (#267).
void Firewall::open(std::function<void(bool)> done) {
  active([this, done = std::move(done)](const std::vector<std::string> &l) {
    if (!l.empty()) return zone(l, done);
    h_.run({"firewall-cmd", "--query-port=" + std::to_string(h_.tcp) + "/tcp"}, 8000, mine([this, done](const Ran &a) {
      h_.run({"firewall-cmd", "--query-port=" + std::to_string(h_.udp) + "/udp"}, 8000, mine([done, yes = a.out == "yes"](const Ran &b) { done(yes && b.out == "yes"); }));
    }));
  });
}
void Firewall::zone(std::vector<std::string> left, std::function<void(bool)> done) {
  if (left.empty()) return done(true);
  const std::string z = left.front();
  left.erase(left.begin());
  h_.run({"firewall-cmd", "--zone=" + z, "--list-ports"}, 8000, mine([this, left = std::move(left), done = std::move(done)](const Ran &r) {
    if (r.code != 0 || !covers(r.out, h_.tcp, "tcp") || !covers(r.out, h_.udp, "udp")) return done(false);
    zone(left, done);
  }));
}

void Firewall::linux_(bool fixed, std::function<void(const Json &)> done) {
  h_.run({"systemctl", "is-active", "ufw"}, 8000, mine([this, fixed, done = std::move(done)](const Ran &r) {
    if (r.out == "active") return done(Json{{"ok", fixed}, {"tool", "ufw"}, {"message", fixed ? "ufw lets TwinDesk in" : "ufw is on and may block TwinDesk."}});
    h_.run({"firewall-cmd", "--state"}, 8000, mine([this, done](const Ran &r) {
      if (r.out != "running") return done(Json{{"ok", true}, {"tool", ""}, {"message", "No firewall is on"}});
      open([done](bool ok) { done(Json{{"ok", ok}, {"tool", "firewalld"}, {"message", ok ? "firewalld lets TwinDesk in" : "firewalld blocks TwinDesk."}}); });
    }));
  }));
}

void Firewall::asRoot(const std::string &script) {
  h_.run({"pkexec", "sh", "-c", script}, 120000, mine([this](const Ran &r) {
    if (r.code != 0) return failed(r.code == 126 ? "the password prompt was closed" : r.err.empty() ? "pkexec failed" : r.err);
    if (fw_["tool"].is("ufw")) h_.keep(Json{{"fixed", true}, {"ports", std::to_string(h_.tcp) + "/" + std::to_string(h_.udp)}});
    linux_(true, [this](const Json &r) { found(r); });
  }));
}

// Also mDNS (5353/udp): adb finds a phone's wireless debugging with it.
void Firewall::fixLinux() {
  const std::string tcp = std::to_string(h_.tcp), udp = std::to_string(h_.udp), qr = std::to_string(kQr), std_ = h_.udp == kUdp ? "" : std::to_string(kUdp);
  if (h_.nixos) return failed("On NixOS, add networking.firewall.allowedTCPPorts = [ " + tcp + " 47802 ]; and networking.firewall.allowedUDPPorts = [ " + udp + " 5353 ]; in configuration.nix (or enable services.twindesk.enable).");
  if (!fw_["tool"].is("firewalld"))
    return asRoot("ufw allow " + tcp + "/tcp && ufw allow " + udp + "/udp" + (std_.empty() ? "" : " && ufw allow " + std_ + "/udp") + " && ufw allow 5353/udp && ufw allow " + qr + "/tcp");
  // Each active zone (an interface in a zone other than the default one is let in too); one permanent change per command, as some firewalld versions
  // refuse ports and a service together.
  active([this, tcp, udp, qr, std_](const std::vector<std::string> &l) {
    std::vector<std::string> flags;
    for (const auto &z : l) if (!z.empty() && std::all_of(z.begin(), z.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '.' || c == '-'; })) flags.push_back(" --zone=" + z);
    if (flags.empty()) flags = {""};
    std::string s;
    for (const auto &z : flags) s += "firewall-cmd --permanent" + z + " --add-port=" + tcp + "/tcp --add-port=" + udp + "/udp" + (std_.empty() ? "" : " --add-port=" + std_ + "/udp") + " --add-port=" + qr + "/tcp && firewall-cmd --permanent" + z + " --add-service=mdns && ";
    asRoot(s + "firewall-cmd --reload");
  });
}

// ---- both ----

void Firewall::found(Json r) { r.set("checking", false), fw_ = std::move(r), h_.change(); }
void Firewall::failed(const std::string &why) { fw_.set("checking", false), fw_.set("message", "Not fixed: " + why), h_.change(); }

void Firewall::check() {
  fw_.set("checking", true), h_.change();
  const auto then = [this](const Json &r) { found(r); };
  if (h_.ps) return windows(then);
  const Json f = h_.kept(); // ufw was fixed, and for the ports in use now
  linux_(js::truthy(f["fixed"]) && (js::truthy(f["ports"]) ? f["ports"].s() : "47800/47801") == std::to_string(h_.tcp) + "/" + std::to_string(h_.udp), then);
}
void Firewall::fix() {
  fw_.set("checking", true), h_.change();
  h_.ps ? fixWindows() : fixLinux();
}

Firewall::Run runner(Loop &loop) {
  return [&loop](const std::vector<std::string> &command, int ms, std::function<void(const Firewall::Ran &)> done) {
    Program::Options o;
    o.ms = ms;
    const auto p = std::make_shared<std::unique_ptr<Program>>();
#ifdef __linux__
    const auto c = apps::kde::mayAsk(command);
#else
    const auto &c = command;
#endif
    *p = std::make_unique<Program>(loop, c, o, [&loop, p, done = std::move(done)](const Program::Result &r) {
      loop.post([p] { p->reset(); });
      const bool own = r.code < 0 || r.err.rfind("Command failed: ", 0) == 0; // the Program's words, not its
      done({r.code, js::trim(r.out), own ? "" : js::trim(r.err)});
    });
  };
}

} // namespace td
