// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugin store: github.com/InukaAsith/twindesk-plugins. Its index.json lists every plugin accepted there, with a SHA-256
// for each download, signed with the store's Ed25519 key. Nothing is installed unless both are right. shared/plugin-store.js; the
// downloads themselves are fetch.h's. engine/test/plugmodel.js holds it against today's.
#pragma once
#include "plugmodel.h"

namespace td::plug {

extern const char *const kStore;    // where index.json, index.json.sig and media/ are
extern const char *const kReleases; // where GitHub counts the downloads
extern const char *const kKey;      // the store's public key, base64
constexpr size_t kMaxIndex = 2 * 1024 * 1024, kMaxPackage = 100 * 1024 * 1024, kMaxPicture = 4 * 1024 * 1024;

struct Index {
  Json list; // null: refused
  std::string why;
};
Index parseIndex(const std::string &text, const std::string &sig, const std::string &key = kKey, double minSerial = 0);
Json pick(const Json &index, const std::string &system, const std::string &arch, const std::string &version); // the newest of each that fits here
bool count(const Json &releases, Json &counts); // adds a page of GitHub's list; true: there may be another page
bool isDownload(const std::string &bytes, const Json &entry); // the hash the list has for it
std::string picture(const std::string &bytes, const Json &picture); // 'data:…'; "": it isn't that one

// A .tdplugin (a zip) into an empty folder: stored and deflated files only, each inside dir, no links; those under bin/ may run.
// What's wrong with it, or "". Takes its time: off the main thread (disk.h).
std::string unzip(const std::string &zip, const std::string &dir);
bool inflate(std::string_view in, size_t most, std::string &out); // deflate's bytes; false: broken, or more than most

} // namespace td::plug
