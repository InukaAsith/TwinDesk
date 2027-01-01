// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "shareserver.h"
#include "jspath.h"
#include "jstext.h"
#include "net.h"
#include "places.h"
#include "posix.h"
#include "uri.h"
#include "weburl.h"
#include <algorithm>
#include <cmath>
#include <sys/stat.h>
#ifdef _WIN32
#include <windows.h>
#endif

namespace td {
namespace {

namespace fs = std::filesystem;
constexpr size_t kPiece = 256 * 1024, kAhead = 2 * 1024 * 1024;

struct Info { // of what a link points to
  bool there = false, dir = false, file = false;
  int64_t size = 0, mtime = 0; // ms, never rounded up
};
#ifdef _WIN32
HANDLE grab(const std::string &p) {
  return CreateFileW(file::wide(p).c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
}
// Where it really is, every link followed. "": it can't be said; gone: because it isn't there.
std::string real(const std::string &p, bool *gone = nullptr) {
  const HANDLE h = grab(p);
  if (h == INVALID_HANDLE_VALUE) {
    const DWORD e = GetLastError();
    if (gone) *gone = e == ERROR_FILE_NOT_FOUND || e == ERROR_PATH_NOT_FOUND;
    return "";
  }
  std::wstring b(32768, L'\0');
  const DWORD n = GetFinalPathNameByHandleW(h, b.data(), DWORD(b.size()), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  CloseHandle(h);
  if (!n || n >= b.size()) return "";
  b.resize(n);
  if (b.rfind(L"\\\\?\\UNC\\", 0) == 0) b = L"\\\\" + b.substr(8);
  else if (b.rfind(L"\\\\?\\", 0) == 0) b.erase(0, 4);
  return fs::path(b).u8string();
}
Info look(const std::string &p) {
  Info o;
  const HANDLE h = grab(p);
  if (h == INVALID_HANDLE_VALUE) return o;
  BY_HANDLE_FILE_INFORMATION x;
  o.there = GetFileInformationByHandle(h, &x) != 0;
  CloseHandle(h);
  if (!o.there) return o;
  o.dir = x.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY, o.file = !o.dir;
  o.size = int64_t(uint64_t(x.nFileSizeHigh) << 32 | x.nFileSizeLow);
  o.mtime = int64_t((uint64_t(x.ftLastWriteTime.dwHighDateTime) << 32 | x.ftLastWriteTime.dwLowDateTime) / 10000) - 11644473600000;
  return o;
}
#else
std::string real(const std::string &p, bool *gone = nullptr) {
  const std::unique_ptr<char, decltype(&free)> r(realpath(p.c_str(), nullptr), free);
  if (gone) *gone = !r && errno == ENOENT;
  return r ? r.get() : "";
}
Info look(const std::string &p) {
  Info o;
  struct stat s;
  if (stat(p.c_str(), &s) != 0) return o;
  o.there = true, o.dir = S_ISDIR(s.st_mode), o.file = S_ISREG(s.st_mode), o.size = int64_t(s.st_size);
#ifdef __APPLE__
  o.mtime = int64_t(s.st_mtimespec.tv_sec) * 1000 + s.st_mtimespec.tv_nsec / 1000000;
#else
  o.mtime = int64_t(s.st_mtim.tv_sec) * 1000 + s.st_mtim.tv_nsec / 1000000;
#endif
  return o;
}
#endif

bool inside(const std::string &root, const std::string &p) {
  return p == root || p.rfind(root.back() == jspath::kSlash ? root : root + jspath::kSlash, 0) == 0; // a whole disk ends with one itself
}
bool good(const std::string &s) { // a name with nothing of a way in it
  return std::none_of(s.begin(), s.end(), [](char c) { return uint8_t(c) < 32 || c == '\\'; });
}
Json entry(const std::string &p, const Info &i) {
  return Json{{"name", places::base(p)}, {"dir", i.dir}, {"size", i.dir ? 0. : double(i.size)}, {"mtime", double(i.mtime)}};
}
bool ours(const std::string &n) { // the systems' own files in a folder
  const std::string l = js::lower(n);
  return n == ".DS_Store" || n.rfind("._", 0) == 0 || l == "desktop.ini" || l == "thumbs.db";
}
// One of ?a=1&b=2, as URLSearchParams has it.
std::string param(const std::string &search, std::string_view name) {
  const auto plain = [](std::string_view s) {
    std::string o;
    for (size_t k = 0; k < s.size(); k++) {
      const std::string b = s[k] == '%' && k + 3 <= s.size() ? unhex(s.substr(k + 1, 2)) : "";
      if (!b.empty()) o += b, k += 2;
      else o += s[k] == '+' ? ' ' : s[k];
    }
    return js::utf8(o);
  };
  std::string_view s = search;
  if (!s.empty() && s[0] == '?') s.remove_prefix(1);
  while (!s.empty()) {
    const size_t e = std::min(s.find('&'), s.size());
    const std::string_view one = s.substr(0, e);
    const size_t eq = std::min(one.find('='), one.size());
    if (!one.empty() && plain(one.substr(0, eq)) == name) return eq < one.size() ? plain(one.substr(eq + 1)) : "";
    s.remove_prefix(std::min(e + 1, s.size()));
  }
  return "";
}
int64_t digits(const std::string &s) { // more than a file can have: as much as fits
  int64_t v = 0;
  for (const char c : s) v = std::min<int64_t>(v * 10 + (c - '0'), int64_t(1) << 53);
  return v;
}
std::string withoutToken(const std::string &path) { // for the log
  const size_t e = path.size() > 1 && path[0] == '/' ? path.find_first_of("/?", 1) : 0;
  return e == 1 || !e ? path : "/…" + (e == std::string::npos ? "" : path.substr(e));
}

} // namespace

share::Place share::place(const ShareState &s, const std::string &rel, bool entry) {
  Place o;
  std::vector<std::string> parts;
  for (size_t at = 0; at <= rel.size();) {
    const size_t e = std::min(rel.find('/', at), rel.size());
    const std::string one = rel.substr(at, e - at);
    if (!one.empty() && one != ".") parts.push_back(one);
    at = e + 1;
  }
  for (const auto &x : parts) if (x == ".." || !good(x)) return o;
  std::string base = s.folder;
  if (s.top) {
    if (parts.empty()) return o.ok = o.top = true, o;
    const auto r = std::find_if(s.roots.begin(), s.roots.end(), [&](const ShareRoot &x) { return x.name == parts[0]; });
    if (r == s.roots.end()) return o;
    base = r->path;
    parts.erase(parts.begin());
  }
  o.root = real(jspath::resolved(base));
  if (o.root.empty()) return o;
  std::string p = o.root;
  for (const auto &x : parts) p = places::join(p, x);
  const auto beside = [&] { // by the folder it's in
    const std::string parent = real(places::dir(p));
    if (!parent.empty() && inside(o.root, parent)) o.ok = true, o.p = places::join(parent, places::base(p));
    return o;
  };
  if (entry && !parts.empty()) return beside();
  bool gone = false;
  const std::string r = real(p, &gone);
  if (!r.empty()) {
    if (inside(o.root, r)) o.ok = true, o.p = r;
    return o;
  }
  return gone ? beside() : o;
}

// ---- this computer's folder for the phone ----

struct ShareServer::Todo {
  int code = 0;
  std::string body, error; // error: for the log
  std::shared_ptr<std::ifstream> file; // GET file: from start, len of it
  std::string lines;
  int64_t start = 0, len = 0;
  bool sized = false; // its head goes with len, whether the bytes do or not
  std::string put, root; // PUT file: where it goes
};

struct ShareServer::Live {
  A a;
  std::string rel, root;
  bool busy = false, cut = false, over = false; // busy: the disk has it
  std::shared_ptr<std::ifstream> in;
  int64_t left = 0;
  // A file that comes
  std::shared_ptr<std::ofstream> out;
  std::string to, tmp, box; // box: came, not on the disk yet
  bool ended = false, bad = false;
};

ShareServer::~ShareServer() { close(); }

std::string ShareServer::listen(SslCtx ctx) {
  if (server_) return "";
  ctx_ = std::move(ctx);
  auto s = std::make_unique<HttpServer>(loop_, 30000, [this](const A &a) { return take(a), true; });
  // Only the phone in the session (the cable: adb reverse, from 127.0.0.1), before TLS even starts.
  s->onAccept = [this](int fd) {
    const auto held = std::shared_ptr<int>(new int(fd), [](int *f) { if (*f >= 0) net::close(*f); delete f; });
    const std::string from = addressOf(fd);
    ask_(from, safe([this, held, from](const ShareState &now) {
      if (!now.allowed || !server_ || *held < 0) return;
      std::unique_ptr<SSL, SslFree> ssl(SSL_new(ctx_.get()));
      if (!ssl || SSL_set_fd(ssl.get(), *held) != 1) return;
      SSL_set_accept_state(ssl.get()); // the first read does the handshake
      Handed h{std::move(ssl), *held, ""};
      h.from = from;
      *held = -1;
      server_->adopt(std::move(h));
    }));
  };
  if (!s->listen(0)) return "listen " + s->error() + ": 0.0.0.0";
  server_ = std::move(s);
  return "";
}

std::vector<std::string> ShareServer::close() {
  std::vector<std::string> half;
  const auto l = std::move(live_);
  live_.clear();
  server_.reset(); // with every connection
  for (const L &x : l) {
    if (!x->tmp.empty()) half.push_back(x->tmp);
    live_.insert(x); // until ends() has seen to its file
    ends(x);
  }
  return half;
}

void ShareServer::cut(const ShareState &now) {
  for (const L &l : std::vector<L>(live_.begin(), live_.end())) {
    const auto stop = safe([this, l] {
      if (l->over) return;
      l->cut = true;
      l->a->destroy();
      ends(l);
    });
    if (!now.serving || !now.allowed) stop();
    else disk_.run([now, l, rel = l->rel, root = l->root, stop]() -> std::function<void()> {
      const share::Place at = share::place(now, rel, false);
      if (at.ok && !at.top && at.root == root) return [] {};
      return stop;
    });
  }
}

void ShareServer::done(const A &a, int code, const std::string &body) {
  a->head(code, body.size(), "Content-Type: application/json\r\n");
  a->write(body);
  a->finish();
  a->pause(false); // what else comes with it is read and left
}

void ShareServer::take(const A &a) {
  a->idle(0); // a phone that plays a video reads when it wants to; one that went ends with the session
  a->pause(true);
  ask_(a->from, safe([this, a](const ShareState &s) { answer(a, s); }));
}

void ShareServer::answer(const A &a, const ShareState &s) {
  if (a->gone()) return;
  if (!s.allowed) return a->destroy(); // kept alive from before the session moved
  WebUrl u;
  std::string token, op;
  // As a link on a page: two slashes begin with a computer's name. One that can't be: today's answers 500.
  const std::string &asked = a->request.path;
  const bool named = asked.size() > 1 && asked[0] == '/' && (asked[1] == '/' || asked[1] == '\\');
  const bool parsed = WebUrl::parse((named ? "http:" : "http://x") + asked, u);
  if (named && !parsed) return done(a, 500);
  if (parsed) {
    std::vector<std::string> parts;
    for (size_t at = 0; at <= u.path.size();) {
      const size_t e = std::min(u.path.find('/', at), u.path.size());
      if (e > at) parts.push_back(u.path.substr(at, e - at));
      at = e + 1;
    }
    if (!parts.empty()) token = parts[0];
    if (parts.size() > 1) op = parts[1];
  }
  if (!uri::same(token, token_) || !s.serving) return done(a, 404);
  const std::string rel = param(u.search, "p"), name = js::cut(param(u.search, "name"), 255), what = a->request.method + " " + op;
  const std::string *h = a->request.header("range");
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), a, s, rel, name, what, range = h ? *h : ""]() -> std::function<void()> {
    const auto t = std::make_shared<Todo>([&]() -> Todo {
      Todo o;
      const auto say = [&](int code, const std::string &body = "") { return o.code = code, o.body = body, o; };
      const auto fail = [&](const std::string &why) { return o.error = why, say(500); };
      const share::Place at = share::place(s, rel, what == "POST delete" || what == "POST rename");
      if (!at.ok) return say(400);
      if (at.top) { // the shared folders, by name: only looked at
        if (what == "GET stat") return say(200, Json{{"name", ""}, {"dir", true}, {"size", 0}, {"mtime", 0}}.text());
        if (what != "GET list") return say(403);
        Json items = Json::List{};
        for (const ShareRoot &r : s.roots) if (const Info i = look(r.path); i.dir) items.push(Json{{"name", r.name}, {"dir", true}, {"size", 0}, {"mtime", double(i.mtime)}});
        return say(200, Json{{"items", items}, {"free", 0}}.text());
      }
      const std::string &p = at.p, &root = at.root;
      o.root = root;
      if (what == "GET list") {
        const Info d = look(p);
        std::error_code e;
        if (!d.dir || (fs::directory_iterator(fs::u8path(p), e), e)) return say(404);
        std::vector<std::string> names = places::names(p);
#ifndef _WIN32 // Node sorts them everywhere but there, where they come as the disk has them
        std::sort(names.begin(), names.end());
#endif
        Json items = Json::List{};
        for (const std::string &n : names) {
          if (ours(n) || js::utf8(n) != n) continue;
          const std::string to = real(places::join(p, n));
          if (to.empty() || !inside(root, to)) continue; // a link out of the folder
          if (const Info i = look(to); i.dir || i.file) items.push(entry(places::join(p, n), i));
        }
        return say(200, Json{{"items", items}, {"free", double(std::max<int64_t>(places::room(p), 0))}}.text());
      }
      if (what == "GET stat") {
        const Info i = look(p);
        return i.there ? say(200, entry(p, i).text()) : say(404);
      }
      if (what == "GET file" || what == "HEAD file") {
        const Info i = look(p);
        if (!i.file) return say(404);
        int64_t from = 0, to = i.size - 1;
        const size_t dash = range.find('-');
        const bool part = i.size && range.rfind("bytes=", 0) == 0 && dash != std::string::npos && range.find_first_not_of("0123456789", 6) == dash && range.find_first_not_of("0123456789", dash + 1) == std::string::npos;
        if (part) {
          const std::string x = range.substr(6, dash - 6), y = range.substr(dash + 1);
          if (!x.empty()) from = digits(x);
          if (!x.empty() && !y.empty()) to = std::min(digits(y), to);
          if (x.empty() && !y.empty()) from = std::max<int64_t>(0, i.size - digits(y));
          if (from > to) return say(416);
        }
        o.start = from, o.len = i.size ? to - from + 1 : 0, o.sized = true;
        o.lines = "Content-Type: application/octet-stream\r\nAccept-Ranges: bytes\r\n";
        if (part) o.lines += "Content-Range: bytes " + std::to_string(from) + "-" + std::to_string(to) + "/" + std::to_string(i.size) + "\r\n";
        if (what == "GET file" && o.len) {
          o.file = std::make_shared<std::ifstream>(fs::u8path(p), std::ios::binary);
          o.file->seekg(std::streamoff(from));
        }
        return say(part ? 206 : 200);
      }
      if (what == "PUT file") { // onto a folder there's no file to write: its half-written one would land beside it, outside the shared one
        if (look(p).dir) return say(409);
        return o.put = p, o;
      }
      std::error_code e;
      if (what == "POST mkdir") {
        if (!fs::create_directory(fs::u8path(p), e)) return e && e != std::errc::file_exists ? fail(e.message()) : say(409);
        return say(201, entry(p, look(p)).text());
      }
      if (what == "POST delete") {
        if (p == root) return say(403);
        fs::remove_all(fs::u8path(p), e);
        return e ? fail(e.message()) : say(204);
      }
      if (what == "POST rename") {
        if (name.empty() || !good(name) || name.find('/') != name.npos || name == "." || name == ".." || p == root) return say(400);
        const std::string dir = places::dir(p), to = places::join(dir, name);
        if (to != p && jspath::exists(to)) {
          // The name it has already but for small and big letters (or how an accent is written): on a Mac or Windows the new one "is there" because
          // it's this same file. Where the folder has both, the new one is in its list, and that's a clash.
          const std::vector<std::string> names = places::names(dir);
          const places::Stat x = places::look(p), y = places::look(to);
          if (std::count(names.begin(), names.end(), name) || !x.there || !y.there || x.id != y.id || x.dev != y.dev) return say(412);
        }
        if (to != p) fs::rename(fs::u8path(p), fs::u8path(to), e);
        if (e) return e == std::errc::no_such_file_or_directory ? say(404) : fail(e.message()); // gone since the phone listed it
        const Info i = look(to);
        return i.there ? say(200, entry(to, i).text()) : say(404);
      }
      return say(405);
    }());
    return [this, alive, a, t, rel, what] {
      if (alive.expired() || a->gone()) return;
      if (!t->error.empty()) log_("[share] " + a->request.method + " " + withoutToken(a->request.path) + ": " + t->error);
      if (t->put.empty() && !t->sized) return done(a, t->code, t->body);
      if (t->sized) a->head(t->code, uint64_t(t->len), t->lines);
      if (t->sized && !t->file) return a->finish(), a->pause(false);
      const auto l = std::make_shared<Live>();
      l->a = a, l->rel = rel, l->root = t->root;
      live_.insert(l);
      const std::weak_ptr<Live> me = l;
      a->onClosed = [this, me](const std::string &) { if (const auto l = me.lock()) ends(l); };
      if (t->file) {
        l->in = t->file, l->left = t->len;
        a->onDrain = [this, me] { if (const auto l = me.lock()) read(l); };
        a->onSent = [this, me] { if (const auto l = me.lock()) ends(l); };
        a->pause(false);
        return read(l);
      }
      l->to = t->put, l->tmp = t->put + ".twindesk-part";
      a->onData = [this, me](std::string_view d) {
        const auto l = me.lock();
        if (!l || l->bad) return;
        l->box += d;
        if (l->box.size() > kAhead) l->a->pause(true);
        write(l);
      };
      a->onEnd = [this, me] { if (const auto l = me.lock()) l->ended = true, write(l); };
      write(l); // it's there with the first of it, or without any
      a->pause(false);
    };
  });
}

void ShareServer::read(const L &l) {
  if (l->busy || l->over || !l->left || l->a->waiting() > kAhead) return;
  l->busy = true;
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), l, n = size_t(std::min<int64_t>(l->left, kPiece))]() -> std::function<void()> {
    auto b = std::make_shared<std::string>(n, '\0');
    l->in->read(b->data(), std::streamsize(n));
    b->resize(size_t(std::max<std::streamsize>(l->in->gcount(), 0)));
    return [this, alive, l, b, n] {
      if (alive.expired()) return;
      l->busy = false;
      if (l->over || l->a->gone()) return ends(l);
      if (b->size() < n) return l->a->destroy(), ends(l); // it got shorter: they see that it isn't all
      l->left -= int64_t(n);
      l->a->write(std::move(*b));
      if (!l->left) l->a->finish();
      else read(l);
    };
  });
}

void ShareServer::write(const L &l) {
  if (l->busy || l->over || l->bad) return;
  if (l->out && l->box.empty()) return l->ended ? landed(l) : void();
  l->busy = true;
  const auto b = std::make_shared<std::string>(std::move(l->box));
  l->box.clear();
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), l, b]() -> std::function<void()> {
    if (!l->out) l->out = std::make_shared<std::ofstream>(fs::u8path(l->tmp), std::ios::binary | std::ios::trunc);
    l->out->write(b->data(), std::streamsize(b->size()));
    const bool ok = bool(l->out->flush());
    return [this, alive, l, ok] {
      if (alive.expired()) return;
      l->busy = false;
      if (l->over || l->a->gone()) return ends(l);
      if (!ok) {
        l->bad = true;
        const A a = l->a;
        ends(l);
        return done(a, 409);
      }
      if (l->box.size() <= kAhead) l->a->pause(false);
      write(l);
    };
  });
}

void ShareServer::landed(const L &l) { // all of it is on the disk
  l->busy = l->over = true;
  live_.erase(l);
  l->a->onClosed = nullptr;
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), a = l->a, out = l->out, tmp = l->tmp, to = l->to]() -> std::function<void()> {
    out->close();
    std::error_code e, no;
    if (!*out) e = std::make_error_code(std::errc::io_error);
    else fs::rename(fs::u8path(tmp), fs::u8path(to), e);
    if (e) fs::remove(fs::u8path(tmp), no); // never left behind
    const std::string body = e ? "" : entry(to, look(to)).text();
    return [this, alive, a, body] { if (!alive.expired()) done(a, body.empty() ? 409 : 201, body); };
  });
}

void ShareServer::ends(const L &l) { // no more of it; a half-written file goes
  if (l->busy) return void(l->over = true); // once the disk is done with it, this again
  if (!live_.erase(l)) return;
  l->over = true;
  if (l->a) l->a->onClosed = nullptr, l->a->onDrain = nullptr, l->a->onData = nullptr;
  if (!l->tmp.empty()) disk_.run([l]() -> std::function<void()> {
    std::error_code e;
    if (l->out) l->out->close();
    fs::remove(fs::u8path(l->tmp), e);
    return [] {};
  });
}

// ---- the phone's folder for the file manager ----

ShareProxy::ShareProxy(Loop &loop, To to, std::function<void(const std::string &)> log)
    : to_(std::move(to)), log_(std::move(log)), client_(loop, true, 8), server_(loop, 30000, [this](const HttpServer::AskedPtr &a) { return take(a), true; }) {
  server_.listen(0, true);
}

namespace {
// Ours for this connection alone; the rest goes through.
bool between(const std::string &n) { return n == "connection" || n == "keep-alive" || n == "proxy-connection" || n == "transfer-encoding" || n == "te" || n == "upgrade" || n == "host" || n == "expect"; }
std::string piece(std::string_view d) { // of a body whose length nobody said
  char h[24];
  snprintf(h, sizeof h, "%zx\r\n", d.size());
  return h + std::string(d) + "\r\n";
}
} // namespace

void ShareProxy::take(const HttpServer::AskedPtr &a) {
  std::vector<std::pair<std::string, std::string>> headers;
  const bool pieces = a->request.header("transfer-encoding") != nullptr;
  for (const auto &[k, v] : a->request.headers) {
    if (between(k)) continue;
    if (k != "destination") headers.emplace_back(k, v);
    else if (WebUrl u; WebUrl::parse(!v.empty() && v[0] == '/' ? "http://127.0.0.1" + v : v, u)) headers.emplace_back(k, u.path);
  }
  if (pieces) headers.emplace_back("transfer-encoding", "chunked");
  const auto up = client_.request(to_.host, to_.port, to_.fp, a->request.method, a->request.path, headers);
  a->idle(0), up->idle(0); // a phone that deletes a big folder says nothing for long
  a->pause(true);
  const std::weak_ptr<HttpClient::Call> call = up; // the client keeps it, and it keeps a
  up->onReady = [a, call, pieces] {
    const auto up = call.lock();
    if (!up) return;
    a->onData = [call, me = a.get(), pieces](std::string_view d) {
      const auto up = call.lock();
      if (!up || up->gone()) return;
      up->write(pieces ? piece(d) : std::string(d));
      if (up->waiting() > kAhead) me->pause(true);
    };
    up->onDrain = [a, call] { if (const auto up = call.lock(); up && up->waiting() < kPiece) a->pause(false); };
    a->onEnd = [call, pieces] {
      const auto up = call.lock();
      if (!up || up->gone()) return;
      if (pieces) up->write("0\r\n\r\n");
      up->finish();
    };
    up->write(""); // its head goes before any of the body is there
    a->pause(false);
  };
  const auto cut = std::make_shared<bool>(false); // the answer's length isn't known: it goes in pieces
  up->onAnswer = [a, call, cut](int status) {
    const auto up = call.lock();
    if (!up) return;
    std::string lines;
    for (const auto &[k, v] : up->answer.headers) if (!between(k)) lines += k + ": " + v + "\r\n";
    *cut = !up->answer.header("content-length") && a->request.method != "HEAD" && status != 204 && status != 304;
    if (*cut) lines += "transfer-encoding: chunked\r\n";
    a->start(status, lines);
    a->write("");
    a->onDrain = [call, me = a.get()] { if (const auto up = call.lock(); up && me->waiting() < kPiece) up->pause(false); };
  };
  up->onData = [a, call, cut](std::string_view d) {
    a->write(*cut ? piece(d) : std::string(d));
    if (const auto up = call.lock(); up && a->waiting() > kAhead) up->pause(true);
  };
  up->onEnd = [a, cut] {
    if (*cut) a->write("0\r\n\r\n");
    a->finish();
    a->pause(false);
  };
  up->onClosed = [this, a, call](const std::string &why) {
    log_("[share] " + a->request.method + " " + withoutToken(a->request.path) + ": " + why);
    if (a->gone()) return;
    if (const auto up = call.lock(); up && up->answered()) return a->destroy(); // they see that it isn't all
    a->onData = nullptr, a->onEnd = nullptr;
    a->start(502, "Content-Length: 0\r\n");
    a->finish();
    a->pause(false);
  };
  a->onClosed = [call](const std::string &) { if (const auto up = call.lock()) up->destroy(); };
}

} // namespace td
