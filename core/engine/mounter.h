// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A WebDAV server on 127.0.0.1 as a volume of the system's file manager: the mounters in {linux,windows,mac}/phonedrive.js. Through GVFS on
// Linux (gio, no root), a drive letter of Windows' WebClient, Finder on a Mac. By the system's own programs, which nobody waits for.
#pragma once
#include "loop.h"
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace td {

class Mounter {
public:
  struct To {
    std::string url, user, password, volume; // volume: the name the system shows
    int port = 0;
  };
  virtual ~Mounter() = default;
  virtual void mount(const To &to, std::function<void(const std::string &at, const std::string &error)> done) = 0;
  virtual void mountedAt(int port, std::function<void(const std::string &at)> done) = 0; // "": it isn't
  virtual void unmount(const std::string &at, std::function<void()> done) = 0;
  virtual void unmountNow(const std::string &at) = 0; // the app ends: waits, 5 s at most
  virtual void reveal(const std::string &at) = 0;
  virtual void forget(const std::string &) {} // a url that won't be mounted again: Explorer's name for it goes
};

// What the systems' programs say, taken apart. gvfs: the names in GVFS's folder. Held against today's in test/foldershare.js.
namespace mounted {
std::string gvfs(const std::vector<std::string> &names, int port);
std::string netUse(const std::string &out, int port); // "Z:"
std::string table(const std::string &out, int port); // the Mac's mount
std::string gioError(const std::string &err, const std::string &out, bool failed);
std::string netError(const std::string &err, const std::string &out);
std::string labelKey(const std::string &url); // where Explorer keeps the name of a share
} // namespace mounted

std::unique_ptr<Mounter> systemMounter(Loop &loop);

} // namespace td
