// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/deck-agents.js: the Deck's widgets for coding agents. Claude Code's and Codex's sessions and how much of their limits
// is used, read from the logs those programs keep on this computer (only the ends of files changed lately), and a repository's
// latest GitHub Actions run. Nothing of a log is sent but a title, a project's name, a state and times.
#pragma once
#include "json.h"
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace td::agents {

using Lines = std::vector<std::string>;
Json claudeSession(const Lines &lines, double mtime, int64_t now); // null: none
Json codexSession(const Lines &first, const Lines &lines, double mtime, int64_t now);
int64_t claudeWindow(std::vector<int64_t> times, int64_t now); // when it began; 0: none is open
Json::List codexUsage(const Json &limits, double at, int64_t now);

// The logs. It reads files: on a thread of its own, one call at a time.
class Logs {
public:
  Logs(std::string claude, std::string codex) : claude_(std::move(claude)), codex_(std::move(codex)) {} // …/.claude/projects, …/.codex/sessions
  Json read(bool quota, int64_t now); // {sessions, usage}

private:
  struct File {
    std::string path;
    double mtime;
    int64_t size;
  };
  struct Seen {
    double mtime;
    int64_t size;
    Json s;
  };
  std::vector<File> claude(double ms, int64_t now) const, codex(double ms, int64_t now) const;
  Json one(const File &f, bool claude, int64_t now);
  Json::List claudeUsage(const std::vector<File> &files, const Json &limit, int64_t now);
  const std::string claude_, codex_;
  std::map<std::string, Seen> seen_;
  int64_t usageAt_ = 0, window_ = 0;
};
std::string claudeDir(), codexDir(); // of this user

// GitHub Actions: asked every 30 s at most with a token, 90 s without, however many ask here.
class Builds {
public:
  using Done = std::function<void(const Json &)>;
  using Headers = std::vector<std::pair<std::string, std::string>>;
  struct Hooks {
    std::function<int64_t()> now;
    std::function<void(const std::string &url, Headers, std::function<void(int status, const std::string &body)>)> get; // https.h, 10 s; status 0: it can't be reached
  };
  explicit Builds(Hooks h) : on_(std::move(h)) {}
  void ask(const std::string &repo, const std::string &branch, const std::string &token, Done done); // never fails: {repo, branch, error}

private:
  struct Kept {
    int64_t at = 0;
    Json v;
    std::vector<Done> waiting;
    bool asking = false;
  };
  Json look(const std::string &repo, const std::string &branch, bool token, int status, const std::string &body, const Json &was) const;
  const Hooks on_;
  std::map<std::string, Kept> kept_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::agents
