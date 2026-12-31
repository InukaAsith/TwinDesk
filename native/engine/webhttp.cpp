// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The HTTP part of webhub.js: the page and its files, uploads and downloads, Shortcuts, plugins' pages.
#include "jstext.h"
#include "net.h"
#include "places.h"
#include "uri.h"
#include "webfile.h"
#include "webhub.h"
#include "webwords.h"
#include <fstream>

namespace td {
namespace fs = std::filesystem;
namespace {

using S = std::string;
using A = WebSite::Asked;
constexpr size_t kAhead = 4 << 20, kPiece = 1 << 20;
const char *const kHead = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n";
const char *const kPlain = "Content-Type: text/plain\r\n";
// What a plugin's page has before TwinDesk's plugin-bridge.js, in the place of the phone app: the page around it.
const char *const kPluginFrame = R"JS((() => {
  const up = window.parent; let look = {}; try { look = JSON.parse(window.name); } catch (_) {} window.name = '';
  window.__tdLook = look;
  window.TDPlugin = { call: (i, op, a) => up.postMessage({ td: 'call', i, op, a }, '*'), ready: () => up.postMessage({ td: 'ready' }, '*') };
  addEventListener('message', (e) => {
    if (e.source !== up || !e.data || !e.data.td) return;
    e.stopImmediatePropagation();
    if (e.data.td === 'back') up.postMessage({ td: 'back', ok: window.__td.back() }, '*'); else if (Array.isArray(e.data.td)) window.__td(...e.data.td);
  });
})();
)JS";

void reply(const A &a, int status, const S &lines, const S &body = {}) {
  if (a->gone()) return;
  a->head(status, body.size(), lines);
  if (a->request.method != "HEAD" && !body.empty()) a->write(body);
  a->finish();
  a->pause(false); // what else comes with it is read and left
}
bool starts(const S &s, const char *head) { return s.rfind(head, 0) == 0; }
S small(const S &path) { return places::lower(places::ext(path)); }
bool picture(const S &p) {
  static const std::set<S> l = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".bmp", ".tif", ".tiff"};
  return l.count(small(p)) != 0;
}
bool file(const S &p) {
  std::error_code e;
  return fs::is_regular_file(fs::u8path(p), e);
}
// The file under root that a page's address names; "": none, or it leads out of it.
S under(const fs::path &root, const S &rel) {
  std::vector<S> parts;
  if (rel.find('\0') != S::npos || (places::kWindows && rel.find_first_of(":\\") != S::npos)) return "";
  for (size_t at = 0; at <= rel.size();) {
    const size_t e = std::min(rel.find('/', at), rel.size());
    const S one = rel.substr(at, e - at);
    at = e + 1;
    if (one == "..") {
      if (parts.empty()) return "";
      parts.pop_back();
    } else if (!one.empty() && one != ".") parts.push_back(one);
  }
  if (parts.empty()) return "";
  fs::path p = root;
  for (const S &x : parts) p /= fs::u8path(x);
  return p.u8string();
}
// A name not taken in that folder: "photo.jpg", "photo 2.jpg", … (freeName)
S freeName(const S &dir, const S &name, const std::function<bool(const S &)> &taken) {
  S clean = places::base(name.empty() ? "file" : name);
  for (char &c : clean) if (uint8_t(c) < 32 || strchr("/\\:*?\"<>|", c)) c = '_';
  clean = js::cut(clean, 10000);
  const S stem0 = places::lower(clean.substr(0, clean.find('.')));
  const bool port = stem0.size() == 4 && (stem0.compare(0, 3, "com") == 0 || stem0.compare(0, 3, "lpt") == 0) && isdigit(uint8_t(stem0[3]));
  if (port || stem0 == "con" || stem0 == "prn" || stem0 == "aux" || stem0 == "nul") clean = "_" + clean; // Windows' own
  S safe = places::capName(clean, 170);
  if (safe.empty()) safe = "file";
  const S ext = places::ext(safe), stem = safe.substr(0, safe.size() - ext.size());
  for (int k = 1;; k++) if (const S p = places::join(dir, k == 1 ? safe : stem + " " + std::to_string(k) + ext); !taken(p)) return p;
}
S isoNow(int64_t ms) { // 2026-12-31-10-39-05
  const std::time_t t = std::time_t(ms / 1000);
  std::tm g{};
#ifdef _WIN32
  gmtime_s(&g, &t);
#else
  gmtime_r(&t, &g);
#endif
  char b[32];
  std::strftime(b, sizeof b, "%Y-%m-%d-%H-%M-%S", &g);
  return b;
}
void once(S &s, const S &from, const S &to) {
  if (const size_t at = s.find(from); at != S::npos) s.replace(at, from.size(), to);
}

} // namespace

// http://twindesk.local (and https://): to the page at its own address, the path kept. Plain http goes to the address the request came in
// on (it works before the certificate is trusted, and on phones that don't resolve .local names for pages).
void WebHub::forward(const A &a, const WebSite::Peer &p) {
  const S path = a->request.path.substr(0, a->request.path.find('#')), ip = !p.local.empty() && p.local != "127.0.0.1" ? p.local : links()["ip"].s();
  const S to = p.secure ? "https://" + host() + ":" + std::to_string(port()) : "http://" + ip + ":" + std::to_string(port() + 1);
  // The pairing page by default: typing the short name is how a new device starts.
  reply(a, 302, "Location: " + to + path + (path == "/" ? "#h=" + uri::encode(host()) + "&p=" + std::to_string(port()) : "") + "\r\nCache-Control: no-store\r\n");
}

void WebHub::http(const A &a, const WebSite::Peer &peer) {
  const Request &r = a->request;
  const S raw = web::straight(r.path.substr(0, r.path.find_first_of("?#"))), p = uri::decode(raw), json = S(kHead) + "Content-Type: application/json\r\n";
  if (p.empty()) return reply(a, 500, ""); // no name at all
  if (const S *h = r.header("host"); h && !h->empty() && !ownHost(*h, true)) return reply(a, 421, kHead); // another name for this address: DNS rebinding
  if (p == "/api/ping") {
    const Json me = on_.self();
    Json o{{"ok", true}};
    for (const char *k : {"id", "name", "os"}) if (me.has(k)) o.set(k, me[k]);
    o.set("version", js::orNone(me["version"])), o.set("secure", peer.secure), o.set("host", host()), o.set("port", port()), o.set("ip", links()["ip"]);
    return reply(a, 200, json + cors(r), o.text());
  }
  if (p == "/api/peers") return reply(a, 200, json + cors(r), peers(peer.ip).text()); // the page's computer picker
  if (p == "/twindesk.mobileconfig") return reply(a, 200, S(kHead) + "Content-Type: application/x-apple-aspen-config\r\nContent-Disposition: attachment; filename=\"TwinDesk.mobileconfig\"\r\n", webcert::mobileconfig(certs_.ca.certPem, self("name")));
  if (p == "/twindesk.cer") return reply(a, 200, S(kHead) + "Content-Type: application/x-x509-ca-cert\r\nContent-Disposition: attachment; filename=\"TwinDesk.cer\"\r\n", webcert::der(certs_.ca.certPem));
  if (p == "/api/up" && r.method == "POST") return upload(a, r.path);
  if (p == "/api/clip" || p == "/api/drop") return shortcut(a, p);
  if (p == "/share-target") return reply(a, 303, S(kHead) + "Location: /\r\n");
  const bool looks = r.method == "GET" || r.method == "HEAD";
  if (starts(p, "/api/f/") && looks) return download(a, r.path, p.substr(7));
  if (p == "/manifest.webmanifest") {
    // start_url carries what the page had after its #: an app added to the Home Screen opens paired.
    const S h = web::param(r.path, "h");
    const auto list = [](std::initializer_list<Json> l) { return Json(Json::List(l)); };
    const Json icons = list({Json{{"src", "/icon.png"}, {"sizes", "512x512"}}});
    const auto way = [&](const char *name, const char *url) { return Json{{"name", name}, {"url", url}, {"icons", icons}}; };
    return reply(a, 200, S(kHead) + "Content-Type: application/manifest+json\r\n", Json{{"id", "/"}, {"name", "TwinDesk · " + self("name")}, {"short_name", "TwinDesk"}, {"display", "standalone"}, {"background_color", "#0b0d12"}, {"theme_color", "#0b0d12"},
      {"start_url", h.empty() ? "/" : "/#" + h}, {"scope", "/"}, {"icons", list({Json{{"src", "/icon.png"}, {"sizes", "512x512"}, {"type", "image/png"}, {"purpose", "any"}}})},
      // Android: TwinDesk in the share menu (web/sw.js takes what's shared) and on a long press of the icon.
      {"share_target", Json{{"action", "/share-target"}, {"method", "POST"}, {"enctype", "multipart/form-data"}, {"params", Json{{"title", "title"}, {"text", "text"}, {"url", "url"}, {"files", list({Json{{"name", "files"}, {"accept", list({"*/*"})}}})}}}}},
      {"shortcuts", list({way("Send files", "/?go=files"), way("Clipboard", "/?go=clipboard"), way("Touchpad", "/?go=touchpad")})}}.text());
  }
  if (!looks) return reply(a, 405, kHead);
  if (starts(p, "/pp/")) return plugin(a, p.substr(4), peer.secure);
  if (starts(p, "/deck-lang/")) return deckLang(a, p.substr(11));
  // The phone app's own screen viewer and remote, as they are, with the bridge that stands in for the app (web/td-bridge.js) before them.
  if (starts(p, "/td/") && !at_.td.empty()) return shown(a, under(at_.td, p.substr(4)), true);
  if (p == "/shared/deck-model.js" || p == "/shared/deck-catalog.js" || p == "/shared/deck-icons.js") return shown(a, under(at_.shared, p.substr(8)), false);
  shown(a, under(at_.web, p == "/" ? "index.html" : p), false);
}

void WebHub::shown(const A &a, const S &path, bool ours) {
  disk_.run([a, path, ours]() -> std::function<void()> {
    if (path.empty() || !file(path)) return [a] { reply(a, 404, S(kHead) + kPlain, "Not found"); };
    S body = webcert::read(fs::u8path(path)), type = web::mime(small(path));
    const bool page = ours && path.size() > 5 && path.compare(path.size() - 5, 5, ".html") == 0;
    if (page) {
      if (const size_t at = body.find("<meta name=\"viewport\""); at != S::npos) if (const size_t e = body.find('>', at); e != S::npos)
        body.replace(at, e + 1 - at, "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover\">");
      once(body, "<script src=\"", "<link rel=\"stylesheet\" href=\"/td-bridge.css\"><script src=\"/td-bridge.js\"></script><script src=\"");
    }
    const S lines = S(kHead) + "Content-Type: " + type + "\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; " + (page ? "" : "connect-src 'self' ws: wss: http: https:; ") + "style-src 'self' 'unsafe-inline'\r\n" + (page ? "" : "Referrer-Policy: no-referrer\r\n");
    return [a, lines, body = std::move(body)] { reply(a, 200, lines, body); };
  });
}

// A file of a plugin's page. The page is a stranger here: an origin of its own (sandbox), its own files and nothing else on any network,
// and only this computer's page may show it. Its key, for one device, is what lets it in.
void WebHub::plugin(const A &a, const S &rest, bool secure) {
  const S lines = S(kHead) + kPlain;
  const auto none = [a, lines] { reply(a, 404, lines, "Not found"); };
  const S *h = a->request.header("host");
  const S host = h ? *h : "";
  const size_t colon = std::min(host.find(':'), host.size()), slash = rest.find('/');
  const auto named = [&] { for (size_t k = 0; k < colon; k++) if (!isalnum(uint8_t(host[k])) && !strchr("_.-", host[k])) return false; return colon > 0; };
  if (!named() || (colon < host.size() && (colon + 1 == host.size() || host.find_first_not_of("0123456789", colon + 1) != S::npos)) || slash == S::npos) return none();
  const S key = rest.substr(0, slash), name = rest.substr(slash + 1);
  const auto x = keys_.find(key);
  if (x == keys_.end()) return none();
  const bool bridge = name == "@bridge.js";
  std::optional<Plugins::Page> f;
  if (!bridge && plugins_.file && socks_.count(x->second.first)) f = plugins_.file(x->second.second, x->second.first, name);
  if (!bridge && !f) return none();
  const S own = (secure ? "https://" : "http://") + host, dir = own + "/pp/" + key + "/", type = bridge ? web::mime(".js") : web::mime(small(name), true);
  const S ok = S(kHead) + "Content-Type: " + type + "\r\nAccess-Control-Allow-Origin: *\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: sandbox allow-scripts; default-src " + dir + " blob: data:; script-src " + dir + "; style-src " + dir
    + " 'unsafe-inline'; connect-src " + dir + " blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors " + own + "\r\n";
  disk_.run([a, none, ok, key, bridge, html = f && f->html, path = bridge ? (at_.td / "plugin-bridge.js").u8string() : f->path]() -> std::function<void()> {
    if (!file(path)) return none;
    S body = webcert::read(fs::u8path(path));
    if (bridge) body = kPluginFrame + body;
    if (html) { // the bridge first, in the page's head
      body = js::utf8(body);
      const S low = places::lower(body);
      size_t at = low.find("<head"), end = at == S::npos ? at : low.find('>', at);
      body.insert(end == S::npos ? 0 : end + 1, "<script src=\"/pp/" + key + "/@bridge.js\"></script>");
    }
    return [a, ok, body = std::move(body)] { reply(a, 200, ok, body); };
  });
}

// The names of the Deck's actions in one language, from the computers' own (shared/lang).
void WebHub::deckLang(const A &a, const S &name) {
  const size_t dot = name.find('.');
  const S lang = name.substr(0, dot);
  const bool good = dot != S::npos && name.substr(dot) == ".js" && lang.size() >= 2 && lang.size() <= 7 && std::all_of(lang.begin(), lang.end(), [](char c) { return isalpha(uint8_t(c)) || c == '-'; });
  disk_.run([a, path = good ? (at_.shared / "lang" / name).u8string() : ""]() -> std::function<void()> {
    const S text = path.empty() ? "" : webcert::read(fs::u8path(path));
    const S mark = "})(typeof globalThis !== 'undefined' ? globalThis : this, "; // what's after it is JSON but for the last comma
    const size_t at = text.find(mark), end = text.rfind('}');
    S body = at == S::npos || end == S::npos || end < at + mark.size() ? "" : text.substr(at + mark.size(), end - at - mark.size());
    while (!body.empty() && (isspace(uint8_t(body.back())) || body.back() == ',')) body.pop_back();
    Json words, out = web::object();
    if (body.empty() || !Json::parse(body + "}", words)) return [a] { reply(a, 404, kHead); };
    std::unordered_map<std::string_view, const S *> have;
    for (const auto &[k, v] : words.map()) have.emplace(k, &v.s());
    for (const char *w : kDeckWords) if (const auto x = have.find(w); x != have.end() && !x->second->empty()) out.set(w, *x->second);
    return [a, text = "window.TwinDeskDeckWords = " + out.text() + ";"] { reply(a, 200, S(kHead) + "Content-Type: text/javascript; charset=utf-8\r\n", text); };
  });
}

// ---- a file from a device ----

struct WebHub::Upload {
  A a;
  Json dev;
  bool drop = false;
  S dir, name, dest, box; // box: came, not on the disk yet
  std::shared_ptr<std::ofstream> out;
  std::shared_ptr<Taken> taken;
  uint64_t size = 0;
  bool busy = false, ended = false, over = false;
  S part() const { return dest + ".twindesk-part"; }
  void release() { // on the disk's thread
    const std::lock_guard<std::mutex> g(taken->lock);
    taken->names.erase(dest);
  }
};

void WebHub::upload(const A &a, const S &) {
  const Json *d = byToken(a->request);
  if (!d) return reply(a, 401, "");
  const Json al = allow(d);
  if (!js::truthy(al["files"])) return reply(a, 403, kPlain, "Files from " + (*d)["name"].s() + " are off on " + self("name"));
  // Files: the received files folder (or this device's own). Drop: a conversation's files, kept by TwinDesk (Save puts one where it should go).
  const auto u = std::make_shared<Upload>();
  u->a = a, u->dev = *d, u->taken = taken_;
  u->drop = web::param(a->request.path, "to") == "drop";
  u->dir = u->drop ? dropDir((*d)["id"].s()).u8string() : !js::orNone(al["folder"]).empty() ? al["folder"].s() : on_.receivedDir();
  u->name = web::param(a->request.path, "name");
  // A Shortcut may send a photo without its name: one from its type.
  const S *h = a->request.header("content-type");
  const S type = web::extOf(places::lower(js::trim(h ? h->substr(0, h->find(';')) : "")));
  if (places::ext(u->name).empty() && !type.empty()) u->name = (u->name.empty() ? "From " + (*d)["name"].s() + " " + isoNow(loop_.now()) : u->name) + type;
  a->idle(0); // as long as it takes
  live_.insert(u);
  const std::weak_ptr<Upload> me = u;
  a->onData = safe([this, me](std::string_view b) {
    const auto u = me.lock();
    if (!u || u->over) return;
    u->box += b, u->size += b.size();
    if (u->box.size() > kAhead) u->a->pause(true);
    write(u);
  });
  a->onEnd = safe([this, me] { if (const auto u = me.lock()) u->ended = true, write(u); });
  a->onClosed = safe([this, me](const S &) { if (const auto u = me.lock()) stopped(u); });
}
void WebHub::write(const std::shared_ptr<Upload> &u) {
  if (u->busy || u->over || (u->box.empty() && !u->ended)) return;
  u->busy = true;
  const auto b = std::make_shared<S>(std::move(u->box));
  u->box.clear();
  const bool last = u->ended;
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), u, b, last]() -> std::function<void()> {
    std::error_code e;
    if (!u->out) {
      fs::create_directories(fs::u8path(u->dir), e);
      const std::lock_guard<std::mutex> g(u->taken->lock);
      u->dest = freeName(u->dir, u->name, [&](const S &p) { return u->taken->names.count(p) || places::look(p).there; }); // where nothing can be: the write says why
      u->taken->names.insert(u->dest);
      errno = 0;
      u->out = std::make_shared<std::ofstream>(fs::u8path(u->part()), std::ios::binary | std::ios::trunc);
    }
    errno = 0;
    if (!b->empty()) u->out->write(b->data(), std::streamsize(b->size()));
    S why;
    if (!u->out->flush()) why = fileError(errno ? errno : EIO, "write", u->part());
    else if (last) {
      u->out->close();
      fs::rename(fs::u8path(u->part()), fs::u8path(u->dest), e);
      if (e) why = e.message();
      else u->release();
    }
    return [this, alive, u, why, last] {
      if (alive.expired()) return;
      u->busy = false;
      if (!why.empty() || last) return landed(u, why);
      if (u->over) return u->over = false, stopped(u);
      if (u->box.size() <= kAhead) u->a->pause(false);
      write(u);
    };
  });
}
void WebHub::stopped(const std::shared_ptr<Upload> &u) { // on the way: the half goes
  if (u->over) return;
  u->over = true;
  if (u->busy) return; // write() comes back to it
  live_.erase(u);
  if (!u->out) return;
  disk_.run([u]() -> std::function<void()> {
    std::error_code e;
    u->out->close();
    fs::remove(fs::u8path(u->part()), e);
    u->release();
    return [] {};
  });
}
void WebHub::landed(const std::shared_ptr<Upload> &u, const S &why) {
  if (!why.empty()) {
    u->over = false, stopped(u);
    return reply(u->a, 500, kPlain, why);
  }
  u->over = true, live_.erase(u);
  const S id = u->dev["id"].s(), name = places::base(u->dest);
  reply(u->a, 200, "Content-Type: application/json\r\n", Json{{"ok", true}, {"name", name}, {"size", u->size}}.text());
  if (!dev(id)) return; // forgotten meanwhile
  const Json item = chatAdd(id, Json{{"from", "phone"}, {"kind", u->drop ? "drop" : "files"}, {"file", Json{{"name", name}, {"size", u->size}, {"path", u->dest}}}});
  if (u->drop) on_.say("Drop from " + u->dev["name"].s(), name);
  else on_.received(u->dest, u->dev, item);
  // A picture also goes onto this computer's clipboard, to paste anywhere, when the device's clipboard is allowed here.
  if (on_.image && js::truthy(allow(&u->dev)["clipIn"]) && picture(u->dest)) on_.image(u->dest, u->dev);
}

// ---- a file to a device ----

struct WebHub::Download {
  A a;
  S dev, item;
  std::shared_ptr<std::ifstream> in;
  uint64_t left = 0, size = 0, got = 0;
  int64_t told = 0;
  bool busy = false, over = false, tells = false; // tells: both sides see it go
};

void WebHub::download(const A &a, const S &, const S &fid) {
  const Json *d = byToken(a->request);
  if (!d) return reply(a, 401, "");
  const S id = (*d)["id"].s();
  const Json *x = chatItem(id, "fid", fid);
  if (!x) return reply(a, 404, kPlain, "That file isn’t there any more");
  const S path = (*x)["file"]["path"].s(), item = (*x)["id"].s(), *h = a->request.header("range"), range = h ? *h : "";
  const bool inl = web::param(a->request.path, "view") == "1", ours = (*x)["from"].is("pc"), only = a->request.method == "HEAD";
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), a, id, path, item, range, inl, ours, only]() -> std::function<void()> {
    const places::Stat st = [&] {
      places::Stat o;
      std::error_code e;
      o.file = file(path), o.size = o.file ? int64_t(fs::file_size(fs::u8path(path), e)) : 0;
      return o;
    }();
    const auto in = std::make_shared<std::ifstream>();
    if (st.file) in->open(fs::u8path(path), std::ios::binary);
    if (!st.file || !*in) return [a] { reply(a, 404, kPlain, "That file isn’t there any more"); };
    const S name = places::base(path);
    S lines = "Content-Type: " + web::mime(small(name)) + "\r\nAccept-Ranges: bytes\r\nCache-Control: private, max-age=3600\r\nContent-Disposition: " + (inl ? "inline" : "attachment") + "; filename*=UTF-8''" + uri::encode(name) + "\r\n";
    // Ranges: a video plays (and seeks) in the page; a big download goes on.
    double from = 0, to = double(st.size) - 1;
    const size_t dash = range.find('-');
    const bool part = starts(range, "bytes=") && dash != S::npos && range.size() > 7 && range.find_first_not_of("0123456789", 6) == dash && range.find_first_not_of("0123456789", dash + 1) == S::npos;
    if (part) {
      const S p = range.substr(6, dash - 6), q = range.substr(dash + 1);
      from = p.empty() ? double(st.size) - std::stod(q) : std::stod(p);
      if (!p.empty() && !q.empty()) to = std::stod(q);
      from = std::max(0.0, from), to = std::min(double(st.size) - 1, to);
      if (from > to) return [a, size = st.size] { reply(a, 416, "Content-Range: bytes */" + std::to_string(size) + "\r\n"); };
      lines += "Content-Range: bytes " + std::to_string(int64_t(from)) + "-" + std::to_string(int64_t(to)) + "/" + std::to_string(st.size) + "\r\n";
      in->seekg(std::streamoff(from));
    }
    return [=] {
      if (alive.expired() || a->gone()) return;
      const auto d = std::make_shared<Download>();
      d->a = a, d->dev = id, d->item = item, d->in = in, d->size = uint64_t(st.size), d->left = uint64_t(to - from + 1), d->tells = !part && !inl && ours && !only;
      a->head(part ? 206 : 200, d->left, lines);
      if (only) return a->finish();
      a->idle(0); // a phone that plays a video reads when it wants to
      live_.insert(d);
      const std::weak_ptr<Download> me = d;
      a->onDrain = safe([this, me] { if (const auto d = me.lock()) read(d); });
      a->onClosed = safe([this, me](const S &) { if (const auto d = me.lock()) went(d, false); });
      a->onSent = safe([this, me] { if (const auto d = me.lock()) went(d, true); });
      if (!d->left) return a->finish();
      read(d);
    };
  });
}
void WebHub::read(const std::shared_ptr<Download> &d) {
  if (d->busy || d->over || !d->left || d->a->waiting() > kAhead) return;
  d->busy = true;
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), d, n = size_t(std::min<uint64_t>(d->left, kPiece))]() -> std::function<void()> {
    const auto b = std::make_shared<S>(n, '\0');
    d->in->read(b->data(), std::streamsize(n));
    b->resize(size_t(std::max<std::streamsize>(d->in->gcount(), 0)));
    return [this, alive, d, b, n] {
      if (alive.expired()) return;
      d->busy = false;
      if (d->over || d->a->gone()) return;
      if (b->size() < n) return d->a->destroy(), went(d, false); // it got shorter: they see that it isn't all
      d->left -= n, d->got += n;
      d->a->write(std::move(*b));
      if (d->tells && loop_.now() - d->told > 300) {
        d->told = loop_.now();
        if (Json *x = chatItem(d->dev, "id", d->item)) {
          x->ref("file").set("got", d->got);
          send(d->dev, Json{{"t", "chat.state"}, {"id", d->item}, {"got", d->got}, {"saved", js::number((*x)["file"]["saved"])}});
          change();
        }
      }
      if (!d->left) d->a->finish();
      else read(d);
    };
  });
}
void WebHub::went(const std::shared_ptr<Download> &d, bool done) { // it arrived, or stopped on the way
  d->over = true, live_.erase(d);
  if (!std::exchange(d->tells, false)) return;
  Json *x = dev(d->dev) ? chatItem(d->dev, "id", d->item) : nullptr;
  if (!x) return;
  Json &f = x->ref("file");
  f.set("got", done ? d->size : 0);
  if (done) f.set("saved", loop_.now()), saveChat(d->dev);
  send(d->dev, Json{{"t", "chat.state"}, {"id", d->item}, {"got", f["got"]}, {"saved", js::number(f["saved"])}});
  change();
}

// ---- Shortcuts (an iPhone's Back Tap, its share sheet) and scripts: the clipboard and the Drop ----

void WebHub::shortcut(const A &a, const S &p) {
  Json *d = byToken(a->request);
  if (!d) return reply(a, 401, kPlain, "Not paired: copy the link again from TwinDesk Web › Shortcuts");
  d->set("lastSeen", loop_.now());
  const S id = (*d)["id"].s(), method = a->request.method;
  if (p == "/api/clip" && (method == "GET" || method == "HEAD")) {
    if (!js::truthy(allow(d)["clipOut"])) return reply(a, 403, kPlain, "Clipboard to " + (*d)["name"].s() + " is off on " + self("name"));
    return on_.readClip([a](const S *text) { reply(a, 200, "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\n", text ? *text : ""); });
  }
  if (method != "POST") return reply(a, 405, "");
  const auto body = std::make_shared<S>();
  a->onData = [a = std::weak_ptr<HttpServer::Asked>(a), body](std::string_view b) {
    if (body->size() + b.size() > 1 << 20) { if (const auto x = a.lock()) x->destroy(); }
    else *body += b;
  };
  a->onEnd = safe([this, w = std::weak_ptr<HttpServer::Asked>(a), body, id, clip = p == "/api/clip"] {
    const A a = w.lock();
    const Json *d = dev(id);
    if (!a || !d) return a ? reply(a, 401, "") : void();
    const S text = js::utf8(*body), name = (*d)["name"].s();
    if (js::trim(text).empty()) return reply(a, 400, kPlain, "Nothing to send");
    if (clip) {
      if (!js::truthy(allow(d)["clipIn"])) return reply(a, 403, kPlain, "Clipboard from " + name + " is off on " + self("name"));
      on_.writeClip(text);
      clipChanged(text, name, true);
    } else chatAdd(id, Json{{"from", "phone"}, {"text", js::cut(text, 20000)}});
    reply(a, 200, "Content-Type: text/plain; charset=utf-8\r\n", clip ? "On " + self("name") + "’s clipboard" : "Sent to " + self("name"));
  });
}

} // namespace td
