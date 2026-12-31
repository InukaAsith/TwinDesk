// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A taskbar button stays until the first window arrives, the launch fails, or thirty seconds pass.
#include "macapps.h"
#include "crypto.h"
#include "jstext.h"

namespace td {
namespace {
using S = std::string;
S clean(S s) {
  for (auto &c : s)
    if (c == '\n' || c == '\r') c = ' ';
  return s;
}
S quote(const S &s) {
  if (!s.empty() && s.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_@%+=:,./-") == S::npos) return s;
  S out = "\"";
  for (char c : s) {
    if (c == '"' || c == 96 || c == '$' || c == '\\') out += "\\\\";
    out += c;
  }
  return out + "\"";
}
}
MacApps::~MacApps() {
  alive_.reset();
  for (auto &x : opening_) {
    clock_.cancel(x.second);
    h_.destroy(x.first);
  }
}
Json MacApps::app(const S &id) const {
  for (auto &a : list_.list())
    if (a["id"].is(id)) return a;
  return {};
}
bool MacApps::message(const Json &m) {
  auto &t = m["t"];
  if (t.is("apps.result")) {
    loading_ = false;
    list_ = Json::List{};
    for (auto &a : m["apps"].list()) {
      if (a["id"].kind() != Json::String || a["name"].kind() != Json::String) continue;
      auto &icon = a["icon"].s();
      list_.push(Json{{"id", a["id"]}, {"name", a["name"]}, {"icon", icon.rfind("data:image/png;base64,", 0) == 0 ? icon : ""}});
    }
    h_.change();
  } else if (t.is("app.launched")) {
    auto &id = m["id"].s();
    auto a = app(id);
    message_ = m["ok"] ? "" : "Couldn’t open " + (a ? a["name"].s() : js::str(m["id"])) + (m["why"] ? ": " + js::str(m["why"]) : "");
    if (!m["ok"]) opened(id);
    h_.change();
  } else if (t.is("app.windows")) {
    windows_ = Json::List{};
    for (auto &w : m["windows"].list())
      if (validWindow(w)) windows_.push(w);
    auto width = js::number(m["pw"]), height = js::number(m["ph"]);
    if (width > 0 && height > 0) picture_ = Json{{"width", width}, {"height", height}};
    resend();
    h_.watch();
  } else
    return false;
  return true;
}
void MacApps::closed() {
  windows_ = Json::List{};
  list_ = Json::List{};
  loading_ = false;
  resend();
  while (!opening_.empty()) opened(S(opening_.begin()->first));
}
void MacApps::refresh() {
  if (h_.allowed() && h_.send(Json{{"t", "apps.list"}})) {
    loading_ = true;
    h_.change();
  }
}
void MacApps::launch(const Json &v) {
  if (v.kind() != Json::String || !h_.allowed()) return;
  message_.clear();
  if (!h_.send(Json{{"t", "app.launch"}, {"id", v}})) return;
  auto id = v.s();
  auto a = app(id);
  auto show = [this, id, a, life = std::weak_ptr<bool>(alive_)](const S &name) {
    if (life.expired()) return;
    Json label = name.empty() ? Json{{"key", "the app"}} : Json(name);
    h_.popup(Json{{"key", "Opening {app} on {name}…"}, {"vars", Json{{"app", label}, {"name", h_.peerName()}}}});
    bool shown = false;
    for (auto &w : windows_.list())
      if (w["id"].is(id)) shown = true;
    if (!shown && !opening_.count(id)) {
      h_.placeholder(id, name, a);
      opening_[id] = clock_.after(30000, [this, id, life] {
        if (!life.expired()) opened(id);
      });
      h_.watch();
    }
    h_.change();
  };
  if (a)
    show(a["name"].s());
  else
    h_.shortcutName(id, std::move(show));
}
void MacApps::opened(const S &id) {
  auto it = opening_.find(id);
  if (it == opening_.end()) return;
  clock_.cancel(it->second);
  opening_.erase(it);
  h_.destroy(id);
  h_.watch();
}
S MacApps::key(const S &id) {
  unsigned char digest[SHA_DIGEST_LENGTH];
  SHA1(reinterpret_cast<const unsigned char *>(id.data()), id.size(), digest);
  return toHex(std::string_view(reinterpret_cast<const char *>(digest), 5));
}
S MacApps::desktop(const Json &a, const S &peer, const std::vector<S> &command, const S &icon) {
  auto name = clean(a["name"].s());
  S exec;
  for (auto &s : command) exec += (exec.empty() ? "" : " ") + quote(s);
  return "[Desktop Entry]\nType=Application\nName=" + name + "\nComment=" + name + " on " + clean(peer) + " (TwinDesk)\nExec=" + exec + " " +
         quote("--mac-app=" + a["id"].s()) + "\n" + (icon.empty() ? "" : "Icon=" + icon + "\n") +
         "Terminal=false\nCategories=Network;RemoteAccess;\nX-TwinDesk-Name=" + name + "\n";
}
S MacApps::linkName(const S &name) {
  S s = name;
  for (char &c : s)
    if (uint8_t(c) < 32 || S("<>:\"/\\|?*").find(c) != S::npos) c = '_';
  s.erase(s.find_last_not_of(". ") + 1);
  return (s.empty() ? "Mac app" : js::cut(s, 100)) + ".lnk";
}
Json MacApps::shortcut(const Json &a, const S &peer, const S &target, const S &icon) {
  S args = "--mac-app=" + a["id"].s();
  if (args.find_first_of(" \t\r\n") != S::npos) args = "\"" + args + "\"";
  Json o{{"target", target},
         {"args", args},
         {"description", a["name"].s() + " on " + peer + " (TwinDesk)"},
         {"appUserModelId", "org.macshare.macapp." + key(a["id"].s())}};
  if (!icon.empty()) {
    o.set("icon", icon);
    o.set("iconIndex", 0);
  }
  return o;
}
void MacApps::pin(const S &id, bool tell, Result done) {
  auto a = app(id);
  if (!a) return done(false);
  h_.write(a, [this, life = std::weak_ptr<bool>(alive_), name = a["name"].s(), tell, done = std::move(done)](const S &error) {
    if (life.expired()) return;
    if (!error.empty())
      message_ = "Couldn’t add " + name + (h_.windows ? " to Start: " : " to the app menu: ") + error;
    else if (tell)
      message_ = name + (h_.windows ? " is in Start › TwinDesk Apps. Right-click it there to pin it to Start or the taskbar."
                                    : " is in the app menu now (as \"" + name + "\"). Pin it to the dock from there.");
    if (!error.empty() || tell) h_.change();
    done(error.empty());
  });
}
Json MacApps::dress(double wid, const Json &stream, double scale, const Json &work) {
  for (auto &w : windows_.list())
    if (w["wid"].num() == wid) {
      auto &id = w["id"].s();
      auto a = app(id);
      auto &p = picture_ ? picture_ : stream;
      if (!scale) scale = 1;
      double width = w["w"].num() * p["width"].num(1920) / scale, height = w["h"].num() * p["height"].num(1080) / scale;
      double grow = std::max({1., 200 / width, 120 / height});
      width = std::round(width * grow);
      height = std::round(height * grow);
      auto fit = std::min({1., work["width"].num() / width, (work["height"].num() - 40) / height});
      Json out{{"title", w["title"] ? w["title"]
                         : a        ? a["name"]
                                    : Json("Mac app")},
               {"width", std::floor(width * fit)},
               {"height", std::floor(height * fit)},
               {"aspect", width / height},
               {"app", a}};
      if (a) pin(id, false, [](bool) {});
      opened(id);
      return out;
    }
  return {};
}
Json MacApps::view() const { return Json{{"list", list_}, {"loading", loading_}, {"message", message_}, {"open", windows_.list().size()}}; }
bool MacApps::validWindow(const Json &w) {
  auto &wid = w["wid"];
  if (wid.kind() != Json::Number || std::floor(wid.num()) != wid.num() || w["id"].kind() != Json::String) return false;
  for (auto k : {"x", "y", "w", "h"})
    if (w[k].kind() != Json::Number || w[k].num() < 0 || w[k].num() > 1) return false;
  return w["w"].num() > 0 && w["h"].num() > 0;
}
} // namespace td
