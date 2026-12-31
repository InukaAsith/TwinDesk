// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// App-menu files and icon conversion run on Disk. The Windows shell owns shortcut links.
#include "appmacapps.h"
#include "cliprules.h"
#include "js.h"
#include "places.h"
#include "png.h"

namespace td {
namespace {
using S = std::string;
S desktopFile(const S &menu, const S &id) { return places::join(menu, "twindesk-mac-" + MacApps::key(id) + ".desktop"); }
S iconData(const Json &a) {
  const auto &v = a["icon"].s();
  if (v.size() <= 22 || v.size() > 16 * 1024 * 1024) return {};
  return v.substr(22);
}
S iconFile(const S &dir, const Json &app, bool win) {
  auto data = js::unbase64(iconData(app));
  auto size = clip::pngSize(data);
  if (!size || size->w * size->h > 1024 * 1024) return {};
  auto image = png::open(data);
  if (!image || !places::folder(dir).empty()) return {};
  S id = app["id"].s();
  for (char &c : id)
    if (!(c >= 'A' && c <= 'Z') && !(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') && c != '_' && c != '.' && c != '-') c = '_';
  auto path = places::join(dir, win ? id + ".ico" : "mac-" + MacApps::key(app["id"].s()) + ".png");
  if (places::plain(path)) return path;
  auto pixels = win ? 64 : 128;
  auto bitmap = png::sized(*image, pixels, pixels);
  if (!bitmap) return {};
  auto png = png::write(*bitmap);
  if (png.empty()) return {};
  if (win) {
    S head(22, 0);
    head[2] = 1;
    head[4] = 1;
    head[6] = head[7] = 64;
    head[10] = 1;
    head[12] = 32;
    head[18] = 22;
    for (int i = 0; i < 4; i++) head[14 + i] = char((png.size() >> (8 * i)) & 255);
    png = head + png;
  }
  return places::create(path, png).empty() ? path : "";
}
}
AppMacApps::AppMacApps(AppPart p, Hooks h) : p_(std::move(p)), h_(std::move(h)) {
  MacApps::Hooks m;
  m.windows = h_.windows;
  m.peerName = h_.peerName;
  m.allowed = h_.allowed;
  m.send = h_.send;
  m.change = p_.push;
  m.watch = h_.watch;
  m.monitor = h_.monitor;
  m.popup = h_.popup;
  m.shortcutName = [this](const S &id, auto cb) { shortcutName(id, std::move(cb)); };
  m.write = [this](const Json &a, auto cb) { write(a, std::move(cb)); };
  m.placeholder = [this](const S &id, const S &name, const Json &a) { placeholder(id, name, a); };
  m.destroy = [this](const S &id) {
    auto it = placeholders_.find(id);
    if (it == placeholders_.end()) return;
    p_.window.send("win.gone", Json{{"id", it->second}});
    placeholders_.erase(it);
  };
  apps_ = std::make_unique<MacApps>(p_.loop, std::move(m));
}
AppMacApps::~AppMacApps() {
  alive_.reset();
  apps_.reset();
}
bool AppMacApps::call(const S &name, const Json &args, std::function<void(const Json &)> done) {
  auto &id = args.at(0);
  if (name == "listApps")
    apps_->refresh();
  else if (name == "launchApp") {
    apps_->launch(id);
    h_.ensureHidden();
  } else if (name == "pinApp") {
    if (id.kind() != Json::String)
      done(false);
    else
      apps_->pin(id.s(), true, [done](bool ok) { done(ok); });
    return true;
  } else
    return false;
  done({});
  return true;
}
void AppMacApps::placeholder(const S &id, const S &name, const Json &a) {
  auto text = h_.text("Opening {app}…", Json{{"app", name.empty() ? h_.text("the app", {}) : name}});
  int n = p_.number();
  placeholders_[id] = n;
  p_.window.send("win.new", Json{{"id", n},
                                 {"width", 320},
                                 {"height", 120},
                                 {"title", text},
                                 {"frame", true},
                                 {"resizable", true},
                                 {"minimizable", true},
                                 {"maximizable", true},
                                 {"background", "#1e1e1f"},
                                 {"icon", iconData(a)}});
  S escaped;
  for (char c : text) escaped += c == '&' ? "&amp;" : c == '<' ? "&lt;" : c == '>' ? "&gt;" : S(1, c);
  S font = h_.windows ? "Segoe UI,sans-serif" : "system-ui,Ubuntu,Cantarell,sans-serif";
  S body = "<body style=\"margin:0;font:13px " + font + ";color:#aaa;background:#1e1e1f;display:grid;place-items:center;height:100vh\">" +
           escaped + "</body>";
  p_.window.send("win.load", Json{{"id", n}, {"url", "data:text/html;charset=utf-8," + pagePercent(body, "-_.!~*'()")}});
  p_.window.send("win.set", Json{{"id", n}, {"k", "progress"}, {"v", 2}});
  p_.window.send("win.set", Json{{"id", n}, {"k", "min"}, {"v", true}});
}
bool AppMacApps::event(const Json &v) {
  for (auto &x : placeholders_)
    if (v["id"].is(x.second)) {
      if (v["e"].is("close") || v["e"].is("crashed")) apps_->opened(S(x.first));
      return true;
    }
  return false;
}
void AppMacApps::write(const Json &a, std::function<void(S)> done) {
  const bool win = h_.windows;
  auto menu = h_.menu, peer = h_.peerName(), target = h_.launcher, dir = (p_.data / "app-icons").u8string();
  auto life = std::weak_ptr<bool>(alive_);
  h_.disk.run([this, life, a, win, menu, peer, target, dir, done]() -> std::function<void()> {
    auto &id = a["id"].s();
    if (id.size() > 4096 || id.find_first_of("\r\n\0", 0, 3) != S::npos || (win && id.find('"') != S::npos))
      return [done] { done("Invalid app ID"); };
    auto icon = iconFile(dir, a, win);
    auto error = places::folder(menu);
    if (!win && error.empty()) error = places::write(desktopFile(menu, id), MacApps::desktop(a, peer, {target}, icon));
    if (!win || !error.empty()) return [done, error] { done(error); };
    auto path = places::join(menu, MacApps::linkName(a["name"].s()));
    Json link{{"path", path}, {"op", places::taken(path) ? "replace" : "create"}, {"o", MacApps::shortcut(a, peer, target, icon)}};
    return [this, life, link, done] {
      if (!life.expired()) p_.window.call("link", link, [done](const Json &ok) { done(ok ? "" : "Windows refused the shortcut"); });
    };
  });
}
void AppMacApps::shortcutName(const S &id, std::function<void(S)> done) {
  auto menu = h_.menu;
  bool win = h_.windows;
  auto life = std::weak_ptr<bool>(alive_);
  h_.disk.run([this, life, id, menu, win, done]() -> std::function<void()> {
    if (win) {
      auto files = std::make_shared<std::vector<S>>(places::names(menu));
      std::reverse(files->begin(), files->end());
      return [this, life, id, files, done] {
        if (!life.expired()) readLinks(id, files, done);
      };
    }
    auto file = desktopFile(menu, id);
    auto stat = places::look(file);
    S name;
    if (stat.file && stat.size <= 1024 * 1024) {
      S data = "\n" + places::read(file), key = "\nX-TwinDesk-Name=";
      auto at = data.find(key);
      if (at != S::npos) {
        at += key.size();
        name = data.substr(at, data.find_first_of("\r\n", at) - at);
      }
    }
    return [done, name] { done(name); };
  });
}
void AppMacApps::readLinks(const S &id, std::shared_ptr<std::vector<S>> files, std::function<void(S)> done) {
  if (files->empty()) return done("");
  auto f = files->back();
  files->pop_back();
  p_.window.call("link", Json{{"op", "read"}, {"path", places::join(h_.menu, f)}},
                 [this, life = std::weak_ptr<bool>(alive_), files, f, id, done](const Json &l) {
                   if (life.expired()) return;
                   auto &args = l["args"].s();
                   auto end = "--mac-app=" + id;
                   if (args.size() >= end.size() && args.compare(args.size() - end.size(), end.size(), end) == 0) {
                     auto n = f.size();
                     done(n >= 4 && places::lower(f.substr(n - 4)) == ".lnk" ? f.substr(0, n - 4) : f);
                     return;
                   }
                   readLinks(id, files, done);
                 });
}
bool AppMacApps::dress(const S &frame, Pages::Page &page, const Json &stream, const Json &display, const Json &inset) {
  if (frame.rfind("app-", 0) != 0 || frame.size() <= 4 || frame.size() > 24 || frame.find_first_not_of("0123456789", 4) != S::npos) return false;
  auto d = apps_->dress(std::strtod(frame.c_str() + 4, nullptr), stream, display["scaleFactor"].num(1), display["workArea"]);
  if (!d) return false;
  page.set("title", d["title"]);
  page.set("aspect", d["aspect"]);
  auto b = page.at();
  b.w = d["width"].i() + inset["width"].i();
  b.h = d["height"].i() + inset["height"].i();
  page.place(b);
  page.set("maxSize", Json::List{b.w, b.h});
  auto icon = iconData(d["app"]);
  if (!icon.empty()) page.set("icon", icon);
  return true;
}
} // namespace td
