// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/lantype.js: which of our networks an address is on, what that network runs through, and which address is the
// better one of several (a Thunderbolt cable, Ethernet, Wi-Fi, others).
#pragma once
#include "discovery.h"
#include <map>

namespace td::lantype {

enum Rank { None, Other, WiFi, Ethernet, Thunderbolt };
using Ports = std::map<std::string, std::string>; // Mac: the interface -> its port's name; Windows: -> its description

std::string ifaceFor(const std::string &address, const std::vector<Iface> &l); // on the same network, "" for none
const char *kindOf(const std::string &iface, const std::string &os, const Ports &p); // "Thunderbolt", "Wi-Fi", "Ethernet" or ""
int rankOf(const std::string &address, const std::vector<Iface> &l, const std::string &os, const Ports &p);
// A cable straight to the other device (TwinDesk Web): a phone that shares its connection over USB, or Thunderbolt. Not a USB Ethernet adapter.
bool usbLink(const std::string &iface, const std::string &address, const std::string &os, const Ports &p);
Ports portsOf(const std::string &text); // what the Mac's networksetup -listallhardwareports says

Ports here(); // Windows: what each adapter is, looked at again after a minute. Empty elsewhere
std::vector<std::string> gateways(); // Windows: the ways to the internet. Empty elsewhere
void refresh(); // another cable: looked at again now

} // namespace td::lantype
