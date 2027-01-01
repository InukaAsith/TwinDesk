// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../appmacfiles.h"
#include <algorithm>
#include <iostream>
using namespace td;

namespace {
struct Now final : Clock {
  Json &said;
  int64_t at = 0;
  explicit Now(Json &s) : said(s) {}
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override {
    if (ms == 500) said.push(Json::List{"after", ms}), fn();
    return 1;
  }
  void cancel(int) override {}
};
Json list(const std::vector<std::string> &l) {
  Json o = Json::List{};
  for (const auto &x : l) o.push(x);
  return o;
}
std::vector<std::string> strings(const Json &l) {
  std::vector<std::string> o;
  for (const Json &x : l.list()) o.push_back(x.s());
  return o;
}
} // namespace

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json c, said = Json::List{}, app;
    if (!Json::parse(line, c)) return 1;
    Json s;
    Now clock(said);
    const auto there = [&](const std::vector<std::string> &l, auto done) {
      std::vector<std::string> o;
      const auto gone = strings(c["gone"]);
      for (const auto &p : l) {
        const auto x = p.size() > 1 && p.back() == '/' ? p.substr(0, p.size() - 1) : p;
        if (std::find(gone.begin(), gone.end(), x) == gone.end()) o.push_back(p);
      }
      done(o);
    };
    mac::FrontApp::Hooks m;
    m.ask = [&](auto done) {
      said.push(Json::List{"fileSource"});
      done(s["front"].kind() == Json::String, s);
    };
    m.script = [&](const char *script, auto done) {
      said.push(Json::List{"script", script});
      done(s[std::string(script).find("selection") != std::string::npos ? "selection" : "folder"].s());
    };
    m.there = there;
    m.put = [&](const auto &l, auto done) {
      if (c["board"].yes()) said.push(Json::List{"put", list(l)});
      done(c["board"].yes());
    };
    m.after = [&](int ms, auto done) { clock.after(ms, done); };
    m.press = [&](const std::string &code, bool down) { said.push(Json::List{"press", code, down}); };

    const Json files{{"shortcuts", false}};
    FileClip::Hooks h;
    h.settings = [&]() -> const Json & { return files; };
    h.peers = [] { return std::vector<std::string>{"A"}; };
    h.send = [&](const std::string &, const Json &x) { return said.push(Json::List{"send", x}), true; };
    h.name = [] { return "PC"; };
    h.front = [&](auto done) { mac::FrontApp::front(m, done); };
    h.source = [&](auto done) { mac::FrontApp::source(m, done); };
    h.press = m.press, h.putFiles = m.put, h.there = there;
    h.plan = [](const auto &l, auto done) {
      FileClip::Plan p{Json::List{}, Json::List{}, Json::List{}};
      for (const auto &x : l) {
        const auto name = x.substr(x.rfind('/') + 1);
        p.items.push(Json{{"name", name}, {"dir", false}, {"size", 5}}), p.list.push(Json{{"rel", name}, {"size", 5}});
        p.files++, p.bytes += 5;
      }
      done(p);
    };
    h.pasteDir = [](auto done) { done("/paste/new"); };
    h.copyInto = [&](const auto &l, const std::string &dir, auto done) {
      for (const auto &p : l) said.push(Json::List{"copy", p, dir});
      done();
    };
    h.desktop = [] { return "/home/me/Desktop"; };
    h.expect = [&](const std::string &, const FileClip::Batch &b) { said.push(Json::List{"expect", b.id, b.dir, b.into}); };
    h.sending = [](const std::string &, const std::string &) { return false; };
    h.uuid = [] { return "u1"; };
    h.popup = [&](const char *kind, const Json &x) { said.push(Json::List{"popup", kind, x}); };
    FileClip clip(clock, FileClip::Mac, false, h);
    for (const Json &step : c["steps"].list()) {
      s = step, clock.at++;
      const auto &op = s["op"].s();
      if (op == "copy") clip.copy();
      else if (op == "paste") clip.paste();
      else if (op == "local") clip.offerLocal({"/w/a b.txt", "/w/é.png"}), clip.paste();
      else if (op == "offer") clip.message("", Json{{"t", "fclip.offer"}, {"id", "x1"}, {"items", Json::List{Json{{"name", "f"}, {"size", 5}}}}, {"files", 1}, {"bytes", 5}});
      else if (op == "landed") clip.landed({"x1", true, 1, 1, strings(s["placed"])});
      else if (op == "flick") mac::FrontApp::flicked(m, [&](const Receive::Front &f) { app = f.app, said.push(Json::List{"front", f.folder, f.app ? f.app : Json("")}); });
      else if (app) mac::FrontApp::into(m, strings(s["placed"]), app);
    }
    std::cout << said.text() << '\n';
  }
}
