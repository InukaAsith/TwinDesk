// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "rzlive.h"
#include "dav.h"
#include "jstext.h"
#include "net.h"
#include "netif.h"
#include "places.h"
#include "uri.h"
#include "weburl.h"
#include <filesystem>
#include <fstream>
#include <openssl/pem.h>
#include <openssl/x509.h>

namespace td {
using namespace dav;
namespace fs = std::filesystem;
namespace {

constexpr size_t kPiece = 256 * 1024, kAhead = 2 * 1024 * 1024, kSide = 64 * 1024 * 1024, kShares = 8, kMounts = 3;

bool sidecar(const std::string &n) {
  const std::string l = js::lower(n);
  for (const char *k : {".ds_store", "desktop.ini", "thumbs.db", "ehthumbs.db", "ehthumbs_vista.db", ".directory"}) if (l == k) return true;
  return l.rfind("._", 0) == 0;
}
bool hidden(const std::string &n) {
  const std::string l = js::lower(n);
  for (const char *k : {".metadata_never_index", ".ql_disable", ".com.apple."}) if (l.rfind(k, 0) == 0) return true;
  for (const char *k : {".spotlight-v100", ".trashes", ".fseventsd", ".hidden", ".localized", ".volumeicon.icns", ".temporaryitems", "$recycle.bin", "system volume information", "autorun.inf", ".trash"}) if (l == k) return true;
  return l.rfind(".trash-", 0) == 0 && l.size() > 7 && l.find_first_not_of("0123456789", 7) == l.npos;
}
std::string typeOf(const std::string &name) {
  static const std::map<std::string, std::string> types = {{".pdf", "application/pdf"}, {".txt", "text/plain"}, {".mp4", "video/mp4"}, {".m4v", "video/mp4"}, {".mov", "video/quicktime"}, {".mkv", "video/x-matroska"},
    {".webm", "video/webm"}, {".mp3", "audio/mpeg"}, {".png", "image/png"}, {".jpg", "image/jpeg"}, {".jpeg", "image/jpeg"}};
  const auto t = types.find(js::lower(places::ext(name)));
  return t == types.end() ? "application/octet-stream" : t->second;
}
bool okName(const Json &n) {
  const std::string &s = n.s();
  return n.kind() == Json::String && !s.empty() && js::length(s) <= 255 && s != "." && s != ".." && s.find_first_of(std::string("/\\\0", 3)) == s.npos;
}
std::vector<std::string> split(const std::string &s) { // the parts between its slashes
  std::vector<std::string> o;
  for (size_t at = 0; at < s.size();) {
    const size_t e = std::min(s.find('/', at), s.size());
    if (e > at) o.push_back(s.substr(at, e - at));
    at = e + 1;
  }
  return o;
}
bool exists(const std::string &p) {
  std::error_code e;
  return fs::exists(fs::u8path(p), e);
}
bool look(const std::string &p, double &size, double &mtime) { // of what a link points to; only a file
  std::error_code e;
  const auto path = fs::u8path(p);
  if (!fs::is_regular_file(path, e) || e) return false;
  size = double(fs::file_size(path, e));
  if (e) return false;
  const fs::path real = fs::canonical(path, e);
  mtime = double(places::look(e ? p : real.u8string()).mtime);
  return true;
}
std::string der(const std::string &pem) { // a certificate's bytes; "": it can't be read
  const std::unique_ptr<BIO, int (*)(BIO *)> b(BIO_new_mem_buf(pem.data(), int(pem.size())), BIO_free);
  const std::unique_ptr<X509, void (*)(X509 *)> x(b ? PEM_read_bio_X509(b.get(), nullptr, nullptr, nullptr) : nullptr, X509_free);
  unsigned char *p = nullptr;
  const int n = x ? i2d_X509(x.get(), &p) : 0;
  const std::string o = n > 0 ? std::string(reinterpret_cast<char *>(p), size_t(n)) : "";
  OPENSSL_free(p);
  return o;
}
Json addresses() { // this computer's, that the other one may reach
  Json o = Json::List{};
  net::addresses([&](const net::Address &a) {
    if (a.running && o.list().size() < 8 && a.ip >> 16 != 0xa9fe) o.push(std::to_string(a.ip >> 24) + "." + std::to_string(a.ip >> 16 & 255) + "." + std::to_string(a.ip >> 8 & 255) + "." + std::to_string(a.ip & 255));
  });
  return o;
}
bool ipv4(const std::string &s) {
  in_addr a{};
  return inet_pton(AF_INET, s.c_str(), &a) == 1;
}
double number(const std::string &s) { return std::strtod(s.c_str(), nullptr); }

} // namespace

// ---- sharing ----

std::string LiveDav::volumeOf(const std::string &file) {
  std::string n = places::base(file);
  n.resize(n.size() - places::ext(n).size());
  for (char &c : n) if (uint8_t(c) < 32 || strchr("\\/:*?\"<>|#%", c)) c = ' ';
  n = js::cut(js::trim(js::flat(n)), 40);
  return (n.empty() ? "Document" : n) + " (ReZume)";
}
LiveDav::Side *LiveDav::Share::side(const std::string &name) {
  for (auto &x : sides) if (x.first == name) return &x.second;
  return nullptr;
}
bool LiveDav::Share::ours(const std::string &name) { return name == file || std::find(made.begin(), made.end(), name) != made.end() || side(name); }

std::string LiveDav::listen(const std::string &keyPem, const std::string &certPem) {
  if (server_) return "";
  ctx_ = keyPem.empty() ? nullptr : tlsServer(keyPem, certPem);
  if (!ctx_) return "This computer has no certificate to share with yet";
  auto s = std::make_unique<HttpServer>(loop_, 30000, [this](const A &a) { return take(a), true; });
  s->onAccept = [this](int fd) {
    std::unique_ptr<SSL, SslFree> ssl(SSL_new(ctx_.get()));
    if (!ssl || !server_ || SSL_set_fd(ssl.get(), fd) != 1) return net::close(fd);
    SSL_set_accept_state(ssl.get()); // the first read does the handshake
    server_->adopt(Handed{std::move(ssl), fd, ""});
  };
  if (!s->listen(0)) return "listen " + s->error() + ": 0.0.0.0";
  server_ = std::move(s);
  return "";
}

Json LiveDav::share(const std::string &file, std::string &why) {
  double size = 0, at = 0;
  if (!look(file, size, at)) return why = "Only a file can be shared", Json();
  const auto s = std::make_shared<Share>();
  s->dir = places::dir(file), s->file = places::base(file), s->volume = volumeOf(file), s->at = loop_.now();
  shares_.erase(std::remove_if(shares_.begin(), shares_.end(), [&](const auto &x) { return x.second->dir == s->dir && x.second->file == s->file; }), shares_.end()); // the same file again: one share
  if (shares_.size() >= kShares) shares_.erase(shares_.begin());
  const std::string token = randomHex(16);
  shares_.emplace_back(token, s);
  return Json{{"port", server_->port()}, {"token", token}, {"volume", s->volume}, {"file", s->file}};
}
void LiveDav::close() { shares_.clear(), server_.reset(); }

LiveDav::Where LiveDav::where(const std::string &url) const {
  Where o;
  const std::string raw = url.substr(0, url.find('?')), p = uri::decode(raw);
  if (p.empty() && !raw.empty()) return o;
  const auto l = split(p);
  if (l.empty()) return o.there = o.above = true, o;
  const auto s = std::find_if(shares_.begin(), shares_.end(), [&](const auto &x) { return uri::same(x.first, l[0]); });
  if (s == shares_.end()) return o;
  o.token = l[0], o.s = s->second;
  if (l.size() == 1) return o.there = o.above = true, o;
  if (l[1] != o.s->volume || l.size() > 3) return o;
  if (l.size() > 2) o.name = l[2];
  o.there = o.name.empty() || okName(o.name);
  return o;
}
LiveDav::Stat LiveDav::stat(Share &s, const std::string &name) {
  if (name.empty()) return {true, true, 0, double(s.at), s.volume};
  if (const Side *x = s.side(name)) return {true, false, double(x->data.size()), x->mtime, name};
  Stat o;
  o.name = name;
  o.there = s.ours(name) && look(places::join(s.dir, name), o.size, o.mtime);
  return o;
}
std::string LiveDav::href(const Where &w, const std::string &name) { return "/" + w.token + "/" + uri::encode(w.s->volume) + "/" + uri::encode(name); }
std::string LiveDav::entry(const std::string &at, const Stat &st) const {
  const double when = st.mtime ? st.mtime : double(loop_.now());
  return "<D:response><D:href>" + xml(at) + "</D:href><D:propstat><D:prop><D:displayname>" + xml(st.name) + "</D:displayname><D:resourcetype>" + (st.dir ? "<D:collection/>" : "") + "</D:resourcetype>"
    + (st.dir ? "" : "<D:getcontentlength>" + whole(st.size) + "</D:getcontentlength><D:getcontenttype>" + typeOf(st.name) + "</D:getcontenttype>")
    + "<D:getlastmodified>" + httpDate(when) + "</D:getlastmodified><D:creationdate>" + isoDate(when) + "</D:creationdate>"
    + "<D:getetag>\"" + hex(st.size) + "-" + hex(std::floor(st.mtime / 1000)) + "\"</D:getetag></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>";
}

void LiveDav::done(const A &a, int code, const std::string &lines, const std::string &body) {
  if (a->gone()) return;
  a->head(code, body.size(), lines);
  if (!body.empty()) a->write(body);
  a->finish();
  a->pause(false); // what else comes with it is read and left
}
void LiveDav::multi(const A &a, const std::string &body) {
  done(a, 207, "Content-Type: application/xml; charset=utf-8\r\n", "<?xml version=\"1.0\" encoding=\"utf-8\"?><D:multistatus xmlns:D=\"DAV:\">" + body + "</D:multistatus>");
}

void LiveDav::take(const A &a) {
  a->idle(0);
  a->pause(true);
  const std::string &m = a->request.method;
  if (m == "OPTIONS") return done(a, 200, "DAV: 1, 2\r\nMS-Author-Via: DAV\r\nAllow: OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, COPY, MOVE, LOCK, UNLOCK\r\n");
  const Where w = where(a->request.path);
  if (!w.there) return done(a, 404);
  if (w.above) { // empty folders (Windows looks at them while mapping the drive), only with a token that's good
    if (w.token.empty()) return done(a, 404);
    if (m != "PROPFIND") return done(a, m == "GET" || m == "HEAD" ? 200 : 405);
    return multi(a, entry("/" + w.token + "/", {true, true, 0, double(loop_.now()), w.token}));
  }
  Share &s = *w.s;
  if (hidden(w.name)) return done(a, 404);
  if (m == "PROPFIND") {
    const Stat st = stat(s, w.name);
    if (!st.there) return done(a, 404);
    std::string body = entry(href(w, w.name), st);
    const std::string *depth = a->request.header("depth");
    if (st.dir && (!depth || *depth != "0")) {
      std::vector<std::string> names = {s.file};
      const auto add = [&](const std::string &n) { if (std::find(names.begin(), names.end(), n) == names.end()) names.push_back(n); };
      for (const auto &n : s.made) add(n);
      for (const auto &x : s.sides) add(x.first);
      for (const std::string &n : names) if (const Stat e = stat(s, n); e.there) body += entry(href(w, n), e);
    }
    return multi(a, body);
  }
  if (m == "PROPPATCH") return multi(a, "<D:response><D:href>" + xml(href(w, w.name)) + "</D:href><D:propstat><D:prop/><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>");
  if (m == "LOCK") {
    const auto [lines, body] = dav::lock();
    return done(a, 200, lines, body);
  }
  if (m == "UNLOCK") return done(a, 204);
  if (m == "MKCOL") return done(a, 403);
  if (m == "GET" || m == "HEAD") return get(a, w);
  if (m == "PUT") return put(a, w);
  if (m == "MOVE" || m == "COPY") return move(a, w);
  if (m != "DELETE") return done(a, 405);
  if (w.name.empty()) return done(a, 403);
  if (s.side(w.name)) return s.sides.erase(std::remove_if(s.sides.begin(), s.sides.end(), [&](const auto &x) { return x.first == w.name; }), s.sides.end()), done(a, 204);
  if (!s.ours(w.name)) return done(a, 404);
  if (!places::remove(places::join(s.dir, w.name)).empty()) return done(a, 409);
  s.made.erase(std::remove(s.made.begin(), s.made.end(), w.name), s.made.end());
  done(a, 204);
}

void LiveDav::get(const A &a, const Where &w) {
  const Stat st = stat(*w.s, w.name);
  if (!st.there) return done(a, 404);
  if (st.dir) return done(a, 200, "Content-Type: text/plain\r\n");
  std::string lines = "Content-Type: " + typeOf(w.name) + "\r\nLast-Modified: " + httpDate(st.mtime) + "\r\nAccept-Ranges: bytes\r\n";
  double start = 0, end = st.size - 1;
  const std::string *h = a->request.header("range");
  const std::string range = h && h->rfind("bytes=", 0) == 0 ? h->substr(6) : "";
  const size_t dash = range.find('-');
  const bool part = st.size > 0 && dash != range.npos && range.find_first_not_of("0123456789") == dash && range.find_first_not_of("0123456789", dash + 1) == range.npos;
  if (part) {
    const std::string x = range.substr(0, dash), y = range.substr(dash + 1);
    if (!x.empty()) start = number(x);
    if (!y.empty()) x.empty() ? start = std::max(0., st.size - number(y)) : end = std::min(number(y), end);
    if (start > end) return done(a, 416, "Content-Range: bytes */" + whole(st.size) + "\r\n");
    lines += "Content-Range: bytes " + whole(start) + "-" + whole(end) + "/" + whole(st.size) + "\r\n";
  }
  const double len = st.size > 0 ? end - start + 1 : 0;
  const auto over = [&] { a->finish(), a->pause(false); };
  a->head(part ? 206 : 200, uint64_t(len), lines);
  if (a->request.method == "HEAD" || len <= 0) return over();
  if (const Side *x = w.s->side(w.name)) return a->write(x->data.substr(size_t(start), size_t(len))), over();
  const auto in = std::make_shared<std::ifstream>(fs::u8path(places::join(w.s->dir, w.name)), std::ios::binary);
  in->seekg(std::streamoff(start));
  const auto left = std::make_shared<uint64_t>(uint64_t(len));
  const auto more = [in, left, me = std::weak_ptr<HttpServer::Asked>(a)] {
    const A a = me.lock();
    while (a && !a->gone() && *left && a->waiting() < kAhead) {
      std::string b(size_t(std::min<uint64_t>(*left, kPiece)), '\0');
      in->read(b.data(), std::streamsize(b.size()));
      if (size_t(in->gcount()) < b.size()) return a->destroy(); // it got shorter: they see that it isn't all
      *left -= b.size();
      a->write(std::move(b));
      if (!*left) a->finish();
    }
  };
  a->onDrain = more;
  a->pause(false);
  more();
}

void LiveDav::put(const A &a, const Where &w) {
  if (w.name.empty()) return done(a, 405);
  const std::weak_ptr<HttpServer::Asked> me = a;
  const SharePtr s = w.s;
  const std::string name = w.name, file = places::join(s->dir, name);
  if (sidecar(name)) {
    const auto all = std::make_shared<std::string>();
    a->onData = [all](std::string_view d) { if (all->size() <= kSide) all->append(d); };
    a->onEnd = [this, all, s, name, me] {
      const A a = me.lock();
      if (!a) return;
      if (all->size() > kSide) return done(a, 413);
      Side x{std::move(*all), double(loop_.now())};
      if (Side *had = s->side(name)) *had = std::move(x);
      else s->sides.emplace_back(name, std::move(x));
      done(a, 201);
    };
    return a->pause(false);
  }
  // A new name next to the file is the app's own (a lock or a temporary copy), never one that is already in the folder and wasn't shared.
  const bool isNew = !s->ours(name);
  if (isNew && exists(file)) return done(a, 403);
  const auto out = std::make_shared<std::ofstream>(fs::u8path(file), std::ios::binary | std::ios::trunc);
  if (!*out) return done(a, 500);
  a->onData = [out](std::string_view d) { out->write(d.data(), std::streamsize(d.size())); };
  a->onEnd = [this, out, s, name, isNew, me] {
    const A a = me.lock();
    if (!a) return;
    out->close();
    if (!*out) return done(a, 500);
    if (isNew && !s->ours(name)) s->made.push_back(name);
    done(a, isNew ? 201 : 204);
  };
  a->pause(false);
}

void LiveDav::move(const A &a, const Where &w) {
  const std::string *to = a->request.header("destination"), *o = a->request.header("overwrite");
  Where d;
  if (WebUrl u; to && !to->empty() && WebUrl::parse((*to)[0] == '/' ? "http://127.0.0.1" + *to : to->rfind("https:", 0) == 0 ? "http" + to->substr(5) : *to, u)) d = where(u.path);
  if (w.name.empty() || !d.there || d.above || d.s != w.s || d.name.empty()) return done(a, 400);
  Share &s = *w.s;
  if (!s.ours(w.name)) return done(a, 404);
  const std::string file = places::join(s.dir, w.name), dest = places::join(s.dir, d.name);
  const bool there = exists(dest), ours = s.ours(d.name), away = a->request.method == "MOVE";
  if (!ours && there) return done(a, 403); // never over a file that wasn't shared
  if (there && o && js::lower(*o) == "f") return done(a, 412);
  if (const Side *x = s.side(w.name)) {
    const Side copy = *x;
    if (away && w.name != d.name) s.sides.erase(std::remove_if(s.sides.begin(), s.sides.end(), [&](const auto &x) { return x.first == w.name; }), s.sides.end());
    if (Side *had = s.side(d.name)) *had = copy;
    else s.sides.emplace_back(d.name, copy);
    return done(a, 201);
  }
  std::error_code e;
  if (away) fs::rename(fs::u8path(file), fs::u8path(dest), e);
  else if (file != dest) fs::copy_file(fs::u8path(file), fs::u8path(dest), fs::copy_options::overwrite_existing, e);
  if (e) return done(a, 409);
  if (d.name != s.file && std::find(s.made.begin(), s.made.end(), d.name) == s.made.end()) s.made.push_back(d.name);
  if (away && w.name != s.file) s.made.erase(std::remove(s.made.begin(), s.made.end(), w.name), s.made.end());
  done(a, there ? 204 : 201);
}

// ---- what ReZume asks ----

LiveShare::LiveShare(Loop &loop, std::unique_ptr<Mounter> mounter, Hooks h) : loop_(loop), mounter_(std::move(mounter)), h_(std::move(h)) {}
LiveShare::~LiveShare() {
  shutdown();
  alive_.reset();
  finish(net_, [this] { proxies_.clear(), dav_.reset(); });
}

void LiveShare::share(const std::string &file, Shared done) {
  there([this, file, tls = h_.tls(), done = std::move(done)] {
    if (!dav_) dav_ = std::make_unique<LiveDav>(*net_.loop());
    std::string why = dav_->listen(tls.first, tls.second);
    Json info = why.empty() ? dav_->share(file, why) : Json();
    if (info) info.set("cert", js::base64(der(tls.second))), info.set("hosts", addresses());
    back([done, info, why] { done(info, why); });
  });
}

struct LiveShare::Race {
  Loop &loop;
  std::vector<std::shared_ptr<Wire>> wires;
  size_t left = 0;
  std::function<void(const std::string &)> then;
  void over(const std::string &host) {
    if (!then) return;
    const auto t = std::exchange(then, nullptr);
    for (auto &w : wires) w->destroy();
    loop.post([l = std::move(wires)] {}); // not inside of one's own call
    t(host);
  }
};
// The first address that answers with the pinned certificate; "": none.
void LiveShare::reach(std::vector<std::string> hosts, int port, const std::string &fp, std::function<void(const std::string &)> then) {
  const auto r = std::shared_ptr<Race>(new Race{*net_.loop(), {}, hosts.size(), std::move(then)});
  if (hosts.empty()) return r->over("");
  for (const std::string &host : hosts) {
    const auto w = Wire::dial(*net_.loop(), nullptr, host, port, true);
    r->wires.push_back(w);
    const auto fail = [r] { if (--r->left == 0) r->over(""); };
    if (!w->error.empty()) {
      fail();
      continue;
    }
    w->onOpen = [r, host, fp, fail, me = w.get()] { me->fingerprint() == fp ? r->over(host) : (me->destroy(), fail()); };
    w->onClose = [fail](const std::string &) { fail(); };
    w->idle(3000);
    w->start();
  }
}

void LiveShare::room(std::function<void()> then) {
  if (mounts_.size() < kMounts) return then();
  unmount(Mount(mounts_.front()), [this, then = std::move(then)] { room(then); });
}

void LiveShare::mount(const Json &info, Mounted done) {
  if (!mounter_) return done("", "Files can’t be opened in place on this computer");
  const std::string &cert = info["cert"].s();
  const double p = info["port"].num();
  const bool ok = p > 0 && p < 65536 && p == std::floor(p) && isHex(info["token"].s(), 32) && okName(info["file"]) && okName(info["volume"]) && cert.size() >= 100 && cert.size() <= 8000
    && std::all_of(cert.begin(), cert.end(), [](char c) { return isalnum(uint8_t(c)) || c == '+' || c == '/' || c == '='; }) && info["hosts"].kind() == Json::Array;
  if (!ok) return done("", "The shared file could not be opened");
  std::vector<std::string> hosts;
  for (const Json &h : info["hosts"].list()) if (hosts.size() < 8 && ipv4(h.s())) hosts.push_back(h.s());
  const std::string fp = sha256Hex(js::unbase64(cert));
  there([this, info, hosts, port = int(p), fp, gen = gen_, done = std::move(done)] {
    reach(hosts, port, fp, [this, info, port, fp, gen, done](const std::string &host) {
      back([this, info, host, port, fp, gen, done] {
        if (host.empty() || gen != gen_) return done("", "The other computer could not be reached over the network");
        room(safe([this, info, host, port, fp, gen, done] {
          there([this, info, host, port, fp, gen, done, id = ++next_] {
            auto &proxy = proxies_[id] = std::make_unique<ShareProxy>(*net_.loop(), ShareProxy::To{host, port, fp}, [this](const std::string &s) { back([this, s] { if (h_.log) h_.log("[rzlive]" + s.substr(std::min(s.find(' '), s.size()))); }); });
            back([this, info, gen, done, id, local = proxy->port(), error = proxy->error()] {
              const auto gone = [this, id] { there([this, id] { proxies_.erase(id); }); };
              if (!local) return gone(), done("", error);
              const std::string volume = info["volume"].s(), token = info["token"].s();
              Mounter::To to{"http://127.0.0.1:" + std::to_string(local) + "/" + token + "/" + uri::encode(volume), "twindesk", randomHex(12), volume, local};
              mounter_->mount(to, safe([this, info, gen, done, id, gone](const std::string &at, const std::string &why) {
                if (at.empty()) return gone(), done("", why.empty() ? "The shared file could not be opened" : why);
                mounts_.push_back({id, at});
                if (gen != gen_) return unmount(Mount(mounts_.back()), [done] { done("", "The shared file could not be opened"); }); // the session ended meanwhile
                if (h_.log) h_.log("[rzlive] mounted " + info["volume"].s());
                const bool letter = at.size() == 2 && at[1] == ':' && isalpha(uint8_t(at[0]));
                done(letter ? at + "\\" + info["file"].s() : places::join(at, info["file"].s()), "");
              }));
            });
          });
        }));
      });
    });
  });
}

void LiveShare::unmount(const Mount &m, std::function<void()> then) {
  mounts_.erase(std::remove_if(mounts_.begin(), mounts_.end(), [&](const Mount &x) { return x.id == m.id; }), mounts_.end());
  mounter_->unmount(m.at, safe([this, id = m.id, then = std::move(then)] {
    there([this, id] { proxies_.erase(id); });
    if (then) then();
  }));
}

void LiveShare::stop() {
  gen_++;
  there([this] { if (dav_) dav_->close(); });
  for (const Mount &m : std::vector<Mount>(mounts_)) unmount(m, {});
}
void LiveShare::shutdown() {
  if (std::exchange(over_, true)) return;
  gen_++;
  for (const Mount &m : mounts_) mounter_->unmountNow(m.at);
  mounts_.clear();
  there([this] { proxies_.clear(), dav_.reset(); });
}

} // namespace td
