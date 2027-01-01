// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a phone's window shows, from the real ones: a scrcpy session, or the phone's own screen without wireless debugging. Frames and sound
// go straight to who draws and plays them, not through PhoneViews.
#pragma once
#include "nativescreen.h"
#include "phoneview.h"
#include <thread>

namespace td {

struct ShowTo { // the window's own; each on the session's loop, and only handed on there
  std::function<void(Scrcpy::Frame &&)> video, audio;
  std::function<void(uint32_t)> audioCodec;
  std::function<void(const std::string &)> log, line;
  decltype(Scrcpy::Hooks::take) take; // as there, with host
  decltype(Scrcpy::Hooks::sound) sound;
  std::string host;
};

class ScrcpyShow final : public PhoneShow {
public:
  ScrcpyShow(Loop &loop, Adb &adb, const PhoneViews::Want &want, PhoneViews::ShowHooks h, ShowTo to, std::vector<std::string> relays = {});

  void start(std::function<void(const Scrcpy::Why *)> done) override;
  void stop() override { s_.stop(); }
  bool closed() const override { return s_.closed(); }
  bool opus() const { return s_.opus(); }
  bool hardware() const override { return true; }
  bool fingers() const override { return true; }
  void finger(int a, int64_t which, double x, double y, double w, double h) override { s_.finger(a, which, x, y, w, h); }
  void mouse(int a, double x, double y, double w, double h, int ab, int bs) override { s_.mouse(a, x, y, w, h, ab, bs); }
  void touch(int a, int64_t p, double x, double y, double w, double h, double pr = 1, int ab = 0, int bs = 0) override { s_.touch(a, p, x, y, w, h, pr, ab, bs); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int bs = 0) override { s_.scroll(x, y, w, h, hs, vs, bs); }
  void key(int a, double k, double m = 0, const std::string &t = "") override { s_.key(a, k, m, t); }
  void press(int a, int k, int m, int repeat) override { s_.press(a, k, m, repeat); }
  void backOrScreenOn(int a) override { s_.backOrScreenOn(a); }
  void text(const std::string &t) override { s_.text(t); }
  void uhidCreate(int id, int v, int p, const std::string &n, const std::string &d) override { s_.uhidCreate(id, v, p, n, d); }
  void uhidInput(int id, const std::string &r) override { s_.uhidInput(id, r); }
  void simple(int what) override { s_.simple(Scrcpy::Simple(what)); }
  void setClipboard(const std::string &t, bool paste) override { s_.setClipboard(t, paste); }
  void setDisplayPower(bool on) override { s_.setDisplayPower(on); }
  void setTorch(bool on) override { s_.setTorch(on); }
  void resizeDisplay(int w, int h) override { s_.resizeDisplay(w, h); }
  void startApp(const std::string &app) override { s_.startApp(app); }
  std::string id() const override { return s_.id(); }
  std::vector<std::string> lines() const override { return s_.lines(); }
  bool pictured() const override { return s_.pictured(); }

private:
  Loop &loop_;
  Scrcpy s_;
};

// Pictures and sound have a thread of their own, one for all phones: their connections, unsealing them, and making them what the window's
// page takes. The main one only says what's to be done and hears what became of it.
class ShowThread {
public:
  using Make = std::function<std::unique_ptr<Adb>(Loop &)>;
  ShowThread(Loop &main, Make adb);
  ~ShowThread(); // what goes on there ends
  ShowThread(const ShowThread &) = delete;
  ShowThread &operator=(const ShowThread &) = delete;
  void post(std::function<void()> fn) { its_->post(std::move(fn)); }
  Loop &main() const { return main_; }
  Loop &loop() const { return *its_; }
  Adb &adb(); // there; made with the first

private:
  Loop &main_;
  const Make make_;
  Loop *its_ = nullptr;
  std::unique_ptr<Adb> adb_;
  std::thread thread_;
};

// A ScrcpyShow that lives there, for the main thread. `to` is called there; a picture of another size waits until the main one knows the size.
class AwayShow final : public PhoneShow {
public:
  AwayShow(ShowThread &on, const PhoneViews::Want &want, PhoneViews::ShowHooks h, std::function<ShowTo(std::function<bool()> opus)> to, std::vector<std::string> relays);
  ~AwayShow() override;

  void start(std::function<void(const Scrcpy::Why *)> done) override;
  void stop() override;
  bool closed() const override { return me_->closed; }
  bool hardware() const override { return true; }
  bool fingers() const override { return true; }
  void finger(int a, int64_t which, double x, double y, double w, double h) override { there([=](ScrcpyShow &s) { s.finger(a, which, x, y, w, h); }); }
  void mouse(int a, double x, double y, double w, double h, int ab, int bs) override { there([=](ScrcpyShow &s) { s.mouse(a, x, y, w, h, ab, bs); }); }
  void touch(int a, int64_t p, double x, double y, double w, double h, double pr = 1, int ab = 0, int bs = 0) override { there([=](ScrcpyShow &s) { s.touch(a, p, x, y, w, h, pr, ab, bs); }); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int bs = 0) override { there([=](ScrcpyShow &s) { s.scroll(x, y, w, h, hs, vs, bs); }); }
  void key(int a, double k, double m = 0, const std::string &t = "") override { there([=](ScrcpyShow &s) { s.key(a, k, m, t); }); }
  void press(int a, int k, int m, int repeat) override { there([=](ScrcpyShow &s) { s.press(a, k, m, repeat); }); }
  void backOrScreenOn(int a) override { there([=](ScrcpyShow &s) { s.backOrScreenOn(a); }); }
  void text(const std::string &t) override { there([=](ScrcpyShow &s) { s.text(t); }); }
  void uhidCreate(int id, int v, int p, const std::string &n, const std::string &d) override { there([=](ScrcpyShow &s) { s.uhidCreate(id, v, p, n, d); }); }
  void uhidInput(int id, const std::string &r) override { there([=](ScrcpyShow &s) { s.uhidInput(id, r); }); }
  void simple(int what) override { there([=](ScrcpyShow &s) { s.simple(what); }); }
  void setClipboard(const std::string &t, bool paste) override { there([=](ScrcpyShow &s) { s.setClipboard(t, paste); }); }
  void setDisplayPower(bool on) override { there([=](ScrcpyShow &s) { s.setDisplayPower(on); }); }
  void setTorch(bool on) override { there([=](ScrcpyShow &s) { s.setTorch(on); }); }
  void resizeDisplay(int w, int h) override { there([=](ScrcpyShow &s) { s.resizeDisplay(w, h); }); }
  void startApp(const std::string &app) override { there([=](ScrcpyShow &s) { s.startApp(app); }); }
  std::string id() const override { return me_->id; }
  std::vector<std::string> lines() const override { return me_->lines; }
  bool pictured() const override { return me_->pictured; }

private:
  struct Near { // the main thread's
    PhoneViews::ShowHooks h;
    std::function<void(const Scrcpy::Why *)> done;
    bool closed = false, pictured = false;
    std::string id;
    std::vector<std::string> lines;
  };
  struct Far { // that thread's
    std::unique_ptr<ScrcpyShow> s;
    bool pictured = false;
    int sizes = 0; // the main one hasn't heard of yet
    std::vector<std::function<void()>> held;
  };
  void there(std::function<void(ScrcpyShow &)> fn) {
    if (!me_->closed) on_.post([theirs = far_, fn = std::move(fn)] { if (theirs->s) fn(*theirs->s); });
  }

  void ended();

  ShowThread &on_;
  const std::shared_ptr<Near> me_ = std::make_shared<Near>();
  const std::shared_ptr<Far> far_ = std::make_shared<Far>();
};

class NativeShow final : public PhoneShow {
public:
  // h: its peer, send and airplay; the rest is made here.
  NativeShow(Clock &clock, NativeScreens &all, const PhoneViews::Want &want, PhoneViews::ShowHooks its, ShowTo to, NativeScreen::Hooks h);

  void start(std::function<void(const Scrcpy::Why *)> done) override;
  void stop() override { s_.stop(); }
  bool closed() const override { return s_.closed(); }
  void mouse(int a, double x, double y, double w, double h, int ab, int bs) override { s_.mouse(a, x, y, w, h, ab, bs); }
  void touch(int a, int64_t p, double x, double y, double w, double h, double pr = 1, int ab = 0, int bs = 0) override { s_.touch(a, p, x, y, w, h, pr, ab, bs); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int bs = 0) override { s_.scroll(x, y, w, h, hs, vs, bs); }
  void key(int a, double k, double m = 0, const std::string &t = "") override { s_.key(a, k, m, t); }
  void press(int a, int k, int m, int) override { s_.key(a, k, m); }
  void backOrScreenOn(int a) override { s_.backOrScreenOn(a); }
  void text(const std::string &) override {} // typing goes key by key
  void setClipboard(const std::string &, bool) override {}
  void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
  void uhidInput(int, const std::string &) override {}
  void simple(int what) override { s_.simple(Scrcpy::Simple(what)); }

private:
  Clock &clock_;
  NativeScreen s_;
};

} // namespace td
