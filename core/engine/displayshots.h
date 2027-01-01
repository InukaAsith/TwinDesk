// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Small pictures of a Mac's desktops for the phone that has its Displays & desktops sheet open: mac/display-shots.js and
// shared/display-preview.js. Taken one at a time, only for that sheet on that very connection, only of a display its list names
// and the desktop that is on it now; looked at again before and after each. Kept in memory only.
#pragma once
#include "macspaces.h"

namespace td {

namespace preview {
constexpr size_t kMaxBytes = 24 * 1024, kMaxShots = 12, kMaxBags = 3;
constexpr int kMaxEdge = 480, kMinGap = 2000, kRefresh = 8000, kTimeout = 2000;
struct Shot {
  std::string key, jpeg;
  int64_t at = 0;
};
bool liveConn(const spaces::Who &c);
spaces::Who outbound(const std::shared_ptr<spaces::Session> &s); // the connection what we send goes over
Json askEpoch(const Json &v); // null: no number of a sheet
bool authorizeWant(const spaces::Who &bound, const spaces::Who &inbound);
Json currentTargets(const Json &catalog); // [{displayId, spaceId}]
std::string currentSpaceId(const Json &look, const std::string &display);
Json choose(const Json &targets, const std::vector<Shot> &shots, int64_t now, bool gapOk);
std::optional<int64_t> dueIn(const Json &targets, const std::vector<Shot> &shots, int64_t now);
std::string decodeJpeg(const Json &v); // "": it isn't one
bool acceptJpeg(const std::string &b, const Json &w, const Json &h);
} // namespace preview

class DisplayShots {
public:
  struct Sample {
    spaces::Who conn;
    bool sharing = false, input = true;
    Json catalog, capture, viewGen;
    const void *ws = nullptr; // filled in here: its socket then
  };
  struct Hooks {
    spaces::Request request; // the helper: displayShot
    std::function<void()> cancelShot; // … displayShotCancel
    std::function<void(spaces::Done)> locked, look; // is the screen locked (false: no); a fresh look at the desktops
    std::function<std::optional<Sample>()> sample;
    std::function<void(const spaces::Who &, const Json &)> send;
  };
  DisplayShots(Clock &clock, Hooks hooks) : clock_(clock), on_(std::move(hooks)) {}
  ~DisplayShots();
  DisplayShots(const DisplayShots &) = delete;

  void watch(const spaces::Who &conn, const Json &epoch); // the sheet is open
  void cancel(bool session); // it closed; session: also what was kept goes (stopped, locked, gone)
  void kick();
  std::optional<double> epoch() const { return watched_ ? std::optional(watched_->epoch) : std::nullopt; } // the open sheet's number

private:
  struct Bag {
    std::vector<preview::Shot> shots;
    size_t bytes = 0;
    bool sent = false;
    std::string notice;
    int64_t noticeAt = 0;
  };
  using B = std::shared_ptr<Bag>;
  struct Watch {
    spaces::Who conn;
    const void *ws = nullptr;
    double epoch = 0;
  };
  struct Pass;
  using P = std::shared_ptr<Pass>;

  void pass();
  void unlocked(const P &p);
  void take(const P &p);
  void taken(const P &p, const std::string &why, const Json &body);
  void keep(const P &p, const Json &body, const Json &look);
  void over(const P &p);
  bool current(const P &p) const;
  // Then only if nothing changed; what couldn't be read ends the pass.
  void ask(const P &p, const std::function<void(spaces::Done)> &what, std::function<void(const Json &)> then);

  std::optional<Sample> sample() const;
  B bag(const spaces::Who &c);
  bool watching(const Sample &s) const;
  bool same(const Sample &a, const std::optional<Sample> &b) const;
  bool stored() const;
  void fence();
  void endSession(const Sample &s, const B &b);
  void clear(const spaces::Who &conn, const void *ws, const B &b, const Json &ask);
  void arm(int64_t ms);
  void next(const Json &targets, const B &b);

  Clock &clock_;
  Hooks on_;
  std::vector<std::pair<spaces::Who, B>> bags_;
  int64_t ticket_ = 0, epoch_ = 0, lastAt_ = 0;
  Json ask_;
  std::optional<Watch> watched_, last_;
  bool running_ = false, again_ = false;
  int timer_ = 0, wait_ = 0;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

} // namespace td
