// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "qrshare.h"
#include "jsregex.h"
#include "nfc.h"
#include "places.h"
#include "uri.h"
#include <cmath>
#include <cstring>
#include <filesystem>

namespace td {
namespace {
constexpr int kLifeMs = 10 * 60000;
constexpr size_t kMaxFiles = 500, kMaxText = 100000;
constexpr uint64_t kMaxUpload = 64ull << 30; // one file sent to this computer
constexpr int kUploads = 4; // at once
constexpr int64_t kSpare = 256ll << 20; // left free on the drive after one
constexpr const char *kPart = ".twindesk-qr-part";
constexpr size_t kWaiting = 4 << 20; // written, not with the network yet

const char kPage[] = R"page(<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>From @from@</title>
<style>
:root{color-scheme:light dark;--a:#0a84ff}body{font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:24px 16px;max-width:560px;margin:auto}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px;opacity:.75}.sub{opacity:.6;font-size:13px}
.item{display:flex;justify-content:space-between;gap:12px;padding:14px 16px;margin:8px 0;border-radius:12px;background:rgba(127,127,127,.12);color:inherit;text-decoration:none}
.item .n{overflow-wrap:anywhere;font-weight:500}.item .s{opacity:.6;white-space:nowrap}
textarea{width:100%;box-sizing:border-box;min-height:120px;border-radius:12px;padding:12px;font:inherit;background:rgba(127,127,127,.12);color:inherit;border:0}
button,.pick{display:inline-block;margin-top:8px;padding:10px 18px;border-radius:10px;border:0;background:var(--a);color:#fff;font:inherit;cursor:pointer}
.up{font-size:14px;margin:6px 0}.bar{height:4px;background:rgba(127,127,127,.25);border-radius:2px;overflow:hidden}.bar i{display:block;height:100%;background:var(--a);width:0}
</style></head><body>
<h1>From @from@</h1><div class="sub">Shared with TwinDesk over this network. <span id="left"></span></div>
@body@
<script>
(function(){var end=Date.now()+@left@;function tick(){var m=Math.max(0,Math.round((end-Date.now())/60000));document.getElementById('left').textContent=m?('Ends in '+m+' min.'):'Ends in under a minute.';}tick();setInterval(tick,15000);
var c=document.getElementById('copy');if(c)c.onclick=function(){var t=document.getElementById('t');t.select();var ok=false;try{if(navigator.clipboard){navigator.clipboard.writeText(t.value);ok=true;}}catch(e){}if(!ok){try{ok=document.execCommand('copy');}catch(e){}}c.textContent=ok?'Copied':'Select and copy';};
var u=document.getElementById('up');if(!u)return;var q=[],busy=0;u.onchange=function(){for(var i=0;i<u.files.length;i++)q.push(u.files[i]);u.value='';next();};
function next(){while(busy<2&&q.length){busy++;send(q.shift());}}
function send(f){var row=document.createElement('div');row.className='up';row.textContent=f.name;var bar=document.createElement('div');bar.className='bar';var fill=document.createElement('i');bar.appendChild(fill);row.appendChild(bar);document.getElementById('ups').appendChild(row);
var x=new XMLHttpRequest();x.open('POST','up?n='+encodeURIComponent(f.name));x.upload.onprogress=function(e){if(e.lengthComputable)fill.style.width=(100*e.loaded/e.total)+'%';};
x.onload=function(){busy--;row.firstChild.textContent=f.name+(x.status===200?' — sent':' — '+(x.responseText||'not sent'));fill.style.width=x.status===200?'100%':'0';next();};
x.onerror=function(){busy--;row.firstChild.textContent=f.name+' — not sent';next();};x.send(f);}
})();
</script></body></html>)page";

std::string swap(std::string s, const std::string &what, const std::string &with) {
  for (size_t at = 0; (at = s.find(what, at)) != s.npos; at += with.size()) s.replace(at, what.size(), with);
  return s;
}
std::string esc(const std::string &s) {
  std::string o;
  for (const char c : s) o += c == '&' ? "&amp;" : c == '<' ? "&lt;" : c == '>' ? "&gt;" : c == '"' ? "&quot;" : c == '\'' ? "&#39;" : std::string(1, c);
  return o;
}
std::string disposition(const std::string &name) {
  std::string plain;
  for (const char16_t c : js::utf16(name)) plain += c < 0x20 || c > 0x7e || c == '"' || c == '\\' ? '_' : char(c);
  return "Content-Disposition: attachment; filename=\"" + plain + "\"; filename*=UTF-8''" + uri::encode(name) + "\r\n";
}
std::string fixed(double n, int digits) { // toFixed: a half goes up
  char b[32];
  const double by = digits ? 10 : 1;
  snprintf(b, sizeof b, "%.*f", digits, std::floor(n * by + 0.5) / by);
  return b;
}
const std::string kBase = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n";
std::string lenient(const std::string &s) { // as URLSearchParams reads one
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    const std::string b = s[k] == '%' && k + 3 <= s.size() ? unhex(s.substr(k + 1, 2)) : "";
    if (!b.empty()) o += b, k += 2;
    else o += s[k] == '+' ? ' ' : s[k];
  }
  return js::utf8(o);
}
std::string param(const std::string &path, const std::string &name) {
  const size_t q = path.find('?');
  for (size_t at = q == path.npos ? path.size() : q + 1; at < path.size();) {
    const size_t e = std::min(path.find('&', at), path.size()), eq = std::min(path.find('=', at), e);
    if (lenient(path.substr(at, eq - at)) == name) return eq < e ? lenient(path.substr(eq + 1, e - eq - 1)) : "";
    at = e + 1;
  }
  return "";
}
} // namespace

std::string QrShare::safeName(const std::string &name) {
  std::vector<uint32_t> l;
  const std::string n = js::cut(nfc(name), 10000);
  for (size_t k = 0; k < n.size();) {
    const uint32_t u = js::letter(n, k);
    if ((u >= 0x200b && u <= 0x200f) || (u >= 0x202a && u <= 0x202e) || (u >= 0x2060 && u <= 0x2069) || u == 0xfeff || u == 0x61c) continue; // unseen, or it turns the rest around
    l.push_back(u < 32 || u == 127 || (u < 127 && strchr("\\/:*?\"<>|", int(u))) ? '_' : u);
  }
  const auto edge = [](uint32_t u) { return u == '.' || js::space(u); };
  size_t from = 0, to = l.size();
  while (from < to && edge(l[from])) from++;
  std::string s = from ? "_" : "";
  while (to > from && edge(l[to - 1])) to--;
  for (; from < to; from++) js::add(s, l[from]);
  const std::string stem = places::lower(s.substr(0, s.find('.')));
  const bool numbered = stem.size() == 4 && (stem.compare(0, 3, "com") == 0 || stem.compare(0, 3, "lpt") == 0) && isdigit(uint8_t(stem[3]));
  const bool lines = s.find("\u2028") != s.npos || s.find("\u2029") != s.npos; // no "." in a regular expression
  if (lines && stem.size() != s.size()) {}
  else if (stem == "con" || stem == "prn" || stem == "aux" || stem == "nul" || numbered) s = "_" + s;
  s = places::capName(s);
  return s.empty() ? "file" : s;
}
std::string QrShare::human(uint64_t bytes) {
  if (bytes < 1024) return std::to_string(bytes) + " B";
  static const char *const units[] = {"KB", "MB", "GB", "TB"};
  double n = double(bytes);
  int i = -1;
  do n /= 1024, i++; while (n >= 1024 && i < 3);
  std::string s = fixed(n, n < 10);
  if (std::stod(s) >= 1024 && i < 3) i++, s = fixed(n / 1024, 1); // 1048575 B is 1.0 MB, not 1024 KB
  return s + " " + units[i];
}

Json QrShare::start(const Json &o) {
  stop(true);
  why_.clear();
  Share s;
  const auto last = [](const std::string &p) { std::string n = p; while (n.size() > 1 && (n.back() == '/' || (places::kWindows && n.back() == '\\'))) n.pop_back(); return places::base(n); };
  if (o["files"].kind() == Json::Array) for (size_t k = 0; k < std::min(o["files"].list().size(), kMaxFiles); k++) {
    const std::string &f = o["files"].at(k).s();
    if (!places::absolute(f)) continue;
    if (const places::Stat st = places::look(f); st.file) s.items.push_back({f, last(f), uint64_t(st.size), 0});
  }
  if (const std::string &f = o["folder"].s(); places::absolute(f)) {
    try {
      if (const places::Stat st = places::look(f); st.folder) {
        const auto l = zip::list(f);
        Item i{f, last(f), 0, uint64_t(std::count_if(l.begin(), l.end(), [](const auto &e) { return !e.folder; }))};
        if (i.name.empty() || i.name == "/") i.name = "Folder";
        i.size = zip::size(l, i.name), s.folder = std::move(i);
      } else if (!st.there) why_ = "That folder can’t be read";
    } catch (const std::exception &e) {
      why_ = std::string(e.what()).find("too many") != std::string::npos ? "That folder has too many files" : "That folder can’t be read";
    }
  }
  s.text = js::cut(o["text"].s(), kMaxText);
  s.upload = o["upload"].yes();
  bool blank = true;
  for (size_t k = 0; k < s.text.size() && blank;) blank = js::space(js::letter(s.text, k));
  if (s.items.empty() && !s.folder && blank && !s.upload) return h_.change(), view();
  std::vector<std::string> at;
  static const js::Regex address("^\\d{1,3}(\\.\\d{1,3}){3}$");
  for (const Json &a : o["addresses"].list()) if (a.kind() == Json::String && address.test(js::utf16(a.s()))) at.push_back(a.s());
  if (at.empty()) return why_ = "No network", h_.change(), view();
  auto server = std::make_unique<HttpServer>(loop_, 5000, [this](const AskedPtr &a) { return asked(a); }, net_);
  // The fixed port first (Linux Setup's Fix opens it in the firewall), any free one when it's taken.
  if (!server->listen(port_) && !(port_ && server->error() == "EADDRINUSE" && server->listen(0)))
    return why_ = "Couldn’t start sharing: " + server->error(), h_.change(), view();
  std::string t = js::base64(randomBytes(16));
  t.erase(t.find('='));
  for (char &c : t) c = c == '+' ? '-' : c == '/' ? '_' : c;
  s.token = t, s.until = loop_.now() + kLifeMs, s.from = js::cut(o["from"].s().empty() ? "TwinDesk" : o["from"].s(), 60);
  for (size_t k = 0; k < std::min<size_t>(at.size(), 4); k++) s.urls.push_back("http://" + at[k] + ":" + std::to_string(server->port()) + "/" + t + "/");
  server_ = std::move(server), share_ = std::move(s), received_.clear(), downloads_ = 0;
  timer_ = loop_.after(kLifeMs, [this] { timer_ = 0, stop(); });
  h_.change();
  return view();
}

void QrShare::stop(bool quiet) {
  loop_.cancel(std::exchange(timer_, 0));
  server_ = nullptr;
  if (std::exchange(share_, std::nullopt) && !quiet) h_.change();
}

Json QrShare::view() const {
  if (!share_) return Json{{"on", false}, {"why", why_}};
  const Share &s = *share_;
  Json urls = Json::List{}, items = Json::List{}, got = Json::List{};
  for (const auto &u : s.urls) urls.push(u);
  for (const Item &i : s.items) items.push(Json{{"name", i.name}, {"size", i.size}, {"kind", "file"}});
  if (s.folder) items.push(Json{{"name", s.folder->name + ".zip"}, {"size", s.folder->size}, {"count", s.folder->count}, {"kind", "folder"}});
  for (size_t k = received_.size() - std::min<size_t>(received_.size(), 20); k < received_.size(); k++) got.push(received_[k]);
  return Json{{"on", true}, {"url", s.urls[0]}, {"urls", urls}, {"until", s.until}, {"upload", s.upload}, {"text", js::cut(s.text, 200)}, {"items", items}, {"received", got}, {"downloads", downloads_}, {"why", why_}};
}

// ---- the page and its downloads ----

void QrShare::say(const AskedPtr &a, int status, const std::string &text, const char *type, const std::string &more) {
  a->head(status, text.size(), kBase + "Content-Type: " + type + "\r\n" + more);
  if (!text.empty()) a->write(text);
  a->finish();
}

bool QrShare::asked(const AskedPtr &a) {
  const Request &r = a->request;
  std::vector<std::string> parts;
  const std::string path = r.path.substr(0, r.path.find('?'));
  for (size_t at = 0; at < path.size();) {
    const size_t e = std::min(path.find('/', at), path.size());
    if (e > at) parts.push_back(path.substr(at, e - at));
    at = e + 1;
  }
  parts.resize(std::max<size_t>(parts.size(), 3));
  // The code is compared in constant time; any other path is just "not found".
  if (!share_ || !uri::same(parts[0], share_->token)) return say(a, 404, "This link has ended."), true;
  if (loop_.now() > share_->until) {
    a->onSent = [this, live = std::weak_ptr<bool>(alive_), t = share_->token] { loop_.post([this, live, t] { if (!live.expired() && share_ && share_->token == t) stop(); }); };
    return say(a, 410, "This link has ended."), true;
  }
  const std::string &what = parts[1];
  if (r.method == "GET" && what.empty())
    say(a, 200, page(), "text/html; charset=utf-8", "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:\r\n");
  else if (r.method == "GET" && what == "f") {
    const std::string &n = parts[2];
    const bool number = !n.empty() && n.find_first_not_of("0123456789") == n.npos;
    const size_t k = number && n.size() < 9 ? size_t(std::stoul(n)) : share_->items.size();
    if (k >= share_->items.size()) say(a, 404, "");
    else sendFile(share_->items[k], a);
  } else if (r.method == "GET" && what == "zip" && share_->folder) sendFolder(*share_->folder, a);
  else if (r.method == "POST" && what == "up") take(a, param(r.path, "n"));
  else say(a, 404, "");
  return true;
}

void QrShare::pour(const AskedPtr &a, std::function<bool(std::string &)> next) {
  const auto go = [w = std::weak_ptr<HttpServer::Asked>(a), next = std::move(next), over = std::make_shared<bool>(false)] {
    const auto a = w.lock();
    if (!a) return;
    try {
      while (!*over && !a->gone() && a->waiting() < kWaiting) {
        std::string b;
        if (!next(b)) *over = true, a->finish();
        else a->write(std::move(b));
      }
    } catch (const std::exception &) { *over = true, a->destroy(); } // the download fails rather than ending short
  };
  a->onDrain = go;
  loop_.post(go);
}

void QrShare::sendFile(const Item &i, const AskedPtr &a) {
  const auto in = std::make_shared<std::ifstream>(std::filesystem::u8path(i.path), std::ios::binary | std::ios::ate);
  const int64_t size = *in ? int64_t(in->tellg()) : -1;
  if (size < 0 || places::isFolder(i.path)) return say(a, 404, "That file isn’t there any more.");
  in->seekg(0);
  a->head(200, uint64_t(size), kBase + "Content-Type: application/octet-stream\r\n" + disposition(i.name));
  downloads_++, h_.change();
  pour(a, [in, left = std::make_shared<uint64_t>(uint64_t(size))](std::string &b) {
    if (!*left) return false;
    b.resize(size_t(std::min<uint64_t>(*left, 1 << 20)));
    in->read(b.data(), std::streamsize(b.size()));
    if (size_t(in->gcount()) != b.size()) throw std::runtime_error("cut short");
    return *left -= b.size(), true;
  });
}

void QrShare::sendFolder(const Item &i, const AskedPtr &a) {
  std::vector<zip::Entry> l;
  try { l = zip::list(i.path); } catch (const std::exception &) { return say(a, 404, "That folder can’t be read."); }
  a->head(200, zip::size(l, i.name), kBase + "Content-Type: application/zip\r\n" + disposition(i.name + ".zip"));
  downloads_++, h_.change();
  pour(a, [z = std::make_shared<zip::Writer>(std::move(l), i.name)](std::string &b) { return z->next(b); });
}

// ---- a file sent to this computer ----

void QrShare::take(const AskedPtr &a, const std::string &given) {
  if (!share_->upload) return say(a, 403, "This link doesn’t take files.");
  const std::string *length = a->request.header("content-length");
  if (!length || length->empty() || length->size() > 15 || length->find_first_not_of("0123456789") != length->npos) return say(a, 411, "Size missing.");
  const uint64_t size = std::stoull(*length);
  if (size > kMaxUpload) return say(a, 413, "That file is too big.");
  if (uploads_ >= kUploads) return say(a, 429, "Wait for the other files to finish.");
  const std::string dir = h_.saveDir();
  if (dir.empty()) return say(a, 503, "No folder to save in.");
  if (const int64_t room = places::room(dir); room >= 0 && int64_t(size) + kSpare > room) return say(a, 507, "The computer’s drive is full.");
  struct Upload { // gone before it's whole: so is its part file
    ~Upload() {
      out.close();
      if (!live.expired()) home->uploads_--;
      if (!tmp.empty()) places::remove(tmp);
    }
    QrShare *home;
    std::weak_ptr<bool> live;
    std::string dir, name, tmp;
    std::ofstream out;
    uint64_t size = 0, got = 0;
  };
  const auto u = std::make_shared<Upload>();
  uploads_++, u->home = this, u->live = alive_, u->dir = dir, u->name = safeName(given), u->size = size;
  const std::string tmp = places::join(dir, "." + randomHex(6) + kPart);
  if (!places::create(tmp, "").empty()) return say(a, 500, "Couldn’t save it.");
  u->tmp = tmp;
  u->out.open(std::filesystem::u8path(tmp), std::ios::binary | std::ios::app);
  const auto over = [this, w = std::weak_ptr<HttpServer::Asked>(a)](int status, const char *text) { // lets go of the upload
    if (const auto a = w.lock()) a->onData = [](std::string_view) {}, a->onEnd = nullptr, a->onClosed = nullptr, say(a, status, text);
  };
  a->onData = [u, over](std::string_view b) {
    const auto keep = u;
    const auto end = over; // over() takes this function away
    keep->got += b.size();
    if (keep->got > keep->size || !keep->out.write(b.data(), std::streamsize(b.size()))) end(500, "Couldn’t save it.");
  };
  a->onEnd = [this, u, over] {
    const auto keep = u;
    const auto end = over;
    QrShare &me = *this;
    keep->out.close();
    if (keep->got != keep->size) return end(400, "Cut short.");
    if (!keep->out) return end(500, "Couldn’t save it.");
    const std::string to = places::unique(keep->dir, keep->name);
    if (!places::place(keep->tmp, to).empty()) return end(500, "Couldn’t save it.");
    keep->tmp.clear();
    me.received_.push_back(Json{{"name", places::base(to)}, {"size", keep->got}, {"at", me.loop_.now()}});
    if (me.h_.received) me.h_.received(to);
    me.h_.change();
    end(200, "ok");
  };
  a->onClosed = [w = std::weak_ptr<HttpServer::Asked>(a)](const std::string &) { if (const auto a = w.lock()) a->onData = nullptr, a->onEnd = nullptr; };
}

std::string QrShare::page() const {
  const Share &s = *share_;
  std::string list, body;
  for (size_t k = 0; k < s.items.size(); k++)
    list += "<a class=\"item\" href=\"f/" + std::to_string(k) + "\" download><span class=\"n\">" + esc(s.items[k].name) + "</span><span class=\"s\">" + human(s.items[k].size) + "</span></a>";
  if (s.folder) list += "<a class=\"item\" href=\"zip\" download><span class=\"n\">" + esc(s.folder->name) + ".zip</span><span class=\"s\">" + std::to_string(s.folder->count) + " files · " + human(s.folder->size) + "</span></a>";
  if (!list.empty()) body = "<h2>Files</h2>" + list;
  if (!s.text.empty()) body += "<h2>Text</h2><textarea id=\"t\" readonly>" + esc(s.text) + "</textarea><button id=\"copy\">Copy</button>";
  if (s.upload) body += "<h2>Send files to " + esc(s.from) + "</h2><label class=\"pick\">Choose files<input id=\"up\" type=\"file\" multiple hidden></label><div id=\"ups\"></div>";
  std::string o = swap(kPage, "@left@", std::to_string(std::max<int64_t>(0, s.until - loop_.now())));
  const size_t at = o.find("@body@");
  return swap(o.substr(0, at), "@from@", esc(s.from)) + body + o.substr(at + 6);
}

} // namespace td
