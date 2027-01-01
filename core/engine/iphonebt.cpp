// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "iphonebt.h"
#include "jstext.h"
#include <algorithm>

namespace td {
namespace iphonebt {

const char *const kUnitFile = "/etc/systemd/system/twindesk-btclass@.service";
const char *const kDropin = "/etc/systemd/system/bluetooth.service.d/twindesk-experimental.conf";
const char *const kErtm = "/sys/module/bluetooth/parameters/disable_ertm";

namespace {
// Tether's tether-btclass@.service. %i is a hint: a controller can come back under another index.
const char *const kUnit = R"sh([Unit]
Description=Set Bluetooth Class of Device to A/V Hands-Free for TwinDesk
After=bluetooth.service
PartOf=bluetooth.service

[Service]
Type=oneshot
RemainAfterExit=yes
# btmgmt epolls its stdin before it runs the command, rejects /dev/null with EPERM.
ExecStart=/bin/sh -c 'for t in $$(seq 30); do \
    a=%i; \
    [ -e /sys/class/bluetooth/$$a ] || a=$$(ls /sys/class/bluetooth 2>/dev/null | head -n1); \
    if [ -n "$$a" ]; then \
        echo | btmgmt --index $$a class 4 8 >/dev/null 2>&1; \
        echo | btmgmt --index $$a info 2>/dev/null | grep -q "class 0x..0408" && exit 0; \
    fi; \
    sleep 1; \
done; exit 1'
TimeoutStartSec=60

[Install]
WantedBy=bluetooth.service
)sh";
const char *const kRemove = R"sh(
for u in $(systemctl list-units --all --plain --no-legend 'twindesk-btclass@*' | awk '{print $1}'); do systemctl disable --now "$u" || true; done
rm -f /etc/systemd/system/bluetooth.service.wants/twindesk-btclass@*.service /etc/systemd/system/twindesk-btclass@.service /etc/systemd/system/bluetooth.service.d/twindesk-experimental.conf
rmdir /etc/systemd/system/bluetooth.service.d 2>/dev/null || true
systemctl daemon-reload
systemctl restart bluetooth
)sh";
const Json &val(const Json &v) { return v.kind() == Json::Object && v.has("data") ? v["data"] : v; } // busctl --json: {type, data}
bool has(const std::vector<std::string> &l, const char *x) { return std::find(l.begin(), l.end(), x) != l.end(); }
} // namespace

// From BlueZ's objects: the first adapter that's on, and what's missing.
Needs missing(const Json &objects, bool ertmOff) {
  std::vector<std::pair<std::string, Json>> all;
  for (const auto &[path, i] : objects.map()) if (js::truthy(i["org.bluez.Adapter1"])) all.emplace_back(path, i);
  std::sort(all.begin(), all.end(), [](const auto &a, const auto &b) { return a.first < b.first; });
  if (all.empty()) return {};
  auto at = std::find_if(all.begin(), all.end(), [](const auto &x) { return val(x.second["org.bluez.Adapter1"]["Powered"]).yes(); });
  if (at == all.end()) at = all.begin();
  Needs n;
  n.adapter = at->first.substr(at->first.rfind('/') + 1);
  // bluetoothd has this one only with the experimental API on.
  if (!js::truthy(at->second["org.bluez.AdvertisementMonitorManager1"])) n.need.push_back("experimental");
  const double c = val(at->second["org.bluez.Adapter1"]["Class"]).num();
  if ((uint32_t(c > 0 && c < 4294967296.0 ? c : 0) & 0x1fff) != 0x0408) n.need.push_back("class");
  if (ertmOff) n.need.push_back("ertm");
  return n;
}

// The commands for what's missing. unit, experimental: restarting Bluetooth first, as the class is set after it.
std::string script(const std::vector<std::string> &need, const std::string &adapter, bool systemd) {
  if (adapter.rfind("hci", 0) != 0 || adapter.size() < 4 || adapter.find_first_not_of("0123456789", 3) != adapter.npos) return "";
  std::string s = "set -e\n";
  const auto add = [&s](const std::string &l) { s += l + "\n"; };
  const std::string unit = kUnitFile, drop = kDropin;
  if (has(need, "ertm")) add(std::string("echo N > ") + kErtm);
  if (!systemd) { // main.conf holds where there's no hostnamed
    if (has(need, "experimental")) add("sed -i -E 's/^#?[[:space:]]*Experimental[[:space:]]*=.*/Experimental = true/' /etc/bluetooth/main.conf");
    if (has(need, "class")) add("sed -i -E 's/^#?[[:space:]]*Class[[:space:]]*=.*/Class = 0x000408/' /etc/bluetooth/main.conf"), add("echo | btmgmt --index " + adapter + " class 4 8");
    return s;
  }
  if (has(need, "class")) add("command -v btmgmt >/dev/null || { echo \"btmgmt is missing (the bluez package)\" >&2; exit 1; }"), add("cat > " + unit + " <<'EOF'\n" + kUnit + "EOF");
  if (has(need, "experimental")) {
    add("d=$(ls /usr/lib/bluetooth/bluetoothd /usr/libexec/bluetooth/bluetoothd 2>/dev/null | head -1)");
    add("[ -n \"$d\" ] || { echo \"bluetoothd was not found\" >&2; exit 1; }");
    add("mkdir -p /etc/systemd/system/bluetooth.service.d");
    add("printf '[Service]\\nExecStart=\\nExecStart=%s --experimental\\n' \"$d\" > " + drop);
    add("systemctl daemon-reload");
    // Never a computer left without Bluetooth: one that doesn't start with it goes back.
    add("systemctl restart bluetooth || { rm -f " + drop + "; systemctl daemon-reload; systemctl restart bluetooth; echo \"Bluetooth didn’t start with it, so it was put back\" >&2; exit 1; }");
  }
  // The unit may be there from before: a restart runs it again.
  if (has(need, "class")) add("systemctl daemon-reload"), add("systemctl enable twindesk-btclass@" + adapter), add("systemctl restart twindesk-btclass@" + adapter);
  return s;
}

} // namespace iphonebt

using namespace iphonebt;

void IphoneBt::check(Answer then) {
  const bool installed = h_.exists(kUnitFile) || h_.exists(kDropin);
  h_.run({"busctl", "--system", "--auto-start=no", "--json=short", "call", "org.bluez", "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects"}, 10000, [this, installed, then = std::move(then)](const Ran &r) {
    Json m, o{{"adapter", ""}, {"need", Json::List{}}, {"installed", installed}};
    if (!Json::parse(r.out, m) || !js::truthy(m["data"].at(0))) return then(o); // Bluetooth is off, or no systemd
    const Needs n = missing(m["data"].at(0), js::trim(h_.read(kErtm)) == "Y");
    Json l = Json::List{};
    for (const auto &x : n.need) l.push(x);
    o.set("adapter", n.adapter), o.set("need", l);
    then(o);
  });
}

// {…check, error}: it didn't work.
void IphoneBt::failed(const std::string &why, Answer then) {
  check([why, then = std::move(then)](Json c) { c.set("error", why), then(c); });
}

void IphoneBt::root(const std::string &text, Answer then, std::function<void()> ok) {
  h_.run({"pkexec", "sh", "-c", text}, 180000, [this, then = std::move(then), ok = std::move(ok)](const Ran &r) {
    if (!r.code) return ok();
    const std::string e = js::trim(r.err), last = e.substr(e.rfind('\n') + 1);
    failed(r.code == 126 ? "The password prompt was closed" : last.empty() ? "pkexec failed" : last, then);
  });
}

void IphoneBt::settle(int left, Answer then) { // BlueZ says its new class a moment later
  check([this, left, then = std::move(then)](const Json &c) {
    if (!left || (!c["adapter"].s().empty() && c["need"].list().empty())) return then(c);
    h_.after(500, [this, left, then] { settle(left - 1, then); });
  });
}

void IphoneBt::act(const Json &op, Answer then) {
  const bool sd = h_.exists("/run/systemd/system");
  if (op.is("install")) return check([this, sd, then = std::move(then)](const Json &c) {
    std::vector<std::string> need;
    for (const Json &x : c["need"].list()) need.push_back(x.s());
    const std::string &adapter = c["adapter"].s();
    if (need.empty() && !adapter.empty()) return settle(10, then);
    const std::string s = script(need, adapter, sd);
    if (s.empty()) return failed("No Bluetooth adapter found", then);
    root(s, then, [this, then] { settle(10, then); });
  });
  if (!op.is("remove") || !sd) return check(std::move(then));
  root(kRemove, then, [this, then] { check(then); });
}

} // namespace td
