// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "debugdesk.h"
#include "applog.h"
#include "crypto.h"
#include "jstext.h"
#include <cmath>
#include <fstream>
#include <openssl/evp.h>

namespace td {

namespace fs = std::filesystem;

namespace {
constexpr size_t kActivity = 50, kText = 256 * 1024; // of a log or an output, what the window shows (all of it is in the file)
constexpr int kWindow = 3; // pieces of an update on their way at once
constexpr int64_t kBack = 10 * 60 * 1000; // for a device to be there again after its update

std::string safe(const std::string &s, size_t most) { // replace(/[^\w.-]+/g, '_').slice(0, most)
  std::string o;
  bool other = false;
  for (const char c : s) {
    const bool plain = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '.' || c == '-';
    if (plain) o += c;
    else if (!other) o += '_';
    other = !plain;
  }
  return o.substr(0, most);
}
bool idLike(const Json &v) { // /^[A-Za-z0-9._:-]{1,80}$/
  if (v.kind() != Json::String || v.s().empty() || v.s().size() > 80) return false;
  for (const char c : v.s()) if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == ':' || c == '-')) return false;
  return true;
}
DebugAnswer fail(const std::string &e) { return {{}, "", js::cut(e, 200)}; }
} // namespace

Json debugging::normalize(const Json &d) {
  Json::List allow, tags;
  for (const auto &x : d["allow"].list())
    if (idLike(x) && allow.size() < 64 && std::none_of(allow.begin(), allow.end(), [&](const Json &y) { return y.is(x.s()); })) allow.push_back(x);
  const Json &v = d["verbose"];
  for (const auto &t : v["tags"].list())
    if (t.kind() == Json::String && !t.s().empty() && t.s().size() <= 16 && std::all_of(t.s().begin(), t.s().end(), [](char c) { return c >= 'a' && c <= 'z'; }) && tags.size() < 10) tags.push_back(t);
  const double any = js::number(d["anyCommandUntil"]), until = js::number(v["until"]);
  const double kept = std::isfinite(until) && until > 0 && !tags.empty() ? until : 0;
  return Json{{"allow", std::move(allow)}, {"anyCommandUntil", std::isfinite(any) && any > 0 ? any : 0}, {"verbose", Json{{"tags", std::move(tags)}, {"until", kept}}}};
}

// ---- a phone ----

class PhoneDebug::Tools final : public DebugTools {
public:
  Tools(PhoneDebug &p, std::string id) : p_(p), id_(std::move(id)) {}

  void hello(DebugDone done) override {
    const Phone p = now();
    const Json &i = p.info;
    std::string model;
    for (const char *k : {"maker", "model"}) if (js::truthy(i[k])) model += (model.empty() ? "" : " ") + js::str(i[k]);
    done({Json{{"name", p.name}, {"version", js::truthy(i["app"]) ? i["app"] : ""}, {"os", "android"}, {"edition", ""}, {"phone", true}, {"model", model}, {"release", js::truthy(i["release"]) ? i["release"] : ""}, {"battery", i["battery"]},
      {"through", p_.on_.self()}, {"diagnostics", Json::List{}}, {"update", Json{{"kind", ""}}}}, "", ""}); // through: the computer that answers for it
  }
  void files(std::function<void(std::vector<DebugFile>, std::string)> done) override {
    if (!logs()) return done({}, kNone);
    p_.ask(id_, Json{{"op", "files"}}, [done = std::move(done)](const Json &m, const std::string &error) {
      std::vector<DebugFile> l;
      int looked = 0;
      for (const auto &f : m["files"].list()) {
        if (++looked > 10) break;
        const std::string n = f["name"].kind() == Json::String ? f["name"].s() : "";
        if (n == "TwinDesk.log" || (n.size() == 14 && n.rfind("TwinDesk.log.", 0) == 0 && n[13] >= '0' && n[13] <= '9')) l.push_back({n, std::max(0.0, js::number(f["size"]))});
      }
      done(std::move(l), error);
    });
  }
  void read(const std::string &file, double from, double len, DebugDone done) override { // in the pieces TwinDesk there gives
    if (!logs()) return done(fail(kNone));
    more(file, from, len, std::make_shared<std::string>(), std::move(done));
  }
  void act(const std::string &op, const Json &, std::string, DebugDone done) override {
    if (op == "status") return status(std::move(done));
    if (op != "shot") return done(fail("not on a phone"));
    const Phone p = now();
    if (p.serial.empty()) return done(fail("no adb: its screen needs wireless debugging (or the cable) up"));
    p_.on_.screen(p.serial, [done = std::move(done)](std::string png, const std::string &error) {
      if (!error.empty() || png.size() < 8 || png.compare(0, 4, "\x89PNG") != 0) return done(fail("screencap failed" + (error.empty() ? "" : ": " + error)));
      done({Json{{"display", 0}, {"of", 1}, {"tool", "adb screencap"}}, std::move(png), ""});
    });
  }

private:
  static constexpr const char *kNone = "the app on the phone keeps no log: update TwinDesk there";
  static constexpr double kPiece = 256 * 1024;
  Phone now() const { return p_.on_.phone(id_).value_or(Phone{}); }
  bool logs() const {
    const Phone p = now();
    const auto &caps = p.info["caps"].list();
    return std::any_of(caps.begin(), caps.end(), [](const Json &c) { return c.is("debug.log"); });
  }
  void status(DebugDone done) {
    const Phone p = now();
    const Json &i = p.info;
    Json its{{"name", p.name}};
    for (const char *k : {"model", "maker", "release", "sdk", "app", "battery"}) if (i.has(k)) its.set(k, i[k]);
    its.set("caps", js::truthy(i["caps"]) ? i["caps"] : Json(Json::List{})), its.set("charging", js::truthy(i["charging"])), its.set("display", js::truthy(i["display"]) ? i["display"] : Json());
    done({Json{{"phone", its}, {"through", p_.on_.self()}, {"session", p_.on_.session(id_)},
      {"adb", Json{{"state", js::orNone(p.bridge["state"])}, {"message", js::orNone(p.bridge["message"])}, {"serial", p.serial}}}}, "", ""});
  }
  void more(const std::string &file, double at, double left, std::shared_ptr<std::string> all, DebugDone done) {
    if (left <= 0) return done({{}, std::move(*all), ""});
    p_.ask(id_, Json{{"op", "read"}, {"name", file}, {"from", at}, {"len", std::min(kPiece, left)}}, [=](const Json &m, const std::string &error) {
      if (!error.empty()) return done(fail(error));
      const std::string b = js::unbase64(js::orNone(m["data"]));
      if (b.empty()) return done({{}, std::move(*all), ""});
      *all += b;
      more(file, at + double(b.size()), left - double(b.size()), all, done);
    });
  }
  PhoneDebug &p_;
  const std::string id_;
};

PhoneDebug::PhoneDebug(Clock &clock, Hooks h) : clock_(clock), on_(std::move(h)) {}
PhoneDebug::~PhoneDebug() {
  for (const auto &a : asked_) clock_.cancel(a.second.timer);
}
DebugTools *PhoneDebug::tools(const std::string &id) {
  if (!on_.phone(id)) return nullptr;
  auto &t = tools_[id]; // kept: it may be answering still when the phone goes
  if (!t) t = std::make_unique<Tools>(*this, id);
  return t.get();
}
void PhoneDebug::ask(const std::string &id, Json m, std::function<void(const Json &, const std::string &)> done) {
  const std::string req = randomHex(8);
  m.set("t", "phone.dbg"), m.set("req", req);
  const auto over = [this, req](const std::string &e) {
    const auto it = asked_.find(req);
    if (it == asked_.end()) return;
    const auto fn = std::move(it->second.done);
    clock_.cancel(it->second.timer), asked_.erase(it);
    fn(Json(), e);
  };
  asked_[req] = {id, std::move(done), clock_.after(10000, [over] { over("the app on the phone didn’t answer"); })};
  if (!on_.send(id, m)) over("unreachable");
}
void PhoneDebug::message(const Json &m, const std::string &from) {
  const auto it = asked_.find(js::orNone(m["req"]));
  if (it == asked_.end() || it->second.id != from) return;
  const auto fn = std::move(it->second.done);
  clock_.cancel(it->second.timer), asked_.erase(it);
  fn(m, js::cut(js::orNone(m["error"]), 200));
}

// ---- the tab ----

struct DebugDesk::Job { // an update being sent to another device
  Json said; // what job() gives
  std::string id, name;
  fs::path file;
  bool force = false;
  double size = 0;
  std::string sha;
  std::shared_ptr<std::ifstream> in; // read away from the loop, a piece at a time
  std::shared_ptr<std::mutex> lock = std::make_shared<std::mutex>();
  double at = 0; // the next piece
  int64_t since = 0;
};

DebugDesk::DebugDesk(Clock &clock, std::string self, fs::path logs, DebugTools &local, std::optional<PhoneDebug::Hooks> phones, Hooks h)
    : clock_(clock), self_(std::move(self)), logs_(std::move(logs)), local_(local), on_(std::move(h)) {
  if (phones) phones_ = std::make_unique<PhoneDebug>(clock, std::move(*phones));
  MeshDebug::Hooks m = on_.mesh;
  m.name = [this](const std::string &id) { return nameOf(id); };
  m.allowed = [this] {
    std::vector<std::string> l;
    const Json d = on_.settings();
    for (const auto &x : d["allow"].list()) l.push_back(x.s());
    return l;
  };
  m.anyCommand = [this] { return js::number(on_.settings()["anyCommandUntil"]) > double(clock_.now()); };
  m.phone = [this](const std::string &id) { return phones_ ? phones_->tools(id) : nullptr; };
  m.served = [this](const MeshDebug::Entry &e) { note(e, true); };
  m.asked = [this](const MeshDebug::Entry &e) { note(e, false); };
  mesh_ = std::make_unique<MeshDebug>(clock, self_, local, std::move(m));
}
DebugDesk::~DebugDesk() { *alive_ = false; }

void DebugDesk::message(const Json &m, const std::string &from) {
  if (!m["t"].is("phone.dbg.res")) return mesh_->message(m, from);
  if (phones_) phones_->message(m, from);
}

void DebugDesk::note(const MeshDebug::Entry &e, bool in) {
  if (e.op == "hello") return; // the tab asks it of every device
  Json x{{"at", e.at}, {in ? "from" : "to", in ? e.from : e.to}, {"op", e.op}, {"ok", e.ok}, {"error", e.error}, {"dir", in ? "in" : "out"}, {"name", nameOf(in ? e.from : e.to)}};
  activity_.push_front(std::move(x));
  if (activity_.size() > kActivity) activity_.pop_back();
  if (on_.changed) on_.changed();
}

std::string DebugDesk::nameOf(const std::string &id) const {
  if (const std::string s = on_.called(id); !s.empty()) return s;
  const auto all = on_.peers();
  for (const auto &p : all) if (p["id"].is(id)) return p["name"].s();
  return js::cut(id, 8);
}

// A device by its id, its name (any case), the start of its id, or 'self'; "": none
std::string DebugDesk::idOf(const std::string &to) const {
  if (to == "self" || to == self_) return self_;
  const auto all = on_.peers();
  for (const auto &p : all) if (p["id"].is(to)) return to;
  for (const auto &p : all) if (js::lower(js::orNone(p["name"])) == js::lower(to)) return p["id"].s();
  for (const auto &p : all) if (js::length(to) >= 6 && p["id"].s().rfind(to, 0) == 0) return p["id"].s();
  return "";
}

Json DebugDesk::debuggedBy() const { // within the last 2 minutes
  Json::List l;
  for (const auto &e : activity_)
    if (e["dir"].is("in") && e["ok"].yes() && double(clock_.now()) - e["at"].num() < 120000 && std::none_of(l.begin(), l.end(), [&](const Json &x) { return x.is(e["name"].s()); })) l.push_back(e["name"]);
  return l;
}

Json DebugDesk::view() const {
  const Json d = on_.settings();
  const double any = js::number(d["anyCommandUntil"]);
  const Json::List last(activity_.begin(), activity_.begin() + std::ptrdiff_t(std::min<size_t>(20, activity_.size())));
  return Json{{"allow", d["allow"].kind() == Json::Array ? d["allow"] : Json(Json::List{})}, {"anyCommandUntil", any > double(clock_.now()) ? any : 0}, {"verbose", on_.verbose()},
    {"tags", Json::List{"link", "lane", "quiet", "bus"}}, {"diags", on_.diags()}, {"activity", last}, {"debuggedBy", debuggedBy()}, {"logs", logs_.u8string()}};
}

Json DebugDesk::next(const Json &o) const {
  Json d = on_.settings();
  if (o["allow"].kind() == Json::Array) d.set("allow", o["allow"]);
  if (o["any"].kind() == Json::Bool) d.set("anyCommandUntil", o["any"].yes() ? double(clock_.now()) + debugging::kAnyMost : 0);
  return d;
}

// A big answer is kept as a file with that device's logs; the window gets its path, and the picture or the text's end.
void DebugDesk::ask(const std::string &to, const std::string &op, const Json &args, std::function<void(Json)> done) {
  const std::string id = to == "self" ? self_ : to;
  const bool ours = id == self_ || (phones_ && phones_->tools(id));
  mesh_->ask(id, op, args, [this, alive = alive_, id, op, args, ours, done = std::move(done)](DebugAnswer a) {
    if (!*alive) return;
    if (!a.error.empty()) return done(Json{{"ok", false}, {"error", a.error}});
    Json o{{"ok", true}, {"data", a.data}};
    if ((op != "shot" && op != "log") || (a.bin.empty() && !ours)) return done(std::move(o));
    std::string stamp = AppLog::stamp(clock_.now()).substr(0, 19);
    std::replace(stamp.begin(), stamp.end(), ':', '-');
    const bool shot = op == "shot";
    const std::string what = js::truthy(args["grep"]) ? "find-" + safe(js::str(args["grep"]), 20) : js::truthy(args["tail"]) ? "tail" : "whole";
    const std::string file = shot ? "screenshot-" + stamp + ".png" : safe(js::truthy(a.data["file"]) ? js::str(a.data["file"]) : "log", std::string::npos) + "-" + what + "-" + stamp + ".log";
    std::string name = nameOf(id);
    name = safe(name.empty() ? "device" : name, 40);
    const fs::path dir = logs_ / "peers" / (name + "-" + js::cut(id, 8));
    on_.away([o = std::make_shared<Json>(std::move(o)), b = std::make_shared<std::string>(std::move(a.bin)), dir, file, shot, alive, done]() -> std::function<void()> {
      std::error_code e;
      fs::create_directories(dir, e);
      std::ofstream f(dir / file, std::ios::binary | std::ios::trunc);
      f.write(b->data(), std::streamsize(b->size())), f.close();
      if (!f) *o = Json{{"ok", false}, {"error", "it couldn’t be written: " + (dir / file).u8string()}};
      else {
        o->set("path", (dir / file).u8string());
        if (shot) o->set("png", "data:image/png;base64," + js::base64(*b));
        else o->set("size", b->size()), o->set("text", js::utf8(b->size() > kText ? b->substr(b->size() - kText) : *b));
      }
      return [o, alive, done] { if (*alive) done(std::move(*o)); };
    });
  });
}

// ---- the Local API ----

void DebugDesk::api(const std::string &what, const Json &body, std::function<void(Json)> done) {
  const auto no = [&](const std::string &e) { done(Json{{"ok", false}, {"error", e}}); };
  if (what == "devices") return devices(std::move(done));
  if (what == "update") return update(js::str(body["to"]), body["path"].kind() == Json::String ? body["path"].s() : "", body["force"].yes(), std::move(done));
  if (what == "ask") {
    const std::string id = idOf(js::str(body["to"]));
    if (id.empty()) return no("no such device");
    const bool ours = id == self_ || (phones_ && phones_->tools(id));
    const Json args = body["args"].kind() == Json::Object || body["args"].kind() == Json::Array ? body["args"] : Json{std::initializer_list<std::pair<std::string, Json>>{}};
    return mesh_->ask(id, js::str(body["op"]), args, [this, alive = alive_, id, ours, op = js::str(body["op"]), done = std::move(done)](const DebugAnswer &a) {
      if (!*alive) return;
      if (!a.error.empty()) return done(Json{{"ok", false}, {"device", nameOf(id)}, {"error", a.error}});
      Json o{{"ok", true}, {"device", nameOf(id)}, {"data", a.data}};
      if (!a.bin.empty() || (ours && op == "log")) o.set("bin", js::base64(a.bin));
      done(std::move(o));
    });
  }
  if (what == "job") {
    const std::string id = js::str(body["job"]);
    const auto j = std::find_if(jobs_.begin(), jobs_.end(), [&](const J &x) { return x->said["job"].is(id); });
    if (j == jobs_.end()) return no("no such job");
    Json o = (*j)->said;
    o.set("ok", true);
    return done(std::move(o));
  }
  no("no such call");
}

void DebugDesk::devices(std::function<void(Json)> done) {
  struct All { Json::List peers, hellos; Json me; size_t left; };
  const auto all = std::make_shared<All>();
  all->peers = on_.peers(), all->hellos.resize(all->peers.size()), all->left = all->peers.size() + 1;
  const auto one = [this, all, done = std::move(done)] {
    if (--all->left) return;
    Json hello = all->me;
    hello.set("allowed", true), hello.set("anyCommand", true);
    Json::List l{Json{{"id", self_}, {"name", all->me["name"]}, {"os", all->me["os"]}, {"state", "self"}, {"hello", hello}}};
    for (size_t k = 0; k < all->peers.size(); k++) {
      const Json &p = all->peers[k];
      Json x;
      for (const char *q : {"id", "name", "os", "state", "rtt"}) if (p.has(q)) x.set(q, p[q]);
      x.set("via", js::truthy(p["via"]) ? p["via"] : Json()), x.set("hello", all->hellos[k]);
      l.push_back(std::move(x));
    }
    done(std::move(l));
  };
  for (size_t k = 0; k < all->peers.size(); k++) {
    mesh_->ask(all->peers[k]["id"].s(), "hello", Json(), [alive = alive_, all, k, one](const DebugAnswer &a) {
      if (!*alive) return;
      all->hellos[k] = a.error.empty() ? a.data : Json{{"error", a.error}};
      one();
    });
  }
  local_.hello([alive = alive_, all, one](const DebugAnswer &a) {
    if (*alive) all->me = a.data, one();
  });
}

// ---- an update sent to another device ----
// A file of this computer goes there in pieces (put, a few at a time), is installed (update), and then the device is waited for until it
// answers as a new start: its uptime from 0.

void DebugDesk::say(const J &j, const char *state) { j->said.set("state", state), j->said.set("at", double(clock_.now())); }

void DebugDesk::failed(const J &j, const std::string &error) {
  if (j->said["state"].is("failed")) return; // the others of its window
  j->said.set("error", error), say(j, "failed"), j->in = nullptr;
  on_.mesh.log("[debug] update of " + j->said["device"].s() + ": failed (" + error + ")");
}

void DebugDesk::update(const std::string &to, const std::string &file, bool force, std::function<void(Json)> done) {
  const auto no = [&](const std::string &e) { done(Json{{"ok", false}, {"error", e}}); };
  const std::string id = idOf(to);
  if (id.empty()) return no("no such device");
  if (id == self_) return no("not this computer: update it as it was installed");
  if (!fs::u8path(file).is_absolute()) return no("an absolute path");
  for (const J &j : jobs_) if (j->id == id && !j->said["state"].is("done") && !j->said["state"].is("failed")) return no("already updating " + j->said["device"].s());
  const auto j = std::make_shared<Job>();
  j->id = id, j->file = fs::u8path(file), j->name = j->file.filename().u8string(), j->force = force;
  const std::string device = nameOf(id), number = randomHex(4);
  j->said = Json{{"job", number}, {"device", device}, {"file", file}, {"state", "starting"}, {"started", double(clock_.now())}};
  jobs_.push_back(j);
  if (jobs_.size() > 20) jobs_.erase(jobs_.begin());
  on_.mesh.log("[debug] updating " + device + " with " + file);
  done(Json{{"ok", true}, {"job", number}, {"device", device}});
  on_.away([this, alive = alive_, j]() -> std::function<void()> {
    std::error_code e;
    const bool ok = fs::is_regular_file(j->file, e);
    const double size = ok ? double(fs::file_size(j->file, e)) : 0;
    return [this, alive, j, ok, size, gone = bool(e)] {
      if (!*alive) return;
      if (!ok || gone) return failed(j, gone ? "it couldn’t be read" : "not a file");
      j->size = size, j->said.set("size", size), say(j, "checking");
      mesh_->ask(j->id, "hello", Json(), [this, alive, j](const DebugAnswer &a) {
        if (!*alive) return;
        if (!a.error.empty()) return failed(j, a.error);
        const Json &u = a.data["update"];
        j->said.set("was", js::orNone(a.data["version"])), j->said.set("kind", js::truthy(u) ? js::orNone(u["kind"]) : "");
        if (js::truthy(u) && !js::truthy(u["kind"])) return failed(j, "that copy of TwinDesk can’t update itself (as it was installed)");
        send(j);
      });
    };
  });
}

void DebugDesk::send(const J &j) {
  on_.away([this, alive = alive_, j]() -> std::function<void()> {
    auto f = std::make_shared<std::ifstream>(j->file, std::ios::binary);
    std::string b(1024 * 1024, 0), sha;
    EVP_MD_CTX *c = EVP_MD_CTX_new();
    EVP_DigestInit_ex(c, EVP_sha256(), nullptr);
    while (f->read(b.data(), std::streamsize(b.size())), f->gcount() > 0) EVP_DigestUpdate(c, b.data(), size_t(f->gcount()));
    unsigned char o[32];
    unsigned n = 0;
    EVP_DigestFinal_ex(c, o, &n), EVP_MD_CTX_free(c);
    if (f->eof()) f->clear(), sha = toHex(std::string(reinterpret_cast<char *>(o), 32));
    return [this, alive, j, f, sha] {
      if (!*alive) return;
      if (sha.empty()) return failed(j, "it couldn’t be read");
      j->sha = sha, j->in = f;
      j->said.set("sha256", sha), j->said.set("sent", 0), say(j, "sending");
      const double P = double(MeshDebug::kPiece);
      // The first piece alone (it starts the file there), then kWindow at a time, the last one alone (it checks the whole file).
      piece(j, 0, [this, j, P] {
        j->said.set("sent", std::min(P, j->size)), j->said.set("at", double(clock_.now())), j->at = P;
        const auto next = std::make_shared<std::function<void()>>();
        *next = [this, j, P, w = std::weak_ptr<std::function<void()>>(next)] {
          const auto again = w.lock();
          const double last = j->size > P ? std::floor((j->size - 1) / P) * P : 0;
          std::vector<double> l;
          for (; j->at < last && l.size() < size_t(kWindow); j->at += P) l.push_back(j->at);
          if (l.empty()) {
            const auto end = [this, j] { j->said.set("sent", j->size), j->in = nullptr, install(j); };
            return last > 0 ? piece(j, last, end) : end();
          }
          const auto left = std::make_shared<size_t>(l.size());
          for (const double at : l) piece(j, at, [this, j, P, left, again, to = l.back()] {
            if (--*left) return;
            j->said.set("sent", std::min(j->size, to + P)), j->said.set("at", double(clock_.now()));
            (*again)();
          });
        };
        (*next)();
      });
    };
  });
}

void DebugDesk::piece(const J &j, double at, std::function<void()> then) {
  if (!j->in) return; // given up
  on_.away([this, alive = alive_, j, in = j->in, at, then = std::move(then)]() -> std::function<void()> {
    const auto b = std::make_shared<std::string>(size_t(std::min(double(MeshDebug::kPiece), j->size - at)), 0);
    {
      const std::lock_guard<std::mutex> l(*j->lock);
      in->clear(), in->seekg(std::streamoff(at)), in->read(b->data(), std::streamsize(b->size()));
      if (size_t(in->gcount()) != b->size()) b->clear();
    }
    return [=] {
      if (!*alive || !j->in) return;
      if (b->empty() && j->size > 0) return failed(j, "it couldn’t be read");
      send(j, at, 0, b, then);
    };
  });
}

// Tried again though another piece failed meanwhile, as today.
void DebugDesk::send(const J &j, double at, int tries, std::shared_ptr<std::string> b, std::function<void()> then) {
  mesh_->ask(j->id, "put", Json{{"name", j->name}, {"size", j->size}, {"sha256", j->sha}, {"at", at}}, [=, alive = alive_](const DebugAnswer &a) {
    if (!*alive) return;
    if (a.error.empty()) return j->in ? then() : void();
    if (tries >= 2 || (a.error != "timeout" && a.error != "unreachable")) return j->in ? failed(j, a.error) : void();
    clock_.after(2000, [=] { if (*alive) send(j, at, tries + 1, b, then); });
  }, b.get());
}

void DebugDesk::install(const J &j) {
  say(j, "installing");
  mesh_->ask(j->id, "update", Json{{"name", j->name}, {"force", j->force}}, [this, alive = alive_, j](const DebugAnswer &a) {
    if (!*alive) return;
    if (!a.error.empty()) return failed(j, a.error);
    j->said.set("installing", a.data), say(j, "restarting");
    j->since = clock_.now();
    back(j);
  });
}

void DebugDesk::back(const J &j) {
  clock_.after(5000, [this, alive = alive_, j] {
    if (!*alive) return;
    if (clock_.now() - j->since > kBack) return failed(j, "it didn’t come back within 10 minutes (on Windows: is its administrator prompt waiting?)");
    mesh_->ask(j->id, "hello", Json(), [this, alive, j](const DebugAnswer &a) {
      if (!*alive) return;
      const Json &up = a.data["uptime"];
      if (!a.error.empty() || !js::truthy(a.data) || up.kind() != Json::Number || up.num() * 1000 >= double(clock_.now() - j->since) + 5000) return back(j);
      j->said.set("version", js::orNone(a.data["version"])), j->said.set("uptime", up), say(j, "done");
      on_.mesh.log("[debug] update of " + j->said["device"].s() + ": done");
    });
  });
}

} // namespace td
