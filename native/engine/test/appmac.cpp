// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's settings as the app's parts read them, and back into the Mac's file (appmac.h).
#include "../appmac.h"
#include <iostream>
#define CHECK(x) do { if (!(x)) return std::cerr << "appmac, line " << __LINE__ << ": " #x "\n", 1; } while (0)

int main() {
  using namespace td;
  Json f;
  CHECK(Json::parse(R"({"rev":9,"macId":"M-1","bitrateMbps":50,"sharing":{"codec":"h265","audio":true},"receive":{"framegen":true},"apps":{"offer":true},"files":{"folder":"/Users/a/In","reveal":false},"odd":{"x":[1,2]}})", f));
  mac::Settings s;
  Json a = s.open(f);
  CHECK(a["pcScreen"]["mbps"].is(50) && a["pcScreen"]["codec"].is("h265") && a["pcScreen"]["sound"].yes() && a["monitor"]["framegen"].yes());
  CHECK(a["pcApps"]["allow"].yes() && a["files"]["receivedFolder"].is("/Users/a/In") && !a["macApps"]["on"].yes());
  const std::string before = s.file().text();
  CHECK(s.save(a).text() == before); // nothing changed, nothing is written differently
  CHECK(mac::Settings::apply(a, "pcScreen", Json{{"mbps", 20}}) && mac::Settings::apply(a, "macApps", Json{{"on", true}}) && mac::Settings::apply(a, "kvm", Json{{"mouse", true}}));
  const Json g = s.save(a);
  CHECK(g["bitrateMbps"].is(20) && g["papps"]["on"].yes() && g["kvm"]["mouse"].yes() && g["macId"].is("M-1") && !g["files"]["reveal"].yes() && g["odd"]["x"].at(1).is(2));
  CHECK(!g.has("pcScreen") && !g.has("macApps") && g["rev"].is(9));
  mac::Settings again;
  const Json b = again.open(g);
  CHECK(b["pcScreen"].text() == a["pcScreen"].text() && b["kvm"].text() == a["kvm"].text());
  // What's off stays off, and what only the Mac has is there, after a start too.
  Json h;
  CHECK(Json::parse(R"({"streamInput":false,"sharing":{"remote":false},"smb":{"connectPc":true,"secret":"s"},"terminal":{"allowPc":true},"kvm":{"scrollSpeed":2.5,"speed":3.75},"unlocker":{"on":true,"keys":{}}})", h));
  mac::Settings only;
  Json c = only.open(h);
  CHECK(c["pcScreen"]["input"].is(false) && c["pcScreen"]["remote"].is(false));
  CHECK(c["smb"]["connectPc"].yes() && c["smb"]["secret"].is("s") && c["terminal"]["allowPc"].yes() && c["kvm"]["scrollSpeed"].num() == 2.5 && c["kvm"]["speed"].num() == 3.75 && c["unlocker"]["on"].yes());
  CHECK(!c.has("sharing") && !c["files"].has("dragEdge"));
  CHECK(mac::Settings::apply(c, "kvm", Json{{"scrollSpeed", 9}}) && !mac::Settings::apply(c, "kvm", Json{{"scrollSpeed", 9}}) && only.save(c)["kvm"]["scrollSpeed"].is(4) && only.file()["smb"]["secret"].is("s"));
  // No file yet.
  mac::Settings none;
  CHECK(none.open(Json())["pcScreen"]["mbps"].is(30) && none.file()["sharing"]["pace"].is("fast"));
  CHECK(mac::dockSwipes("26.3.0", false) && mac::dockSwipes("", false) && !mac::dockSwipes("27.0.0", false) && !mac::dockSwipes("25.0.0", true));
  const std::string id = mac::newId();
  CHECK(id.size() == 36 && id[8] == '-' && id[14] == '4' && id[23] == '-' && id != mac::newId());
  std::cout << "appmac: the settings go into the app's names and back\n";
}
