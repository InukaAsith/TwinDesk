// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A web device's camera, microphone and screen on this computer: shared/web/webrecv.js, with what its windows do
// (webrecv-renderer.js, webscreen-renderer.js) in programs of their own: tdscreen for the camera and the screen's window,
// tdsound for the microphone. One of each at a time: another device's offer takes over. The camera's pictures go to the Camera
// tab and the virtual camera (vcam.h); the microphone into a virtual audio cable where there's one, else the speakers.
// engine/test/webhost.js holds it against today's.
#pragma once
#include "webcap.h"
#include "webhub.h"

namespace td {

class WebRecv {
public:
  struct Hooks {
    WebRun run;
    std::function<std::string(const std::string &kind)> allowed; // "" or why not (Camera, Microphone off for web devices)
    std::function<void(const std::string &dev, const Json &m)> out; // for its page
    std::function<void()> change;
    // These may be missing: VirtualCam's frame(), on a thread of its own (a frame is 1.4 MB, 30 a second), and preview().
    std::function<void(std::string nv12)> frame;
    std::function<void(const std::string &jpeg)> preview;
    std::function<void(const std::string &)> log;
  };
  WebRecv(Loop &loop, Hooks h);
  ~WebRecv();
  WebRecv(const WebRecv &) = delete;

  void from(const Json &dev, const Json &m, const Json &allow); // cam.*, mic.*, scr.*
  void stopDevice(const std::string &id);
  void stopAll();
  void stop(const std::string &kind);
  std::string holder(const std::string &kind) const;
  void options(const Json &allow); // Receive screen's settings for the device on now
  void show(); // its window to the front
  void camera(const Json &set); // VirtualCam's tell(): {vcam, rotate, mirror}
  Json view() const; // {cam, mic, scr}
  WebHub::Receiver receiver();

private:
  struct Side {
    std::string dev, name, status = "off", out;
    int session = 0; // a newer offer's program or connection isn't told what's for the one before
    std::unique_ptr<WebProgram> program;
    int idle = 0;
    bool there = false; // the screen's window
  };
  struct Frames; // takes the pictures out of the ring, on a thread of its own

  Side *side(const std::string &kind);
  const Side *side(const std::string &kind) const { return const_cast<WebRecv *>(this)->side(kind); }
  void offer(const std::string &kind, const Json &m);
  void said(const std::string &kind, const Json &m);
  void state(const std::string &kind, const std::string &status, const std::string *out = nullptr);
  void failed(const std::string &kind, const std::string &status);
  void gone(const std::string &kind);
  void windowClosed();
  void idle(const std::string &kind);

  Loop &loop_;
  const Hooks on_;
  Side cam_, mic_, scr_;
  Json opts_, set_;
  int sessions_ = 0;
  std::unique_ptr<Frames> frames_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
