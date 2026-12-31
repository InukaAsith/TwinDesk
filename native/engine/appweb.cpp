// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appweb.h"
#include "devlocal.h"
#include "js.h"
#include <fstream>

namespace fs = std::filesystem;

namespace td {

namespace {

fs::path there(std::initializer_list<fs::path> l) {
  std::error_code e;
  for (const fs::path &p : l) if (fs::exists(p, e)) return p;
  return *l.begin();
}
bool picture(const std::string &name) {
  static const std::set<std::string> kinds{"jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff"};
  std::string e = name.substr(name.rfind('.') + 1);
  for (char &c : e) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return name.find('.') != std::string::npos && kinds.count(e);
}
bool file(const std::string &p) {
  std::error_code e;
  return !p.empty() && fs::is_regular_file(fs::u8path(p), e);
}

} // namespace

AppWeb::AppWeb(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  const fs::path root = fs::weakly_canonical(p_.app / "..");
  WebHub::Places at;
  at.dir = p_.data / "web", at.web = root / "web", at.shared = root / "shared";
  at.td = there({root / "android-web", root / "android" / "app" / "src" / "main" / "assets" / "web"});
#ifdef _WIN32
  at.os = "win";
#elif defined(__APPLE__)
  at.os = "mac";
#else
  at.os = "linux";
#endif
  WebHub::Hooks w;
  w.self = h_.self, w.cfg = [this] { return cfg(); }, w.receivedDir = h_.folder, w.readClip = h_.readClip, w.writeClip = h_.writeClip;
  w.received = [this](const std::string &path, const Json &dev, const Json &) { received(path, dev); };
  w.say = [this](const std::string &title, const std::string &body) { say(title, body); };
  w.change = [this] { changed(); };
  w.image = [this](const std::string &path, const Json &) {
    h_.disk->run([this, alive = std::weak_ptr<bool>(alive_), path]() -> std::function<void()> {
      std::ifstream f(fs::u8path(path), std::ios::binary);
      auto b = std::make_shared<std::string>(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
      return [this, alive, b] { if (!alive.expired() && !b->empty()) h_.picture(*b); };
    });
  };
  w.wantNotifs = h_.wantNotifs;
  if (DevLocal *d = h_.local) {
    w.devCan = [d] { return d->can(); };
    w.devState = [d](std::function<void(Json)> done) { d->state(std::move(done)); };
    w.devDo = [d](const Json &c, std::function<void(const std::string &)> done) { d->act(c, [done = std::move(done)] { done(""); }); };
  }
  w.log = p_.log;
#ifndef __APPLE__
  w.touch = true;
#endif
  std::error_code e;
  fs::create_directories(at.dir, e);
  hub_ = std::make_unique<WebHub>(p_.loop, *h_.disk, h_.net, std::move(at), std::move(w));
  hub_->remote.message = [this](const Json &m) { h_.remote->webMessage(m); };
  hub_->remote.closed = [this] { h_.remote->webClosed(); };
}
AppWeb::~AppWeb() { stop(); }

void AppWeb::start() {
  if (Decks *d = h_.decks()) {
    Decks::Session s;
    s.send = [this](Json m) { if (const std::string &dev = hub_->deckBus().dev; !dev.empty()) hub_->send(dev, m); };
    s.current = [this] { return hub_->deckBus().current; };
    s.web = true;
    deck_ = d->add(std::move(s));
    hub_->deck([this](const Json &m) { deck_->message(m); }, [this] { deck_->closed(); });
  }
  if (!cfg()["on"].yes()) return;
  h_.remote->web([this](const Json &m) { if (!hub_->remote.dev.empty()) hub_->send(hub_->remote.dev, m); });
  hub_->start();
}

void AppWeb::stop() {
  if (!hub_) return;
  p_.loop.cancel(timer_);
  hub_->appsShutdown(), hub_->stop();
  hub_->deck(nullptr, nullptr);
  deck_.reset(), hub_.reset();
}

bool AppWeb::has(const std::string &id) const {
  const auto l = hub_->devices();
  return !id.empty() && std::any_of(l.begin(), l.end(), [&](const Json &d) { return d["id"].is(id); });
}

// A device's chat or clipboard changes often: the window hears at most 5 times a second.
void AppWeb::changed() {
  const int64_t now = p_.loop.now();
  if (now - pushed_ > 200) return pushed_ = now, void(p_.loop.post([this, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) p_.push(); }));
  if (!timer_) timer_ = p_.loop.after(220, [this] { timer_ = 0, p_.push(); });
}

void AppWeb::say(const std::string &title, const std::string &body, std::string show) {
  const int id = p_.number();
  if (!show.empty()) notes_[id] = std::move(show);
  if (notes_.size() > 50) notes_.erase(notes_.begin());
  p_.window.send("note", Json{{"id", id}, {"title", title}, {"body", body}});
}
bool AppWeb::noted(const Json &m) {
  const auto x = notes_.find(m["id"].i());
  if (x == notes_.end()) return false;
  if (m["what"].is("click")) p_.window.send("reveal", Json{{"path", x->second}});
  return true;
}

void AppWeb::received(const std::string &path, const Json &dev) {
  h_.paste({path});
  const std::string name = fs::u8path(path).filename().u8string();
  say("From " + dev["name"].s(), picture(name) && js::truthy(hub_->allow(&dev)["clipIn"]) ? name + " · copied to the clipboard" : name + " · paste it with the Paste Files shortcut", path);
}

void AppWeb::set(const Json &a) { // webSet
  const Json was = cfg();
  Json c{std::initializer_list<std::pair<std::string, Json>>{}};
  for (const char *k : {"on", "screen", "control", "camera", "mic"}) if (a.has(k)) c.set(k, js::truthy(a[k]));
  if (a.has("port")) if (const double p = std::floor(js::number(a["port"]) + 0.5); p >= 1024 && p < 65000) c.set("port", p);
  p_.keep("web", c);
  h_.remote->webSettings();
  if (!(js::number(was["port"]) == js::number(cfg()["port"])) && hub_->running()) hub_->stop();
  if (cfg()["on"].yes()) h_.remote->web([this](const Json &m) { if (!hub_->remote.dev.empty()) hub_->send(hub_->remote.dev, m); });
  if (was["on"].yes() != cfg()["on"].yes() || !hub_->running()) apply();
  p_.push();
}

void AppWeb::send(const Json &a) { // webSendFiles
  if (!has(a["id"].s())) return;
  std::vector<std::string> l;
  for (const Json &p : a["paths"].list()) if (l.size() < 100 && file(p.s())) l.push_back(p.s());
  if (!l.empty()) hub_->sendFiles(a["id"].s(), l, a["kind"].is("drop"));
}

void AppWeb::dialog(const char *kind, const std::string &at, const char *button, Json props, std::function<void(const Json &)> then) {
  p_.window.call("dialog", Json{{"kind", kind}, {"win", h_.window()}, {"title", ""}, {"at", at}, {"button", button}, {"props", std::move(props)}, {"filters", Json::List{}}},
    [alive = std::weak_ptr<bool>(alive_), then = std::move(then)](const Json &l) { if (!alive.expired() && !l.at(0).s().empty()) then(l); });
}

bool AppWeb::call(const std::string &name, const Json &a) {
  if (name.rfind("web", 0)) return false;
  const std::string &id = a.kind() == Json::String ? a.s() : a["id"].s();
  if (name == "webSet") set(a);
  else if (name == "webNewCode") hub_->newCode();
  else if (name == "webForget") hub_->forget(js::cut(id, 64));
  else if (name == "webStopScreen") hub_->stopScreen(js::cut(id, 64));
  else if (name == "webRemotePad") h_.remote->webPad(a.is(true));
  else if (name == "webCopy") { if (a.kind() == Json::String) h_.writeClip(js::cut(a.s(), 1 << 20)); }
  else if (name == "webSendFiles") send(a);
  else if (name == "webAllow" || name == "webChooseFolder" || name == "webDisconnect" || name == "webRename" || name == "webSendText" || name == "webChooseFiles" || name == "webDeleteItem" ||
           name == "webClearChat" || name == "webOpenItem") {
    if (!has(id)) return true;
    if (name == "webAllow") {
      Json rest{std::initializer_list<std::pair<std::string, Json>>{}};
      for (const auto &[k, v] : a.map()) if (k != "id") rest.set(k, v);
      hub_->setAllow(id, rest);
    } else if (name == "webChooseFolder")
      dialog("open", "", "Choose", Json::List{"openDirectory", "createDirectory"}, [this, id](const Json &l) { hub_->setAllow(id, Json{{"folder", l.at(0)}}); });
    else if (name == "webDisconnect") hub_->disconnect(id);
    else if (name == "webRename") hub_->rename(id, a["name"]);
    else if (name == "webSendText") { if (const std::string t = js::cut(a["text"].s(), 20000); !js::trim(t).empty()) hub_->sendText(id, t); }
    else if (name == "webChooseFiles")
      dialog("open", "", "Send", Json::List{"openFile", "multiSelections"}, [this, id, kind = a["kind"]](const Json &l) { send(Json{{"id", id}, {"paths", l}, {"kind", kind}}); });
    else if (name == "webDeleteItem") hub_->deleteItem(id, js::cut(a["item"].s(), 64));
    else if (name == "webClearChat") hub_->clearChat(id);
    else if (const std::string path = hub_->item(id, a["item"].s())["file"]["path"].s(); file(path)) p_.window.send(js::truthy(a["reveal"]) ? "reveal" : "open", Json{{"path", path}});
  } else return false; // the camera's, the shared folder's, AirPlay's
  return true;
}

// Those the page waits for.
bool AppWeb::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) {
  if (name != "webSaveItem") return false;
  const Json f = has(a["id"].s()) ? hub_->item(a["id"].s(), a["item"].s())["file"] : Json();
  if (!file(f["path"].s())) return answer(false), true;
  // A Drop file kept by TwinDesk, saved where the user picks. Nothing picked is an answer too.
  p_.window.call("dialog", Json{{"kind", "save"}, {"win", h_.window()}, {"title", ""}, {"at", (fs::u8path(h_.folder()) / fs::u8path(f["name"].s())).u8string()}, {"button", "Save"}, {"props", Json::List{}}, {"filters", Json::List{}}},
    [this, alive = std::weak_ptr<bool>(alive_), from = f["path"].s(), answer](const Json &l) {
      const std::string to = l.at(0).s();
      if (alive.expired() || to.empty()) return answer(false);
      h_.disk->run([this, alive, from, to, answer]() -> std::function<void()> {
        std::error_code e;
        fs::copy_file(fs::u8path(from), fs::u8path(to), fs::copy_options::overwrite_existing, e);
        return [this, alive, to, answer, ok = !e] {
          answer(ok);
          if (ok && !alive.expired()) p_.window.send("reveal", Json{{"path", to}});
        };
      });
    });
  return true;
}

Json AppWeb::view() {
  Json v = hub_->view(), l = Json::List{};
  const Json &c = cfg();
  int n = 0;
  for (const Json &d : p_.system()["displays"].list()) {
    const double k = d["scaleFactor"].num(1);
    n++;
    l.push(Json{{"id", js::str(d["id"])}, {"label", !d["label"].s().empty() ? d["label"].s() : d["primary"].yes() ? "Main display" : "Display " + std::to_string(n)},
      {"w", std::floor(d["bounds"]["width"].num() * k + 0.5)}, {"h", std::floor(d["bounds"]["height"].num() * k + 0.5)}, {"main", d["primary"].yes()}});
  }
  v.set("cfg", Json{{"on", js::truthy(c["on"])}, {"port", hub_->port()}, {"screen", !c["screen"].is(false)}, {"control", !c["control"].is(false)}, {"camera", !c["camera"].is(false)}, {"mic", !c["mic"].is(false)}});
  v.set("extend", false), v.set("displays", l), v.set("media", Json()), v.set("remote", h_.remote->webView()), v.set("audio", Json()), v.set("share", Json()), v.set("airplay", Json());
  return v;
}

} // namespace td
