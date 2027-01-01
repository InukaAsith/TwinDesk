// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What only the Mac's app has, for app.cpp. Its settings first: settings.json there is mac/store.js', whose parts have names of their own
// (sharing, receive, apps, papps). The app's parts ask for them as Linux has them, so they're read into those names here, and
// only what changed goes back, into the Mac's. What nothing here knows stays in the file as it is.
#pragma once
#include "json.h"
#include "lantype.h"
#include <filesystem>

namespace td::mac {

class Settings {
public:
  Json open(const Json &file); // what settings.json holds, or null: as the app's parts read it
  const Json &save(const Json &now); // … and what the file holds then
  // A page's change into one part of what open() gave, checked as mac/ipc.js SCHEMA has it. false: it's as it was.
  static bool apply(Json &now, const std::string &part, const Json &partial);
  const Json &file() const { return file_; }
  Json &file() { return file_; } // as mac/store.js has it: what only the Mac knows is asked and changed here

private:
  Json file_, was_;
};

std::filesystem::path dataFolder(const char *name); // ~/Library/Application Support/<name>, or $MACSHARE_PROFILE
std::string hostName(); // without .local; $MACSHARE_DEV_NAME (identity.js)
std::string newId(); // crypto.randomUUID()
std::string systemName();
std::string darwin(); // the kernel's version: 25.1.0
bool dockSwipes(const std::string &darwin, bool keys); // does macOS take made-up trackpad swipes? keys: $MACSHARE_GESTURE_KEYS
std::function<lantype::Ports()> ports(); // what networksetup says, asked once on a thread of its own; none until it has // "macOS 15.5"

} // namespace td::mac
