// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "lantype.h"
#include "routes.h"
#ifndef _WIN32
#include <unistd.h>
#endif

namespace td::lantype {
namespace {

using routes::has, routes::starts;

std::string plain(const std::string &a) { return starts(a, {"::ffff:"}) ? a.substr(7) : a; }
// One word, then another somewhere after it.
bool then(const std::string &s, const char *first, std::initializer_list<const char *> later) {
  std::string x = s;
  for (char &c : x) c = c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  const size_t at = x.find(first);
  return at != std::string::npos && has(x.substr(at + strlen(first)), later);
}
bool wifi(const std::string &s) { return !starts(s, {"vethernet"}) && has(s, {"wi-fi", "wifi", "wlan", "wireless", "802.11", "无线", "無線", "беспровод", "Беспровод", "kablosuz", "sem fio"}); }
bool wire(const std::string &s) {
  if (has(s, {"ethernet", "local area connection", "以太网", "乙太網路", "本地连接", "區域連線", "gbe", "gigabit", "одключение по локальной", "yerel ağ", "conexão local"})) return true;
  return starts(s, {"lan"}) && (s.size() == 3 || !(isalnum(uint8_t(s[3])) || s[3] == '_'));
}

} // namespace

std::string ifaceFor(const std::string &address, const std::vector<Iface> &l) {
  const std::string a = plain(address);
  if (!isIPv4(a)) return "";
  const uint32_t peer = Ifaces::number(a);
  std::string best;
  uint32_t mask = 0;
  for (const Iface &i : l) {
    if (!isIPv4(i.address) || !isIPv4(i.netmask)) continue;
    const uint32_t m = Ifaces::number(i.netmask);
    if (m && (Ifaces::number(i.address) & m) == (peer & m) && (m > mask || best.empty())) mask = m, best = i.name; // the narrowest network
  }
  return best;
}

const char *kindOf(const std::string &name, const std::string &os, const Ports &p) {
  if (name.empty()) return "";
  const auto x = p.find(name);
  const std::string port = x == p.end() ? "" : x->second;
  if (os == "linux") {
#ifndef _WIN32
    const std::string at = "/sys/class/net/" + name;
    if (!access((at + "/wireless").c_str(), F_OK)) return "Wi-Fi";
    char b[512];
    const ssize_t n = readlink((at + "/device/driver").c_str(), b, sizeof b);
    const std::string d(b, n > 0 ? size_t(n) : 0), driver = d.substr(d.rfind('/') + 1);
    if (driver == "thunderbolt-net" || driver == "thunderbolt_net") return "Thunderbolt";
#endif
    for (const char *s : {"en", "eth", "em", "usb"}) if (name.rfind(s, 0) == 0) return "Ethernet";
    return "";
  }
  if (os == "mac") {
    if (has(port, {"wifi", "wi-fi", "airport"})) return "Wi-Fi";
    if (then(port, "thunderbolt", {"bridge"})) return "Thunderbolt";
    return has(port, {"ethernet", "lan", "thunderbolt"}) && !has(port, {"bridge"}) ? "Ethernet" : "";
  }
  for (const auto &[is, kind] : std::initializer_list<std::pair<std::function<bool(const std::string &)>, const char *>>{{wifi, "Wi-Fi"}, {[](const std::string &s) { return then(s, "thunderbolt", {"network", "bridge"}); }, "Thunderbolt"}, {wire, "Ethernet"}})
    if (is(name) || is(port)) return kind;
  return "";
}

int rankOf(const std::string &address, const std::vector<Iface> &l, const std::string &os, const Ports &p) {
  const std::string a = plain(address);
  if (!isIPv4(a) || a.rfind("127.", 0) == 0) return None;
  const std::string kind = kindOf(ifaceFor(a, l), os, p);
  if (kind == "Thunderbolt") return Thunderbolt;
  if (a.rfind("169.254.", 0) == 0) return None;
  return kind == "Ethernet" ? Ethernet : kind == "Wi-Fi" ? WiFi : Other;
}

bool usbLink(const std::string &name, const std::string &address, const std::string &os, const Ports &p) {
  if (name.empty()) return false;
  const bool hotspot = address.rfind("172.20.10.", 0) == 0; // an iPhone's
  const auto digit = [&](const char *head) { return starts(name, {head}) && name.size() > strlen(head) && isdigit(uint8_t(name[strlen(head)])); };
  const auto x = p.find(name);
  const std::string port = x == p.end() ? "" : x->second;
  if (os == "linux") {
    if (digit("usb") || digit("rndis")) return true;
#ifndef _WIN32
    const std::string at = "/sys/class/net/" + name;
    if (!access((at + "/wireless").c_str(), F_OK)) return false;
    char b[512];
    const ssize_t n = readlink((at + "/device/driver").c_str(), b, sizeof b);
    const std::string d(b, n > 0 ? size_t(n) : 0), driver = d.substr(d.rfind('/') + 1);
    for (const char *s : {"ipheth", "rndis_host", "cdc_ncm", "cdc_ether", "thunderbolt-net", "thunderbolt_net"}) if (driver == s) return true;
#endif
    return hotspot;
  }
  if (os == "mac") {
    if (has(port, {"wifi", "wi-fi", "airport"})) return false;
    if (has(port, {"iphone", "ipad", "android", "rndis", "pixel", "galaxy", "samsung", "xiaomi", "redmi", "oneplus", "motorola", "huawei", "honor", "oppo", "vivo", "realme", "nothing", "sony", "xperia", "thunderbolt bridge"})) return true;
    const auto word = [](char c) { return isalnum(uint8_t(c)) || c == '_'; };
    for (size_t k = 0; k + 3 <= port.size(); k++) if (starts(port.substr(k), {"ncm"}) && (!k || !word(port[k - 1])) && (k + 3 == port.size() || !word(port[k + 3]))) return true;
    return hotspot && digit("en");
  }
  if (has(name, {"wifi", "wi-fi", "wlan", "wireless"})) return false;
  return hotspot || has(port, {"apple mobile device", "remote ndis", "rndis", "ncm", "android"}) || then(port, "thunderbolt", {"network"});
}

Ports portsOf(const std::string &text) {
  Ports o;
  std::string port;
  const auto trim = [](std::string s) {
    const size_t a = s.find_first_not_of(" \t\r"), b = s.find_last_not_of(" \t\r");
    return a == std::string::npos ? "" : s.substr(a, b - a + 1);
  };
  for (size_t at = 0, end; at < text.size(); at = end + 1) {
    end = std::min(text.find('\n', at), text.size());
    const std::string line = text.substr(at, end - at);
    if (line.rfind("Hardware Port:", 0) == 0) {
      if (line.size() > 14) port = trim(line.substr(14));
    } else if (line.rfind("Device:", 0) == 0 && !port.empty()) {
      const std::string d = trim(line.substr(7));
      if (!d.empty()) o[d.substr(0, d.find_first_of(" \t"))] = port;
    }
  }
  return o;
}

} // namespace td::lantype
