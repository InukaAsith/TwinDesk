// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "applog.h"
#include "js.h"
#ifdef _WIN32
#include "posix.h"
#endif
#include <chrono>
#include <ctime>

namespace td {

namespace fs = std::filesystem;

namespace {
constexpr int kKeep = 3; // TwinDesk.log and two older ones
constexpr double kVerboseMost = 2 * 60 * 60 * 1000;
constexpr size_t kWaiting = 20000; // lines, while the disk doesn't take any: more are let go

bool milestone(int n) { // a tenth, hundredth, thousandth time
  while (n >= 10 && n % 10 == 0) n /= 10;
  return n == 1;
}
FILE *append(const fs::path &p) {
#ifdef _WIN32
  const int fd = file::open(p.u8string().c_str(), file::kAppend | file::kCreate); // others may delete or rename it meanwhile, as today
  return fd < 0 ? nullptr : _fdopen(fd, "ab");
#else
  return fopen(p.c_str(), "abe");
#endif
}
int64_t sizeOf(const fs::path &p) {
  std::error_code e;
  const auto n = fs::file_size(p, e);
  return e ? 0 : int64_t(n);
}
void shift(const fs::path &from, const fs::path &to) {
  std::error_code e;
  fs::rename(from, to, e); // not there yet
}
bool letter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
} // namespace

std::string AppLog::stamp(int64_t ms) {
  const time_t s = time_t(ms / 1000);
  tm t{};
#ifdef _WIN32
  gmtime_s(&t, &s);
#else
  gmtime_r(&s, &t);
#endif
  char b[80];
  snprintf(b, sizeof b, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, int(ms % 1000));
  return b;
}

AppLog::AppLog(fs::path folder, Options o) : folder_(std::move(folder)), on_(std::move(o)) {
  if (!on_.now) on_.now = [] { return int64_t(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count()); };
  std::error_code e;
  fs::create_directories(folder_, e);
  open();
  thread_ = std::thread([this] { work(); });
}

AppLog::~AppLog() {
  {
    const std::lock_guard<std::mutex> l(lock_);
    over_ = true;
  }
  wake_.notify_all();
  thread_.join();
  shut();
}

void AppLog::work() {
  std::unique_lock<std::mutex> l(lock_);
  for (;;) {
    wake_.wait(l, [this] { return over_ || !lines_.empty(); });
    if (lines_.empty()) return;
    std::deque<Line> now;
    now.swap(lines_);
    busy_ = true;
    l.unlock();
    for (const Line &x : now) x.to == 's' ? putStats(x.text) : x.to == 'c' ? putCrash(x.text) : put(x.text);
    if (file_) fflush(file_);
    l.lock();
    busy_ = false;
    idle_.notify_all();
  }
}

void AppLog::flush() {
  std::unique_lock<std::mutex> l(lock_);
  idle_.wait(l, [this] { return lines_.empty() && !busy_; });
}

void AppLog::write(std::string line, bool crash) {
  if (lines_.size() >= kWaiting && !crash) return;
  lines_.push_back({crash ? 'c' : 'l', std::move(line)});
  wake_.notify_all();
}

// ---- the thread's ----

void AppLog::open() {
  size_ = sizeOf(folder_ / "TwinDesk.log");
  file_ = append(folder_ / "TwinDesk.log");
}
void AppLog::shut() {
  if (file_) fclose(file_);
  file_ = nullptr;
}

void AppLog::put(const std::string &line) {
  if (!file_) return;
  if (size_ + int64_t(line.size()) > on_.most) {
    shut(); // first: Windows doesn't rename an open file
    const auto name = [this](int k) { return folder_ / (k ? "TwinDesk." + std::to_string(k) + ".log" : "TwinDesk.log"); };
    for (int k = kKeep - 1; k > 0; k--) shift(name(k - 1), name(k));
    open();
    if (!file_) return;
  }
  if (fwrite(line.data(), 1, line.size(), file_) == line.size()) size_ += int64_t(line.size());
  else shut(); // a full disk
}

void AppLog::putCrash(const std::string &line) {
  const auto f = folder_ / "crash.log";
  if (sizeOf(f) + int64_t(line.size()) > on_.crashMost) shift(f, folder_ / "crash.1.log");
  if (FILE *o = append(f)) fwrite(line.data(), 1, line.size(), o), fclose(o);
  put(line);
}

void AppLog::putStats(const std::string &line) {
  const auto f = folder_ / "link-stats.log";
  if (sizeOf(f) > on_.crashMost) shift(f, folder_ / "link-stats.1.log");
  if (FILE *o = append(f)) fwrite(line.data(), 1, line.size(), o), fclose(o);
}

// ---- anyone's ----

void AppLog::started(const std::string &what) {
  const std::lock_guard<std::mutex> l(lock_);
  write(at() + " ---- TwinDesk " + what + " ----\n");
}

// Links are cut short: they can carry codes.
void AppLog::handover(const std::vector<std::string> &arguments) {
  std::string all;
  for (size_t k = 0; k < arguments.size(); k++) {
    const std::string &a = arguments[k];
    size_t n = 0;
    if (!a.empty() && letter(a[0])) for (n = 1; n < a.size() && (letter(a[n]) || (a[n] >= '0' && a[n] <= '9') || a[n] == '+' || a[n] == '.' || a[n] == '-');) n++;
    const bool link = n && n < a.size() && a[n] == ':' && !(n == 1 && a.size() > 2 && (a[2] == '\\' || a[2] == '/'));
    all += (k ? " " : "") + (link ? a.substr(0, n + 1) + "…" : a);
  }
  all = js::cut(all, 200);
  const std::lock_guard<std::mutex> l(lock_);
  write(at() + " ---- TwinDesk is already running here: this start (" + (all.empty() ? "no arguments" : all) + ") hands over to it and quits ----\n");
}

void AppLog::say(const std::string &line, Level level) {
  static const char *const words[] = {"", "WARN ", "ERROR ", "DEBUG "};
  const std::string text = words[level] + line;
  {
    const std::lock_guard<std::mutex> l(lock_);
    if (text == last_) {
      if (!repeats_) firstAt_ = at();
      if (++repeats_ >= 10 && milestone(repeats_)) {
        write(at() + " (the line above " + std::to_string(repeats_) + " more times so far, since " + firstAt_ + ")\n");
        told_ = repeats_;
      }
      return;
    }
    if (repeats_ > told_) write(at() + " (the line above " + std::to_string(repeats_) + " more time" + (repeats_ == 1 ? "" : "s") + " since " + firstAt_ + ")\n");
    repeats_ = told_ = 0;
    last_ = text;
    write(at() + " " + text + "\n");
  }
  if (on_.terminal) on_.terminal(line);
}

void AppLog::crash(const std::string &kind, const std::string &detail) {
  const std::string key = kind + ": " + detail.substr(0, detail.find('\n'));
  {
    const std::lock_guard<std::mutex> l(lock_);
    const std::string now = at();
    const auto was = crashes_.find(key);
    if (was != crashes_.end()) {
      if (!milestone(++was->second.count)) return;
      write(now + " [crash] " + key + " (repeated " + std::to_string(was->second.count) + " times since " + was->second.first + ")\n", true);
    } else {
      crashes_[key] = {1, now};
      write(now + " [crash] " + kind + ": " + detail + "\n", true);
    }
  }
  flush();
}

void AppLog::stats(const std::string &line) {
  const std::lock_guard<std::mutex> l(lock_);
  if (lines_.size() < kWaiting) lines_.push_back({'s', at() + " " + line + "\n"}), wake_.notify_all();
}

Json AppLog::verbose(const std::vector<std::string> &tags, double until) {
  std::string on;
  {
    const std::lock_guard<std::mutex> l(lock_);
    const double now = double(on_.now());
    until = std::min(std::isnan(until) ? 0 : until, now + kVerboseMost);
    tags_.clear();
    if (until > now) for (const auto &t : tags) {
      if (t.empty() || std::any_of(tags_.begin(), tags_.end(), [&](const auto &x) { return x.first == t; })) continue;
      tags_.emplace_back(t, until);
      on += (on.empty() ? "" : ", ") + t;
    }
    loud_ = !tags_.empty();
  }
  say(on.empty() ? "[debug] verbose log off" : "[debug] verbose log: " + on + " until " + stamp(int64_t(until)));
  return verbose();
}

Json AppLog::verbose() const {
  const std::lock_guard<std::mutex> l(lock_);
  const double now = double(on_.now());
  Json::List on;
  for (const auto &t : tags_) if (t.second > now) on.push_back(t.first);
  return Json{{"tags", on}, {"until", on.empty() ? 0 : tags_[0].second}};
}

bool AppLog::verboseOn(const std::string &tag) {
  if (!loud_) return false;
  {
    const std::lock_guard<std::mutex> l(lock_);
    const auto find = [this](const std::string &t) { return std::find_if(tags_.begin(), tags_.end(), [&](const auto &x) { return x.first == t; }); };
    auto it = find(tag);
    if (it == tags_.end()) it = find("all");
    if (it == tags_.end()) return false;
    if (double(on_.now()) <= it->second) return true;
    tags_.clear(), loud_ = false;
  }
  say("[debug] verbose log off (its time is up)");
  return false;
}

// ---- the link's line ----

namespace {
constexpr int kLine = 30000, kBeat = 10;
double part(const std::vector<double> &sorted, double p) { return sorted[std::min(sorted.size() - 1, size_t(double(sorted.size() - 1) * p + 0.5))]; }
} // namespace

bool LinkStats::wanted() {
  const char *v = getenv("TWINDESK_LINK_STATS");
  return v && std::string(v) == "1";
}
LinkStats::LinkStats(Clock &clock, AppLog &log, std::function<std::optional<Sample>()> sample, std::function<double()> moves)
    : clock_(clock), log_(log), sample_(std::move(sample)), moves_(std::move(moves)), was_(moves_()), since_(clock_.now()) {
  timer_ = clock_.after(1000, [this] { second(); });
  due_ = clock_.now() + kBeat, beat_ = clock_.after(kBeat, [this] { beat(); });
}
LinkStats::~LinkStats() { clock_.cancel(timer_), clock_.cancel(beat_); }

void LinkStats::beat() {
  const int64_t now = clock_.now();
  late_.push_back(double(std::max<int64_t>(0, now - due_)));
  due_ = now + kBeat, beat_ = clock_.after(kBeat, [this] { beat(); });
}

void LinkStats::second() {
  timer_ = clock_.after(1000, [this] { second(); });
  if (const auto s = sample_()) {
    seen_++;
    if (s->rtt && *s->rtt >= 0) rtts_.push_back(*s->rtt);
    if (s->lane && *s->lane >= 0) lanes_.push_back(*s->lane);
    queued_ = std::max(queued_, s->queued);
  }
  const int64_t now = clock_.now();
  if (now - since_ < kLine) return;
  if (seen_) {
    for (auto *l : {&rtts_, &lanes_, &late_}) std::sort(l->begin(), l->end());
    char b[120];
    std::string t = "[link] rtt –";
    if (!rtts_.empty()) t = "[link] rtt p50 " + Json::number(part(rtts_, 0.5)) + " ms / p95 " + Json::number(part(rtts_, 0.95)) + " ms / p99 " + Json::number(part(rtts_, 0.99)) + " ms / max " + Json::number(rtts_.back()) + " ms";
    if (!lanes_.empty()) snprintf(b, sizeof b, ", lane p50 %.1f ms / max %.1f ms", lanes_[(lanes_.size() - 1) / 2], lanes_.back()), t += b;
    t += ", kvm moves " + Json::number(std::floor((moves_() - was_) / (double(now - since_) / 1000) + 0.5)) + "/s, queued max " + Json::number(queued_) + " bytes";
    if (!late_.empty()) snprintf(b, sizeof b, ", loop p99 %.1f ms / max %.1f ms", part(late_, 0.99), late_.back()), t += b;
    log_.stats(t);
  }
  rtts_.clear(), lanes_.clear(), late_.clear();
  queued_ = 0, seen_ = 0, was_ = moves_(), since_ = now;
}

} // namespace td
