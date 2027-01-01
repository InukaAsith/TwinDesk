// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "updates.h"
#include "js.h"

namespace td {
namespace {

const std::string kRepo = "InukaAsith/TwinDesk", kReleases = "https://github.com/" + kRepo + "/releases";
constexpr int kFirst = 15 * 1000, kEvery = 6 * 60 * 60 * 1000, kIdle = 5 * 60;

bool digit(char c) { return c >= '0' && c <= '9'; }
bool digits(const std::string &s) { return !s.empty() && std::all_of(s.begin(), s.end(), digit); }
char low(char c) { return c >= 'A' && c <= 'Z' ? char(c | 32) : c; }
std::string lower(std::string s) {
  for (char &c : s) c = low(c);
  return s;
}
std::vector<std::string> split(const std::string &s) {
  std::vector<std::string> o(1);
  for (const char c : s) c == '.' ? void(o.emplace_back()) : void(o.back() += c);
  return o;
}
std::string bare(std::string v) { return !v.empty() && low(v[0]) == 'v' ? v.substr(1) : v; }
const Json &either(const Json &a, const Json &b) { return js::truthy(a) ? a : b; }

} // namespace

namespace version {

std::optional<Version> parse(const std::string &text) {
  const auto space = [](char c) { return c == ' ' || (c >= '\t' && c <= '\r'); };
  size_t k = 0, end = text.size();
  while (k < end && space(text[k])) k++;
  while (end > k && space(text[end - 1])) end--;
  if (k < end && low(text[k]) == 'v') k++;
  Version o;
  for (;;) { // 1 to 4 numbers
    const size_t was = k;
    uint64_t n = 0;
    for (; k < end && digit(text[k]); k++) if (n <= (uint64_t(1) << 53)) n = n * 10 + uint64_t(text[k] - '0');
    if (k == was || n > (uint64_t(1) << 53) - 1) return {};
    o.nums.push_back(n);
    if (k == end || text[k] != '.') break;
    if (o.nums.size() == 4) return {};
    k++;
  }
  const auto words = [&](std::string &all) { // a.b-c.1: none empty
    const size_t was = k;
    for (size_t part = k;; k++) {
      const char c = k < end ? text[k] : 0;
      if (digit(c) || (low(c) >= 'a' && low(c) <= 'z') || c == '-') continue;
      if (k == part) return false;
      if (c != '.') break;
      part = k + 1;
    }
    all = text.substr(was, k - was);
    return true;
  };
  std::string build;
  if (k < end && text[k] == '-' && (k++, !words(o.pre))) return {};
  if (k < end && text[k] == '+' && (k++, !words(build))) return {};
  if (k != end) return {};
  if (!o.pre.empty()) for (const auto &p : split(o.pre)) if (p.size() > 1 && p[0] == '0' && digits(p)) return {};
  return o;
}

int compare(const std::string &a, const std::string &b) {
  const auto x = parse(a), y = parse(b);
  if (!x || !y) return 0;
  for (size_t k = 0; k < std::max(x->nums.size(), y->nums.size()); k++) {
    const uint64_t m = k < x->nums.size() ? x->nums[k] : 0, n = k < y->nums.size() ? y->nums[k] : 0;
    if (m != n) return m < n ? -1 : 1;
  }
  if (x->pre == y->pre) return 0;
  if (x->pre.empty()) return 1; // the version itself comes after those before it
  if (y->pre.empty()) return -1;
  const auto p = split(x->pre), q = split(y->pre);
  for (size_t k = 0; k < std::max(p.size(), q.size()); k++) {
    if (k >= p.size()) return -1;
    if (k >= q.size()) return 1;
    if (p[k] == q[k]) continue;
    const bool m = digits(p[k]), n = digits(q[k]);
    if (m != n) return m ? -1 : 1;
    if (m && p[k].size() != q[k].size()) return p[k].size() < q[k].size() ? -1 : 1; // of any length
    return p[k] < q[k] ? -1 : 1;
  }
  return 0;
}

Json pick(const Json &assets, const std::string &platform, const std::string &arch, const std::string &prefer, bool full) {
  const auto has = [](const std::string &n, std::string_view w) { return n.find(w) != std::string::npos; };
  const auto ends = [](const std::string &n, std::string_view w) { return n.size() >= w.size() && n.compare(n.size() - w.size(), w.size(), w) == 0; };
  const auto any = [&](const std::string &n, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *w) { return has(n, w); }); };
  using Kind = std::function<bool(const std::string &)>;
  const auto end = [&](const char *w) -> Kind { return [&, w](const std::string &n) { return ends(n, w); }; };
  const auto exe = [&](const char *w) -> Kind { return [&, w](const std::string &n) { return ends(n, ".exe") && has(n.substr(0, n.size() - 4), w); }; };
  std::vector<Kind> kinds;
  if (platform == "mac") kinds = {end(".dmg"), [&](const std::string &n) { return ends(n, ".zip") && any(n.substr(0, n.size() - 4), {"mac", "darwin", "osx"}); }};
  if (platform == "win") kinds = prefer == "portable" ? std::vector<Kind>{exe("portable"), exe("setup"), end(".exe")} : std::vector<Kind>{exe("setup"), end(".exe"), end(".msi")};
  if (platform == "linux") kinds = {end(".appimage"), end(".deb")};
  if (platform == "linux" && prefer == "deb") std::swap(kinds[0], kinds[1]);

  const auto ours = [&](const std::string &n) {
    if (arch == "arm64") return any(n, {"arm64", "aarch64", "apple", "silicon", "universal"});
    if (arch == "x64") return any(n, {"x64", "x86_64", "amd64", "intel", "universal"});
    if (arch != "ia32") return false;
    for (size_t at = n.find("x86"); at != std::string::npos; at = n.find("x86", at + 1)) if (n.compare(at, 6, "x86_64") != 0) return true;
    return any(n, {"ia32", "i386", "i686"});
  };
  const auto others = [&](const std::string &n) {
    if (arch == "arm64") return any(n, {"x64", "x86_64", "amd64", "intel", "ia32", "i386", "i686"});
    if (arch == "x64") return any(n, {"arm64", "aarch64", "armv7", "ia32", "i386", "i686"});
    return arch == "ia32" && any(n, {"arm64", "aarch64", "x64", "x86_64", "amd64"});
  };
  for (const auto &kind : kinds) {
    const Json *mine = nullptr, *neutral = nullptr;
    for (const Json &a : assets.list()) {
      if (!js::truthy(a["name"]) || !js::truthy(a["browser_download_url"])) continue;
      const std::string n = lower(js::str(a["name"]));
      if (has(n, "fullkvm") != full || (prefer != "portable" && has(n, "portable")) || !kind(n)) continue;
      if (!mine && ours(n)) mine = &a;
      if (!neutral && !others(n)) neutral = &a;
    }
    if (const Json *a = mine ? mine : neutral) return Json{{"name", (*a)["name"]}, {"url", (*a)["browser_download_url"]}, {"size", either((*a)["size"], 0)}, {"digest", (*a)["digest"].s()}};
  }
  return Json();
}

} // namespace version

Updates::Updates(Clock &clock, Options o, Hooks h, std::unique_ptr<Self> self) : clock_(clock), o_(std::move(o)), h_(std::move(h)), self_(o_.store ? nullptr : std::move(self)) {
  if (self_) self_->markStarted(); // this version is up: an update that waits to know keeps it
  status_ = Json{{"checking", false}, {"latest", Json()}, {"name", ""}, {"available", false}, {"error", ""}, {"checkedAt", 0}, {"releaseUrl", kReleases}, {"releaseNotes", ""},
      {"publishedAt", ""}, {"download", Json()}, {"noReleases", false}, {"skipped", false}, {"promptUpdate", false},
      // Here: stage "", "downloading", "ready" (waits to be installed), "installing"
      {"canInstall", self_ && !self_->kind().empty()}, {"stage", ""}, {"progress", 0}, {"installError", ""}, {"store", o_.store}};
}
Updates::~Updates() {
  *alive_ = false;
  for (int *t : {&first_, &timer_, &idle_, &declined_}) cancel(*t);
}

void Updates::cancel(int &timer) {
  if (timer) clock_.cancel(std::exchange(timer, 0));
}
Json &Updates::cfg() {
  Json &u = h_.settings().ref("updates");
  if (u.kind() != Json::Object) u = Json{{"auto", true}, {"notified", ""}, {"skipped", ""}, {"install", false}};
  if (u["skipped"].kind() != Json::String) u.set("skipped", "");
  if (u["install"].kind() != Json::Bool) u.set("install", false);
  return u;
}
void Updates::set(Json::Map fields) {
  for (auto &[k, v] : fields) status_.set(k, std::move(v));
  h_.changed();
}

void Updates::start() {
  if (o_.store) return;
  cancel(first_), cancel(timer_);
  if (self_) self_->check([this, alive = alive_] { if (*alive) set({{"canInstall", !self_->kind().empty()}}); });
  if (cfg()["auto"].kind() == Json::Bool && !cfg()["auto"].yes()) return;
  first_ = clock_.after(kFirst, [this] { first_ = 0, check(false); });
  every();
}
void Updates::every() {
  timer_ = clock_.after(kEvery, [this] { every(), check(false); });
}

void Updates::skip(const std::string &version) {
  const std::string v = bare(version.empty() ? status_["latest"].s() : version);
  if (v.empty()) return;
  cfg().set("skipped", v);
  h_.save();
  const bool this_ = status_["latest"].is(v);
  if (this_) cancel(idle_); // nor installed by itself, downloaded or not (#595)
  set({{"skipped", this_}, {"promptUpdate", false}});
}
void Updates::unskip() {
  cfg().set("skipped", "");
  h_.save();
  set({{"skipped", false}});
  if (cfg()["install"].yes() && status_["stage"].is("ready")) whenIdle();
}

void Updates::check(bool manual) {
  if (o_.store || status_["checking"].yes()) return;
  set({{"checking", true}, {"error", ""}, {"promptUpdate", false}});
  h_.ask("https://api.github.com/repos/" + kRepo + "/releases/latest?_=" + std::to_string(clock_.now()), {{"Accept", "application/vnd.github+json"}, {"User-Agent", "TwinDesk/" + o_.current}}, o_.timeoutMs,
      [this, alive = alive_, manual](const Answer &a) { if (*alive) answered(a, manual); });
}

void Updates::answered(const Answer &a, bool manual) {
  if (a.status == 404) return set({{"checking", false}, {"latest", Json()}, {"name", ""}, {"available", false}, {"download", Json()}, {"releaseUrl", kReleases}, {"releaseNotes", ""}, {"publishedAt", ""},
      {"noReleases", true}, {"checkedAt", clock_.now()}, {"skipped", false}, {"promptUpdate", false}});
  std::string error;
  Json r;
  std::string latest;
  if (!a.status) error = a.error.empty() ? "Couldn’t reach GitHub" : a.error;
  else if (a.status < 200 || a.status > 299) error = a.status == 403 ? "GitHub is busy, try again later" : "GitHub answered " + std::to_string(a.status);
  else if (!a.error.empty()) error = a.error;
  else if (!Json::parse(a.body, r) || r.kind() == Json::Null) error = "GitHub’s answer can’t be read";
  else if (latest = bare(js::str(either(r["tag_name"], either(r["name"], "")))); !version::parse(latest)) error = "The latest release has no version number";
  else if (js::truthy(r["assets"]) && r["assets"].kind() != Json::Array) error = "GitHub’s answer can’t be read";
  if (!error.empty()) return set({{"checking", false}, {"error", manual ? error : ""}, {"checkedAt", status_["checkedAt"]}, {"promptUpdate", false}});

  const bool available = version::compare(latest, o_.current) > 0, skipped = cfg()["skipped"].is(latest), fresh = !cfg()["notified"].is(latest);
  const bool remind = cfg()["remind"].kind() != Json::Bool || cfg()["remind"].yes(); // General › Appearance › Update reminders
  if (!status_["latest"].is(latest) && status_["stage"].is("ready")) file_.clear(), status_.set("stage", ""); // a newer one than the download
  set({{"checking", false}, {"latest", latest}, {"name", js::str(either(r["name"], "TwinDesk " + latest))}, {"available", available},
      {"download", version::pick(r["assets"], o_.platform, o_.arch, o_.prefer, o_.full)}, {"releaseUrl", either(r["html_url"], kReleases)}, {"releaseNotes", js::str(either(r["body"], ""))},
      {"publishedAt", either(r["published_at"], "")}, {"noReleases", false}, {"checkedAt", clock_.now()}, {"skipped", skipped}, {"promptUpdate", available && !skipped && (manual || (fresh && remind))}});

  if (available && !skipped && cfg()["install"].yes()) autoInstall();
  if (!available || !fresh || (!manual && !remind)) return; // off: not announced; on again: at the next check
  cfg().set("notified", latest);
  h_.save();
  if (!skipped) h_.notify(h_.t("TwinDesk {version} is available", Json{{"version", latest}}),
      manual ? h_.t("Click to view update details.", Json()) : h_.t("You have {version}. Click to view update details and release notes.", Json{{"version", o_.current}}));
}

std::string Updates::url() const { return js::str(status_["available"].yes() && status_["download"] ? status_["download"]["url"] : status_["releaseUrl"]); }
void Updates::open() {
  if (o_.store) return h_.openUrl("ms-windows-store://pdp/?ProductId=9NXNB01FXJ5N");
  installable() ? install() : h_.openUrl(url());
}
bool Updates::installable() const { return self_ && !self_->kind().empty() && status_["available"].yes() && status_["download"] && self_->fits(status_["download"]); }

void Updates::install() {
  if (!installable() || status_["stage"].is("downloading") || status_["stage"].is("installing")) return;
  const auto failed = [this](const std::string &e) { set({{"stage", file_.empty() ? "" : "ready"}, {"installError", e.empty() ? "The update didn’t install" : e}}); };
  fetchFile([this, failed](const std::string *error) {
    if (error) return failed(*error);
    set({{"stage", "installing"}, {"installError", ""}});
    self_->install(file_, status_["latest"].s(), [this, alive = alive_, failed](const std::string &e) {
      if (!*alive) return;
      if (!e.empty()) return failed(e);
      // Windows: the installer closes this app; when its question is declined, this one goes on.
      if (o_.platform != "win") return;
      cancel(declined_);
      declined_ = clock_.after(120000, [this] { declined_ = 0; if (status_["stage"].is("installing")) set({{"stage", "ready"}}); });
    });
  });
}

void Updates::fetchFile(std::function<void(const std::string *)> then) {
  const Json d = status_["download"];
  const std::string from = js::str(d["url"]);
  if (!file_.empty() && status_["stage"].is("ready") && fileFor_ == from) return then(nullptr);
  set({{"stage", "downloading"}, {"progress", 0}, {"installError", ""}});
  self_->download(d, [this, alive = alive_](double f) { if (*alive) set({{"progress", f}}); }, [this, alive = alive_, from, then](const std::string &file, const std::string &error) {
    if (!*alive) return;
    if (!error.empty()) return then(&error);
    if (!installable() || js::str(status_["download"]["url"]) != from) return file_.clear(), set({{"stage", ""}, {"progress", 0}}); // taken back, or a newer one, meanwhile
    file_ = file, fileFor_ = from;
    set({{"stage", "ready"}, {"progress", 1}});
    then(nullptr);
  });
}

// Downloaded now, installed once nobody uses the computer and no session is on.
void Updates::autoInstall() {
  if (!installable() || status_["stage"]) return;
  fetchFile([this](const std::string *error) {
    if (error) return set({{"stage", ""}, {"installError", *error}});
    whenIdle();
  });
}
void Updates::whenIdle() {
  cancel(idle_);
  if (status_["skipped"].yes()) return; // skipped while it downloaded: unskip() goes on
  tryNow();
}
void Updates::tryNow() {
  if (!cfg()["install"].yes() || !status_["stage"].is("ready")) return;
  if (!h_.busy() && h_.idle() >= kIdle) return install();
  idle_ = clock_.after(60 * 1000, [this] { idle_ = 0, tryNow(); });
}
void Updates::setInstall(bool on) {
  cfg().set("install", on);
  h_.save();
  if (on && status_["available"].yes() && !status_["skipped"].yes()) autoInstall();
  h_.changed();
}

Json Updates::view() {
  const auto notOff = [&](const char *k) { return cfg()[k].kind() != Json::Bool || cfg()[k].yes(); };
  Json o{{"current", o_.current}, {"auto", notOff("auto")}, {"install", cfg()["install"].yes()}, {"remind", notOff("remind")}, {"skippedVersion", cfg()["skipped"]}};
  for (const auto &[k, v] : status_.map()) o.set(k, v);
  return o;
}

} // namespace td
