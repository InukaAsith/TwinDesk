// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonemount.h"
#include "jstext.h"
#include "uri.h"
#include "weburl.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {

constexpr int kPollMs = 3000, kListMs = 2000;
constexpr size_t kPiece = 256 * 1024, kAhead = 2 * 1024 * 1024, kSide = 64 * 1024 * 1024;
const std::string kRoot = "/sdcard";

std::string quoted(const std::string &s) { // a shell word
  std::string o = "'";
  for (const char c : s) c == '\'' ? o += "'\\''" : o += c;
  return o + "'";
}
std::string xml(const std::string &s) {
  std::string o;
  for (const char c : s) c == '<' ? o += "&lt;" : c == '>' ? o += "&gt;" : c == '&' ? o += "&amp;" : c == '"' ? o += "&quot;" : c == '\'' ? o += "&apos;" : o += c;
  return o;
}
std::string bare(std::string p) { // without the / at its end
  while (!p.empty() && p.back() == '/') p.pop_back();
  return p;
}
std::string base(const std::string &path) {
  const std::string p = bare(path);
  return p.substr(p.rfind('/') + 1); // npos + 1: all of it
}
std::string dirOf(const std::string &path) {
  const std::string p = bare(path);
  const size_t at = p.rfind('/');
  return at == p.npos || !at ? "/" : p.substr(0, at);
}
std::vector<std::string> split(const std::string &s, char c) {
  std::vector<std::string> o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find(c, at), s.size());
    o.push_back(s.substr(at, e - at));
    at = e + 1;
  }
  return o;
}
std::vector<std::string> words(const std::string &s) {
  std::vector<std::string> o;
  for (std::string &w : split(js::flat(s), ' ')) if (!w.empty()) o.push_back(std::move(w));
  return o;
}
bool digits(const std::string &s) { return !s.empty() && s.find_first_not_of("0123456789") == s.npos; }
double number(const std::string &s) { // Number(s) of what stat says
  const std::string t = js::trim(s);
  return t.empty() ? 0 : digits(t) ? std::strtod(t.c_str(), nullptr) : NAN;
}
std::string whole(double v) {
  char b[40];
  snprintf(b, sizeof b, "%.0f", v);
  return b;
}
std::string hex(double v) {
  char b[24];
  snprintf(b, sizeof b, "%llx", static_cast<unsigned long long>(std::min(std::max(v, 0.), 9e15)));
  return b;
}
tm utc(double ms) {
  const time_t t = time_t(std::floor(std::min(ms, 253402300799000.) / 1000)); // four digits for the year
  tm o{};
#ifdef _WIN32
  gmtime_s(&o, &t);
#else
  gmtime_r(&t, &o);
#endif
  return o;
}
std::string httpDate(double ms) { // toUTCString()
  static const char *const days[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}, *const months[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
  const tm t = utc(ms);
  char b[96];
  snprintf(b, sizeof b, "%s, %02d %s %04d %02d:%02d:%02d GMT", days[t.tm_wday % 7], t.tm_mday, months[t.tm_mon % 12], t.tm_year + 1900, t.tm_hour, t.tm_min, t.tm_sec);
  return b;
}
std::string isoDate(double ms) {
  const tm t = utc(ms);
  char b[96];
  snprintf(b, sizeof b, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, int(ms - std::floor(ms / 1000) * 1000));
  return b;
}
std::string decoded(const std::string &url) { // "": it can't be
  const std::string path = url.substr(0, url.find('?')), p = uri::decode(path);
  if (p.empty() && !path.empty()) return "";
  return bare(p).empty() ? "/" : bare(p);
}

} // namespace

// ---- what the systems leave everywhere ----

bool PhoneDav::hidden(adb::Sys sys, const std::string &n) {
  if (sys == adb::Windows) {
    const std::string l = js::lower(n);
    return l == "$recycle.bin" || l == "system volume information" || l == "autorun.inf";
  }
  if (sys == adb::Linux) return n == ".Trash" || (n.rfind(".Trash-", 0) == 0 && digits(n.substr(7))); // GVFS deletes for good, it never makes a trash there
  for (const char *s : {".metadata_never_index", ".ql_disable", ".com.apple."}) if (n.rfind(s, 0) == 0) return true;
  for (const char *s : {".Spotlight-V100", ".Trashes", ".fseventsd", ".hidden", ".localized", "Backups.backupdb", ".VolumeIcon.icns", "mach_kernel", ".TemporaryItems"}) if (n == s) return true;
  return false;
}
bool PhoneDav::kept(adb::Sys sys, const std::string &n) {
  if (sys == adb::Linux) return n == ".directory"; // KDE's folder settings
  if (sys == adb::Mac) return n == ".DS_Store" || n.rfind("._", 0) == 0;
  const std::string l = js::lower(n);
  return l == "desktop.ini" || l == "thumbs.db" || l == "ehthumbs.db" || l == "ehthumbs_vista.db";
}
std::string PhoneDav::type(const std::string &name) { // by its ending: a file merely named "png" (or a hidden ".png") has none
  static const std::map<std::string, std::string> types = {{"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"}, {"png", "image/png"}, {"gif", "image/gif"}, {"webp", "image/webp"}, {"heic", "image/heic"}, {"mp4", "video/mp4"}, {"mov", "video/quicktime"},
    {"mkv", "video/x-matroska"}, {"mp3", "audio/mpeg"}, {"m4a", "audio/mp4"}, {"ogg", "audio/ogg"}, {"wav", "audio/wav"}, {"pdf", "application/pdf"}, {"txt", "text/plain"}, {"zip", "application/zip"}, {"apk", "application/vnd.android.package-archive"}};
  const size_t dot = name.rfind('.');
  const auto t = types.find(dot != name.npos && dot > 0 ? js::lower(name.substr(dot + 1)) : "");
  return t == types.end() ? "application/octet-stream" : t->second;
}

// ---- WebDAV ----

PhoneDav::PhoneDav(Loop &loop, adb::Sys sys, Keys keys, Hooks h) : loop_(loop), sys_(sys), keys_(std::move(keys)), h_(std::move(h)) {}
PhoneDav::~PhoneDav() {
  alive_.reset();
  close();
}

std::string PhoneDav::listen() {
  if (server_) return "";
  auto s = std::make_unique<HttpServer>(loop_, 30000, [this](const A &a) { return take(a), true; });
  if (!s->listen(0, true)) return "listen " + s->error() + ": 127.0.0.1";
  server_ = std::move(s);
  return "";
}
void PhoneDav::close() {
  for (const L &l : std::vector<L>(live_.begin(), live_.end())) ends(l);
  server_.reset();
}
void PhoneDav::clear() { sides_.clear(), lists_.clear(); }

std::string PhoneDav::path(const std::string &url) const {
  const std::string p = decoded(url), pre = prefix();
  if (p.empty() || (p != pre && p.rfind(pre + "/", 0) != 0)) return "";
  std::string o = kRoot;
  for (const std::string &s : split(p.substr(pre.size()), '/')) if (!s.empty() && s != "." && s != "..") o += "/" + s;
  return o;
}
std::string PhoneDav::href(const std::string &p, bool dir) const {
  std::string o;
  for (const std::string &s : split(prefix() + (p == kRoot || p.size() <= kRoot.size() ? "" : p.substr(kRoot.size())), '/')) if (!s.empty()) o += "/" + uri::encode(s);
  return o + (dir ? "/" : "");
}

void PhoneDav::sh(const std::string &serial, const std::string &cmd, int ms, Adb::Done done) { h_.adb({"-s", serial, "shell", cmd}, ms, safe(std::move(done))); }

void PhoneDav::stat(const std::string &serial, const std::string &p, std::function<void(const std::optional<Entry> &)> then) {
  const std::string name = base(p);
  if (const auto s = sides_.find(p); s != sides_.end()) return then(Entry{name, false, double(s->second.data->size()), s->second.mtime});
  if (hidden(sys_, name) || kept(sys_, name)) return then({});
  // The file manager asks about every entry right after listing the folder: answered from that.
  if (const auto c = p == kRoot ? lists_.end() : lists_.find(dirOf(p)); c != lists_.end() && loop_.now() - c->second.at < kListMs) {
    const auto &l = c->second.entries;
    const auto e = std::find_if(l.begin(), l.end(), [&](const Entry &e) { return e.name == name; });
    return then(e == l.end() ? std::nullopt : std::optional(*e));
  }
  sh(serial, "stat -L -c '%F\t%s\t%Y' " + quoted(p == kRoot ? kRoot + "/" : p), 20000, [this, p, name, then = std::move(then)](const Adb::Result &r) {
    const auto f = split(js::trim(r.out), '\t');
    const size_t n = f.size() < 3 ? 0 : std::min(f[2].find_first_not_of("0123456789"), f[2].size());
    if (f.size() < 3 || f[0].empty() || !digits(f[1]) || !n) return then({});
    then(Entry{p == kRoot ? volume_ : name, f[0] == "directory", number(f[1]), number(f[2].substr(0, n)) * 1000});
  });
}

void PhoneDav::list(const std::string &serial, const std::string &dir, std::function<void(const std::vector<Entry> &)> then) {
  if (const auto c = lists_.find(dir); c != lists_.end() && loop_.now() - c->second.at < kListMs) return then(std::vector<Entry>(c->second.entries));
  sh(serial, "find " + quoted(dir + "/") + " -maxdepth 1 -mindepth 1 -exec stat -L -c '%F\t%s\t%Y\t%n' {} + 2>/dev/null", 60000, [this, dir, then = std::move(then)](const Adb::Result &r) {
    std::vector<Entry> o;
    for (std::string &line : split(r.out, '\n')) {
      if (!line.empty() && line.back() == '\r') line.pop_back();
      const size_t x = line.find('\t'), y = x == line.npos ? x : line.find('\t', x + 1), z = y == line.npos ? y : line.find('\t', y + 1);
      if (z == line.npos || !x || z + 1 == line.size()) continue;
      const std::string size = line.substr(x + 1, y - x - 1), at = line.substr(y + 1, z - y - 1);
      if (digits(size) && digits(at)) o.push_back({base(line.substr(z + 1)), line.substr(0, x) == "directory", number(size), number(at) * 1000});
    }
    for (const auto &[p, s] : sides_) if (dirOf(p) == dir) o.push_back({base(p), false, double(s.data->size()), s.mtime});
    for (auto i = lists_.begin(); i != lists_.end();) i = loop_.now() - i->second.at < kListMs ? std::next(i) : lists_.erase(i); // too old to be used
    lists_[dir] = {loop_.now(), o};
    then(o);
  });
}

// Free and used space, for the file manager's status bar (asked with every look at the top folder).
void PhoneDav::quota(const std::string &serial, std::function<void(const std::optional<Quota> &)> then) {
  if (quota_ && loop_.now() - quota_->at < 15000) return then(std::optional<Quota>(quota_));
  sh(serial, "stat -f -c '%a %b %S' " + quoted(kRoot + "/"), 5000, [this, then = std::move(then)](const Adb::Result &r) {
    const auto w = words(r.out);
    quota_.reset();
    if (w.size() > 2) {
      const double avail = number(w[0]), all = number(w[1]), size = number(w[2]);
      if (size > 0 && avail >= 0 && all >= 0) quota_ = Quota{avail * size, (all - avail) * size, loop_.now()};
    }
    then(std::optional<Quota>(quota_));
  });
}

void PhoneDav::changed(const std::string &p) { lists_.erase(dirOf(p)), lists_.erase(p); }

std::string PhoneDav::entry(const std::string &p, const Entry &st, const std::optional<Quota> &q, const std::string &at) {
  const double when = st.mtime ? st.mtime : double(loop_.now());
  return "<D:response><D:href>" + xml(at.empty() ? href(p, st.dir) : at) + "</D:href><D:propstat><D:prop><D:displayname>" + xml(st.name) + "</D:displayname><D:resourcetype>" + (st.dir ? "<D:collection/>" : "") + "</D:resourcetype>"
    + (st.dir ? "" : "<D:getcontentlength>" + whole(st.size) + "</D:getcontentlength><D:getcontenttype>" + type(st.name) + "</D:getcontenttype>")
    + "<D:getlastmodified>" + httpDate(when) + "</D:getlastmodified><D:creationdate>" + isoDate(when) + "</D:creationdate>"
    + "<D:getetag>\"" + hex(st.size) + "-" + hex(std::floor(st.mtime / 1000)) + "\"</D:getetag>"
    + (q ? "<D:quota-available-bytes>" + whole(q->avail) + "</D:quota-available-bytes><D:quota-used-bytes>" + whole(q->used) + "</D:quota-used-bytes>" : "")
    + "</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>";
}

void PhoneDav::done(const A &a, int code, const std::string &lines, const std::string &body) {
  if (a->gone()) return;
  a->head(code, body.size(), lines);
  if (!body.empty()) a->write(body);
  a->finish();
  a->pause(false); // what else comes with it is read and left
}
void PhoneDav::multi(const A &a, const std::string &body) {
  done(a, 207, "Content-Type: application/xml; charset=utf-8\r\n", "<?xml version=\"1.0\" encoding=\"utf-8\"?><D:multistatus xmlns:D=\"DAV:\">" + body + "</D:multistatus>");
}

void PhoneDav::take(const A &a) {
  a->idle(0);
  a->pause(true);
  const std::string &m = a->request.method, &url = a->request.path;
  if (sys_ == adb::Mac) {
    const std::string *h = a->request.header("authorization");
    const std::string v = h ? *h : "";
    if (!uri::same(js::unbase64(v.rfind("Basic ", 0) == 0 ? v.substr(6) : v), keys_.user + ":" + keys_.password)) return done(a, 401, "WWW-Authenticate: Basic realm=\"TwinDesk\"\r\n");
  }
  if (m == "OPTIONS") return done(a, 200, "DAV: 1, 2\r\nMS-Author-Via: DAV\r\nAllow: OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK, UNLOCK\r\n");
  // A folder above the volume, which Windows looks at while mounting: an empty one.
  if (const std::string p = decoded(url); sys_ == adb::Windows && !keys_.secret.empty() && (p == "/" || p == "/" + keys_.secret)) {
    if (m != "PROPFIND") return done(a, m == "GET" || m == "HEAD" ? 200 : 405);
    const std::string at = p == "/" ? "/" : p + "/";
    return multi(a, entry("", Entry{base(at).empty() ? "/" : base(at), true, 0, double(loop_.now())}, {}, at));
  }
  const std::string p = path(url);
  if (p.empty()) return done(a, 404);
  h_.way(safe([this, a, p](const Way &way) {
    if (a->gone()) return;
    way.serial.empty() ? done(a, 503) : answer(a, p, way);
  }));
}

void PhoneDav::answer(const A &a, const std::string &p, const Way &way) {
  const std::string &m = a->request.method, serial = way.serial;
  if (m == "PROPFIND") return stat(serial, p, [this, a, p, serial](const std::optional<Entry> &st) {
    if (!st) return done(a, 404);
    const std::string *depth = a->request.header("depth");
    const auto rest = [this, a, p, serial, st = *st, deep = !depth || *depth != "0"](const std::optional<Quota> &q) {
      const std::string body = entry(p, st, q);
      if (!st.dir || !deep) return multi(a, body);
      list(serial, p, [this, a, p, body](const std::vector<Entry> &l) {
        std::string all = body;
        for (const Entry &e : l) all += entry(p + "/" + e.name, e);
        multi(a, all);
      });
    };
    p == kRoot ? quota(serial, rest) : rest({});
  });
  if (m == "PROPPATCH") return multi(a, "<D:response><D:href>" + xml(href(p, false)) + "</D:href><D:propstat><D:prop/><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>");
  if (m == "LOCK") {
    std::string id = randomHex(16);
    id[12] = '4', id[16] = "89ab"[id[16] % 4];
    for (const size_t k : {20, 16, 12, 8}) id.insert(k, "-");
    const std::string token = "opaquelocktoken:" + id;
    return done(a, 200, "Content-Type: application/xml; charset=utf-8\r\nLock-Token: <" + token + ">\r\n",
      "<?xml version=\"1.0\" encoding=\"utf-8\"?><D:prop xmlns:D=\"DAV:\"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-600</D:timeout><D:locktoken><D:href>" + token + "</D:href></D:locktoken></D:activelock></D:lockdiscovery></D:prop>");
  }
  if (m == "UNLOCK") return done(a, 204);
  if (m == "GET" || m == "HEAD") return stat(serial, p, [this, a, p, way](const std::optional<Entry> &st) {
    if (a->gone()) return;
    if (!st) return done(a, 404);
    if (st->dir) return done(a, 200, "Content-Type: text/plain\r\n");
    get(a, p, way, *st);
  });
  if (m == "PUT") return put(a, p, way);
  if (m == "MKCOL") return sh(serial, "[ -e " + quoted(p) + " ] && echo exists || mkdir " + quoted(p), 20000, [this, a, p](const Adb::Result &r) {
    changed(p);
    done(a, r.out.find("exists") != r.out.npos ? 405 : r.code == 0 ? 201 : 409);
  });
  if (m == "DELETE") {
    if (sides_.erase(p)) return changed(p), done(a, 204);
    if (p == kRoot) return done(a, 403);
    return sh(serial, "rm -rf " + quoted(p), 120000, [this, a, p](const Adb::Result &r) {
      for (auto i = sides_.begin(); i != sides_.end();) i = i->first.rfind(p + "/", 0) == 0 ? sides_.erase(i) : std::next(i);
      changed(p);
      done(a, r.code == 0 ? 204 : 409);
    });
  }
  if (m == "MOVE" || m == "COPY") return move(a, p, serial);
  done(a, 405);
}

void PhoneDav::get(const A &a, const std::string &p, const Way &way, const Entry &st) {
  std::string lines = "Content-Type: " + type(base(p)) + "\r\nLast-Modified: " + httpDate(st.mtime) + "\r\nAccept-Ranges: bytes\r\n";
  double start = 0, end = st.size - 1;
  const std::string *h = a->request.header("range");
  const std::string range = h && h->rfind("bytes=", 0) == 0 ? h->substr(6) : "";
  const size_t dash = range.find('-');
  const std::string x = range.substr(0, dash), y = dash == range.npos ? "" : range.substr(dash + 1);
  const bool part = st.size > 0 && dash != range.npos && (x.empty() || digits(x)) && (y.empty() || digits(y));
  if (part) {
    if (!x.empty()) start = number(x);
    if (!x.empty() && !y.empty()) end = std::min(number(y), end);
    if (x.empty() && !y.empty()) start = std::max(0., st.size - number(y));
    if (start > end) return done(a, 416, "Content-Range: bytes */" + whole(st.size) + "\r\n");
    lines += "Content-Range: bytes " + whole(start) + "-" + whole(end) + "/" + whole(st.size) + "\r\n";
  }
  const double len = st.size > 0 ? end - start + 1 : 0;
  a->head(part ? 206 : 200, uint64_t(len), lines);
  if (a->request.method == "HEAD" || len <= 0) return a->finish(), a->pause(false);
  if (const auto s = sides_.find(p); s != sides_.end()) {
    a->write(s->second.data->substr(size_t(start), size_t(len)));
    return a->finish(), a->pause(false);
  }
  const std::string cmd = start > 0 || len != st.size ? "tail -c +" + whole(start + 1) + " " + quoted(p) + " | head -c " + whole(len) : "cat " + quoted(p);
  const auto l = std::make_shared<Live>();
  l->a = a, l->left = uint64_t(len);
  live_.insert(l);
  const std::weak_ptr<Live> me = l;
  Program::Options o;
  o.flow = true;
  o.err = [](const std::string &) {};
  o.out = [me](const std::string &b) {
    const auto l = me.lock();
    if (!l || l->a->gone()) return;
    const size_t n = size_t(std::min<uint64_t>(l->left, b.size())); // it grew since: no more than was said
    l->left -= n;
    if (n) l->a->write(b.substr(0, n));
    if (l->a->waiting() > kAhead) l->program->pause(true);
  };
  h_.use(way.serial, true);
  l->program = std::make_unique<Program>(loop_, std::vector<std::string>{way.bin, "-s", way.serial, "exec-out", cmd}, o, [this, me, serial = way.serial](const Program::Result &) {
    h_.use(serial, false);
    const auto l = me.lock();
    if (!l) return;
    live_.erase(l);
    l->a->onClosed = nullptr, l->a->onDrain = nullptr;
    if (!l->a->gone()) l->left ? l->a->destroy() : l->a->finish(); // it's not all: they see that
  });
  a->onDrain = [me] { if (const auto l = me.lock(); l && l->a->waiting() < kPiece) l->program->pause(false); };
  a->onClosed = [me](const std::string &) { if (const auto l = me.lock()) l->program->end(); };
  a->pause(false);
}

void PhoneDav::put(const A &a, const std::string &p, const Way &way) {
  const std::string name = base(p), serial = way.serial;
  if (kept(sys_, name)) {
    const auto all = std::make_shared<std::string>();
    a->onData = [all](std::string_view d) { if (all->size() <= kSide) all->append(d); };
    a->onEnd = [this, all, p, me = std::weak_ptr<HttpServer::Asked>(a)] {
      const A a = me.lock();
      if (!a) return;
      if (all->size() > kSide) return done(a, 413);
      sides_[p] = {std::make_shared<const std::string>(std::move(*all)), double(loop_.now())};
      changed(p);
      done(a, 201);
    };
    return a->pause(false);
  }
  if (hidden(sys_, name)) return done(a, 403);
  if (const std::string *n = a->request.header("content-length"); n && *n == "0") return sh(serial, ": > " + quoted(p), 20000, [this, a, p](const Adb::Result &r) {
    changed(p);
    done(a, r.code == 0 ? 201 : 409);
  });
  const auto l = std::make_shared<Live>();
  l->a = a;
  live_.insert(l);
  const std::weak_ptr<Live> me = l;
  Program::Options o;
  o.hold = true;
  o.out = o.err = [](const std::string &) {};
  o.drain = [me] { if (const auto l = me.lock()) l->a->pause(false); };
  h_.use(serial, true);
  l->program = std::make_unique<Program>(loop_, std::vector<std::string>{way.bin, "-s", serial, "exec-in", "cat > " + quoted(p)}, o, [this, me, p, serial](const Program::Result &r) {
    h_.use(serial, false);
    const auto l = me.lock();
    if (!l) return;
    live_.erase(l);
    const A a = l->a;
    a->onClosed = nullptr, a->onData = nullptr, a->onEnd = nullptr;
    if (!a->gone()) a->pause(false);
    const auto over = [this, a, p, code = r.code] { changed(p), done(a, code == 0 ? 201 : 409); };
    // adb may return before the phone's cat has written it all: the size that comes next (WebClient asks at once) is the whole file's.
    r.code == 0 ? landed(serial, p, l->sent, 30, over) : over();
  });
  a->onData = [me](std::string_view d) {
    const auto l = me.lock();
    if (!l) return;
    l->sent += d.size();
    l->program->write(std::string(d));
    if (l->program->waiting() > kAhead) l->a->pause(true);
  };
  a->onEnd = [me] { if (const auto l = me.lock()) l->program->letGo(); };
  a->onClosed = [me](const std::string &) { if (const auto l = me.lock()) l->program->end(); };
  a->pause(false);
}
void PhoneDav::landed(const std::string &serial, const std::string &p, uint64_t sent, int more, Then then) {
  if (!more) return then();
  sh(serial, "stat -c %s " + quoted(p), 5000, [this, serial, p, sent, more, then = std::move(then)](const Adb::Result &r) {
    if (number(r.out) >= double(sent)) return then();
    loop_.after(100, safe([this, serial, p, sent, more, then] { landed(serial, p, sent, more - 1, then); }));
  });
}
void PhoneDav::ends(const L &l) { // the server goes
  live_.erase(l);
  l->a->onClosed = nullptr, l->a->onDrain = nullptr, l->a->onData = nullptr, l->a->onEnd = nullptr;
  l->program.reset();
}

void PhoneDav::move(const A &a, const std::string &p, const std::string &serial) {
  const std::string *to = a->request.header("destination"), *w = a->request.header("overwrite");
  std::string dest;
  if (WebUrl u; to && !to->empty() && WebUrl::parse((*to)[0] == '/' ? "http://127.0.0.1" + *to : *to, u)) dest = path(u.path);
  if (dest.empty() || dest == kRoot || p == kRoot) return done(a, 400);
  const bool away = a->request.method == "MOVE", over = !w || w->empty() || js::lower(*w) != "f";
  const auto s = sides_.find(p);
  if (s != sides_.end() || kept(sys_, base(dest))) {
    if (s != sides_.end()) sides_[dest] = Side(s->second);
    if (away) sides_.erase(p);
    changed(p), changed(dest);
    return done(a, 201);
  }
  sh(serial, "[ -e " + quoted(dest) + " ] && echo yes", 20000, [this, a, p, dest, serial, away, over](const Adb::Result &r) {
    const bool there = r.out.find("yes") != r.out.npos;
    if (there && !over) return done(a, 412);
    sh(serial, (there ? "rm -rf " + quoted(dest) + " && " : "") + (away ? "mv " : "cp -r ") + quoted(p) + " " + quoted(dest), 600000, [this, a, p, dest, there](const Adb::Result &r) {
      changed(p), changed(dest);
      done(a, r.code == 0 ? there ? 204 : 201 : 409);
    });
  });
}

// ---- the page ----

namespace {

class OwnThread final : public PhoneMount::Server {
public:
  // hooks: called on the main thread
  OwnThread(Loop &home, adb::Sys sys, const PhoneDav::Keys &keys, PhoneDav::Hooks hooks) : home_(home), h_(std::move(hooks)) {
    PhoneDav::Hooks h;
    h.way = [this](std::function<void(const PhoneDav::Way &)> then) { back([this, then = std::move(then)] { h_.way([this, then](const PhoneDav::Way &w) { there([w, then] { then(w); }); }); }); };
    h.adb = [this](adb::Args args, int ms, Adb::Done done) { back([this, args = std::move(args), ms, done = std::move(done)] { h_.adb(args, ms, [this, alive = std::weak_ptr<bool>(alive_), done](const Adb::Result &r) { if (!alive.expired()) there([r, done] { done(r); }); }); }); };
    h.use = [this](const std::string &serial, bool on) { back([this, serial, on] { h_.use(serial, on); }); };
    h.log = [this](const std::string &s) { back([this, s] { h_.log(s); }); };
    there([this, sys, keys, h] { dav_ = std::make_unique<PhoneDav>(*net_.loop(), sys, keys, h); });
  }
  ~OwnThread() override {
    alive_.reset();
    finish(net_, [this] { dav_.reset(); });
  }
  void listen(std::function<void(int, const std::string &)> done) override {
    there([this, done = std::move(done)] {
      const std::string e = dav_->listen();
      back([done, e, port = dav_->port()] { done(port, e); });
    });
  }
  void close() override { there([this] { dav_->close(); }); }
  void volume(const std::string &name) override { there([this, name] { dav_->volume(name); }); }
  void clear() override { there([this] { dav_->clear(); }); }

private:
  void there(std::function<void()> fn) { net_.loop()->post(std::move(fn)); }
  void back(std::function<void()> fn) {
    home_.post([alive = mine_, fn = std::move(fn)] { if (!alive.expired()) fn(); });
  }
  Loop &home_;
  const PhoneDav::Hooks h_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  const std::weak_ptr<bool> mine_ = alive_;
  std::unique_ptr<PhoneDav> dav_; // that thread's
  Net net_;
};

} // namespace

PhoneMount::PhoneMount(Clock &clock, Loop *loop, adb::Sys sys, std::unique_ptr<Mounter> mounter, Hooks h) : clock_(clock), h_(std::move(h)), sys_(sys), mounter_(std::move(mounter)), server_(std::move(h_.server)) {
  if (h_.password.empty()) h_.password = randomHex(12);
  if (sys == adb::Mac) h_.secret.clear();
  else if (h_.secret.empty()) h_.secret = randomHex(16);
  if (server_ || !loop) return;
  PhoneDav::Hooks d;
  d.way = [this](std::function<void(const PhoneDav::Way &)> then) { then({serial(), h_.bin()}); };
  d.adb = [this](adb::Args args, int ms, Adb::Done done) { h_.adb(std::move(args), ms, std::move(done)); };
  d.use = [this](const std::string &serial, bool on) { if (h_.use) h_.use(serial, on); };
  d.log = [this](const std::string &s) { if (h_.log) h_.log(s); };
  server_ = std::make_unique<OwnThread>(*loop, sys, PhoneDav::Keys{h_.user, h_.password, h_.secret}, std::move(d));
}

Json PhoneMount::view() const {
  return Json{{"usb", usb_ ? Json{{"state", usb_->state}, {"name", usb_->name}} : Json()}, {"name", name()}, {"via", via()}, {"mounted", at_}, {"busy", busy_}, {"message", message_}};
}
std::string PhoneMount::via() const { return usb_ && usb_->state == "device" ? "usb" : !h_.wifi().empty() ? "wifi" : ""; }
std::string PhoneMount::serial() const { return via() == "usb" ? usb_->serial : h_.wifi(); }
std::string PhoneMount::name() const {
  const std::string n = usb_ && !usb_->name.empty() ? usb_->name : h_.name();
  return n.empty() ? "Phone" : n;
}
std::string PhoneMount::url() const { return "http://127.0.0.1:" + std::to_string(port_) + (h_.secret.empty() ? "" : "/" + h_.secret) + "/" + uri::encode(volume_); }
void PhoneMount::set(const std::string &busy, const std::string &message) {
  busy_ = busy, message_ = message;
  h_.change();
}

void PhoneMount::detect(std::function<void()> then) {
  // adb: devices on USB have no ':' in their serial (wireless ones are address:port). adb only while a phone is linked or one is on the cable.
  const auto none = [this, then] { usb_.reset(), then(); };
  const auto ask = [this, then, none](bool here) {
    if (!here) return none();
    h_.adb({"devices", "-l"}, 5000, safe([this, then, none](const Adb::Result &r) {
      const auto lines = split(r.out, '\n');
      // "serial<TAB>state model:…": split at the tab, as a wireless debugging serial from mDNS has spaces and no ':' and isn't the cable
      for (size_t k = 1; k < lines.size(); k++) {
        std::string l = lines[k];
        if (!l.empty() && l.back() == '\r') l.pop_back();
        const auto p = split(l, '\t');
        if (p.size() < 2 || js::trim(p[0]).empty()) continue;
        const std::string serial = js::trim(p[0]);
        if (serial.find(':') != serial.npos || serial.find("._adb-tls") != serial.npos || serial.rfind("emulator-", 0) == 0) continue;
        const auto w = words(p[1]);
        const std::string state = w.empty() ? "" : w[0];
        if (usb_ && usb_->serial == serial && usb_->state == state) return then();
        std::string model;
        for (const std::string &x : w) if (model.empty() && x.rfind("model:", 0) == 0) model = x.substr(6);
        std::replace(model.begin(), model.end(), '_', ' ');
        const auto is = [this, serial, state, then](const std::string &name) { usb_ = Usb{serial, state, name.empty() ? "Android phone" : name}, then(); };
        if (state != "device") return is(model);
        return h_.adb({"-s", serial, "shell", "getprop ro.product.marketname; getprop ro.product.model"}, 4000, safe([is, model](const Adb::Result &r) {
          for (const std::string &x : split(r.out, '\n')) if (const std::string n = js::trim(x); !n.empty()) return is(n);
          is(model);
        }));
      }
      none();
    }));
  };
  if (!h_.adbHere()) return none();
  if (h_.linked()) return ask(true);
  h_.present(safe(ask));
}

// While mounted: follow the cable, and notice an eject in the file manager.
void PhoneMount::poll() {
  const std::string was = view().text();
  detect([this, was] {
    const auto last = [this, was] { if (view().text() != was) h_.change(); };
    const auto there = [this, last] {
      if (at_.empty()) return last();
      mounter_->mountedAt(port_, safe([this, last](const std::string &at) {
        if (at.empty()) at_.clear(), message_.clear(), watch(false); // ejected
        last();
      }));
    };
    // Mounted, but no way to the phone any more (cable out and no wireless debugging)
    !at_.empty() && via().empty() && busy_.empty() ? unmount("The phone went away.", there) : there();
  });
}
void PhoneMount::watch(bool on) {
  clock_.cancel(timer_);
  timer_ = on ? clock_.after(kPollMs, [this] { watch(true), poll(); }) : 0;
}

void PhoneMount::mount() {
  if (!busy_.empty()) return;
  if (!at_.empty()) return reveal();
  set("mounting", "");
  detect([this] {
    busy_.clear();
    if (via().empty()) {
      message_ = usb_ && usb_->state == "unauthorized" ? "Allow USB debugging on the phone (the prompt on its screen), then Mount again."
        : usb_ ? "Turn on USB debugging on the phone (Developer options), or connect it to TwinDesk with wireless debugging."
        : "Plug the phone in with a USB cable (USB debugging on), or connect it to TwinDesk.";
      return h_.change();
    }
    set("mounting", "");
    server_->listen(safe([this, gen = gen_](int port, const std::string &error) {
      const auto failed = [this](const std::string &why) { set("", "Couldn’t mount the phone: " + why.substr(0, why.find('\n'))); };
      if (gen != gen_) return set("", ""); // switched off meanwhile
      if (!error.empty()) return failed(error);
      port_ = port;
      std::string n = name();
      for (char &c : n) if (strchr("/:\\\"<>|?*%#", c)) c = ' ';
      volume_ = js::cut(js::flat(n), 60);
      if (volume_.empty()) volume_ = "Phone";
      server_->volume(volume_);
      mounter_->mount({url(), h_.user, h_.password, volume_, port_}, safe([this, failed, gen](const std::string &at, const std::string &why) {
        if (at.empty()) return failed(why);
        if (gen != gen_) return mounter_->unmount(at, safe([this] { set("", ""); })); // its server is gone
        at_ = at;
        set("", "");
        watch(true);
        reveal();
      }));
    }));
  });
}

void PhoneMount::unmount(const std::string &message, std::function<void()> then) {
  watch(false);
  const auto go = [this, message, then](const std::string &at) {
    const std::string label = port_ && !volume_.empty() ? url() : "";
    const auto over = [this, label, then] {
      if (!label.empty() && at_.empty()) mounter_->forget(label);
      if (then) then();
    };
    if (at.empty()) return h_.change(), over();
    set("unmounting", "");
    mounter_->unmount(at, safe([this, message, over] {
      at_.clear();
      server_->clear();
      set("", message);
      over();
    }));
  };
  at_.empty() ? mounter_->mountedAt(port_, safe(go)) : go(at_);
}
void PhoneMount::stop() {
  unmount("", [this] {
    gen_++;
    server_->close();
    port_ = 0;
    usb_.reset();
    set("", "");
  });
}
void PhoneMount::reveal() {
  if (!at_.empty()) mounter_->reveal(at_);
}
void PhoneMount::shutdown() {
  if (std::exchange(over_, true)) return;
  clock_.cancel(timer_);
  if (!at_.empty()) mounter_->unmountNow(at_);
  server_->close();
}

} // namespace td
