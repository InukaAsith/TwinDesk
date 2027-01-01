// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "filemenu.h"
#include "jstext.h"
#include "places.h"
#include "uri.h"
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <set>
#ifndef _WIN32
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::filemenu {
namespace fs = std::filesystem;
namespace {
constexpr const char *kSend = "--send-files", *kTo = "--send-to=", *kTd = "--td", *kQr = "qr";
constexpr const char *kShare = "--td share", *kShareLabel = "Share folder (TwinDesk)", *kQrLabel = "Share by QR code (TwinDesk)";

bool starts(const std::string &s, const std::string &with) { return s.compare(0, with.size(), with) == 0; }
bool ends(const std::string &s, const std::string &with) { return s.size() >= with.size() && s.compare(s.size() - with.size(), with.size(), with) == 0; }
std::string resolved(const std::string &p) { // path.resolve
  std::string o = fs::u8path(p).lexically_normal().u8string();
  while (o.size() > 1 && (o.back() == '/' || o.back() == '\\') && !(places::kWindows && o.size() == 3)) o.pop_back();
  return places::kWindows ? places::lower(o) : o;
}
bool exists(const std::string &p) {
  std::error_code e;
  return fs::exists(fs::u8path(p), e);
}
std::string swap(std::string s, const std::string &what, const std::string &with) {
  for (size_t at = 0; (at = s.find(what, at)) != s.npos; at += with.size()) s.replace(at, what.size(), with);
  return s;
}
std::string id(const std::string &s, size_t most = std::string::npos) {
  std::string o;
  for (const char c : s) if (isalnum(uint8_t(c)) || c == '.' || c == '_' || c == '-') o += c;
  return o.substr(0, most);
}
// A name as a file's: what a file's can't have is "_".
std::string label(const std::string &s, const char *not_) {
  std::string o;
  for (const char c : s) o += uint8_t(c) < 32 || strchr(not_, c) ? '_' : c;
  return o;
}
// Two computers can share a name (small and big letters are one, for a disk may not tell them apart): a name that's taken gets a number.
void apart(Peers &l) {
  std::set<std::string> taken;
  for (Peer &p : l) {
    std::string name = p.name;
    for (int n = 2; taken.count(js::lower(name)); n++) name = p.name + " (" + std::to_string(n) + ")";
    p.name = name, taken.insert(js::lower(name));
  }
}
std::string joined(const Peers &l) {
  std::string o;
  for (const Peer &p : l) o += (o.empty() ? "" : "|") + p.id + "=" + p.name;
  return o;
}
} // namespace

// ---- a command line ----

Sent sent(const Command &argv, const Command &self) {
  Sent o;
  const auto at = std::find(argv.begin(), argv.end(), kSend);
  if (at == argv.end()) return o;
  o.ours = true;
  std::set<std::string> skip;
  for (const auto &s : self) if (places::absolute(s)) skip.insert(resolved(s));
  for (auto k = at + 1; k != argv.end() && o.paths.size() < 1000; k++)
    if (!starts(*k, "--") && places::absolute(*k) && !skip.count(resolved(*k)) && exists(*k)) o.paths.push_back(*k);
  o.to = value(argv, "send-to");
  return o;
}
std::string value(const Command &argv, const std::string &name) {
  for (const auto &a : argv) if (starts(a, "--" + name + "=")) return a.substr(name.size() + 3);
  return "";
}
std::optional<Td> td(const Command &argv) {
  const auto at = std::find(argv.begin(), argv.end(), kTd);
  if (at == argv.end()) return std::nullopt;
  // What a second copy was started with can have its switches first: <what> <folder> is somewhere after it.
  const auto what = std::find_if(at + 1, argv.end(), [](const std::string &a) { return a == "share" || (places::kWindows && (a == "import" || a == "capture")); });
  if (what == argv.end()) return places::kWindows ? std::optional<Td>(Td{}) : std::nullopt;
  Td o{*what, what + 1 == argv.end() ? "" : *(what + 1)};
  if (!o.folder.empty() && o.folder.back() == '"') o.folder.pop_back();
  if (!places::absolute(o.folder)) o.folder.clear();
  else if (o.what == "share") {
    if (js::length(o.folder) > 1000 || !places::isFolder(o.folder)) o.folder.clear();
    else {
      o.folder = fs::u8path(o.folder).lexically_normal().u8string();
      while (o.folder.size() > 1 && (o.folder.back() == '/' || o.folder.back() == '\\') && !(places::kWindows && o.folder.size() == 3)) o.folder.pop_back();
    }
  }
  return o;
}

Json phoneLink(const Command &argv) {
  for (const auto &a : argv) {
    if (starts(a, "-")) continue;
    const std::string s = js::trim(a);
    const size_t colon = s.find(':');
    if (colon == s.npos || js::length(s) > 4000) continue;
    const std::string scheme = places::lower(s.substr(0, colon));
    const bool sms = scheme == "sms" || scheme == "smsto" || scheme == "mms" || scheme == "mmsto";
    if (!sms && scheme != "tel" && scheme != "callto") continue;
    std::string rest = s.substr(colon + 1);
    if (starts(rest, "//")) rest.erase(0, 2);
    const size_t q = std::min(rest.find_first_of("?&#"), rest.size());
    std::string raw = rest.substr(0, q);
    if (const std::string plain = uri::decode(raw); !plain.empty()) raw = plain;
    raw = raw.substr(0, raw.find_first_of(",;"));
    std::string number, body;
    for (const char c : raw) if (isdigit(uint8_t(c)) || (c && strchr("+*#()-. ", c))) number += c;
    number = js::trim(js::trim(number).substr(0, 40)).empty() ? "" : js::trim(number).substr(0, 40);
    if (sms && q < rest.size() && rest[q] != '#') {
      const std::string query = rest.substr(q + 1, rest.find('#', q) == rest.npos ? rest.npos : rest.find('#', q) - q - 1);
      for (size_t at = 0; at <= query.size();) {
        const size_t e = std::min(query.find('&', at), query.size());
        const std::string one = query.substr(at, e - at);
        const size_t eq = std::min(one.find('='), one.size());
        if (places::lower(one.substr(0, eq)) == "body") {
          const std::string v = eq < one.size() ? one.substr(eq + 1) : "", plain = uri::decode(swap(v, "+", " "));
          body = plain.empty() ? v : plain;
        }
        at = e + 1;
      }
    }
    if (number.empty() && body.empty()) continue;
    std::string text;
    for (const char c : body) if (uint8_t(c) >= 32 || c == '\t' || c == '\n') text += c;
    return Json{{"kind", sms ? "sms" : "tel"}, {"number", number}, {"body", js::cut(text, 2000)}};
  }
  return Json();
}

// ---- settings.app.menu ----

static const char *const kItems[] = {"send", "qr", "import", "capture", "share", "sendto"};
Json clean(const Json &m) {
  Json o{{"on", !m["on"].is(false)}};
  for (const char *k : kItems) o.set(k, !m[k].is(false));
  return o;
}
std::vector<std::string> names(const Json &m) {
  std::vector<std::string> o;
  if (!m["on"].is(false)) for (const char *k : kItems) if (!m[k].is(false)) o.push_back(k);
  return o;
}

// ---- Linux: Nautilus' and Caja's scripts, Nemo's actions, Dolphin's service menus, Thunar's custom actions ----

namespace {
std::string quoted(const std::string &s) { return "'" + swap(s, "'", "'\\''") + "'"; } // for sh
std::string desk(const std::string &path) { // a desktop entry's Exec; a % in it is %%, or it would be a field code (PR 992)
  const std::string s = swap(path, "%", "%%");
  if (s.find_first_of(" \t\n\v\f\r\"'\\$`") == s.npos) return s;
  std::string o = "\"";
  for (const char c : s) o += strchr("\"\\$`", c) ? std::string("\\") + c : std::string(1, c);
  return o + "\"";
}
std::string xml(const std::string &s) { return swap(swap(swap(swap(s, "&", "&amp;"), "<", "&lt;"), ">", "&gt;"), "\"", "&quot;"); }
std::string all(const Command &c, std::string (*as)(const std::string &)) {
  std::string o;
  for (const auto &x : c) o += (o.empty() ? "" : " ") + as(x);
  return o;
}
[[maybe_unused]] void write(const std::string &file, const std::string &text, unsigned mode) {
  if (places::read(file) != text) {
    places::folder(places::dir(file));
    std::ofstream f(fs::u8path(file), std::ios::binary | std::ios::trunc);
    f << text;
    f.close();
    if (!f) throw std::runtime_error("couldn't write " + file);
  }
#ifndef _WIN32
  chmod(file.c_str(), mode);
#else
  (void)mode;
#endif
}
// Our scripts in a Scripts folder: the ones that run TwinDesk with that.
void clear(const std::string &dir, const std::function<bool(const std::string &)> &match, const char *with) {
  for (const auto &f : places::names(dir)) {
    const std::string p = places::join(dir, f);
    if (match(f) && places::read(p).find(with) != std::string::npos) places::remove(p);
  }
}
const std::string kNone = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<actions>\n</actions>\n";
// Ours out of Thunar's uca.xml, known by their unique-id; numbered: and those with -1, -2, … after it.
std::string without(std::string text, const std::string &unique, bool numbered) {
  for (size_t at = 0; (at = text.find("<action>", at)) != text.npos;) {
    const size_t end = text.find("</action>", at);
    if (end == text.npos) break;
    const std::string one = text.substr(at, end - at);
    bool mine = false;
    for (size_t k = 0; !mine && (k = one.find("<unique-id>" + unique, k)) != one.npos; k++) {
      size_t e = k + 11 + unique.size();
      if (numbered && one[e] == '-' && isdigit(uint8_t(one[e + 1]))) for (e++; isdigit(uint8_t(one[e])); e++) {}
      mine = one.compare(e, 12, "</unique-id>") == 0;
    }
    if (!mine) { at = end; continue; }
    size_t from = at;
    while (from && strchr(" \t\r\n\v\f", text[from - 1]) && text[from - 1]) from--;
    text.erase(from, end + 9 - from), at = from;
  }
  return text;
}
std::string with(std::string text, const std::string &actions) {
  if (text.find("</actions>") == text.npos) text = kNone;
  return text.replace(text.find("</actions>"), 10, actions + "\n</actions>");
}
} // namespace

Linux::Places Linux::places() {
  const auto env = [](const char *n) { const char *v = getenv(n); return std::string(v ? v : ""); };
  const std::string home = env("HOME"), data = env("XDG_DATA_HOME"), config = env("XDG_CONFIG_HOME"), path = env("PATH");
  return {data.empty() ? home + "/.local/share" : data, config.empty() ? home + "/.config" : config, path.empty() ? "/usr/bin:/bin" : path};
}

bool Linux::installed(const std::string &program) const {
#ifndef _WIN32
  for (size_t at = 0; at <= at_.path.size();) {
    const size_t e = std::min(at_.path.find(':', at), at_.path.size());
    if (access((at_.path.substr(at, e - at) + "/" + program).c_str(), X_OK) == 0) return true;
    at = e + 1;
  }
#else
  (void)program;
#endif
  return false;
}

bool Linux::want(const Peers &peers) {
  Peers l;
  for (const Peer &p : peers) {
    std::string name = label(p.name, "/\\");
    name.erase(0, std::min(name.find_first_not_of('.'), name.size()));
    if (name = js::cut(name, 80); !name.empty()) l.push_back({id(p.id), name});
  }
  apart(l);
  const std::string key = joined(l);
  if (any_ && key == key_) return false;
  any_ = true, key_ = key;
  const std::lock_guard<std::mutex> g(lock_);
  wanted_ = std::move(l);
  return true;
}

std::string Linux::work() {
  const std::lock_guard<std::mutex> one(busy_); // the newest is what's left there in the end
  std::optional<Peers> l;
  {
    const std::lock_guard<std::mutex> g(lock_);
    l = std::exchange(wanted_, std::nullopt);
  }
  if (!l) return "";
  std::string why;
  if (!std::exchange(shared_, true)) try { share(); } catch (const std::exception &e) { why = std::string("share: ") + e.what(); }
  std::vector<Entry> entries;
  for (const Peer &p : *l) entries.push_back({p.id, p.name, "Send to " + p.name + " (TwinDesk)", all(launcher_, desk) + " " + kSend + (p.id.empty() ? "" : std::string(" ") + kTo + p.id) + " %F", entries.size()});
  // And Share by QR code, paired or not: for a device without TwinDesk.
  entries.push_back({kQr, "a device without TwinDesk", kQrLabel, all(launcher_, desk) + " " + kSend + " " + kTo + kQr + " %F", entries.size()});
  try { send(entries); } catch (const std::exception &e) { why = e.what(); }
  return why;
}

// Nautilus and Caja give the selection in an environment variable (whole paths, one a line), else names in the folder.
std::string Linux::script(const Entry &e) const {
  return "#!/bin/sh\n# TwinDesk: send the selected files to " + swap(e.name, "\n", " ") + " (made by TwinDesk, " + kSend + R"sh()
set -f
IFS='
'
sel="${NAUTILUS_SCRIPT_SELECTED_FILE_PATHS:-$CAJA_SCRIPT_SELECTED_FILE_PATHS}"
[ -n "$sel" ] && set -- $sel
for f; do case "$f" in /*) ;; *) f="$PWD/$f" ;; esac; set -- "$@" "$f"; shift; done
exec )sh" + all(launcher_, quoted) + " " + kSend + (e.id.empty() ? "" : " " + quoted(kTo + e.id)) + " \"$@\"\n";
}

void Linux::send(const std::vector<Entry> &l) const {
  // Scripts menus: the file name is the label.
  for (const auto &[dir, program] : {std::pair{at_.data + "/nautilus/scripts", "nautilus"}, std::pair{at_.config + "/caja/scripts", "caja"}}) {
    std::set<std::string> now;
    if (installed(program)) for (const Entry &e : l) now.insert(e.label);
    clear(dir, [&](const std::string &f) { return ends(f, " (TwinDesk)") && !now.count(f); }, kSend);
    if (!now.empty()) for (const Entry &e : l) write(dir + "/" + e.label, script(e), 0755);
  }
  const std::string nemo = at_.data + "/nemo/actions";
  const auto action = [](size_t n) { return n ? "twindesk-send-" + std::to_string(n) + ".nemo_action" : std::string("twindesk-send.nemo_action"); };
  clear(nemo, [](const std::string &f) {
    if (!starts(f, "twindesk-send") || !ends(f, ".nemo_action")) return false;
    const std::string n = f.substr(13, f.size() - 25);
    return n.empty() || (n.size() > 1 && n[0] == '-' && n.find_first_not_of("0123456789", 1) == n.npos);
  }, kSend);
  if (installed("nemo")) for (const Entry &e : l)
    write(nemo + "/" + action(e.n), "[Nemo Action]\nName=" + e.label + "\nComment=Send the selected files with TwinDesk (" + kSend + ")\nExec=" + e.exec + "\nIcon-Name=document-send\nSelection=notnone\nExtensions=any;\n", 0644);
  // Dolphin: KDE Frameworks 6 and 5 look in different folders; a service menu has to be executable.
  std::string service = "[Desktop Entry]\nType=Service\nMimeType=all/all;\nActions=", more;
  for (const Entry &e : l) {
    const std::string n = "twindeskSend" + std::to_string(e.n);
    service += (e.n ? ";" : "") + n;
    more += "\n[Desktop Action " + n + "]\nName=" + e.label + "\nIcon=document-send\nExec=" + e.exec + "\n";
  }
  service += ";\nX-KDE-Priority=TopLevel\n" + more;
  for (const char *dir : {"/kio/servicemenus", "/kservices5/ServiceMenus"}) {
    const std::string f = at_.data + dir + "/twindesk-send.desktop";
    if (installed("dolphin")) write(f, service, 0755);
    else places::remove(f);
  }
  thunar(installed("thunar") ? l : std::vector<Entry>());
}

void Linux::thunar(const std::vector<Entry> &l) const {
  const std::string file = at_.config + "/Thunar/uca.xml";
  if (!places::taken(file) && l.empty()) return;
  std::string text = without(places::read(file), "twindesk-send-files", true), actions;
  for (const Entry &e : l)
    actions += "\n<action>\n\t<icon>document-send</icon>\n\t<name>" + xml(e.label) + "</name>\n\t<unique-id>twindesk-send-files" + (e.n ? "-" + std::to_string(e.n) : "") + "</unique-id>\n\t<command>" + xml(e.exec)
      + "</command>\n\t<description>Send the selected files with TwinDesk</description>\n\t<patterns>*</patterns>\n\t<directories/>\n\t<audio-files/>\n\t<image-files/>\n\t<other-files/>\n\t<text-files/>\n\t<video-files/>\n</action>";
  write(file, l.empty() ? text : with(text, actions), 0644);
}

// Share folder, on folders, in each file manager that's installed; gone from those that aren't.
void Linux::share() const {
  const std::string exec = all(launcher_, desk) + " " + kShare + " %f";
  const auto gone = [](const std::string &f) { if (places::read(f).find(kShare) != std::string::npos) places::remove(f); };
  for (const auto &[dir, program] : {std::pair{at_.data + "/nautilus/scripts", "nautilus"}, std::pair{at_.config + "/caja/scripts", "caja"}}) {
    gone(dir + "/Share with phone (TwinDesk)"); // its name before shared folders
    const std::string f = dir + "/" + kShareLabel;
    if (!installed(program)) gone(f);
    else write(f, std::string("#!/bin/sh\n# TwinDesk: share the selected folder with the phone (made by TwinDesk, ") + kShare + R"sh()
sel="${NAUTILUS_SCRIPT_SELECTED_FILE_PATHS:-$CAJA_SCRIPT_SELECTED_FILE_PATHS}"
f="${sel%%
*}"
[ -n "$f" ] || f="$1"
[ -n "$f" ] || f="$PWD"
case "$f" in /*) ;; *) f="$PWD/$f" ;; esac
[ -d "$f" ] || exit 0
exec )sh" + all(launcher_, quoted) + " " + kShare + " \"$f\"\n", 0755);
  }
  const std::string nemo = at_.data + "/nemo/actions/twindesk-share.nemo_action";
  if (installed("nemo")) write(nemo, std::string("[Nemo Action]\nName=") + kShareLabel + "\nComment=Share this folder with your devices (" + kShare + ")\nExec=" + exec + "\nIcon-Name=folder-remote\nSelection=s\nExtensions=dir;\n", 0644);
  else places::remove(nemo);
  for (const char *dir : {"/kio/servicemenus", "/kservices5/ServiceMenus"}) {
    const std::string f = at_.data + dir + "/twindesk-share.desktop";
    if (installed("dolphin")) write(f, std::string("[Desktop Entry]\nType=Service\nMimeType=inode/directory;\nActions=twindeskShare;\nX-KDE-Priority=TopLevel\n\n[Desktop Action twindeskShare]\nName=") + kShareLabel + "\nIcon=folder-remote\nExec=" + exec + "\n", 0755);
    else places::remove(f);
  }
  const std::string file = at_.config + "/Thunar/uca.xml";
  const bool thunar = installed("thunar");
  if (!places::taken(file) && !thunar) return;
  std::string text = without(places::read(file), "twindesk-share-folder", false);
  if (thunar) text = with(text, "\n<action>\n\t<icon>folder-remote</icon>\n\t<name>" + xml(kShareLabel) + "</name>\n\t<unique-id>twindesk-share-folder</unique-id>\n\t<command>" + xml(exec)
      + "</command>\n\t<description>Share this folder with your devices</description>\n\t<patterns>*</patterns>\n\t<directories/>\n</action>");
  write(file, text, 0644);
}

// ---- Windows ----

namespace {
constexpr const char *kKey = "HKCU\\Software\\TwinDesk\\ShellMenu", *kSuffix = " (TwinDesk).lnk", *kOldSuffix = " (MacShare).lnk";
bool has(const std::vector<std::string> &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
std::string utf16le(const std::string &s) {
  std::string o = "\xff\xfe";
  for (size_t k = 0; k < s.size();) {
    const uint32_t u = js::letter(s, k);
    const auto put = [&](uint32_t c) { o += char(c & 255), o += char(c >> 8); };
    if (u < 0x10000) put(u);
    else put(0xd800 + ((u - 0x10000) >> 10)), put(0xdc00 + (u & 0x3ff));
  }
  return o;
}
} // namespace

// Explorer's TwinDesk (Show more options on Windows 11) as a .reg file. Each menu is written whole: the old one goes first, so an entry
// switched off isn't left there.
std::string Windows::classic() const {
  const auto on = classic_.value_or(false) ? names(h_.items()) : std::vector<std::string>();
  const auto esc = [](const std::string &s) { return swap(swap(s, "\\", "\\\\"), "\"", "\\\""); };
  std::string pre;
  for (const auto &a : h_.args) pre += "\"" + a + "\" ";
  const std::string icon = "\"" + esc(h_.icon) + ",0\"";
  const auto key = [](const std::string &root, const std::string &sub = "") { return "HKEY_CURRENT_USER\\Software\\Classes\\" + root + "\\shell\\TwinDesk" + sub + "]"; };
  struct Item { const char *id, *item, *label; std::string args; const char *icon; };
  const Item send{"1send", "send", "Send to phone", "--send-files \"%1\"", "shell32.dll,-16761"};
  const auto folder = [](const std::string &v) {
    return std::vector<Item>{{"2import", "import", "Import from phone", std::string(kTd) + " import \"" + v + "\"", "shell32.dll,-16752"},
      {"3capture", "capture", "Capture from phone", std::string(kTd) + " capture \"" + v + "\"", "imageres.dll,-5359"},
      {"4share", "share", "Share folder", std::string(kTd) + " share \"" + v + "\"", "imageres.dll,-1023"}};
  };
  std::string o = "Windows Registry Editor Version 5.00\r\n";
  const auto line = [&](const std::string &s) { o += "\r\n" + s; };
  const auto menu = [&](const std::string &root, const std::vector<Item> &l) {
    line("[-" + key(root)), line("");
    if (std::any_of(l.begin(), l.end(), [&](const Item &i) { return has(on, i.item); }))
      line("[" + key(root)), line("\"MUIVerb\"=\"TwinDesk\""), line("\"Icon\"=" + icon), line("\"SubCommands\"=\"\""), line("");
    for (const Item &i : l) if (has(on, i.item)) {
      line("[" + key(root, std::string("\\shell\\") + i.id)), line(std::string("\"MUIVerb\"=\"") + i.label + "\""), line("\"Icon\"=\"" + esc(i.icon) + "\""), line("");
      line("[" + key(root, std::string("\\shell\\") + i.id + "\\command")), line("@=\"" + esc("\"" + h_.exe + "\" " + pre + i.args) + "\""), line("");
    }
  };
  std::vector<Item> dir = folder("%1");
  dir.insert(dir.begin(), send);
  menu("*", {send}), menu("Directory", dir), menu("Directory\\Background", folder("%V"));
  return o;
}

void Windows::install(bool on) {
  if (h_.preview) return;
  classic_ = on, queued_ = true;
  if (writing_) return; // a switch right after another: once this one is in
  queued_ = false;
  const std::string file = places::join(h_.temp, "twindesk-explorer-" + randomHex(6) + "-" + std::to_string(++files_) + ".reg");
  std::ofstream f(fs::u8path(file), std::ios::binary | std::ios::trunc);
  f << utf16le(classic());
  f.close();
  if (!f) return;
  writing_ = true;
  h_.run({"import", file}, [this, file, live = std::weak_ptr<bool>(alive_)](bool ok, const std::string &why) {
    places::remove(file);
    if (live.expired()) return;
    writing_ = false;
    if (!ok) h_.log("Explorer's menu: " + why);
    if (queued_) install(*classic_);
  });
}

void Windows::apply() {
  own();
  if (classic_.value_or(false)) install(true);
  if (sendTo_) links(*sendTo_);
}

// The first-level menu of Windows 11 (windows-helper/shellmenu): its DLL reads what to show from the registry.
void Windows::start() {
  if (h_.msix.empty()) return install(true);
  labels();
  std::string command = "\"" + h_.exe + "\"";
  for (const auto &a : h_.args) command += " \"" + a + "\"";
  put("Command", "REG_SZ", command), put("Icon", "REG_SZ", h_.icon + ",0");
  Json mark;
  Json::parse(places::read(h_.mark), mark);
  h_.classicMenu([this, mark, live = std::weak_ptr<bool>(alive_)](bool classic) {
    if (live.expired()) return;
    if (!classic) return registers(mark);
    install(true); // Windows' old whole menu is back: it would list both
    if (mark["classic"].yes()) return; // taken away already
    h_.log("Windows' old full menu is on: only the classic TwinDesk entry");
    h_.package(Json{{"Remove", true}}, [this, live](const Json &r) { // noted only once it's gone: else the next start tries again
      if (live.expired()) return;
      if (r["ok"].yes()) note(Json{{"classic", true}});
      else h_.log("Explorer's menu: " + (r["error"].s().empty() ? "not removed" : r["error"].s()));
    });
  });
}
void Windows::registers(const Json &mark) {
  const bool moved = mark["root"].s() != h_.root || mark["arch"].s() != h_.arch;
  h_.package(Json{{"Force", moved}}, [this, live = std::weak_ptr<bool>(alive_)](const Json &r) {
    if (live.expired()) return;
    if (r["ok"].yes()) note(Json{{"version", "1.0.0.0"}, {"root", h_.root}, {"arch", h_.arch}});
    else h_.log("Explorer's menu: " + (r["error"].s().empty() ? "not added" : r["error"].s()));
    install(!r["ok"].yes()); // one entry: this one, or the classic one when it couldn't be added
  });
}
void Windows::note(const Json &m) const { places::write(h_.mark, m.text()); }

void Windows::labels() {
  if (h_.msix.empty()) return;
  put("Title", "REG_SZ", "TwinDesk");
  put("SendLabel", "REG_SZ", h_.t("Send to {name}", Json{{"name", "{name}"}}));
  put("ShareLabel", "REG_SZ", h_.t("Share folder", Json()));
  put("ImportLabel", "REG_SZ", h_.t("Import from phone", Json()));
  put("CaptureLabel", "REG_SZ", h_.t("Capture from phone", Json()));
  own();
}
void Windows::own() {
  if (h_.msix.empty()) return;
  const auto l = names(h_.items());
  std::string items;
  for (const char *k : {"import", "capture", "share"}) if (has(l, k)) items += (items.empty() ? "" : " ") + std::string(k);
  put("Items", "REG_SZ", items);
  if (!peers_) return;
  std::string all;
  size_t n = 0;
  if (has(l, "send")) for (const Peer &p : *peers_) {
    std::string name;
    for (const char c : p.name) name += uint8_t(c) < 32 || c == '\\' ? ' ' : c;
    if (name = js::cut(js::trim(name), 80); !name.empty() && n++ < 10) all += (all.empty() ? "" : "\\0") + id(p.id, 64) + "\t" + name;
  }
  // And Share by QR code, paired or not.
  if (has(l, "qr")) all += (all.empty() ? "" : "\\0") + std::string("qr\t") + h_.t("Share by QR code", Json());
  all.empty() ? drop("Devices") : put("Devices", "REG_MULTI_SZ", all);
}
// What's written is noted only while reg.exe takes it: one that failed is written again with the next push.
void Windows::put(const std::string &name, const char *type, const std::string &data) {
  if (const auto x = written_.find(name); x != written_.end() && x->second == data) return;
  written_[name] = data;
  h_.run({"add", kKey, "/v", name, "/t", type, "/d", data, "/f"}, [this, name, data, live = std::weak_ptr<bool>(alive_)](bool ok, const std::string &why) {
    if (ok || live.expired()) return;
    if (const auto x = written_.find(name); x != written_.end() && x->second == data) written_.erase(x);
    h_.log("Explorer's menu, " + name + ": " + why);
  });
}
void Windows::drop(const std::string &name) {
  if (const auto x = written_.find(name); x != written_.end() && !x->second) return;
  written_[name] = std::nullopt;
  h_.run({"delete", kKey, "/v", name, "/f"}, [this, name, live = std::weak_ptr<bool>(alive_)](bool ok, const std::string &) {
    if (ok || live.expired()) return;
    if (const auto x = written_.find(name); x != written_.end() && !x->second) written_.erase(x);
  });
}

void Windows::devices(const Peers &computers, const Peers &all) {
  peers_ = all, sendTo_ = computers;
  own();
  links(computers);
}

// Windows' own Send to: one shortcut per paired computer.
void Windows::links(const Peers &in) {
  if (h_.preview) return;
  Peers l;
  if (has(names(h_.items()), "sendto")) {
    for (const Peer &p : in) {
      std::string name = label(p.name, "<>:\"/\\|?*");
      name.erase(name.find_last_not_of(". ") + 1);
      if (name = js::cut(name, 80); !name.empty()) l.push_back({id(p.id), name});
    }
    l.push_back({kQr, "Share by QR code"});
    apart(l);
  }
  const std::string key = joined(l);
  if (linking_) return void(waits_ = true);
  if (linked_ && key == key_) return;
  linking_ = true, waits_ = false;
  std::set<std::string> names;
  for (const Peer &p : l) names.insert(p.name + kSuffix);
  std::vector<std::string> old;
  for (const auto &f : places::names(h_.sendTo)) if (ends(f, kOldSuffix) || (ends(f, kSuffix) && !names.count(f))) old.push_back(places::join(h_.sendTo, f));
  const auto live = std::weak_ptr<bool>(alive_);
  const auto done = [this, live, key](bool ok) {
    if (live.expired()) return;
    linking_ = false;
    if (ok) key_ = key, linked_ = true; // one that failed is tried again with the next push
    if (waits_ && sendTo_) links(*sendTo_);
  };
  // One after the other: the old ones that are ours, then ours now.
  const auto make = std::make_shared<std::function<void(size_t)>>();
  *make = [this, live, l, done, w = std::weak_ptr<std::function<void(size_t)>>(make)](size_t k) {
    if (live.expired()) return;
    if (k == l.size()) return done(true);
    const Peer &p = l[k];
    std::string args;
    const auto add = [&](const std::string &a) { args += (args.empty() ? "" : " ") + a; };
    for (const auto &a : h_.args) add(a.find_first_of(" \t") == a.npos ? a : "\"" + a + "\"");
    add(kSend);
    if (!p.id.empty()) add(kTo + p.id);
    const std::string file = places::join(h_.sendTo, p.name + kSuffix);
    const bool qr = p.id == kQr && k + 1 == l.size();
    h_.link(Json{{"op", places::taken(file) ? "replace" : "create"}, {"path", file}, {"o", Json{{"target", h_.exe}, {"args", args}, {"description", qr ? std::string("Share with a device without TwinDesk, by QR code") : "Send to " + p.name + " with TwinDesk"}, {"icon", h_.icon}, {"iconIndex", 0}}}},
      [this, live, k, done, make = w.lock()](const Json &ok) {
        if (live.expired()) return;
        if (!ok.yes()) return h_.log("Windows refused the Send to shortcut"), done(false);
        (*make)(k + 1);
      });
  };
  const auto look = std::make_shared<std::function<void(size_t)>>();
  *look = [this, live, old, make, w = std::weak_ptr<std::function<void(size_t)>>(look)](size_t k) {
    if (live.expired()) return;
    if (k == old.size()) return (*make)(0);
    h_.link(Json{{"op", "read"}, {"path", old[k]}}, [live, f = old[k], k, look = w.lock()](const Json &m) {
      if (live.expired()) return;
      if (m["args"].s().find(kSend) != std::string::npos) places::remove(f);
      (*look)(k + 1);
    });
  };
  (*look)(0);
}

} // namespace td::filemenu
