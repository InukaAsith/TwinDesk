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
  for (const auto &c : *l) {
    o += c.name + " " + c.arg.text();
    for (size_t k = 1; k < c.args.list().size(); k++) o += " " + c.args.at(k).text();
    o += ";";
  }
  return o;
}

int main(int argc, char **argv) {
  if (argc > 1 && std::string(argv[1]) == "engines") { // a session a line in, state.engines out (appmacengines.js)
    for (std::string line; std::getline(std::cin, line);) {
      const Json m = J(line.c_str());
      mac::Session x{m["ble"].yes(), m["address"].s(), std::nullopt, m["tcp"].yes()};
      if (m.has("lane")) x.lane = m["lane"].i();
      printf("%s\n", mac::engines(x, m["net"], m["lan"].s(), m["files"], m["engine"].s(), m["screen"]).text().c_str());
    }
    return 0;
  }
  if (argc > 1 && std::string(argv[1]) == "state") { // the app's own state in, the page's out (appmacstate.js)
    std::string l;
    std::getline(std::cin, l);
    const Json q = J(l.c_str());
    std::cout << mac::pageState(q["state"], q["file"], Json(), q["displays"], "", "").text() << "\n";
    return 0;
  }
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

  // A picked display is the one shown, also with the virtual one there.
  Json chosen = file, both = file["sharing"];
  both.set("displayId", 1), chosen.set("sharing", both);
  const Json c = mac::pageState(s, chosen, Json(), displays, "7", "");
  same("a picked display", c["sharing"]["targetId"].text() + c["displayMode"].text() + calls("setSharing", "true", c, chosen), "1\"custom\"setPcScreenMode \"mirror\";");
  {
    std::string asked;
    mac::VirtualDisplay::Hooks h;
    h.request = [&](const char *cmd, Json a, auto) { asked += std::string(cmd) + a["width"].text() + "x" + a["height"].text() + a["hiDPI"].text() + ";"; };
    h.wanted = [&] { return file["virtual"]; };
    mac::VirtualDisplay v(std::move(h));
    const auto full = [&](const char *j) { return v.full(mac::VirtualDisplay::exactOf(J(j))) ? v.size() + ";" : "the same;"; };
    asked += full(R"({"width":3440,"height":1441,"scale":1.32})");
    asked += full(R"({"width":3440,"height":1440,"scale":1})"), v.set(true, [](auto) {});
    asked += full(R"({"width":3840,"height":2160,"scale":2})"), v.set(true, [](auto) {});
    asked += full(R"({"width":99,"height":2160})");
    same("a full-screen viewer's size", asked, "3440x1440;the same;createDisplay3440x1440false;1920x1080;createDisplay1920x1080true;1920x1080;");
  }
  same("setSharing", calls("setSharing", "true", p, file), "setPcScreenMode \"extend\";");
  same("setSharing off", calls("setSharing", "false", p, file), "setPcScreenMode \"off\";");
  same("mirror", calls("setDisplayMode", "\"mirror\"", p, file), R"(mac:file {"part":"virtual","values":{"enabled":false}};mac:file {"part":"sharing","values":{"displayId":1}};setPcScreen {"monitor":"1"};setPcScreenMode "mirror";)");
  same("selectDisplay", calls("selectDisplay", "1", p, file), R"(mac:file {"part":"sharing","values":{"displayId":1}};setPcScreen {"monitor":"1"};setPcScreenMode "mirror";)");
  same("setVirtual", calls("setVirtual", R"({"width":99999,"hiDPI":true})", p, file), R"(mac:file {"part":"virtual","values":{"hiDPI":true,"width":3840}};mac:virtual null;)");
  same("pairWith", calls("pairWith", "\"pc\"", s, file), "mac:connect \"pc\";");
  same("forget", calls("forget", "\"pc\"", s, file) + calls("forget", "\"h\"", s, file), "forgetGuest \"pc\";mac:forgetHost \"h\";");
  same("openSettings", calls("openSettings", "\"rm -rf\"", s, file), "");
  same("setFiles", calls("setFiles", R"({"dragEdge":true,"reveal":false})", s, file), R"(mac:file {"part":"files","values":{"reveal":false}};setFiles {"edgeDrag":true};)");
  same("phoneCamera", calls("phoneCamera", R"({"open":true,"opts":{"show":true}})", s, file), R"(phoneCamera true {"show":true};)");
  same("setConsent", calls("setConsent", R"({"id":"b","feature":"audio","dir":"out","on":false})", s, file), R"(setConsent "b" "audio" "out" false;)");
  same("setCell", calls("setCell", R"({"from":"a","to":"b","feature":"notifs","on":true})", s, file), R"(setCell "a" "b" "notifs" true;)");
  same("unlocker", calls("unlocker", R"({"op":"unlockAll","arg":["b"]})", s, file) + calls("unlocker", "null", s, file), R"(unlocker "unlockAll" ["b"];)");
  same("allowFullDisk", calls("allowFullDisk", "null", s, file), R"(mac:url "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";mac:bundle null;)");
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
    const size_t before = said.size();
    std::string told;
    v.hold("apps", true, [&] { told += "a"; }), run();
    v.hold("apps-open", true, [&] { told += "b"; }), run();
    same("held without Extend, made once", told + std::to_string(said.size() - before) + (v.id().empty() ? "none" : ""), "ab1");
    ph.virtualOn(true, got), run(), ph.virtualOn(false, got), run();
    same("Extend goes off, what's held stays", v.id().empty() ? "gone" : "there", "there");
    v.hold("apps", false, [&] { told += "c"; }), run();
    same("one still holds it", told + (v.id().empty() ? "gone" : "there"), "abcthere");
    v.hold("apps-open", false, [&] { told += "d"; }), run();
    same("let go", told + said.back() + (v.id().empty() ? "gone" : "there"), "abcddestroyDisplaygone");
    v.web(1179, 2556, got), run();
    same("a web device's own shape", said.back(), "createDisplay 590x1278true"), same("held for it", v.held("web") ? "yes" : "no", "yes");
    v.web(0, 0, got), run();
    same("it didn't say its size", said.back(), "createDisplay " + file["virtual"]["width"].text() + "x" + file["virtual"]["height"].text() + file["virtual"]["hiDPI"].text());
    v.hold("web", false, [] {}), run();
    same("the device went", said.back(), "destroyDisplay");
    none = 3;
    ph.virtualOn(true, got);
  }
  run(); // it's gone before the answer

  { // the added displays
    Json all = mac::addVirtual(mac::addVirtual(Json(), J(R"({"width":100,"height":900})")), Json());
    same("added", all.text(), R"([{"slot":1,"name":"TwinDesk 2","width":640,"height":900,"hiDPI":false},{"slot":2,"name":"TwinDesk 3","width":1920,"height":1080,"hiDPI":false}])");
    std::string log, moved, l;
    std::deque<std::function<void()>> todo;
    bool on = false;
    int id = 20;
    mac::ExtraDisplays::Hooks e;
    e.request = [&](const char *c, Json a, std::function<void(const std::string &, const Json &)> fn) {
      log += std::string(c).substr(0, 1) + a["slot"].text() + " ";
      todo.push_back([&, fn, a] { a["width"].is(666) ? fn("no", Json()) : fn("", Json{{"displayId", ++id}}); });
    };
    e.wanted = [&] { return std::pair(on, all); };
    e.hz = [] { return 60; };
    e.change = [] {};
    e.moved = [&](const std::string &a, const std::string &b) { moved += a + ">" + b; };
    e.log = [](const std::string &) {};
    mac::ExtraDisplays x(e);
    const auto go = [&] { x.apply(); while (!todo.empty()) { auto f = std::move(todo.front()); todo.pop_front(); f(); } return std::exchange(log, ""); };
    same("not shared", go(), "");
    on = true;
    l = go();
    same("shared", l + x.id(1) + x.id(2) + std::to_string(x.slot("22")), "c1 c2 21222");
    same("as it is", go(), "");
    all = mac::resizeVirtual(all, J(R"({"slot":2,"width":800,"height":600})"));
    l = go();
    same("resized", l + moved + x.view().at(1)["displayId"].text(), "d2 c2 22>2424");
    all = mac::resizeVirtual(all, J(R"({"slot":1,"width":666})"));
    l = go(), l += go();
    same("can't: once", l + x.view().at(0)["displayId"].text(), "d1 c1 null");
    x.gone(2);
    same("taken away: made again", go(), "c2 ");
    on = false;
    l = go();
    same("no more", l + x.id(2), "d2 ");
  }
  const Json much = mac::pageState(J(R"({"audio":{"sending":true,"receiving":false,"macAccepts":true},"wake":{"on":true,"waking":"b"},"stream":{"state":"on","width":8,"stats":{"fps":3},"watching":true},"pcScreen":{"mode":"mirror","targets":[{"id":"a","mode":"off","monitor":"7"}]}})"), file, Json(), J("[]"), "", "", J("[]"));
  same("what it says in the Mac's words", much["audio"]["sending"]["status"].s() + much["audio"]["receiving"].text() + much["wake"]["womp"].text() + much["wake"]["last"]["id"].s() + much["receive"]["status"].s() + much["receive"]["stats"]["width"].text()
    + much["receive"]["open"].text() + much["apps"]["launched"].text() + much["stream"]["targets"].at(0)["mode"].s() + much["sharing"]["virtualsMax"].text(), "livenulltrueblive8true[]none10");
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
