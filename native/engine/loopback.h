// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux: this computer's sound as a capture device, without TwinDesk's own playback: linux/loopback.js. Counted: there while
// something sends. While it is, the other apps play into a sink of ours instead:
//
//   apps ──► twindesk_cap (null sink, the default while sending) ──► module-loopback ──► the speakers
//                 └─ monitor ──► twindesk_sound (remap source, what tdsound captures)
//   TwinDesk's own streams ───────────────────────────────────────────────────────────► the speakers
//
// TwinDesk's streams are told apart by their process. "Mute this computer while sending" is the loopback module left out. A new
// default output picked meanwhile becomes the speakers. All of it is undone at the last release; a crash's leftovers at the
// next start. engine/test/loopback.js holds it against the JavaScript.
#pragma once
#include <functional>
#include <memory>
#include <set>
#include <string>
#include <vector>

namespace td {

class Loop;

class Loopback {
public:
  using Args = std::vector<std::string>;
  using Done = std::function<void(bool ok, const std::string &textOrError)>;
  struct Hooks {
    std::function<void(const Args &, Done)> pactl; // runs it; done never inside the call; its text without spaces around
    // `pactl subscribe`: each line, until what's returned is called.
    std::function<std::function<void()>(std::function<void(const std::string &)> line)> subscribe;
    std::function<void(std::function<void()>)> later; // a turn from now
    std::function<std::set<int>()> pids; // TwinDesk's processes: the engine and all it started
    std::function<void(const std::string &)> log;
  };
  explicit Loopback(Hooks h) : on_(std::move(h)) {}
  Loopback(const Loopback &) = delete;
  ~Loopback();

  void acquire(Done done); // the label to capture, or why not
  void release();
  void setMute(bool on);
  void shutdown(); // at quit: what it runs may end after the engine

  static Hooks system(Loop &loop, std::function<std::set<int>()> pids, std::function<void(const std::string &)> log); // Linux

  struct Input {
    std::string id, module;
    int pid = 0;
    bool loop = false; // a loopback's own stream, never moved: in our sink it would feed itself
  };
  static std::vector<Input> parseInputs(const std::string &text); // pactl list sink-inputs

private:
  struct Mods {
    std::string cap, remap, play; // module numbers while loaded
  };
  using Then = std::function<void()>;
  static std::string whereTo(const Input &i, const Mods &m, const std::set<int> &pids, const std::string &speakers);
  void run(std::shared_ptr<std::vector<Args>> l, size_t k, Then then); // one after the other, however each ends
  void run(std::vector<Args> l, Then then) { run(std::make_shared<std::vector<Args>>(std::move(l)), 0, std::move(then)); }
  void pactl(const Args &a, Done done); // nothing any more once this is gone
  void defaultSink(Done done);
  void unloadStale(Then then);
  void sortInputs(const std::string &only, Then then);
  void loadPlay(Then then);
  void unloadPlay(Then then);
  void load();
  void loaded(bool ok, const std::string &said);
  void unload();
  void watch();
  void followDefault();

  const Hooks on_;
  int users_ = 0;
  std::shared_ptr<Mods> mods_;
  std::string real_; // the speakers (the default output before ours)
  bool loading_ = false, unloading_ = false, mute_ = false;
  std::vector<Done> waiting_;
  std::function<void()> sub_; // ends pactl subscribe
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
