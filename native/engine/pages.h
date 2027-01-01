// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's small windows: a page of today's with its preload script, in a window of the shell's (native/shell). What Electron's
// BrowserWindow, ipcMain and webContents.send are to one of them. On the main thread.
#pragma once
#include "crypto.h"
#include "json.h"
#include "window.h"
#include <cstring>
#include <filesystem>
#include <fstream>

namespace td {

// A file as the address a page is loaded from, with what it's asked with.
inline std::string pagePercent(const std::string &s, const char *plain) {
  std::string o;
  char b[4];
  for (const char c : s) {
    if (isalnum(uint8_t(c)) || (c && std::strchr(plain, c))) o += c;
    else snprintf(b, sizeof b, "%%%02X", uint8_t(c)), o += b;
  }
  return o;
}
inline std::string pageUrl(const std::filesystem::path &file, const std::vector<std::pair<std::string, std::string>> &query) {
  std::string f = std::filesystem::weakly_canonical(file).u8string();
  std::replace(f.begin(), f.end(), '\\', '/');
  std::string q;
  for (const auto &[k, v] : query) q += (q.empty() ? "?" : "&") + pagePercent(k, "-_.*") + "=" + pagePercent(v, "-_.*");
  return (f[0] == '/' ? "file://" : "file:///") + pagePercent(f, "/:-_.~!$&'()*+,;=@") + q;
}

class Pages {
public:
  struct Box {
    int x = 0, y = 0, w = 0, h = 0;
  };
  struct Want {
    std::filesystem::path page, preload;
    std::vector<std::pair<std::string, std::string>> query;
    Box at;
    std::string title = "TwinDesk", background = "#ffffff", type, icon; // icon: a PNG in base64
    bool transparent = false, top = false, taskbar = true, focusable = true, resizable = true, minimizable = true, maximizable = true, shadow = true, autoplay = false, frame = false, inside = false, draw = false; // inside: `at` is without its frame; draw: no page, drawn by its plugin (native/shell/drawing.h)
    // A plugin's (plugwins.h): a session of its own, files of `root` (an address) alone, and what its plugin streams to it, at `stream`.
    std::string partition, root, stream, level = "pop-up-menu"; // level: how far up `top` is
    int within = 0;    // lies over that window's page, at `at` in it
    bool full = false; // a plugin's: it may fill the screen
    Json min = Json::List{0, 0}, bar; // bar: Windows' minimize, maximize and close over the page: {color, symbol, height, min, max}
  };
  struct Heard {
    std::function<void(const std::string &channel, const Json &args)> said;    // ipcRenderer.send
    std::function<void(const std::string &channel, const Json &args, std::function<void(const Json &)> answer)> asked; // invoke; may be missing
    std::function<void(const std::string &what, const Json &m)> happened;      // load (m.at), state, closed (it's gone already), drop…; may be missing
    std::function<bool()> closing; // its X: false, it stays. May be missing
  };
  // One of them. Deleted: closed, and nothing more is heard of it.
  class Page {
  public:
    ~Page() { if (!shut_) all_.pages_.erase(id), all_.window_.send("win.gone", Json{{"id", id}}); }
    Page(const Page &) = delete;
    Page &operator=(const Page &) = delete;
    void tell(const char *channel, const Json &v) { in(Json{{"c", channel}, {"a", Json::List{v}}}); }
    // tell() for any thread, as long as the pipe to the window is there. What comes after its page is closed goes nowhere.
    std::function<void(const char *channel, const Json &v)> teller() const {
      return [&w = all_.window_, id = id, token = Json(token_).text()](const char *channel, const Json &v) {
        w.send("win.js", Json{{"code", "window.__td&&__td(" + token + "," + Json{{"c", channel}, {"a", Json::List{v}}}.text() + ")"}, {"id", id}});
      };
    }
    void run(const std::string &code) { op("win.js", Json{{"code", code}}); }
    // code in a world of its own beside the page's (""); then: what it gives, null when it failed.
    void eval(const std::string &code, const std::string &world, std::function<void(const Json &)> then) {
      shut_ ? then(Json()) : all_.window_.call("win.eval", Json{{"id", id}, {"code", code}, {"world", world}}, std::move(then));
    }
    // One without a page (Want::draw): what it shows, and the pictures in it by name.
    void draw(const Json &list) { op("win.draw", Json{{"list", list}}); }
    void measure(const Json &n, const Json &list) { op("win.measure", Json{{"n", n}, {"list", list}}); } // said back as what the pointer does is
    void image(const std::string &name, const Json &data) { op("win.image", Json{{"name", name}, {"data", data}}); }
    void css(const std::string &key, const Json &css) { op("win.css", Json{{"key", key}, {"css", css}}); } // null: it goes
    void layer(int world, const std::string &name) { in(Json{{"l", Json::List{world, name}}}); } // page/bridge.js, `layers`
    void set(const char *k, Json v) { op("win.set", Json{{"k", k}, {"v", std::move(v)}}); }
    void place(const Box &b) {
      set("bounds", Json{{"x", b.x}, {"y", b.y}, {"width", b.w}, {"height", b.h}, {"move", b.x != at_.x || b.y != at_.y}, {"size", b.w != at_.w || b.h != at_.h}});
      at_ = b;
    }
    void show(bool focus) { op("win.show", Json{{"on", true}, {"focus", focus}}); }
    void hide() { op("win.show", Json{{"on", false}, {"focus", false}}); }
    void raise() { op("win.raise", Json{std::initializer_list<std::pair<std::string, Json>>{}}); }
    void blur() { op("win.blur", Json{std::initializer_list<std::pair<std::string, Json>>{}}); }
    void focus() { op("win.focus", Json{std::initializer_list<std::pair<std::string, Json>>{}}); }
    const Box &at() const { return at_; }
    const int id;

  private:
    friend class Pages;
    Page(Pages &all, int n, const Want &w, Heard h) : id(n), all_(all), heard_(std::make_shared<Heard>(std::move(h))), token_(randomHex(24)), at_(w.at) {}
    void op(const char *what, Json m) { if (!shut_) m.set("id", id), all_.window_.send(what, std::move(m)); }
    void in(const Json &m) { op("win.js", Json{{"code", "window.__td&&__td(" + Json(token_).text() + "," + m.text() + ")"}}); }
    Pages &all_;
    const std::shared_ptr<Heard> heard_;
    const std::string token_;
    Box at_;
    bool shut_ = false;
  };

  // engine: the app's folder, beside native/. number: ids no other window or note has.
  Pages(WindowPipe &window, std::filesystem::path app, std::function<int()> number) : window_(window), app_(std::move(app)), number_(std::move(number)) {}
  Pages(const Pages &) = delete;
  Pages &operator=(const Pages &) = delete;

  std::unique_ptr<Page> open(const Want &w, Heard h) {
#ifdef _WIN32
    const char *const os = "win32";
    const bool edges = false;
#elif defined __APPLE__
    const char *const os = "darwin";
    const bool edges = false;
#else
    const char *const os = "linux";
    const bool edges = !w.frame && !w.transparent && w.resizable;
#endif
    std::unique_ptr<Page> p(new Page(*this, number_(), w, std::move(h)));
    pages_[p->id] = p.get();
    std::string bridge = w.draw ? "" : read(app_ / ".." / "native" / "shell" / "page" / "bridge.js");
    bridge.erase(bridge.find_last_not_of(" \r\n\t") + 1);
    const Json env{{"platform", os}, {"arch", "x64"}, {"edges", edges}, {"log", true}, {"bar", w.bar}, {"stream", w.stream.empty() ? Json() : Json(Json::List{"td-stream://" + w.partition.substr(7) + "/", w.stream})}};
    window_.send("win.new", Json{{"id", p->id}, {"x", w.at.x}, {"y", w.at.y}, {"width", w.at.w}, {"height", w.at.h}, {"title", w.title}, {"frame", w.frame}, {"titleBarStyle", ""}, {"transparent", w.transparent},
      {"background", w.transparent ? "" : w.background}, {"top", w.top}, {"skipTaskbar", !w.taskbar}, {"focusable", w.focusable}, {"resizable", w.resizable}, {"minimizable", w.minimizable}, {"maximizable", w.maximizable}, {"contentSize", w.inside},
      {"min", w.min}, {"max", Json::List{0, 0}}, {"type", w.type}, {"shadow", w.shadow}, {"parent", 0}, {"modal", false}, {"icon", w.icon}, {"partition", w.partition}, {"root", w.root}, {"stream", w.stream}, {"within", w.within}, {"full", w.full}, {"autoplay", w.autoplay}, {"throttle", !w.autoplay}, {"token", p->token_},
      {"draw", w.draw}, {"script", w.draw ? std::string() : bridge + "(" + Json(p->token_).text() + "," + env.text() + ",[function(require,process,exports,module){" + (w.preload.empty() ? std::string() : read(w.preload)) + "\n}]);"}});
    if (w.top) p->set("top", Json{{"on", true}, {"level", w.level}});
    if (!w.draw) window_.send("win.load", Json{{"id", p->id}, {"url", pageUrl(w.page, w.query)}});
    return p;
  }

  bool tell(int id, const char *channel, const Json &v) { // false: there's no such one
    const auto x = pages_.find(id);
    return x != pages_.end() && (x->second->tell(channel, v), true);
  }

  // What the shell says happened: true, it was in one of these.
  bool event(const Json &m) {
    const auto x = pages_.find(m["id"].i());
    const std::string &e = m["e"].s();
    if (x == pages_.end() || e == "note") return false;
    Page &p = *x->second;
    const int id = p.id;
    const auto h = p.heard_; // it may be closed by what it says
    if (e == "page") {
      Json a;
      if (!Json::parse(m["m"].s(), a)) return true;
      const std::string &kind = a.at(0).s();
      if (kind == "send") h->said(a.at(1).s(), a.at(2));
      else if (kind == "close") h->closing && !h->closing() ? void() : closed(id);
      else if (kind == "invoke") {
        const Json r = a.at(3);
        const auto back = [this, id, r](const Json &v) { if (const auto p = pages_.find(id); p != pages_.end()) p->second->in(Json{{"r", r}, {"v", v}}); };
        h->asked ? h->asked(a.at(1).s(), a.at(2), back) : back(Json());
      } else if (h->happened) h->happened(kind, a); // log, min, zoom
      return true;
    }
    if (e == "close" && h->closing && !h->closing()) return true;
    if (e == "close" || e == "crashed") return closed(id), true;
    if (e == "state") {
      const Json &b = m["bounds"];
      if (b.kind() == Json::Object && !m["min"].yes()) p.at_ = {b["x"].i(), b["y"].i(), b["width"].i(), b["height"].i()};
    }
    if (h->happened) h->happened(e, m);
    return true;
  }

private:
  static std::string read(const std::filesystem::path &p) {
    std::ifstream f(p, std::ios::binary);
    if (!f) throw std::runtime_error("missing: " + p.u8string());
    return {std::istreambuf_iterator<char>(f), {}};
  }
  void closed(int id) {
    const auto x = pages_.find(id);
    if (x == pages_.end()) return;
    const auto h = x->second->heard_;
    x->second->shut_ = true;
    pages_.erase(x), window_.send("win.gone", Json{{"id", id}});
    if (h->happened) h->happened("closed", Json());
  }
  WindowPipe &window_;
  const std::filesystem::path app_;
  const std::function<int()> number_;
  std::map<int, Page *> pages_;
};

} // namespace td
