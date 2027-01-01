// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "notifylinux.h"
#include "crypto.h"
#include "jstext.h"
#include "program.h"
#include <filesystem>
#include <fstream>

namespace td {

namespace {
struct Real final : NotifyJob {
  std::unique_ptr<Program> p;
  void end() override { p->end(); }
};
bool starts(const std::string &s, const char *with) { return s.rfind(with, 0) == 0; }
} // namespace

NotifyRun notifyPrograms(Loop &loop) {
  return [&loop](const std::vector<std::string> &command, bool hold, std::function<void(const std::string &)> out, std::function<void(int)> done) {
    Program::Options o;
    o.hold = hold, o.out = std::move(out);
    if (hold) o.input = "";
    auto j = std::make_unique<Real>();
    j->p = std::make_unique<Program>(loop, command, std::move(o), [done = std::move(done)](const Program::Result &r) { done(r.code); });
    return std::unique_ptr<NotifyJob>(std::move(j));
  };
}

// ---- reading them ----

NotifyWatch::~NotifyWatch() { stop(), clock_.cancel(again_); }
void NotifyWatch::stop() { clock_.cancel(flush_), flush_ = 0, job_.reset(), got_.clear(), block_.reset(); }

void NotifyWatch::want(bool on) {
  on_ = on;
  if (!on) return stop();
  if (job_) return;
  // dbus-monitor ends with us however we end: told to, or its stdin closes.
  since_ = clock_.now();
  job_ = h_.run({"sh", "-c",
    "command -v dbus-monitor >/dev/null || exit 127; exec 3<&0; dbus-monitor --session \"$1\" 3<&- & p=$!; { cat <&3; kill $p; } >/dev/null 2>&1 & trap 'kill $p' TERM; wait $p",
    "sh", "type='method_call',interface='org.freedesktop.Notifications',member='Notify'"}, true, [this](const std::string &s) { took(s); }, [this](int code) { over(code); });
  h_.readable(bool(job_));
}
void NotifyWatch::over(int code) {
  if (code != 127) block();
  const bool ran = clock_.now() - since_ >= 60000;
  stop();
  if (code == 127) return h_.readable(false);
  // One that can't run here isn't started over and over: only when something changes (want).
  if (ran) clock_.cancel(again_), again_ = clock_.after(5000, [this] { again_ = 0, want(on_); });
}
void NotifyWatch::took(const std::string &piece) {
  got_ += piece;
  size_t at = 0;
  for (size_t e; (e = got_.find('\n', at)) != got_.npos; at = e + 1) line(js::utf8(std::string_view(got_).substr(at, e - at)));
  got_.erase(0, at);
  if (got_.size() > 4 * 1024 * 1024) got_.clear();
  // A message is printed in one go: done once it pauses (the next one's header may be hours away).
  clock_.cancel(flush_);
  flush_ = clock_.after(120, [this] { flush_ = 0, block(); });
}
void NotifyWatch::line(const std::string &l) {
  if (starts(l, "method call ") || starts(l, "signal ") || starts(l, "method return ") || starts(l, "error ")) {
    block();
    const std::string end = " member=Notify";
    if (l.size() > end.size() && l.compare(l.size() - end.size(), end.size(), end) == 0) block_.emplace();
  } else if (block_) block_->push_back(l);
}
// Notify(app_name, replaces_id, app_icon, summary, body, actions, hints, timeout): what's indented by three; a text may have several lines.
void NotifyWatch::block() {
  if (!block_) return;
  const auto lines = std::move(*block_);
  block_.reset();
  std::vector<std::string> args;
  for (const std::string &l : lines) {
    size_t k = 3;
    if (starts(l, "   ") && l.size() > 3 && !js::space(js::letter(l, k))) args.push_back(l.substr(3));
    else if (!args.empty() && starts(args.back(), "string \"") && !starts(l, "    ")) args.back() += "\n" + l;
  }
  const auto arg = [&](size_t n) {
    if (n >= args.size() || !starts(args[n], "string \"")) return std::string();
    std::string s = args[n].substr(8);
    if (!s.empty() && s.back() == '"') s.pop_back();
    return s;
  };
  const std::string app = arg(0), low = js::lower(app);
  if (app.empty() || starts(low, "twindesk") || starts(low, "electron") || starts(low, "macshare")) return; // ours
  const int64_t now = clock_.now();
  h_.said(Json{{"id", std::to_string(now)}, {"app", app}, {"appName", app}, {"title", arg(3)}, {"body", arg(4)}, {"at", now}});
}

// ---- showing one ----

NotifyButtons::~NotifyButtons() {
  for (const auto &o : all_) clock_.cancel(o->timer);
}
bool NotifyButtons::note(int id, const Json &n) {
  if (n["actions"].list().empty() || can_ == false) return plain(id, n), false;
  all_.push_back(std::make_unique<One>());
  One &o = *all_.back();
  o.id = id, o.note = n;
  if (can_) show(o);
  else ask();
  return true;
}
void NotifyButtons::plain(int id, Json n) { n.erase("actions"), h_.plain(id, n); }
void NotifyButtons::unnote(int id) {
  const auto o = std::find_if(all_.begin(), all_.end(), [&](const auto &x) { return x->id == id; });
  if (o == all_.end()) return h_.unplain(id);
  clock_.cancel((*o)->timer);
  all_.erase(o);
}
void NotifyButtons::ask() { // libnotify 0.7.9 and later has --action
  if (asked_) return;
  const int t = clock_.after(2000, [this] { if (asked_) asked_->end(); });
  asked_ = h_.run({"notify-send", "--help"}, false, [this](const std::string &s) { help_ += s; }, [this, t](int) {
    clock_.cancel(t);
    can_ = help_.find("--action") != help_.npos;
    asked_.reset(), help_.clear();
    std::vector<std::pair<int, Json>> l;
    for (const auto &o : all_) if (!o->job) l.emplace_back(o->id, o->note);
    for (const auto &[id, n] : l) {
      const auto o = std::find_if(all_.begin(), all_.end(), [&, id = id](const auto &x) { return x->id == id; });
      if (o == all_.end()) continue;
      if (*can_) show(**o);
      else all_.erase(o), plain(id, n);
    }
  });
}
std::string NotifyButtons::file(const std::string &url) {
  const size_t at = url.find("base64,");
  if (at == url.npos) return h_.icon;
  const std::string png = js::unbase64(std::string_view(url).substr(at + 7)), path = (std::filesystem::u8path(h_.dir) / ("notif-" + sha256Hex(png).substr(0, 16) + ".png")).u8string();
  if (std::find(files_.begin(), files_.end(), path) != files_.end()) return path;
  std::error_code e;
  std::filesystem::create_directories(std::filesystem::u8path(h_.dir), e);
  std::ofstream f(std::filesystem::u8path(path), std::ios::binary | std::ios::trunc);
  f << png;
  f.close();
  if (!f) return h_.icon;
  files_.push_back(path);
  if (files_.size() > 100) std::filesystem::remove(std::filesystem::u8path(files_.front()), e), files_.erase(files_.begin());
  return path;
}
void NotifyButtons::show(One &o) {
  // No --expire-time: the desktop's own decides. The last action is a click on the notification itself.
  std::vector<std::string> c{"notify-send", "--app-name=TwinDesk", "--wait"};
  if (const std::string i = o.note["icon"] ? file(o.note["icon"].s()) : h_.icon; !i.empty()) c.push_back("--icon=" + i);
  const auto &l = o.note["actions"].list();
  for (size_t k = 0; k < l.size() && k < 4; k++) {
    std::string s;
    bool was = false;
    for (const char x : l[k].s()) { // a line's end: a space
      const bool end = x == '\n' || x == '\r';
      if (!end) s += x;
      else if (!was) s += ' ';
      was = end;
    }
    c.push_back("--action=a" + std::to_string(k) + "=" + js::cut(s, 40));
  }
  const std::string title = o.note["title"].s();
  for (const std::string &s : {std::string("--action=default=Open"), std::string("--"), js::cut(title.empty() ? " " : title, 200), js::cut(o.note["body"].s(), 1000)}) c.push_back(s);
  const int id = o.id;
  o.note = Json();
  o.job = h_.run(c, false, [this, id](const std::string &s) {
    for (const auto &x : all_) if (x->id == id && x->out.size() < 4096) x->out += s;
  }, [this, id](int) { over(id); });
  // Desktops that keep them in a list can keep one for days: at most 20 wait, none longer than an hour. What is shown stays.
  o.timer = clock_.after(60 * 60 * 1000, [this, id] {
    for (const auto &x : all_) if (x->id == id && x->job) return x->job->end();
  });
  size_t n = 0;
  for (const auto &x : all_) n += x->job && !x->told;
  if (n > 20) for (const auto &x : all_) if (x->job && !x->told) return x->told = true, x->job->end();
}
void NotifyButtons::over(int id) {
  const auto at = std::find_if(all_.begin(), all_.end(), [&](const auto &x) { return x->id == id; });
  if (at == all_.end()) return;
  const std::unique_ptr<One> o = std::move(*at);
  all_.erase(at);
  clock_.cancel(o->timer);
  std::string key = js::trim(o->out);
  key = key.substr(key.rfind('\n') + 1);
  if (key.size() == 2 && key[0] == 'a' && key[1] >= '0' && key[1] <= '9') h_.noted(id, Json{{"what", "action"}, {"i", key[1] - '0'}});
  else if (key == "default") h_.noted(id, Json{{"what", "click"}});
  h_.noted(id, Json{{"what", "closed"}});
}

} // namespace td
