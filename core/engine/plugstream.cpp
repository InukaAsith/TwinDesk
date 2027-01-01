// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugstream.h"
#include "uri.h"
#include <cmath>

namespace td {

namespace {

constexpr int64_t kPiece = 256 * 1024;
constexpr double kSafe = 9007199254740991;

bool type(const std::string &s) {
  const size_t k = s.find('/');
  if (k == s.npos || s.size() == k + 1 || s.size() > k + 61) return false;
  const std::string a = s.substr(0, k);
  if (a != "audio" && a != "video" && a != "image") return false;
  return s.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.+-", k + 1) == s.npos;
}
void none(const HttpServer::AskedPtr &a, int status, const std::string &lines = "") {
  if (a->gone()) return;
  a->head(status, 0, "Cache-Control: no-store\r\n" + lines), a->finish(), a->pause(false);
}

} // namespace

int PluginStreams::range(const std::string &h, int64_t size, int64_t &first, int64_t &last) {
  const size_t b = h.find_first_not_of(" \t"), e = h.find_last_not_of(" \t");
  const std::string s = b == h.npos ? "" : h.substr(b, e - b + 1);
  const size_t dash = s.find('-');
  if (s.compare(0, 6, "bytes=") || dash == s.npos) return 0;
  const std::string x = s.substr(6, dash - 6), y = s.substr(dash + 1);
  const auto digits = [](const std::string &t) { return t.find_first_not_of("0123456789") == t.npos; };
  if (!digits(x) || !digits(y) || (x.empty() && y.empty())) return 0;
  const auto n = [](const std::string &t) { return int64_t(std::min(kSafe, strtod(t.c_str(), nullptr))); };
  first = x.empty() ? std::max<int64_t>(0, size - n(y)) : n(x);
  last = !x.empty() && !y.empty() ? std::min(size - 1, n(y)) : size - 1;
  return first <= last && first < size ? 1 : -1;
}

PluginStreams::~PluginStreams() {
  alive_.reset();
  for (const L &l : std::set<L>(live_)) ends(l), l->a->destroy();
}

std::string PluginStreams::at(const std::string &id) {
  if (!server_) {
    auto s = std::make_unique<HttpServer>(loop_, 5000, [this](const A &a) { return take(a), true; });
    if (!s->listen(0, true)) return log_("[plugins] no streams: " + s->error()), "";
    server_ = std::move(s);
  }
  auto x = std::find_if(names_.begin(), names_.end(), [&](const auto &n) { return n.second == id; });
  if (x == names_.end()) x = names_.emplace(randomHex(24), id).first;
  return "http://127.0.0.1:" + std::to_string(server_->port()) + "/" + x->first + "/";
}

void PluginStreams::stop(const std::string &id) {
  for (const L &l : std::set<L>(live_)) if (l->id == id) ends(l), l->a->destroy();
}

void PluginStreams::take(const A &a) {
  const std::string &path = a->request.path;
  const size_t slash = path.find('/', 1), q = std::min(path.find('?'), path.size());
  const auto who = names_.find(slash == path.npos ? "" : path.substr(1, slash - 1));
  if (who == names_.end() || q < slash) return none(a, 404);
  if (a->request.method != "GET" && a->request.method != "HEAD") return none(a, 405);
  const std::string raw = path.substr(slash + 1, q - slash - 1), what = uri::decode(raw);
  if (what.empty() && !raw.empty()) return none(a, 502);
  ask_(who->second, Json{{"what", what + path.substr(q)}}, [this, a, id = who->second, alive = std::weak_ptr<bool>(alive_)](bool ok, const Json &x) {
    if (alive.expired()) return;
    const double size = x["size"].num(-1);
    const auto off = [&] { if (x["n"]) ask_(id, Json{{"off", x["n"]}}, [](bool, const Json &) {}); };
    if (a->gone()) return off();
    if (!ok) return none(a, 502);
    if (size < 0 || size > kSafe || size != std::floor(size) || !type(x["type"].s())) return off(), none(a, 404);
    const std::string *h = a->request.header("range");
    int64_t first = 0, last = int64_t(size) - 1;
    const int part = h ? range(*h, int64_t(size), first, last) : 0;
    const std::string all = "/" + std::to_string(int64_t(size));
    if (part < 0) return off(), none(a, 416, "Content-Range: bytes *" + all + "\r\n");
    a->head(part ? 206 : 200, uint64_t(last - first + 1), "Content-Type: " + x["type"].s() + "\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
      (part ? "Content-Range: bytes " + std::to_string(first) + "-" + std::to_string(last) + all + "\r\n" : ""));
    if (a->request.method == "HEAD" || first > last) return off(), a->finish(), a->pause(false);
    const auto l = std::make_shared<Live>();
    l->a = a, l->id = id, l->n = x["n"].i(), l->at = first, l->last = last;
    live_.insert(l);
    const std::weak_ptr<Live> me = l;
    a->onDrain = [this, me] { if (const auto l = me.lock()) more(l); };
    a->onClosed = [this, me](const std::string &) { if (const auto l = me.lock()) ends(l); };
    a->pause(false);
    more(l);
  });
}

// The next piece, once the page took the one before.
void PluginStreams::more(const L &l) {
  if (l->asking || !live_.count(l) || l->a->waiting() >= size_t(kPiece)) return;
  l->asking = true;
  const int64_t len = std::min(kPiece, l->last - l->at + 1);
  ask_(l->id, Json{{"n", l->n}, {"at", l->at}, {"len", len}}, [this, l, alive = std::weak_ptr<bool>(alive_)](bool ok, const Json &x) {
    if (alive.expired() || !live_.count(l)) return;
    l->asking = false;
    const std::string b = ok ? js::unbase64(x.s()) : "";
    if (b.empty() || int64_t(b.size()) > l->last - l->at + 1) return ends(l), l->a->destroy(); // the page sees it isn't all
    l->at += int64_t(b.size());
    l->a->write(b);
    if (l->at <= l->last) return more(l);
    ends(l), l->a->finish();
  });
}

void PluginStreams::ends(const L &l) {
  if (!live_.erase(l)) return;
  l->a->onDrain = nullptr, l->a->onClosed = nullptr;
  ask_(l->id, Json{{"off", l->n}}, [](bool, const Json &) {});
}

} // namespace td
