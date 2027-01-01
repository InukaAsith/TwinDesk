// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a file that comes in is called, and where it goes: shared/received.js, and the names' part of */filerecv.js and
// mac/drop.js. The name is the other device's: no folder but the one it's for, nothing Windows keeps for itself, nothing
// written over. engine/test/places.js holds it against today's.
#pragma once
#include <cstdint>
#include <functional>
#include <set>
#include <string>
#include <vector>

namespace td::places {

#ifdef _WIN32
constexpr bool kWindows = true;
#else
constexpr bool kWindows = false;
#endif
#ifdef __linux__
constexpr bool kFold = false;
#else
constexpr bool kFold = true; // the disks of Windows and the Mac take "A" and "a" for the same
#endif

// Node's path, for Windows' paths or the others'.
std::string base(const std::string &p, bool windows = kWindows);
std::string dir(const std::string &p, bool windows = kWindows);
std::string ext(const std::string &name);
std::string join(const std::string &dir, const std::string &rest);
bool absolute(const std::string &p, bool windows = kWindows);
std::string lower(const std::string &s);

std::string capName(const std::string &name, size_t most = 200); // bytes; its ending stays
std::string safeName(const std::string &name, bool windows = kWindows); // Windows, Linux: one plain name
std::vector<std::string> safeRel(const std::string &rel, bool windows = kWindows); // "Photos/2024/a.jpg"; none: refused
std::string macName(const std::string &name);
std::vector<std::string> macRel(const std::string &rel);

struct Stat { // of what's there itself, not of what a link points to
  bool there = false, file = false, folder = false;
  int64_t size = 0, blocks = -1, mtime = 0; // blocks: of 512 bytes, -1: not known. mtime: ms
  uint64_t links = 0, dev = 0;
  std::string id; // which file it is on the disk, whatever its name; "": not known
  int error = 0;
  int64_t whole = 0; // mtime cut to whole ms, as Math.floor(st.mtimeMs)
};
Stat look(const std::string &p);
std::vector<std::string> names(const std::string &dir); // what's in it, in no order; none: it can't be read
struct Entry {
  std::string name;
  bool file = false, folder = false; // neither: a link, or something else
};
int entries(const std::string &dir, std::vector<Entry> &out); // the same, with what each is: 0, or errno
int touch(const std::string &p, double ms); // when it was last written: 0, or errno
bool isFolder(const std::string &p); // a link to one too
bool taken(const std::string &p); // anything is there
bool plain(const std::string &p); // a file of ours: no link, and no other name of it
std::string read(const std::string &p); // all of it; "": it can't be
// These say "", or what went wrong as Node does ("ENOSPC: …").
std::string folder(const std::string &p); // makes it, and those above it
std::string create(const std::string &p, const std::string &text); // never something that's there
std::string resize(const std::string &p, int64_t size);
std::string add(const std::string &p, const std::string &text); // at its end; only one that's there
std::string write(const std::string &p, const std::string &text); // whole or not at all (atomicfile.js)
std::string remove(const std::string &p);
bool removeFolder(const std::string &p); // an empty one
std::string over(const std::string &tmp, const std::string &dest); // moves it over one of ours, even while that's being read
inline constexpr const char *kTaken = "already there: "; // what place says then, with its name
std::string place(const std::string &tmp, const std::string &dest); // moves it there, a copy if that's another disk: may take long. Never over something
int64_t room(const std::string &dir); // bytes free; -1: can't say

using Paths = std::set<std::string>; // as key() has them
std::string key(const std::string &p, bool fold = kFold);
std::string unique(const std::string &dir, const std::string &name, const Paths &reserved = {}, bool fold = kFold); // "name 2.txt" if it's taken
std::string inBatch(const std::string &dir, const std::vector<std::string> &rest, Paths &seen, bool fold = kFold);

// Our own half-written files that nobody wrote to for a day. plainPart: "*.part" too, in our own folder. → how many went
int sweep(const std::string &dir, bool plainPart, int64_t now, const std::set<std::string> &keep = {}, int64_t olderMs = 24 * 3600 * 1000);

// Where files go that weren't dropped on a folder.
class Received {
public:
  void redirect(const std::string &dir, int64_t until) { dir_ = absolute(dir) ? dir : "", until_ = until; } // for a while: Explorer's Import from phone
  std::string folder(const std::string &chosen, const std::string &downloads, int64_t now);

private:
  std::string dir_;
  int64_t until_ = 0;
};

} // namespace td::places
