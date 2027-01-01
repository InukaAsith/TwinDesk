// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's page over the app (appmacpage.cpp): its state, its actions, the virtual display and a viewer's input.
#include "../appmacpage.h"
#include <cstdio>
#include <deque>
#include <iostream>

using namespace td;
static int bad = 0;
static void same(const char *what, const std::string &got, const std::string &want) {
  if (got == want) return;
  bad++, std::printf("FAIL %s\n  got  %s\n  want %s\n", what, got.c_str(), want.c_str());
}
static Json J(const char *s) {
  Json v;
  if (!Json::parse(s, v)) bad++, std::printf("not JSON: %s\n", s);
  return v;
}
static std::string calls(const char *name, const char *arg, const Json &s, const Json &file) {
  const auto l = mac::asked(name, J(arg), s, file);
  if (!l) return "-";
  std::string o;
  for (const auto &c : *l) o += c.name + " " + c.arg.text() + (c.args.list().size() > 1 ? " " + c.args.at(1).text() : "") + ";";
  return o;
}

int main(int argc, char **) {
  if (argc > 1) { // connect-plan.js' questions, a line each (appmacplan.js)
    for (std::string l; std::getline(std::cin, l);) {
      const Json q = J(l.c_str());
      std::cout << mac::plan(q["dev"], q["address"].s(), q["pairedIds"], q["hosts"]).text() << "\n";
    }
    return bad != 0;
  }
  const Json file = J(R"({"bitrateMbps":20,"streamMaxHeight":1080,"streamInput":true,"sharing":{"on":false,"audio":true,"pace":"fast","fps":0,"displayId":null},"virtual":{"enabled":true,"width":1920,"height":1080,"hiDPI":false,"hz":60},"smb":{"secret":"x","connectPc":false}})");
  const Json displays = J(R"([{"id":"1","label":"","x":0,"y":0,"w":1440,"h":900,"scale":2,"hz":60,"internal":true,"primary":true},{"id":"7","label":"TwinDesk","x":1440,"y":0,"w":1920,"h":1080,"scale":1,"hz":60,"internal":false,"primary":false}])");
  Json s = J(R"({"device":{"id":"me","name":"Mac"},"host":{"on":true,"error":""},"session":{"id":"pc","name":"PC","os":"windows","role":"guest"},"link":{"state":"connected","rtt":3,"message":"","busy":"","address":"10.0.0.2","transport":"ip"},"kvmState":{"mode":"home","helper":""},"pairing":{"phase":"request","macName":"PC","os":"windows","code":"123456"},"guests":[{"id":"pc","name":"PC"}],"guest":{"status":{"state":"idle"},"pairing":null,"hosts":[{"id":"h","name":"Other","os":"mac","address":"10.0.0.3"}]},"pcScreen":{"mode":"extend","status":"live","name":"TwinDesk","width":1920,"height":1080,"stats":null,"error":""},"files":{"smb":{"mounted":null}}})");
  const Json p = mac::pageState(s, file, J(R"({"screen":"granted"})"), displays, "7", "");
  same("client", p["client"].text(), J(R"({"id":"pc","name":"PC","os":"windows","role":"guest","address":"10.0.0.2","rttMs":3,"transport":"ip"})").text());
  same("pairing", p["pairing"]["code"].text() + p["guest"]["pairing"].text(), "\"123456\"null");
  same("paired", p["paired"].text(), s["guests"].text());
  same("hosts", p["guest"]["hosts"].at(0)["id"].text(), "\"h\"");
  same("target", p["sharing"]["targetId"].text() + p["sharing"]["on"].text() + p["displayMode"].text(), "7true\"extend\"");
  same("names", p["sharing"]["displays"].at(0)["label"].text() + p["sharing"]["displays"].at(1)["label"].text() + p["sharing"]["displays"].at(0)["pixelWidth"].text(), "\"Built-in display\"\"TwinDesk (virtual)\"2880");
  same("permissions", p["permissions"].text(), R"({"screen":"granted","accessibility":false,"inputMonitoring":null})");
  same("no secret", p["smb"]["secret"].text(), "null");
  same("nothing there", mac::pageState(Json(), Json(), Json(), Json(), "", "")["sharing"]["targetId"].text(), "null"); // and it doesn't fall

  same("setSharing", calls("setSharing", "true", p, file), "setPcScreenMode \"extend\";");
  same("setSharing off", calls("setSharing", "false", p, file), "setPcScreenMode \"off\";");
  same("mirror", calls("setDisplayMode", "\"mirror\"", p, file), R"(mac:file {"part":"virtual","values":{"enabled":false}};mac:file {"part":"sharing","values":{"displayId":1}};setPcScreen {"monitor":"1"};setPcScreenMode "mirror";)");
  same("selectDisplay", calls("selectDisplay", "1", p, file), R"(mac:file {"part":"sharing","values":{"displayId":1}};setPcScreen {"monitor":"1"};)");
  same("setVirtual", calls("setVirtual", R"({"width":99999,"hiDPI":true})", p, file), R"(mac:file {"part":"virtual","values":{"hiDPI":true,"width":3840}};mac:virtual null;)");
  same("pairWith", calls("pairWith", "\"pc\"", s, file), "mac:connect \"pc\";");
  same("forget", calls("forget", "\"pc\"", s, file) + calls("forget", "\"h\"", s, file), "forgetGuest \"pc\";mac:forgetHost \"h\";");
  same("openSettings", calls("openSettings", "\"rm -rf\"", s, file), "");
  same("setFiles", calls("setFiles", R"({"dragEdge":true,"reveal":false})", s, file), R"(mac:file {"part":"files","values":{"reveal":false}};setFiles {"edgeDrag":true};)");
  same("phoneCamera", calls("phoneCamera", R"({"open":true,"opts":{"show":true}})", s, file), R"(phoneCamera true {"show":true};)");
  same("its own", calls("setKvm", "{}", s, file), "-");

  // The virtual display: made, seen, resized, macOS takes it away, off.
  std::vector<std::string> said;
  std::vector<ScreenDisplay> list(1);
  list[0].id = "1", list[0].w = 1440, list[0].h = 900, list[0].primary = true;
  std::deque<std::function<void()>> later;
  int next = 7, looks = 0;
  bool fails = false;
  mac::VirtualDisplay::Hooks h;
  h.request = [&](const char *c, Json a, std::function<void(const std::string &, const Json &)> fn) {
    said.push_back(std::string(c) + (a.has("width") ? " " + a["width"].text() + "x" + a["height"].text() + a["hiDPI"].text() : ""));
    later.push_back([&, fn, create = std::string(c) == "createDisplay"] { fails ? fn("no", Json()) : fn("", create ? Json{{"displayId", next}} : Json()); });
  };
  h.look = [&](std::function<void()> then) {
    if (++looks == 2) { ScreenDisplay d; d.id = std::to_string(next), d.x = 1440, d.w = 1920, d.h = 1080; list.push_back(d); }
    then();
  };
  h.list = [&]() -> const std::vector<ScreenDisplay> & { return list; };
  h.wanted = [&] { return file["virtual"]; };
  h.later = [&](int, std::function<void()> fn) { later.push_back(std::move(fn)); };
  h.change = [] {};
  h.log = [](const std::string &) {};
  const auto run = [&] { while (!later.empty()) { auto f = std::move(later.front()); later.pop_front(); f(); } };
  {
    mac::VirtualDisplay v(h);
    PcScreen::Hooks ph;
    v.join(ph);
    int found = 0, none = 0;
    const auto got = [&](std::optional<PcScreen::Monitor> m) { m ? found++ : none++; };
    ph.virtualOn(true, got), run();
    same("made", said.back() + v.id() + std::to_string(found), "createDisplay 1920x1080false71");
    ph.virtualSize({}, 1920, 1080, [&] { found++; }), run();
    same("its size already", std::to_string(said.size()) + std::to_string(found), "12");
    ph.virtualSize({}, 1200, 800, [&] { found++; }), run();
    same("a phone's", said.back() + std::to_string(found), "createDisplay 1200x800true3");
    v.gone();
    same("gone", v.id(), "");
    ph.virtualOn(true, got), ph.virtualOn(false, got), run();
    same("off while it's made", v.id() + std::to_string(none), "2");
    fails = true;
    ph.virtualOn(true, got), run();
    same("can't", v.error() + std::to_string(none), "no3");
    fails = false;
    ph.virtualOn(true, got);
  }
  run(); // it's gone before the answer

  std::string sent;
  mac::ViewerInput in([&](const std::string &c, const Json &a) { sent += c + (a["ev"] ? a["ev"].text() + a["bounds"]["x"].text() : "") + ";"; });
  const ScreenRect r{10, 0, 100, 50};
  in.handle(J(R"({"t":"in.mm","x":0.5,"y":"no"})"), r, "a", false), in.release();
  same("a move", sent, R"(input{"t":"in.mm","x":0.5,"y":0}10;)");
  sent.clear(), in.handle(J(R"({"t":"in.kd","code":"ControlLeft"})"), r, "a", true), in.handle(J(R"({"t":"in.wh","dx":1,"dy":2})"), r, "b", true);
  same("keys, and the next one's hand", sent, R"(input{"t":"in.kd","code":"MetaLeft"}10;releaseAll;input{"t":"in.wh","dx":1,"dy":2}10;)");
  sent.clear(), in.handle(J(R"({"t":"in.md","x":0,"y":0,"b":9,"wid":3})"), r, "b", true), in.handle(J(R"({"t":"in.kd","code":5})"), r, "b", true);
  same("not for it", sent, "");
  std::printf(bad ? "%d wrong\n" : "The Mac's page: all as it should be\n", bad);
  return bad != 0;
}
