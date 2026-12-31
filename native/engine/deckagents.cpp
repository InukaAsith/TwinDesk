// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "deckagents.h"
#include "deckmodel.h"
#include "js.h"
#include "places.h"
#include "posix.h"
#include <algorithm>
#include <cmath>
#include <ctime>
#include <filesystem>
#include <memory>

namespace td::agents {
namespace {

constexpr double kRecent = 6 * 3600e3, kStall = 10 * 60e3, kWindow = 5 * 3600e3;
constexpr size_t kSessions = 12, kTail = 192 * 1024;
constexpr double kHour = 3600e3;

Json none() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
bool object(const Json &v) { return v.kind() == Json::Object; }
bool text(const Json &v) { return v.kind() == Json::String; }
double round(double v) { return std::floor(v + 0.5); }

// How long the white space at k is, as JavaScript's \s has it; 0: none.
size_t space(const std::string &s, size_t k) {
  const auto c = [&](size_t n) { return k + n < s.size() ? uint8_t(s[k + n]) : 0; };
  if (c(0) == ' ' || (c(0) >= 9 && c(0) <= 13)) return 1;
  if (c(0) == 0xc2 && c(1) == 0xa0) return 2;
  if (c(0) == 0xe1 && c(1) == 0x9a && c(2) == 0x80) return 3;
  if (c(0) == 0xe2 && c(1) == 0x80 && ((c(2) >= 0x80 && c(2) <= 0x8a) || c(2) == 0xa8 || c(2) == 0xa9 || c(2) == 0xaf)) return 3;
  if ((c(0) == 0xe2 && c(1) == 0x81 && c(2) == 0x9f) || (c(0) == 0xe3 && c(1) == 0x80 && c(2) == 0x80) || (c(0) == 0xef && c(1) == 0xbb && c(2) == 0xbf)) return 3;
  return 0;
}
std::string brief(const Json &v, size_t n = 80) { // on one line
  if (!js::truthy(v)) return "";
  const std::string s = js::str(v);
  std::string o;
  bool gap = false;
  for (size_t k = 0; k < s.size();) {
    if (const size_t w = space(s, k)) {
      gap = true, k += w;
      continue;
    }
    if (std::exchange(gap, false) && !o.empty()) o += ' ';
    o += s[k++];
  }
  return js::cut(o, n);
}
Json line(const std::string &l) {
  Json v;
  return !l.empty() && l[0] == '{' && Json::parse(l, v) ? v : Json();
}

// Date.parse of what the programs and GitHub write (2026-01-02T03:04:05.678Z); 0: not one.
int64_t when(const Json &v) {
  if (!text(v)) return 0;
  const std::string &s = v.s();
  size_t k = 0;
  const auto num = [&](size_t digits, int &o) {
    o = 0;
    for (size_t n = 0; n < digits; n++, k++) {
      if (k >= s.size() || s[k] < '0' || s[k] > '9') return false;
      o = o * 10 + (s[k] - '0');
    }
    return true;
  };
  const auto is = [&](char c) { return k < s.size() && s[k] == c && (k++, true); };
  int y, m, d, h = 0, min = 0, sec = 0, ms = 0, off = 0;
  if (!num(4, y) || !is('-') || !num(2, m) || !is('-') || !num(2, d) || !is('T') || !num(2, h) || !is(':') || !num(2, min)) return 0;
  if (is(':')) {
    if (!num(2, sec)) return 0;
    if (is('.')) {
      int n = 0, scale = 100;
      for (; k < s.size() && s[k] >= '0' && s[k] <= '9'; k++, n++) ms += (s[k] - '0') * scale, scale /= 10;
      if (!n) return 0;
    }
  }
  if (!is('Z')) {
    const bool minus = is('-');
    int oh, om;
    if ((!minus && !is('+')) || !num(2, oh) || !is(':') || !num(2, om) || oh > 23 || om > 59) return 0;
    off = (minus ? -1 : 1) * (oh * 60 + om);
  }
  if (k != s.size() || m < 1 || m > 12 || d < 1 || d > 31 || min > 59 || sec > 59 || h > 24 || (h == 24 && (min || sec || ms))) return 0;
  // Days since 1970 (Howard Hinnant's).
  const int yy = m <= 2 ? y - 1 : y, era = yy / 400, yoe = yy - era * 400, doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const int64_t day = int64_t(era) * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  return ((day * 24 + h) * 60 + min - off) * 60000 + sec * 1000 + ms;
}

bool among(const std::string &hay, const char *needle) { return places::lower(hay).find(needle) != std::string::npos; }
int64_t limitAt(const std::string &s) { // "…|1790000000": when it's over, s
  for (size_t at = s.find('|'); at != std::string::npos; at = s.find('|', at + 1)) {
    const size_t e = std::min(s.find_first_not_of("0123456789", at + 1), s.size());
    if (e - at != 11 || (e < s.size() && (isalpha(static_cast<unsigned char>(s[e])) || s[e] == '_'))) continue;
    return strtoll(s.c_str() + at + 1, nullptr, 10);
  }
  return 0;
}

// A log's first or last bytes, as lines; false: it can't be read.
Lines split(const std::string &s) {
  Lines o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find('\n', at), s.size());
    o.push_back(s.substr(at, e - at)), at = e + 1;
  }
  return o;
}
bool part(const std::string &path, int64_t from, size_t bytes, std::string &o) {
  const int fd = file::open(path.c_str(), file::kRead);
  if (fd < 0) return false;
  o.assign(bytes, 0);
  size_t n = 0;
  ssize_t r = 0;
  while (n < bytes && (r = file::pread(fd, o.data() + n, bytes - n, from + int64_t(n))) > 0) n += size_t(r);
  file::close(fd);
  return r >= 0;
}
bool tail(const std::string &path, int64_t size, Lines &o, size_t bytes = kTail) {
  const size_t n = size_t(std::min<int64_t>(size, int64_t(bytes)));
  std::string s;
  if (!part(path, size - int64_t(n), n, s)) return false;
  s = js::utf8(s);
  if (int64_t(n) < size) s.erase(0, s.find('\n') + 1);
  return o = split(s), true;
}
bool head(const std::string &path, int64_t size, Lines &o) {
  std::string s;
  if (!part(path, 0, size_t(std::min<int64_t>(size, 16 * 1024)), s)) return false;
  return o = split(js::utf8(s)), true;
}

struct Entry {
  std::string name;
  bool folder, plain;
};
std::vector<Entry> ls(const std::string &dir) {
  std::vector<Entry> o;
  std::error_code e;
  for (std::filesystem::directory_iterator it(std::filesystem::u8path(dir), e), end; !e && it != end; it.increment(e)) {
    std::error_code x;
    const auto st = it->symlink_status(x);
    o.push_back({it->path().filename().u8string(), std::filesystem::is_directory(st), std::filesystem::is_regular_file(st)});
  }
  std::sort(o.begin(), o.end(), [](const Entry &a, const Entry &b) { return a.name < b.name; });
  return o;
}
bool ends(const std::string &s, const std::string &e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); }

std::string env(const char *k) {
  const char *v = getenv(k);
  return v ? v : "";
}
std::string home() {
#ifdef _WIN32
  return env("USERPROFILE");
#else
  return env("HOME");
#endif
}

} // namespace

std::string claudeDir() { return places::join(env("CLAUDE_CONFIG_DIR").empty() ? places::join(home(), ".claude") : env("CLAUDE_CONFIG_DIR"), "projects"); }
std::string codexDir() { return places::join(env("CODEX_HOME").empty() ? places::join(home(), ".codex") : env("CODEX_HOME"), "sessions"); }

// ---- one session from the end of its log ----

Json claudeSession(const Lines &lines, double mtime, int64_t now) {
  Json cwd, branch, title, prompt, last, limit;
  for (const std::string &l : lines) {
    const Json e = line(l);
    if (!object(e)) continue;
    if (js::truthy(e["cwd"])) cwd = e["cwd"];
    if (js::truthy(e["gitBranch"])) branch = e["gitBranch"];
    if (e["type"].is("summary") && js::truthy(e["summary"])) title = e["summary"];
    if (e["type"].is("custom-title") && js::truthy(e["customTitle"])) title = e["customTitle"];
    const bool user = e["type"].is("user"), assistant = e["type"].is("assistant");
    if ((!user && !assistant) || js::truthy(e["isMeta"])) continue;
    const Json &c = e["message"]["content"];
    if (user && !js::truthy(e["isSidechain"])) {
      Json said = text(c) ? c : Json();
      for (const Json &x : c.list()) if (x["type"].is("text")) {
        said = x["text"];
        break;
      }
      if (js::truthy(said)) {
        const std::string s = js::str(said);
        size_t k = 0;
        while (const size_t w = space(s, k)) k += w;
        if ((k >= s.size() || s[k] != '<') && s.compare(0, 31, "This session is being continued")) prompt = said;
      }
    }
    if (assistant) for (const Json &x : c.list()) {
      const std::string s = x["type"].is("text") && js::truthy(x["text"]) ? js::str(x["text"]) : "";
      if (!among(s, "usage limit") && !among(s, "limit reached")) continue;
      limit = Json{{"at", when(e["timestamp"])}, {"resets", limitAt(s) * 1000}};
    }
    last = e;
  }
  if (!object(last)) return Json();
  const Json &c = last["message"]["content"];
  const bool tool = std::any_of(c.list().begin(), c.list().end(), [](const Json &x) { return x["type"].is("tool_use"); });
  if (last["type"].is("assistant") && !tool && !js::truthy(last["message"])) return Json(); // not a log of theirs
  if (js::truthy(cwd) && !text(cwd)) return Json();
  const Json &stop = last["message"]["stop_reason"];
  const bool ended = last["type"].is("assistant") && !tool && (!js::truthy(stop) || stop.is("end_turn"));
  const double quiet = double(now) - mtime;
  return Json{{"tool", "claude"}, {"project", places::base(cwd.s())}, {"branch", brief(branch, 60)}, {"title", brief(js::truthy(title) ? title : prompt)},
      {"state", ended ? "waiting" : quiet > kStall ? "idle" : "working"}, {"ago", std::max(0.0, quiet)}, {"limit", limit}};
}

Json codexSession(const Lines &first, const Lines &lines, double mtime, int64_t now) {
  Json cwd = "", title, limits;
  std::string state;
  int64_t at = 0;
  for (const std::string &l : first) {
    const Json e = line(l);
    if (!e["type"].is("session_meta") || !js::truthy(e["payload"])) continue;
    if (js::truthy(e["payload"]["cwd"])) cwd = e["payload"]["cwd"];
    break;
  }
  for (const std::string &l : lines) {
    const Json e = line(l);
    const Json &p = e["payload"];
    if (!js::truthy(p)) continue;
    if (e["type"].is("turn_context") && js::truthy(p["cwd"])) cwd = p["cwd"];
    if (!e["type"].is("event_msg")) continue;
    const Json &t = p["type"];
    if (t.is("user_message") && js::truthy(p["message"])) title = p["message"];
    if (t.is("task_started")) state = "working";
    if (t.is("task_complete") || t.is("turn_aborted")) state = "waiting";
    if (t.is("agent_message") && state.empty()) state = "waiting";
    if (t.is("token_count") && js::truthy(p["rate_limits"])) limits = p["rate_limits"], at = when(e["timestamp"]);
  }
  if ((!js::truthy(cwd) && !js::truthy(title)) || !text(cwd)) return Json();
  const double quiet = double(now) - mtime;
  if (state != "waiting") state = quiet > kStall ? "idle" : "working";
  return Json{{"tool", "codex"}, {"project", places::base(cwd.s())}, {"branch", ""}, {"title", brief(title)}, {"state", state}, {"ago", std::max(0.0, quiet)}, {"limits", limits}, {"limitsAt", at}};
}

// Claude Code's five-hour windows: one starts at the hour of a message after the last one ended.
int64_t claudeWindow(std::vector<int64_t> times, int64_t now) {
  std::sort(times.begin(), times.end());
  int64_t start = 0;
  for (const int64_t t : times) if (!start || double(t) >= double(start) + kWindow) start = int64_t(std::floor(double(t) / kHour) * kHour);
  return start && double(now) < double(start) + kWindow ? start : 0;
}

Json::List codexUsage(const Json &limits, double at, int64_t now) {
  Json::List o;
  for (const auto &[key, label] : {std::pair<const char *, const char *>{"primary", "5-hour"}, {"secondary", "Weekly"}}) {
    const Json &r = limits[key];
    if (r.kind() != Json::Object && r.kind() != Json::Array) continue;
    const double m = deck::numberOf(r, "window_minutes"), mins = std::isnan(m) ? 0 : m;
    const std::string name = !mins ? label : mins <= 360 ? Json::number(round(mins / 60)) + "-hour" : mins >= 10000 ? "Weekly" : Json::number(round(mins / 1440)) + "-day";
    const double resets = js::truthy(r["resets_at"]) ? deck::numberOf(r, "resets_at") * 1000 : r.has("resets_in_seconds") ? at + deck::numberOf(r, "resets_in_seconds") * 1000 : 0;
    const bool known = resets && !std::isnan(resets);
    const double percent = deck::numberOf(r, "used_percent");
    const Json used = std::isfinite(percent) ? Json(std::max(0.0, std::min(1.0, percent / 100))) : Json();
    if (known && resets < double(now)) continue; // that window is over
    o.push_back(Json{{"tool", "codex"}, {"label", name}, {"used", used}, {"left", known ? Json(resets - double(now)) : Json()}, {"limited", used.kind() == Json::Number && used.num() >= 1}});
  }
  return o;
}

// ---- the logs ----

std::vector<Logs::File> Logs::claude(double ms, int64_t now) const { // changed in the last ms, newest first
  std::vector<File> o;
  for (const Entry &d : ls(claude_)) {
    if (!d.folder) continue;
    const std::string dir = places::join(claude_, d.name);
    for (const Entry &f : ls(dir)) {
      if (!f.plain || !ends(f.name, ".jsonl")) continue;
      const std::string p = places::join(dir, f.name);
      if (const places::Stat s = places::look(p); s.there && double(now) - double(s.mtime) < ms) o.push_back({p, double(s.mtime), s.size});
    }
  }
  std::stable_sort(o.begin(), o.end(), [](const File &a, const File &b) { return a.mtime > b.mtime; });
  return o;
}
std::vector<Logs::File> Logs::codex(double ms, int64_t now) const {
  std::vector<File> o;
  for (int back = 0; back <= std::ceil(ms / 86400e3); back++) {
    const time_t t = time_t((now - int64_t(back) * 86400000) / 1000);
    tm d{};
#ifdef _WIN32
    localtime_s(&d, &t);
#else
    localtime_r(&t, &d);
#endif
    const auto two = [](int n) { return (n < 10 ? "0" : "") + std::to_string(n); };
    const std::string dir = places::join(places::join(places::join(codex_, std::to_string(d.tm_year + 1900)), two(d.tm_mon + 1)), two(d.tm_mday));
    for (const Entry &f : ls(dir)) {
      if (!f.plain || !ends(f.name, ".jsonl")) continue;
      const std::string p = places::join(dir, f.name);
      if (const places::Stat s = places::look(p); s.there && double(now) - double(s.mtime) < ms) o.push_back({p, double(s.mtime), s.size});
    }
  }
  std::stable_sort(o.begin(), o.end(), [](const File &a, const File &b) { return a.mtime > b.mtime; });
  return o;
}

Json Logs::one(const File &f, bool claude, int64_t now) {
  const auto was = seen_.find(f.path);
  if (was != seen_.end() && was->second.mtime == f.mtime && was->second.size == f.size) {
    Json s = was->second.s;
    if (!object(s)) return s;
    const double quiet = double(now) - f.mtime;
    s.set("ago", std::max(0.0, quiet));
    if (s["state"].is("working") && quiet > kStall) s.set("state", "idle");
    return s;
  }
  Json s;
  if (Lines first, last; (claude || head(f.path, f.size, first)) && tail(f.path, f.size, last)) s = claude ? claudeSession(last, f.mtime, now) : codexSession(first, last, f.mtime, now);
  seen_[f.path] = {f.mtime, f.size, s};
  return s;
}

// Claude Code's window from every log of the last hours (the assistant's messages' times): read again at most once a minute.
Json::List Logs::claudeUsage(const std::vector<File> &files, const Json &limit, int64_t now) {
  if (now - usageAt_ > 60000) {
    usageAt_ = now;
    std::vector<int64_t> times;
    const double since = double(now) - kWindow * 2;
    size_t n = 0;
    for (const File &f : files) {
      if (double(now) - f.mtime >= kWindow * 2) continue;
      if (n++ == 30) break;
      Lines l;
      if (tail(f.path, f.size, l, 2 * 1024 * 1024)) for (const std::string &x : l) {
        if (x.find("\"assistant\"") == std::string::npos) continue;
        const Json e = line(x);
        const int64_t t = e["type"].is("assistant") ? when(e["timestamp"]) : 0;
        if (t && double(t) > since) times.push_back(t);
      }
    }
    window_ = claudeWindow(std::move(times), now);
  }
  const auto row = [](Json used, double left, bool limited) { return Json::List{Json{{"tool", "claude"}, {"label", "5-hour"}, {"used", used}, {"left", left}, {"limited", limited}}}; };
  if (object(limit) && limit["resets"].num() > double(now)) return row(1, limit["resets"].num() - double(now), true);
  if (!window_) return {};
  return row(Json(), double(window_) + kWindow - double(now), object(limit) && limit["at"].num() > double(window_));
}

Json Logs::read(bool quota, int64_t now) {
  const std::vector<File> cf = claude(kRecent * 2, now), xf = codex(kRecent, now);
  Json::List cs, xs;
  size_t n = 0;
  for (const File &f : cf) if (double(now) - f.mtime < kRecent && n++ < kSessions) if (Json s = one(f, true, now); object(s)) cs.push_back(std::move(s));
  for (size_t k = 0; k < std::min(xf.size(), kSessions); k++) if (Json s = one(xf[k], false, now); object(s)) xs.push_back(std::move(s));
  Json::List all = cs, usage;
  all.insert(all.end(), xs.begin(), xs.end());
  std::stable_sort(all.begin(), all.end(), [](const Json &a, const Json &b) { return a["ago"].num() < b["ago"].num(); });
  if (all.size() > kSessions) all.resize(kSessions);
  if (quota) {
    const Json *limit = nullptr, *codex = nullptr; // the latest of each
    for (const Json &s : cs) if (object(s["limit"]) && (!limit || s["limit"]["at"].num() > (*limit)["at"].num())) limit = &s["limit"];
    for (const Json &s : xs) if (js::truthy(s["limits"]) && (!codex || s["limitsAt"].num() > (*codex)["limitsAt"].num())) codex = &s;
    if (!cf.empty()) usage = claudeUsage(cf, limit ? *limit : Json(), now);
    if (codex) for (Json &u : codexUsage((*codex)["limits"], (*codex)["limitsAt"].num(), now)) usage.push_back(std::move(u));
  }
  for (auto s = seen_.begin(); s != seen_.end();) {
    const auto here = [&](const std::vector<File> &l) { return std::any_of(l.begin(), l.end(), [&](const File &f) { return f.path == s->first; }); };
    s = here(cf) || here(xf) ? std::next(s) : seen_.erase(s);
  }
  Json::List shown;
  for (const Json &s : all) shown.push_back(Json{{"tool", s["tool"]}, {"project", s["project"]}, {"branch", s["branch"]}, {"title", s["title"]}, {"state", s["state"]}, {"ago", round(s["ago"].num())}});
  for (Json &u : usage) if (u["left"].kind() == Json::Number) u.set("left", round(u["left"].num()));
  return Json{{"sessions", std::move(shown)}, {"usage", std::move(usage)}};
}

// ---- GitHub Actions ----

Json Builds::look(const std::string &repo, const std::string &branch, bool token, int status, const std::string &body, const Json &was) const {
  const auto bad = [&](const std::string &why, bool keep) {
    Json o = keep && object(was) ? was : none();
    o.set("repo", repo), o.set("branch", branch), o.set("error", why);
    return o;
  };
  if (status == 404) return bad(token ? "Repository not found" : "Not found. A private repository needs a token", false);
  if (status == 403 || status == 429) return bad("GitHub’s limit for now, trying again soon", true);
  if (status && (status < 200 || status > 299)) return bad("GitHub answered " + std::to_string(status), false);
  Json r;
  if (!status || !Json::parse(body, r) || r.kind() == Json::Null) return bad("GitHub can’t be reached", true);
  const Json &runs = r["workflow_runs"], &x = runs.at(0);
  if (!js::truthy(x)) return bad("No workflow runs yet", false);
  const std::string url = x["html_url"].s();
  Json::List all;
  for (const Json &y : runs.list()) all.push_back(js::truthy(y["conclusion"]) ? y["conclusion"] : y["status"]);
  Json o{{"repo", repo}, {"branch", js::truthy(x["head_branch"]) ? x["head_branch"] : Json(branch)}, {"name", brief(x["name"], 60)}, {"title", brief(js::truthy(x["display_title"]) ? x["display_title"] : x["head_commit"]["message"], 100)}};
  if (x.has("status")) o.set("status", x["status"]);
  o.set("conclusion", js::truthy(x["conclusion"]) ? x["conclusion"] : Json("")), o.set("at", when(js::truthy(x["run_started_at"]) ? x["run_started_at"] : x["created_at"]));
  o.set("url", url.compare(0, 19, "https://github.com/") ? "" : url), o.set("runs", std::move(all));
  return o;
}

void Builds::ask(const std::string &repo, const std::string &branch, const std::string &token, Done done) {
  const std::string key = repo + "#" + branch;
  // How long ago: the device's clock may differ from this computer's.
  const Done told = [now = on_.now, done = std::move(done)](const Json &v) {
    if (!js::truthy(v["at"])) return done(v);
    Json o = none();
    for (const auto &[k, x] : v.map()) if (k != "at") o.set(k, x);
    o.set("ago", std::max(0.0, double(now()) - v["at"].num()));
    done(o);
  };
  Kept &c = kept_[key];
  if (c.asking) return c.waiting.push_back(told);
  if (object(c.v) && on_.now() - c.at < (token.empty() ? 90000 : 30000)) return told(c.v);
  c.asking = true, c.waiting.push_back(told);
  std::string q = "per_page=6";
  if (!branch.empty()) {
    q += "&branch=";
    for (const char ch : branch) {
      static const char hex[] = "0123456789ABCDEF";
      const auto u = static_cast<unsigned char>(ch);
      if ((u >= '0' && u <= '9') || (u >= 'A' && u <= 'Z') || (u >= 'a' && u <= 'z') || ch == '*' || ch == '-' || ch == '.' || ch == '_') q += ch;
      else if (ch == ' ') q += '+';
      else q += '%', q += hex[u >> 4], q += hex[u & 15];
    }
  }
  Headers h{{"Accept", "application/vnd.github+json"}, {"User-Agent", "TwinDesk"}, {"X-GitHub-Api-Version", "2022-11-28"}};
  if (!token.empty()) h.emplace_back("Authorization", "Bearer " + token);
  on_.get("https://api.github.com/repos/" + repo + "/actions/runs?" + q, std::move(h), [this, key, repo, branch, token = !token.empty(), alive = std::weak_ptr<bool>(alive_)](int status, const std::string &body) {
    if (alive.expired()) return;
    Kept &k = kept_[key];
    k.v = look(repo, branch, token, status, body, k.v), k.at = on_.now(), k.asking = false;
    const Json v = k.v;
    for (const Done &d : std::exchange(k.waiting, {})) d(v);
  });
}

} // namespace td::agents
