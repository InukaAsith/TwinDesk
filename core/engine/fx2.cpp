// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fx2.h"

namespace td {

Fx2::~Fx2() {
  alive_.reset();
  close();
}

void Fx2::need(const std::string &key, bool on) {
  if (on) needs_.insert(key), warm();
  else if (needs_.erase(key)) idle();
}
void Fx2::warm() { start(), idle(); }

void Fx2::idle() {
  loop_.cancel(timer_);
  timer_ = 0;
  if (!engine_ || !needs_.empty() || !jobs_.empty() || getenv("TWINDESK_FX2_ALWAYS")) return;
  timer_ = loop_.after(idleMs_, [this] { timer_ = 0, stop(); });
}

void Fx2::start() {
  if (engine_ || closed_) return;
  engine_ = std::make_unique<Running>();
  const uint64_t run = ++run_;
  // What it says, on our loop, in order.
  const auto say = [this, run, alive = std::weak_ptr<bool>(alive_)](std::function<void()> fn) {
    loop_.post([this, run, alive, fn = std::move(fn)] { if (alive.lock() && engine_ && run_ == run) fn(); });
  };
  fx2::Says s;
  s.port = [=](int p) {
    say([=] {
      port_ = p;
      if (!port_ || !plainOn_ || plainPort_) settleWaiters();
      if (onPort) onPort(port_);
    });
  };
  s.plainPort = [=](int p) {
    say([=] {
      plainPort_ = plainOn_ ? p : 0;
      if (port_ || key_.empty()) settleWaiters();
    });
  };
  s.want = [=](const std::string &id, int64_t size, bool rs) {
    say([=] {
      const auto reply = [this, run, id, alive = std::weak_ptr<bool>(alive_)](Target t) {
        if (alive.lock() && run_ == run) post([id, t](fx2::Engine &e) { e.target(id, t.path, t.rs); });
      };
      if (want) want(id, size, rs, reply);
      else reply({});
    });
  };
  s.bytes = [=](const std::string &id, bool send, int64_t n) {
    say([=] {
      const auto x = jobs_.find({id, send});
      if (x != jobs_.end()) {
        const auto j = x->second;
        j->moved += n;
        if (j->bytes) j->bytes(n);
      } else if (!send && bytesRecv) bytesRecv(id, n);
    });
  };
  s.done = [=](const std::string &id, bool send, const std::vector<std::string> &hashes) {
    say([=] {
      if (jobs_.count({id, send})) settle({id, send}, nullptr, hashes);
      else if (!send && doneRecv) doneRecv(id, hashes);
    });
  };
  s.failed = [=](const std::string &id, bool send, bool early, const std::string &message) {
    say([=] {
      const FileError e{message.empty() ? "failed" : message, early};
      if (jobs_.count({id, send})) settle({id, send}, &e, {});
      else if (!send && failedRecv) failedRecv(id, early, e.message);
    });
  };
  Running *const r = engine_.get();
  r->engine = std::make_unique<fx2::Engine>(r->loop, std::move(s), mesh_);
  r->thread = std::thread([r] {
    r->loop.run();
    r->engine = nullptr; // on its own thread, as everything of it
  });
  // What the last one had, or was told before this one ran.
  if (!key_.empty()) post([key = key_, cert = cert_](fx2::Engine &e) { e.listen(key, cert); });
  if (plainOn_) post([](fx2::Engine &e) { e.plain(true); });
  if (!tokens_.empty() || !plainTokens_.empty()) post([t = tokens_, p = plainTokens_](fx2::Engine &e) { e.tokens(t, p); });
}

void Fx2::post(std::function<void(fx2::Engine &)> fn) {
  if (engine_) engine_->loop.post([r = engine_.get(), fn = std::move(fn)] { fn(*r->engine); });
}

void Fx2::stop() {
  if (!engine_ || (!closed_ && (!needs_.empty() || !jobs_.empty()))) return;
  port_ = plainPort_ = 0;
  engine_->loop.stop();
  engine_->thread.join();
  engine_ = nullptr;
  settleWaiters();
}

void Fx2::listen(const std::string &key, const std::string &cert) {
  key_ = key, cert_ = cert;
  post([key, cert](fx2::Engine &e) { e.listen(key, cert); });
}

bool Fx2::whenReady(int ms, std::function<void(bool)> done) {
  if (readyNow()) return false;
  if (!closed_) warm();
  if (closed_ || key_.empty()) return loop_.post([done = std::move(done)] { done(false); }), true;
  const int id = ++nextWaiter_;
  waiters_.push_back({id, loop_.after(ms, [this, id] { settleWaiters(id); }), std::move(done)});
  return true;
}
void Fx2::settleWaiters(int only) {
  std::vector<Waiter> go;
  for (auto x = waiters_.begin(); x != waiters_.end();) {
    if (only && x->id != only) {
      ++x;
      continue;
    }
    go.push_back(std::move(*x));
    x = waiters_.erase(x);
  }
  for (const auto &w : go) {
    loop_.cancel(w.timer);
    loop_.post([done = w.done, ok = readyNow()] { done(ok); });
  }
}

void Fx2::setTokens(const std::vector<std::string> &tokens, const std::vector<std::string> &plain) {
  tokens_ = tokens, plainTokens_ = plain;
  post([tokens, plain](fx2::Engine &e) { e.tokens(tokens, plain); });
}
void Fx2::setPlain(bool on) {
  plainOn_ = on;
  if (!on) plainPort_ = 0;
  post([on](fx2::Engine &e) { e.plain(on); });
}

// ---- jobs ----

void Fx2::job(const std::string &id, bool send, Bytes bytes, Done done) {
  const FileError replaced{"replaced"};
  settle({id, send}, &replaced, {});
  const auto j = std::make_shared<Job>();
  j->bytes = std::move(bytes), j->done = std::move(done);
  jobs_[{id, send}] = j;
  warm();
}
void Fx2::settle(const Key &k, const FileError *e, const std::vector<std::string> &hashes) {
  const auto x = jobs_.find(k);
  if (x == jobs_.end()) return;
  const auto j = x->second;
  jobs_.erase(x);
  loop_.post([this, alive = std::weak_ptr<bool>(alive_), j, bad = e != nullptr, e = e ? *e : FileError(), hashes] {
    if (!alive.lock()) return;
    j->done(bad ? &e : nullptr, hashes);
    if (alive.lock()) idle();
  });
}

void Fx2::serve(const std::string &id, const std::string &path, int64_t size, Bytes bytes, const Json &rs, Done done) {
  job(id, true, std::move(bytes), std::move(done));
  post([=](fx2::Engine &e) { e.serve(id, path, size, rs); });
}
void Fx2::put(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) {
  job(id, true, std::move(bytes), std::move(done));
  post([=, t = fx2::To{to.host, to.port, to.fp, to.token, to.plain}](fx2::Engine &e) { e.put(id, path, size, t, rs); });
}
void Fx2::pull(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) {
  job(id, false, std::move(bytes), std::move(done));
  post([=, t = fx2::To{to.host, to.port, to.fp, to.token, to.plain}](fx2::Engine &e) { e.pull(id, path, size, t, rs); });
}

void Fx2::cancel(const std::string &id) {
  const FileError e{"Cancelled"};
  for (const bool send : {true, false}) settle({id, send}, &e, {});
  post([id](fx2::Engine &x) { x.cancel(id); });
}
void Fx2::reset() {
  const FileError e{"the other computer disconnected"};
  while (!jobs_.empty()) settle(Key(jobs_.begin()->first), &e, {});
  post([](fx2::Engine &x) { x.reset(); });
}
void Fx2::resetKey(const std::string &key) {
  const std::string pre = key + '~';
  const FileError e{"the other device disconnected"};
  for (auto x = jobs_.lower_bound({pre, false}); x != jobs_.end() && !x->first.first.compare(0, pre.size(), pre); x = jobs_.lower_bound({pre, false})) settle(Key(x->first), &e, {});
  post([key](fx2::Engine &x) { x.resetKey(key); });
}
void Fx2::close() {
  if (closed_) return;
  closed_ = true;
  loop_.cancel(timer_);
  timer_ = 0;
  reset();
  stop();
  for (const auto &w : waiters_) loop_.cancel(w.timer);
  waiters_.clear();
}

} // namespace td
