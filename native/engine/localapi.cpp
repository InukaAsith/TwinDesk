// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "localapi.h"
#include "crypto.h"
#include "places.h"
#include <filesystem>
#include <set>
#include <system_error>
#ifndef _WIN32
#include <fcntl.h>
#include <unistd.h>
#endif

namespace td {

namespace {

constexpr size_t kMaxBody = 256 * 1024;
constexpr const char *kAudio[] = {"send", "receive", "muteLocal", "micSend", "micReceive"};
constexpr const char *kMatrix[] = {"clipboard", "notifs", "audio", "files", "cursor", "terminal", "apps"}; // shared/mesh-edges.js

Json object() { return kNone; }
bool isBool(const Json &v) { return v.kind() == Json::Bool; }
bool isText(const Json &v) { return v.kind() == Json::String; }
Json error(const std::string &why) { return Json{{"error", why}}; }
bool has(const Ids &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
std::string lowered(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
ControlApi::Done bad(const char *why) { return {Json(), why}; }

// Whole or not at all, and only this user's from its first byte: a script reading it as it's written never gets half a key.
std::string keep(const std::string &file, const std::string &text) {
#ifdef _WIN32
  return places::write(file, text); // the user's own folder
#else
  const std::string tmp = file + "." + std::to_string(getpid()) + ".tmp";
  unlink(tmp.c_str());
  const int fd = ::open(tmp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
  const bool ok = fd >= 0 && ::write(fd, text.data(), text.size()) == ssize_t(text.size());
  if (fd >= 0) ::close(fd);
  if (ok && !rename(tmp.c_str(), file.c_str())) return "";
  const std::string why = strerror(errno);
  unlink(tmp.c_str());
  return why;
#endif
}

} // namespace

// ---- the pairs, the sound, the keyboard and mouse ----

const Ids *ControlApi::ways(const std::string &feature) const {
  if (std::none_of(std::begin(kMatrix), std::end(kMatrix), [&](const char *f) { return feature == f; })) return nullptr;
  for (const auto &f : h_.features) if (f.first == feature) return &f.second;
  return nullptr;
}
Json ControlApi::pair(const std::string &id) const {
  Json o = object();
  for (const char *f : kMatrix) if (const Ids *w = ways(f)) {
    Json one = object();
    for (const char *dir : {"out", "in"}) if (has(*w, dir)) one.set(dir, h_.get(id, f, dir));
    o.set(f, std::move(one));
  }
  return o;
}
Json ControlApi::pairs() const {
  Json o = object();
  for (const auto &id : h_.known()) o.set(id, pair(id));
  return o;
}
Json ControlApi::audio() const {
  const Json a = h_.audio();
  Json peers = object();
  for (const auto &id : h_.known()) peers.set(id, Json{{"out", h_.get(id, "audio", "out")}, {"in", h_.get(id, "audio", "in")}});
  Json o{{"volume", a["volume"].kind() == Json::Number ? a["volume"] : Json(1)}, {"peers", std::move(peers)}};
  for (const char *k : kAudio) o.set(k, js::truthy(a[k]));
  return o;
}
Json ControlApi::kvm() const {
  const auto [mode, partner] = h_.kvm();
  const auto or_ = [](const std::string &s) { return s.empty() ? Json() : Json(s); };
  return Json{{"mode", mode.empty() ? "home" : mode}, {"partner", or_(partner)}, {"selected", or_(h_.selected())}};
}
ControlApi::Done ControlApi::setPair(const Json &body) {
  const std::string &id = body["id"].s(), &feature = body["feature"].s();
  if (id.empty() || !has(h_.known(), id)) return bad("unknown device");
  const Ids *w = ways(feature);
  if (!w) return bad("feature");
  std::vector<std::pair<std::string, Json>> sets;
  if (isText(body["dir"])) sets.emplace_back(body["dir"].s(), body["on"]);
  for (const char *dir : {"out", "in"}) if (body.has(dir)) sets.emplace_back(dir, body[dir]);
  if (sets.empty() || std::any_of(sets.begin(), sets.end(), [&](const auto &s) { return !has(*w, s.first) || !isBool(s.second); })) return bad("dir and on");
  for (const auto &[dir, on] : sets) h_.set(id, feature, dir, on.yes());
  if (feature == "audio" && h_.reapplyAudio) h_.reapplyAudio();
  Json o{{"id", id}};
  const Json now = pair(id);
  for (const auto &[f, v] : now.map()) o.set(f, v);
  return {std::move(o), ""};
}
ControlApi::Done ControlApi::setAudio(const Json &body) {
  Json partial = object();
  for (const char *k : kAudio) {
    if (!body.has(k)) continue;
    if (!isBool(body[k])) return bad(k);
    partial.set(k, body[k]);
  }
  if (body.has("volume")) {
    if (body["volume"].kind() != Json::Number || !(body["volume"].num() >= 0 && body["volume"].num() <= 1)) return bad("volume");
    partial.set("volume", body["volume"]);
  }
  if (body.has("peers") && body["peers"].kind() != Json::Object) return bad("peers");
  struct Set {
    std::string id, dir;
    bool on;
  };
  std::vector<Set> sets;
  const auto &map = body["peers"].map();
  const Ids known = h_.known();
  for (size_t k = 0; k < std::min<size_t>(64, map.size()); k++) {
    const auto &[id, p] = map[k];
    if (!has(known, id) || (p.kind() != Json::Object && p.kind() != Json::Array)) return bad("unknown device");
    for (const char *dir : {"out", "in"}) {
      if (!p.has(dir)) continue;
      if (!isBool(p[dir])) return bad("peers");
      sets.push_back({id, dir, p[dir].yes()});
    }
  }
  for (const Set &s : sets) h_.set(s.id, "audio", s.dir, s.on);
  if (!partial.map().empty()) h_.setAudio(partial);
  else if (!sets.empty() && h_.reapplyAudio) h_.reapplyAudio();
  return {audio(), ""};
}

// ---- the map ----

Json LayoutApi::get() const {
  layout::Layout v;
  Json now;
  there([&] { v = sync->view(), now = sync->get(); });
  Json at = object(), cells(Json::List{}), grid = object();
  const layout::Grid g = layout::grid(v);
  grid.set("minX", g.minX), grid.set("maxX", g.maxX), grid.set("minY", g.minY), grid.set("maxY", g.maxY);
  if (cursor) for (const auto &[id, c] : v.cells) at.set(id, cursor(id));
  for (const auto &id : sorted(v.cells.keys())) cells.push(Json{{"id", id}, {"x", v.cells.at(id).x}, {"y", v.cells.at(id).y}});
  grid.set("cells", cells);
  return Json{{"rev", now["rev"].kind() == Json::Number ? now["rev"] : Json(0)}, {"by", now["by"].s()}, {"cells", cells}, {"grid", std::move(grid)}, {"cursor", std::move(at)}};
}
ControlApi::Done LayoutApi::set(const Json &body) const {
  Json map = object();
  const auto &l = body["cells"].list();
  const auto whole = [](const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) && v.num() == std::floor(v.num()); };
  for (size_t k = 0; k < std::min<size_t>(64, l.size()); k++) {
    const std::string &id = l[k]["id"].s();
    if (id.empty() || js::length(id) > 64 || !whole(l[k]["x"]) || !whole(l[k]["y"]) || map.has(id)) return bad("cells");
    map.set(id, Json{{"x", l[k]["x"]}, {"y", l[k]["y"]}});
  }
  if (map.map().empty()) return bad("cells");
  const Ids ids = known();
  for (const auto &c : map.map()) if (!has(ids, c.first)) return bad("unknown device");
  std::string why;
  there([&] { why = sync->setCells(map); });
  if (!why.empty()) return {Json(), why};
  const auto &on = body["cursor"].map();
  if (setCursor) for (size_t k = 0; k < std::min<size_t>(64, on.size()); k++) if (has(ids, on[k].first) && isBool(on[k].second)) setCursor(on[k].first, on[k].second.yes());
  return {get(), ""};
}

// ---- the server ----

bool LocalApi::start() {
  if (server_) return true;
  token_ = randomHex(24);
  server_ = std::make_unique<HttpServer>(loop_, 5000, [this](const Asked &a) { return take(a); });
  if (!server_->listen(0, true)) return h_.log("[api] " + server_->error()), server_.reset(), false;
  const std::string port = std::to_string(server_->port());
  const std::string v = Json{{"url", "http://127.0.0.1:" + port + "/v1/"}, {"port", server_->port()}, {"key", token_}}.text(2) + "\n";
  const std::string e = keep(h_.file, v);
  if (!e.empty()) h_.log("[api] " + e);
  return true;
}
void LocalApi::stop() {
  if (!server_) return;
  server_->close();
  loop_.post([s = std::shared_ptr<HttpServer>(std::move(server_))] {}); // it may be in one of its calls
  token_.clear();
  places::remove(h_.file);
}

void LocalApi::say(const Asked &a, int status, const Json &body) {
  if (a->gone()) return;
  const std::string t = body.text();
  a->head(status, t.size(), "content-type: application/json\r\ncache-control: no-store\r\n");
  a->write(t), a->finish();
}
Reply LocalApi::reply(const Asked &a) const {
  return [a](bool ok, const Json &v) { say(a, ok ? 200 : 500, ok ? v : error(v.s())); };
}

bool LocalApi::take(const Asked &a) {
  const Request &r = a->request;
  const auto header = [&](const char *name) { const std::string *v = r.header(name); return v ? *v : std::string(); };
  const auto no = [&](int status, const char *why) { return say(a, status, error(why)), true; };
  // A browser: never (a page could otherwise try ports on 127.0.0.1).
  for (const char *h : {"origin", "sec-fetch-site", "sec-fetch-mode", "referer"}) if (!header(h).empty()) return no(403, "not from a browser");
  const std::string host = lowered(header("host")), port = std::to_string(server_->port()), auth = header("authorization");
  if (host != "127.0.0.1:" + port && host != "localhost:" + port) return no(403, "host");
  const std::string key = auth.size() == 55 && lowered(auth.substr(0, 7)) == "bearer " ? lowered(auth.substr(7)) : "";
  if (!isHex(key, 48) || token_.size() != 48 || CRYPTO_memcmp(key.data(), token_.data(), 48) != 0) return no(401, "key");

  const std::string route = r.method + " " + r.path.substr(0, r.path.find('?'));
  if (route == "GET /v1/status") return h_.status(reply(a)), true;
  if (route == "GET /v1/layout") return h_.layout ? (say(a, 200, h_.layout->get()), true) : no(404, "not in Multi-device");
  if (route == "GET /v1/pair" || route == "GET /v1/audio" || route == "GET /v1/kvm") {
    if (!h_.control) return no(404, "not in Multi-device");
    return say(a, 200, route == "GET /v1/pair" ? h_.control->pairs() : route == "GET /v1/audio" ? h_.control->audio() : h_.control->kvm()), true;
  }
  if (route == "GET /v1/debug/devices") return h_.debug ? (h_.debug("devices", Json(), reply(a)), true) : no(404, "not in Multi-device");
  if (r.method != "POST") return no(404, "not found");
  const std::string type = lowered(header("content-type"));
  if (type.compare(0, 16, "application/json") != 0 || (type.size() > 16 && (isalnum(uint8_t(type[16])) || type[16] == '_'))) return no(415, "JSON only");
  const auto text = std::make_shared<std::string>();
  const std::weak_ptr<HttpServer::Asked> w = a;
  a->onData = [w, text](std::string_view b) {
    const auto x = w.lock();
    if (!x || text->size() > kMaxBody) return;
    text->append(b);
    if (text->size() <= kMaxBody) return;
    say(x, 413, error("too large"));
  };
  a->onEnd = [this, w, text, route, token = token_] {
    const auto x = w.lock();
    if (!x || text->size() > kMaxBody) return;
    if (token != token_) return say(x, 401, error("key")); // switched off and on meanwhile
    post(x, route, *text);
  };
  return true;
}

void LocalApi::post(const Asked &a, const std::string &route, const std::string &text) {
  const auto no = [&](int status, const char *why) { say(a, status, error(why)); };
  const auto done = [&](const ControlApi::Done &d) { d.error.empty() ? say(a, 200, d.body) : say(a, 400, error(d.error)); };
  Json body;
  if (!Json::parse(js::utf8(text.empty() ? "{}" : text), body) || (body.kind() != Json::Object && body.kind() != Json::Array)) return no(400, "bad JSON");
  const std::string alert = "POST /v1/task-alert/", what = route.compare(0, alert.size(), alert) ? "" : route.substr(alert.size());
  if (h_.taskAlerts && (what == "start" || what == "finish" || what == "cancel")) {
    const Json r = h_.taskAlerts(what, body);
    return say(a, r["code"].i(500), r["body"]);
  }
  const auto there = [](const Json &p) {
    std::error_code e;
#ifdef _WIN32
    return isText(p) && places::absolute(p.s()) && std::filesystem::exists(std::filesystem::u8path(p.s()), e);
#else
    return isText(p) && places::absolute(p.s()) && p.s().find('\0') == std::string::npos && std::filesystem::exists(p.s(), e);
#endif
  };
  if (route == "POST /v1/send") {
    std::vector<std::string> paths;
    for (const Json &p : body["paths"].list()) if (paths.size() < 1000 && there(p)) paths.push_back(p.s());
    if (paths.empty()) return no(400, "no files");
    return h_.send(paths, [r = reply(a)](bool ok, const Json &v) {
      if (!ok) return r(false, v);
      r(true, Json{{"ok", v.kind() != Json::Null && !(isBool(v) && !v.yes())}, {"status", js::truthy(v) ? v : Json("not sent")}});
    });
  }
  if (const std::string debug = "POST /v1/debug/"; !route.compare(0, debug.size(), debug)) {
    const std::string op = route.substr(debug.size());
    if (op != "ask" && op != "update" && op != "job") return no(404, "not found");
    if (!h_.debug) return no(404, "not in Multi-device");
    if (op == "ask" && (!isText(body["to"]) || !isText(body["op"]))) return no(400, "to and op");
    if (op == "update" && (!isText(body["to"]) || !there(body["path"]))) return no(400, "to and an absolute path");
    return h_.debug(op, body, reply(a));
  }
  if (route == "POST /v1/clipboard") {
    if (!isText(body["text"]) || js::length(body["text"].s()) > 200000) return no(400, "text");
    h_.clipboard(body["text"].s());
    return say(a, 200, Json{{"ok", true}});
  }
  if (route == "POST /v1/pair" || route == "POST /v1/audio") {
    if (!h_.control) return no(404, "not in Multi-device");
    return done(route == "POST /v1/pair" ? h_.control->setPair(body) : h_.control->setAudio(body));
  }
  if (route == "POST /v1/layout") return h_.layout ? done(h_.layout->set(body)) : no(404, "not in Multi-device");
  no(404, "not found");
}

} // namespace td
