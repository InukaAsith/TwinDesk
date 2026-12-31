// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Camera page in TwinDesk without Node.js (main.js loadCamera, loadVcam): the other computers' cameras here and this one's there
// (camshare.h), the virtual camera and the page's picture (vcam.h).
// Every picture of a camera's window, 1.4 MB 30 times a second for the virtual camera, is on a thread of its own: from the thread that reads the
// window's program straight there, where it's unpacked and written to the driver, never by the main thread, which only hears what the page shows.
#pragma once
#include "apppart.h"
#include "camdriver.h"
#include "camshare.h"
#include <atomic>
#include <thread>

namespace td {

class AppCam {
public:
  struct Hooks {
    bool several = false;
    std::function<void(const char *kind, const Json &text)> popup;
    std::function<Json()> ice;                       // one at a time: Link::oneIce
    std::function<Json(const std::string &id)> known; // several: one we're paired with {name, os}, or null
    std::function<int()> page;                       // our window, 0: it isn't open
    std::function<std::function<void(const std::string &channel, const std::string &args)>()> teller; // to its page, from any thread
    std::function<void()> phones;                    // the virtual camera is ready, or not any more: each phone's Camera page says so
    std::function<void(const Json &)> web;           // a web device's camera page: {vcam, rotate, mirror}
    std::function<void()> closePhones;               // the phones' cameras close
    std::function<std::string(const std::string &key, const Json &vars)> t; // in the person's language
  };
  AppCam(AppPart part, Hooks h);
  ~AppCam();
  AppCam(const AppCam &) = delete;
  AppCam &operator=(const AppCam &) = delete;

  void load();   // where the switch is on
  void loadVcam();
  // A web device's camera, with or without the switch.
  void web();                          // it needs the virtual camera
  void webFrame(std::string nv12);     // any thread
  void webPreview(std::string jpeg);
  void welcome(const std::string &id);
  void closed(const std::string &id);
  bool message(const std::string &from, const Json &m); // cam.*
  void window(); // ours opened, closed or loaded another page
  bool ready() const { return view_["ready"].yes(); }
  void state(Json &o) const;
  bool call(const std::string &name, const Json &a);
  void stop();

private:
  struct Core;
  struct Win {
    std::unique_ptr<Pages::Page> page;
    bool shown = false;
  };
  bool computer() const, tv() const;
  int open(bool sends, bool show, const std::string &name);
  void set(bool on);
  void gone(int id);
  void on(std::function<void(Core &)> fn);
  void picture(std::string b, bool frame);
  template <class F> void main(F fn) { p_.loop.post([alive = std::weak_ptr<bool>(alive_), fn = std::move(fn)] { if (!alive.expired()) fn(); }); }
  template <class F> auto share(F fn) { return multi_ ? fn(*multi_) : fn(*one_); }

  const AppPart p_;
  const Hooks h_;
  Json cfg_; // settings.camera, but what the virtual camera's thread has
  std::map<int, Win> windows_;
  std::unique_ptr<CamShare> one_;
  std::unique_ptr<CamMulti> multi_;
  bool tv_ = false; // one at a time: it's an Android TV
  Json view_;       // state.vcam, as that thread last said it
  // That thread's.
  Loop loop_;
  std::unique_ptr<Core> core_;
  std::thread thread_;
  std::atomic<int> waiting_{0}; // pictures it hasn't come to yet: the next are left out
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
