// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Mac's desktops and displays over the app (appmacspaces.cpp), with a made-up helper: what a viewer is told, moving a desktop,
// small pictures, a display picked there, and who may ask.
#include "../appmacspaces.h"
#include "../js.h"
#include <cstdio>
#include <deque>

using namespace td;
static int bad = 0;
static void same(const char *what, const std::string &got, const std::string &want) {
  if (got != want) bad++, std::printf("FAIL %s\n  got  %s\n  want %s\n", what, got.c_str(), want.c_str());
}
static Json J(const char *s) {
  Json v;
  if (!Json::parse(s, v)) bad++, std::printf("not JSON: %s\n", s);
  return v;
}
struct Time final : Clock {
  int64_t t = 1000;
  int n = 0;
  std::map<int, std::pair<int64_t, std::function<void()>>> all;
  int64_t now() override { return t; }
  int after(int ms, std::function<void()> fn) override { return all[++n] = {t + ms, std::move(fn)}, n; }
  void cancel(int id) override { all.erase(id); }
  void run(int ms) {
    for (const int64_t end = t + ms;;) {
      auto at = all.end();
      for (auto i = all.begin(); i != all.end(); ++i) if (i->second.first <= end && (at == all.end() || i->second.first < at->second.first)) at = i;
      if (at == all.end()) return void(t = end);
      t = std::max(t, at->second.first);
      const auto fn = std::move(at->second.second);
      all.erase(at), fn();
    }
  }
};

struct World {
  Time time;
  bool several;
  std::shared_ptr<int> con = std::make_shared<int>(1);
  int ws = 0, ws2 = 0; // sockets: only their addresses count
  bool there = true, held = false, remote = true, home = true;
  Json look = J(R"({"ax":true,"composed":true,"spans":false,"inputHeld":false,"holdWhy":"","overview":"hidden","displays":[{"uuid":"A","cgId":1,"current":"101","spaces":["101","102","103"]},{"uuid":"B","cgId":2,"current":"201","spaces":["201"]}]})");
  Json screen = J(R"({"viewer":true,"waiting":false,"sharing":true,"mode":"mirror","want":"1","activeId":"1","session":4})");
  Json locked = false;
  std::string did, said;
  std::unique_ptr<mac::Spaces> s;
  explicit World(bool several) : several(several) {
    mac::Spaces::Hooks h;
    h.request = [this](const char *c, Json a, int, spaces::Done fn) {
      const std::string cmd = c;
      if (cmd != "spacesLook") did += cmd + " " + a.text() + ";";
      if (cmd == "spacesLook") fn("", look);
      else if (cmd == "spacesSwitch") fn("", Json{{"phase", "armed"}, {"token", a["token"]}});
      else if (cmd == "spacesCommit") look.ref("displays"), fn("", Json{{"ok", true}});
      else if (cmd == "displayShot") fn("", Json{{"displayId", a["displayId"]}, {"mime", "image/jpeg"}, {"jpeg", "/9j/2Q=="}, {"data", "/9j/2Q=="}, {"w", 320}, {"h", 200}, {"width", 320}, {"height", 200}});
      else fn("", Json());
    };
    h.ids = [this] { return there ? std::vector<std::string>{"pad"} : std::vector<std::string>{}; };
    h.line = [this](const std::string &id) -> std::optional<mac::Spaces::Line> {
      if (!there || id != "pad") return {};
      mac::Spaces::Line l;
      l.ctx = {con, &ws, nullptr, true, false, true}, l.hostUp = true;
      return l;
    };
    h.screen = [this](const std::string &) { return screen; };
    h.displays = [] { return J(R"([{"id":1,"label":"Built-in","primary":true,"virtual":false,"w":2560,"h":1600},{"id":2,"label":"Desk","primary":false,"virtual":false,"w":1920,"h":1080},{"id":9,"label":"TwinDesk","primary":false,"virtual":true,"w":1600,"h":900}])"); };
    h.held = [this] { return held; }, h.remote = [this] { return remote; }, h.input = [] { return true; }, h.home = [this] { return home; };
    h.sharing = [this] { return screen["sharing"].yes(); };
    h.send = [this](const std::string &id, const Json &m) { said += id + " " + m["t"].s() + (m.has("ok") ? m["ok"].yes() ? " ok" : " no " + m["why"].s() : "") + ";"; };
    h.locked = [this] { return locked; };
    h.change = [] {};
    h.again = [this](const std::string &id) { did += "again " + id + ";"; };
    h.mirror = [this](const Json &d, bool start) { did += "mirror " + d.text() + (start ? " start;" : ";"); };
    s = std::make_unique<mac::Spaces>(time, std::move(h), several);
  }
  Json state() {
    Json m{{"t", "screen.state"}};
    return s->state("pad", m), m;
  }
  std::string ask(const char *m, const void *on) {
    did.clear(), said.clear();
    const bool ours = s->message("pad", J(m), on);
    time.run(300);
    return (ours ? "" : "not ours ") + did + said;
  }
};

int main() {
  for (const bool several : {false, true}) {
    World w(several);
    w.state();
    const Json m = w.state();
    same("it may move a desktop", m["spaces"].text() + m["input"].text(), "truetrue");
    same("the displays to pick from", js::str(double(m["displays"].list().size())) + " " + m["displayId"].s(), several ? "0 " : "2 1");
    same("the desktops", m["desktops"]["displays"].at(0)["spaces"].text(), R"(["101","102","103"])");
    same("with several only its own display", js::str(double(m["desktops"]["displays"].list().size())), several ? "1" : "2");
    same("the next desktop", w.ask(R"({"t":"screen.space","dir":"next"})", &w.ws), R"(spacesSwitch {"displayId":1,"spaceId":"102","index":1,"count":3,"token":"1"};spacesCommit {"token":"1"};pad screen.space.result ok;)");
    same("from a connection that isn't its", w.ask(R"({"t":"screen.space","dir":"next"})", &w.ws2), "");
    w.home = false;
    same("while our pointer is away", w.ask(R"({"t":"screen.space","dir":"next"})", &w.ws), "pad screen.space.result no input;");
    w.home = true;
    same("a fresh list", w.ask(R"({"t":"screen.desktops","epoch":3})", &w.ws), "pad screen.desktops ok;");
    const std::string shots = w.ask(R"({"t":"screen.preview.want","on":true,"epoch":5})", &w.ws);
    same("small pictures", shots.substr(0, 30), R"(displayShot {"displayId":1};pa)");
    w.time.run(20000), w.did.clear();
    w.ask(R"({"t":"screen.preview.want","on":false,"epoch":5})", &w.ws), w.did.clear();
    w.time.run(30000);
    same("none once the sheet is closed", w.did, "");
    w.locked = true;
    same("none behind the lock", w.ask(R"({"t":"screen.preview.want","on":true,"epoch":6})", &w.ws).find("displayShot {") == std::string::npos ? "none" : "some", "none");
    w.locked = false;
    same("a display picked there", w.ask(R"({"t":"screen.ctl","displayId":"2"})", &w.ws), several ? "" : "mirror 2;");
    same("the virtual one isn't a choice", w.ask(R"({"t":"screen.ctl","displayId":"9"})", &w.ws), several ? "" : "again pad;");
    w.held = true;
    same("not while apps are on the virtual one", w.ask(R"({"t":"screen.ctl","displayId":"2"})", &w.ws), several ? "" : "again pad;");
    w.held = false;
    same("Mirror and Stop go on as before", w.ask(R"({"t":"screen.ctl","mode":"mirror"})", &w.ws) + "|" + w.ask(R"({"t":"screen.ctl","share":false,"displayId":"2"})", &w.ws), "not ours |not ours ");
    w.there = false;
    same("once it's gone", w.ask(R"({"t":"screen.space","dir":"next"})", &w.ws), "");
    w.s->gone("pad");
  }
  const auto locked = [](const char *l) { return mac::lockedConsole(J(l), 501).text(); };
  same("the lock", locked(R"([{"kCGSSessionOnConsoleKey":true,"kCGSSessionUserIDKey":501,"kCGSessionLoginDoneKey":true}])") + locked(R"([{"kCGSSessionOnConsoleKey":true,"kCGSSessionUserIDKey":501,"kCGSessionLoginDoneKey":true,"CGSSessionScreenIsLocked":true}])")
    + locked(R"([{"kCGSSessionOnConsoleKey":true,"kCGSSessionUserIDKey":502,"kCGSessionLoginDoneKey":true}])") + locked("[]"), "falsetruenullnull");
  puts(bad ? "The Mac's desktops: not as they should be" : "The Mac's desktops: all as it should be");
  return bad ? 1 : 0;
}
