// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appnotifs.h"
#include "js.h"
#include "uri.h"

namespace td {

namespace {

#ifdef _WIN32
constexpr Notifs::Os kOs = Notifs::Windows;
#elif defined __APPLE__
constexpr Notifs::Os kOs = Notifs::Mac;
#else
constexpr Notifs::Os kOs = Notifs::Linux;
#endif

// A pop-up (shared/notifpop.html) in a window of the shell's.
class Pop final : public PopWindow {
public:
  Pop(const AppPart &p, int key, bool capsule, int w, int h, std::function<void(int, const Json &)> said, std::function<void(int)> closed, std::function<void()> end) : key_(key), said_(std::move(said)), end_(std::move(end)) {
    Pages::Want o;
    o.page = p.app / ".." / "shared" / "notifpop.html", o.preload = p.app / ".." / "shared" / "preload-notifpop.js";
    const std::string &lang = p.settings()["ui"]["language"].s();
    o.query = {{"language", lang.empty() ? "en" : lang}};
    if (capsule) o.query.push_back({"look", "capsule"});
    const Json &theme = p.settings()["ui"]["theme"];
    o.at = {0, 0, w, h}, o.background = theme.is("dark") || (!theme.is("light") && p.system()["dark"].yes()) ? "#2a2a2c" : "#ffffff";
    o.transparent = capsule, o.shadow = !capsule, o.top = true, o.taskbar = o.focusable = o.resizable = o.minimizable = o.maximizable = false;
    Pages::Heard x;
    x.said = [this](const std::string &channel, const Json &args) {
      const std::string what = channel.substr(channel.find(':') + 1);
      const Json &a = args.at(0);
      Json m{{"do", what}};
      m.set(what == "size" ? "h" : what == "hover" ? "on" : what == "act" ? "i" : "text", a);
      said_(key_, m); // this may be gone now
    };
    x.asked = [this](const std::string &, const Json &, std::function<void(const Json &)> answer) {
      answer_ = std::move(answer);
      said_(key_, Json{{"do", "get"}});
      answer_ = nullptr;
    };
    x.happened = [key, closed = std::move(closed)](const std::string &what, const Json &) { if (what == "closed") closed(key); };
    page_ = p.pages.open(o, std::move(x));
  }
  ~Pop() override { if (end_) end_(); }
  void place(const Box &b) override { page_->place({int(b.x), int(b.y), int(b.w), int(b.h)}); }
  void state(const Json &v) override { answer_ ? answer_(v) : page_->tell("notifpop:state", v); }
  void show() override { page_->show(false); }
  void focus() override { page_->set("focusable", true), page_->focus(); }

private:
  const int key_;
  const std::function<void(int, const Json &)> said_;
  const std::function<void()> end_;
  std::function<void(const Json &)> answer_; // its page waits for it
  std::unique_ptr<Pages::Page> page_;
};

// A picture as the shell takes it: base64, without what's before it.
std::string bare(const std::string &url) {
  const size_t at = url.find("base64,");
  return at == url.npos ? "" : url.substr(at + 7);
}

} // namespace

AppNotifs::AppNotifs(AppPart part, Board &board, std::function<void(const Json &)> click, std::function<void(const Json &)> fresh, std::function<void()> cleared, std::function<void(const Json &)> removed)
    : p_(std::move(part)), click_(std::move(click)), copy_([&board](const std::string &t) { board.putText(t, [](bool) {}); }),
      codes_(p_.loop, {[&board](const std::string &t) { board.putText(t, [](bool) {}); }, [&board](std::function<void(const std::string &)> fn) { board.text([fn = std::move(fn)](std::optional<std::string> t) { fn(t.value_or("")); }); }}) {
  const std::filesystem::path icon = p_.app / "assets" / "sidebar-icon@2x.png";
  if (std::ifstream f(icon, std::ios::binary); f) icon_ = js::base64(std::string(std::istreambuf_iterator<char>(f), {}));

  NotifPop::Hooks o;
  o.window = [this](int key, bool capsule, int w, int h) -> std::unique_ptr<PopWindow> {
    if (capsule && !pills_++ && pill) pill(true);
    return std::make_unique<Pop>(p_, key, capsule, w, h, [this](int k, const Json &m) { pop_->said(k, m); }, [this](int k) { pop_->closed(k); },
      capsule ? [this] { if (!--pills_ && pill) pill(false); } : std::function<void()>());
  };
  o.area = [this] {
    for (const Json &d : p_.system()["displays"].list())
      if (const Json &a = d["workArea"]; d["primary"].yes()) return PopWindow::Box{a["x"].num(), a["y"].num(), a["width"].num(), a["height"].num()};
    return PopWindow::Box{0, 0, 1280, 720};
  };
  o.settings = [this]() -> const Json & { return p_.settings()["notifs"]; };
  o.act = [this](const std::string &id, const Json &i) { return all_->act(id, i); };
  o.reply = [this](const std::string &id, const std::string &t) { return all_->reply(id, t); };
  o.dismiss = [this](const std::string &id) { return all_->dismiss(id); };
  o.open = [this](const Json &item) { all_->open(item); };
  o.copy = copy_;
  pop_ = std::make_unique<NotifPop>(p_.loop, kOs == Notifs::Windows, std::move(o));

  Notifs::Hooks h;
  h.fresh = std::move(fresh), h.cleared = std::move(cleared), h.removed = std::move(removed);
  h.settings = [this]() -> const Json & { return p_.settings()["notifs"]; };
  h.save = [this](const Json &x) { p_.keep("notifs", x); };
  h.peers = [this] {
    if (p_.peers) {
      std::vector<Notifs::Peer> l;
      for (const AppPeer &x : p_.peers()) l.push_back({x.deviceId, x.name, false});
      return l;
    }
    const auto c = p_.peer();
    return c ? std::vector<Notifs::Peer>{{c->deviceId, c->name, false}} : std::vector<Notifs::Peer>{};
  };
  h.send = [this](const std::string &id, const Json &m) { return p_.to ? p_.to(id, m) : p_.peer() ? p_.tell(m), true : false; };
  if (p_.may) h.consent = [this](const std::string &id, bool out) { return p_.may(id, "notifs", out); };
  h.self = [this] { return p_.settings()["app"]["name"].s(); };
  h.session = [](const std::string &id) { return id; };
  h.supported = [] { return true; };
  h.copy = copy_;
  h.click = [this](const Json &m) { click_(m); };
  h.web = [this](const Json &n) { if (web) web(n); };
  h.change = [this] { p_.push(); };
#ifdef __linux__
  watch_ = std::make_unique<NotifyWatch>(p_.loop, NotifyWatch::Hooks{notifyPrograms(p_.loop), [this](bool on) { all_->readable(on); }, [this](const Json &m) { all_->local(m); }});
  buttons_ = std::make_unique<NotifyButtons>(p_.loop, NotifyButtons::Hooks{notifyPrograms(p_.loop), [this](int id, const Json &n) { show(id, n); }, [this](int id) { close(id); },
    [this](int id, const Json &m) { all_->noted(id, m); }, (p_.data / "notif-icons").u8string(), std::filesystem::weakly_canonical(icon).u8string()});
  h.watch = [this](bool on) { watch_->want(on); };
  h.note = [this](int id, const Json &n) { return buttons_->note(id, n); };
  h.unnote = [this](int id) { buttons_->unnote(id); };
#else
  h.watch = [this](bool on) { // the helper's: its answer says whether they can be read
    if (!p_.helper.error().empty()) return;
    p_.helper.request("notifWatch", Json{{"on", on}, {"self", Json::List{"org.macshare.windows"}}}, [this, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &m) {
      if (alive.lock() && why.empty()) all_->readable(m["readable"].yes());
    });
  };
  h.note = [this](int id, const Json &n) { return show(id, n), false; };
  h.unnote = [this](int id) { close(id); };
  p_.helper.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) all_->watchAgain(); });
  p_.helper.onEvent.push_back([this, alive = std::weak_ptr<bool>(alive_)](const std::string &name, const Json &m) {
    if (!alive.lock()) return;
    if (name == "notif") all_->local(m);
    else if (kOs == Notifs::Mac && name == "notifState") all_->readable(m["state"].is("ok")); // Full Disk Access, given or taken away since
  });
#endif
  all_ = std::make_unique<Notifs>(p_.loop, kOs, !p_.peers, "", std::move(h), pop_.get(), codes_);
}
AppNotifs::~AppNotifs() {
  pill = nullptr;
  pop_->closeAll();
  for (const auto &x : shown_) p_.window.send("note.close", Json{{"id", x.first}});
}

void AppNotifs::show(int id, const Json &n) {
  const int at = p_.number();
  shown_[at] = id;
  if (shown_.size() > 200) shown_.erase(shown_.begin());
  const std::string mine = bare(n["icon"].s());
  p_.window.send("note", Json{{"id", at}, {"title", n["title"]}, {"body", n["body"].s()}, {"subtitle", n["subtitle"].s()}, {"silent", false}, {"icon", mine.empty() ? icon_ : mine}, {"urgency", ""}, {"stay", false},
    {"actions", n["actions"].kind() == Json::Array ? n["actions"] : Json(Json::List{})}, {"reply", n["reply"].yes() ? " " : ""}, {"xml", n["toast"].s()}});
}
void AppNotifs::close(int id) {
  for (const auto &x : shown_) if (x.second == id) return p_.window.send("note.close", Json{{"id", x.first}}), void(shown_.erase(x.first));
}
bool AppNotifs::noted(const Json &m) {
  const auto x = shown_.find(m["id"].i());
  if (x == shown_.end()) return false;
  const int id = x->second;
  const std::string &what = m["what"].s();
  if (what == "close" || what == "failed") {
    if (what == "failed") p_.log("A notification couldn't be shown: " + m["why"].s());
    shown_.erase(x), all_->noted(id, Json{{"what", "closed"}});
  } else if (what == "action") all_->noted(id, Json{{"what", "action"}, {"i", m["index"]}});
  else if (what == "reply") all_->noted(id, Json{{"what", "reply"}, {"text", m["text"]}});
  else if (what == "click") all_->noted(id, Json{{"what", "click"}});
  return true;
}
bool AppNotifs::link(const Json &argv) {
  for (const Json &a : argv.list()) {
    const std::string &s = a.s();
    if (s.rfind("twindesk:", 0) != 0) continue;
    const size_t q = s.find('?');
    std::string what = s.substr(9, q == s.npos ? s.npos : q - 9);
    what.erase(0, what.find_first_not_of('/'));
    std::map<std::string, std::string> v;
    for (size_t at = q; at != s.npos && at + 1 < s.size();) {
      const size_t end = s.find('&', at + 1), eq = s.find('=', at + 1);
      if (eq != s.npos && (end == s.npos || eq < end)) v[s.substr(at + 1, eq - at - 1)] = uri::decode(s.substr(eq + 1, end == s.npos ? s.npos : end - eq - 1));
      at = end;
    }
    const std::string &code = v["code"];
    if (what == "copy" && code.size() >= 3 && code.size() <= 10 && code.find_first_not_of("0123456789") == code.npos) copy_(code);
    else if (what == "open" && !v["app"].empty()) click_(Json{{"app", js::cut(v["app"], 200)}, {"appName", js::cut(v["name"], 100)}});
    else if (what == "go" && !v["tab"].empty()) p_.open(js::cut(v["tab"], 30));
    return true;
  }
  return false;
}

bool AppNotifs::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) {
  if (name == "muteNotifApp") { if (a["app"].kind() == Json::String) all_->mute(js::cut(a["app"].s(), 300), a["muted"].yes()); }
  else if (name == "clearNotifHistory") all_->clear();
  else if (name == "removeNotifs") all_->remove(a);
  else if (name == "openNotifiedApp") { if (a["app"].kind() == Json::String) click_(Json{{"app", js::cut(a["app"].s(), 200)}, {"appName", js::cut(a["appName"].s(), 100)}}); }
  else if (name == "notifReply" && a.kind() == Json::Object && !a["chat"]) {
    const std::string id = js::str(a["id"]);
    return answer(a["dismiss"].yes() ? all_->dismiss(id) : a["act"].kind() == Json::Number ? all_->act(id, a["act"]) : all_->reply(id, a["text"].s())), true;
  } else return false;
  answer(Json{{"$u", 1}});
  return true;
}

} // namespace td
