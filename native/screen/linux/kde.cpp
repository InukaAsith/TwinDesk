// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "kde.h"
#include <algorithm>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <mutex>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

namespace td::kde {

namespace {

constexpr int kVideo = 8000; // ms for the first picture

// The newest picture, for the encoder's thread.
class Latest final : public Grab {
public:
  void put(const PicturePtr &p) {
    std::lock_guard<std::mutex> l(m_);
    now_ = p, fresh_ = true;
    wake_.notify_all();
  }
  bool changed(int ms) override {
    std::unique_lock<std::mutex> l(m_);
    return wake_.wait_for(l, std::chrono::milliseconds(ms), [this] { return fresh_; });
  }
  bool take(Shot &s) override {
    std::lock_guard<std::mutex> l(m_);
    if (!now_) return false;
    fresh_ = false, held_ = now_;
    s.data = held_->data.get(), s.w = held_->width, s.h = held_->height, s.stride = held_->width;
    s.i420 = true, s.bt709 = held_->bt709;
    s.at = clockUs();
    return true;
  }
  void done(Shot &) override { held_ = nullptr; }

private:
  std::mutex m_;
  std::condition_variable wake_;
  PicturePtr now_, held_; // held_: the encoder's
  bool fresh_ = false;
};

struct Running {
  pid_t pid = -1;
  int out = -1, err = -1, timer = 0;
  std::string error;
};

void reap(Loop &loop, pid_t pid, int tries) {
  int st;
  if (waitpid(pid, &st, WNOHANG) == 0) {
    if (tries > 100) kill(pid, SIGKILL);
    loop.after(20, [&loop, pid, tries] { reap(loop, pid, tries + 1); });
  }
}

} // namespace

Feeds::Feeds(Failed failed) : failed_(std::move(failed)), thread_([this] { loop_.run(); }) {}
Feeds::~Feeds() {
  loop_.post([this] { feeds_.clear(), loop_.stop(); });
  thread_.join();
}

Feeds::Feed *Feeds::of(int session) {
  const auto i = feeds_.find(session);
  return i == feeds_.end() ? nullptr : &i->second;
}
void Feeds::fail(int session, const std::string &why) {
  if (!of(session)) return;
  std::cerr << "[KDE windows] capture failed " << session << " " << why << std::endl;
  failed_(session, why);
}

std::shared_ptr<Grab> Feeds::start(int session, const std::string &program, const std::string &uuid, int parent, int fps) {
  const auto to = std::make_shared<Latest>();
  loop_.post([=] {
    Feed f;
    f.uuid = uuid, f.menu = parent != 0;
    // What fails says so a turn later: whoever hears it may stop the session.
    const auto failed = [this, session](const std::string &why) { loop_.post([this, session, why] { fail(session, why); }); };
    if (f.menu) {
      const Feed *over = of(parent);
      feeds_[session] = f;
      if (!over) return failed("its window has gone");
      f.capture = over->capture;
      f.layer = f.capture->popup(uuid, failed);
    } else {
      feeds_[session] = f;
      f.capture = std::make_shared<Capture>(loop_, [=](const std::shared_ptr<Frames> &frames) { return open(session, program, uuid, fps, frames); },
        [](const std::string &s) { std::cerr << "[KDE windows] " << s << std::endl; });
      f.layer = f.capture->window();
    }
    f.layer->to([to](const PicturePtr &p) { to->put(p); });
    feeds_[session] = f;
  });
  return to;
}
void Feeds::live(int session) {
  loop_.post([=] { if (const Feed *f = of(session); f && f->layer) f->layer->refresh(); });
}
void Feeds::sent(int session) {
  loop_.post([=] { if (const Feed *f = of(session); f && f->menu && f->layer) f->layer->sent(); });
}
void Feeds::geometry(int session, const Json &m) {
  loop_.post([this, session, info = Info(m)] { if (const Feed *f = of(session); f && !f->menu) f->capture->geometry(info); });
}
void Feeds::stop(int session) {
  loop_.post([=] {
    const Feed *f = of(session);
    if (!f) return;
    const Feed was = *f;
    feeds_.erase(session);
    if (!was.layer) return;
    if (was.menu) was.capture->stop(was.uuid, was.layer);
    else was.capture->stop();
  });
}

std::function<void()> Feeds::open(int session, const std::string &program, const std::string &uuid, int fps, const std::shared_ptr<Frames> &frames) {
  const auto r = std::make_shared<Running>();
  const auto stop = [this, r] {
    loop_.cancel(std::exchange(r->timer, 0));
    for (int *fd : {&r->out, &r->err}) if (*fd >= 0) loop_.unwatch(*fd), close(std::exchange(*fd, -1));
    if (r->pid > 0) kill(r->pid, SIGTERM), reap(loop_, std::exchange(r->pid, -1), 0);
  };
  const auto abort = [this, session, stop, r](const std::string &why) {
    if (r->out < 0) return; // stopped
    stop();
    loop_.post([this, session, why] { fail(session, why); });
  };
  int out[2], err[2];
  if (pipe2(out, O_CLOEXEC | O_NONBLOCK)) return [] {};
  if (pipe2(err, O_CLOEXEC | O_NONBLOCK)) return close(out[0]), close(out[1]), [] {};
  for (int fd : {out[1], err[1]}) fcntl(fd, F_SETFL, 0); // it waits when we're behind
  fcntl(out[0], F_SETPIPE_SZ, 1 << 20);
  posix_spawn_file_actions_t a;
  posix_spawn_file_actions_init(&a);
  posix_spawn_file_actions_addopen(&a, 0, "/dev/null", O_RDONLY, 0);
  posix_spawn_file_actions_adddup2(&a, out[1], 1);
  posix_spawn_file_actions_adddup2(&a, err[1], 2);
  std::string file = program, id = uuid, rate = std::to_string(std::min(60, fps > 0 ? fps : 30));
  char *const args[] = {file.data(), id.data(), rate.data(), nullptr};
  const int e = posix_spawnp(&r->pid, file.c_str(), &a, nullptr, args, environ);
  posix_spawn_file_actions_destroy(&a);
  close(out[1]), close(err[1]);
  r->out = out[0], r->err = err[0];
  loop_.watch(r->out, false, [this, r, frames, abort](bool, bool) {
    for (int k = 0; k < 64 && r->out >= 0; k++) { // then the others' turn
      size_t n;
      uint8_t *to = frames->room(n);
      const ssize_t got = read(r->out, to, n);
      if (got < 0) {
        if (errno != EAGAIN && errno != EINTR) abort(strerror(errno));
        return;
      }
      if (!got) {
        char b[512];
        for (ssize_t m; r->err >= 0 && (m = read(r->err, b, sizeof b)) > 0;) r->error.append(b, size_t(m));
        if (r->error.size() > 512) r->error.erase(0, r->error.size() - 512);
        return abort(r->error.empty() ? "KWin ended the window stream" : r->error);
      }
      if (!frames->took(size_t(got))) return abort("Invalid window dimensions");
      if (frames->width) loop_.cancel(std::exchange(r->timer, 0));
    }
  });
  loop_.watch(r->err, false, [this, r](bool, bool) {
    char b[512];
    const ssize_t n = read(r->err, b, sizeof b);
    if (n > 0) r->error.append(b, size_t(n));
    else if (n == 0) loop_.unwatch(r->err), close(std::exchange(r->err, -1));
    if (r->error.size() > 512) r->error.erase(0, r->error.size() - 512);
  });
  r->timer = loop_.after(kVideo, [r, abort] { r->timer = 0, abort("KWin did not provide video"); });
  if (e) r->pid = -1, abort(strerror(e));
  return stop;
}

} // namespace td::kde
