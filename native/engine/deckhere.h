// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck on this computer, all of it: deck.h with this system (decksys.h, deckhost.h, desktopapps.h), OBS (obs.h), the coding
// agents and GitHub (deckagents.h, https.h). What reads files or takes long is on threads of its own; the engine's only joins.
#pragma once
#include "deck.h"
#include "deckagents.h"
#include "deckhost.h"
#include "decksys.h"
#include "disk.h"
#include "obs.h"

namespace td {

class DeckHere {
public:
  using Reply = DeckSys::Reply;
  struct Hooks {
    std::function<Json(const char *key)> get; // settings: deck, deckOff, deckObs, deckGitHub
    std::function<void(const char *key, Json v)> set; // … kept at once
    std::function<bool(const char *cmd, Json args)> send; // the helper; false: it isn't running
    std::function<void(const char *cmd, Json args, int ms, Reply)> request;
    std::function<void(std::function<void(const std::string &text)>)> clipboard;
    std::function<void()> changed; // this computer's Deck page: look again
    std::function<Json()> displays; // [{id, name, main, x, y, w, h}]: where windows can be, as the helper counts (Windows, X11: pixels)
    std::function<void(const std::string &to, bool url, Reply)> open; // a website, or a file as a double-click opens it
    std::function<std::string(const std::string &)> seal, unseal; // Safe::keep, unkeep
  };
  DeckHere(Loop &loop, Hooks h);

private:
  DeckSystem::Hooks system();
  Decks::Hooks words();
  Loop &loop_;
  const Hooks on_;
  Disk disk_;
  host::Tools tools_;
  Obs obs_;
  std::shared_ptr<agents::Logs> logs_;
  std::vector<std::pair<bool, Reply>> looking_; // who waits for the logs: one look at a time
  bool busy_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  agents::Builds builds_;
  DeckSystem sys_;
  void look();

public:
  Decks decks; // a Deck for each device: decks.add()
  DeckSys &sys() { return sys_; } // plugins ask it too
};

} // namespace td
