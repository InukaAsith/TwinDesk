// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fullkvmhelper.h"
#include "js.h"
#include <set>

namespace td {
namespace {

// The helpers' mouse-and-keyboard events: ours are dropped while the service has them.
const std::set<std::string> kKvmEvents{"edge", "return", "ev", "hotkey", "captureEnded", "released", "local", "shake", "lane", "laneEv", "hooksReinstalled", "secureDesktop", "letGo"};
Json sidesOf(const Json &args, const char *more = "") {
  if (*more && args[more].kind() == Json::Array) return args[more];
  if (args["sides"].kind() == Json::Array) return args["sides"];
  return js::truthy(args["side"]) ? Json(Json::List{args["side"]}) : Json(Json::List{});
}

} // namespace

FullKvmHelper::FullKvmHelper(Loop &loop, Options o, std::unique_ptr<SvcLink> svc, bool windows, std::string where)
    : Helper(loop, o), log_(o.log), svc_(std::move(svc)), windows_(windows),
      strip_(Json{{"on", false}, {"sides", Json::List{}}, {"driveOther", false}, {"dragFiles", true}, {"back", Json::List{}}, {"capturing", false}, {"cross", 0}}) {
  if (!svc_) return;
  svc_->onReady = [this, where = std::move(where)] {
    log_("[fullkvm] the service has the mouse and keyboard (" + where + ")");
    quiet();
    strip([](Json &s) { s.set("on", true), s.set("capturing", false), s.set("back", Json::List{}); });
    tell();
    Helper::ready(); // the config and the screens go again: to the service now
  };
  svc_->onEvent = [this](const std::string &name, const Json &m) {
    // Linux (Wayland): the service's helper wants the drag strip, which only ours can show.
    if (name == "dragStrip") {
      if (!windows_ && ownRunning()) own("dragStrip", m);
      return;
    }
    // The service's capture began (an edge) or the input went home: our strip waits until the pointer has left the edge.
    if (name == "edge") strip([](Json &s) { s.set("capturing", true), s.set("cross", s["cross"].i() + 1); });
    else if (name == "return") strip([](Json &s) { s.set("cross", s["cross"].i() + 1); });
    else if (name == "captureEnded") strip([](Json &s) { s.set("capturing", false); });
    Helper::event(name, m);
  };
  svc_->onVersion = [this] { tell(); };
  svc_->onExit = [this] {
    tell();
    log_("[fullkvm] the service let go: our own helper again");
    strip([](Json &s) { s.set("on", false); });
    ownRunning() ? Helper::ready() : exit();
  };
  svc_->start();
}
void FullKvmHelper::exit() {
  const auto l = onExit;
  for (const auto &fn : l) fn();
}
void FullKvmHelper::serviceLog(const std::string &file, const Json &from, const Json &len, Reply done) {
  if (!viaService()) return done("the Full KVM service isn’t connected", Json());
  svc_->request("serviceLog", Json{{"file", file}, {"from", from}, {"len", len}}, std::move(done), 5000);
}

// Ours lets go: nothing captured, armed, held or watched.
void FullKvmHelper::quiet() {
  if (!ownRunning()) return;
  own("capture", Json{{"on", false}});
  own("armReturn", Json{{"on", false}});
  own("releaseAll", Json());
  own("kvmConfig", Json{{"side", Json()}, {"sides", Json::List{}}, {"zones", "none"}, {"driveOther", false}, {"keyboard", false}, {"takeBack", false}, {"hotkey", "none"}});
}
void FullKvmHelper::strip(const std::function<void(Json &)> &change) {
  if (!windows_ || !svc_) return;
  change(strip_);
  if (ownRunning()) own("dragStrip", strip_);
}
// What the crossing tells the service's capture, our strip hears too.
void FullKvmHelper::follow(const std::string &cmd, const Json &args) {
  if (cmd == "kvmConfig") strip([&](Json &s) { s.set("sides", sidesOf(args, "dragSides")), s.set("driveOther", js::truthy(args["driveOther"])), s.set("dragFiles", !args["dragFiles"].is(false)); });
  else if (cmd == "armReturn") strip([&](Json &s) { s.set("back", js::truthy(args["on"]) ? sidesOf(args) : Json(Json::List{})); });
  else if (cmd == "capture") strip([&](Json &s) { s.set("capturing", js::truthy(args["on"])); });
  else if (cmd == "place") strip([](Json &s) { s.set("cross", s["cross"].i() + 1); }); // the pointer came here: it starts at the edge
}

bool FullKvmHelper::send(const std::string &cmd, Json args) {
  if (cmd == "crossAnim") own(cmd, args); // ours too: it plays the previews
  if (viaService() && SvcLink::allowed(cmd)) return follow(cmd, args), svc_->send(cmd, std::move(args));
  // A drag that came home with the button held starts in ours, but the button is held in the service's capture, which swallows its release: let it
  // through there, or Explorer's drag here never ends.
  if (viaService() && windows_ && (cmd == "dragLocal" || (cmd == "dragStart" && js::truthy(args["home"])))) {
    const bool start = cmd == "dragStart";
    Json drag = Json{std::initializer_list<std::pair<std::string, Json>>{}};
    if (args.has("drag")) drag.set("drag", args["drag"]);
    if (start) args.set("svc", true); // the button is the service's, not ours to ask
    const bool sent = own(cmd, std::move(args));
    // Already let go, before the drag got here: nothing would drop it. It drops now.
    svc_->request("unswallow", Json{{"button", 0}}, [this, start, drag](const std::string &why, const Json &r) {
      if (!why.empty()) return log_("[drag] the Full KVM service didn’t let the button go: " + why);
      if (!r["held"].is(false) || !start) return;
      log_("[drag] the button was let go before the drag came: it drops at the pointer");
      own("dragDrop", drag);
    });
    return sent;
  }
  return own(cmd, std::move(args));
}
void FullKvmHelper::request(const std::string &cmd, Json args, Reply done, int ms) {
  if (viaService() && SvcLink::allowed(cmd)) return svc_->request(cmd, std::move(args), std::move(done), ms);
  // Not before the service is up either: a lane bound on our helper while it starts took the moves there, past the service's return watch, and the
  // pointer never came back.
  if (svc_ && cmd == "lane") return done("no native lane with Full KVM", Json());
  ownRequest(cmd, std::move(args), std::move(done), ms);
}

void FullKvmHelper::ready() {
  if (!viaService()) return Helper::ready();
  quiet(), strip([](Json &) {}); // ours started again while the service has them
}
void FullKvmHelper::event(const std::string &name, const Json &m) {
  if (name == "dragCross" || name == "dragHold") { // our strip caught a drag: the service's capture crosses with it, or says why not
    if (!viaService()) return;
    Json args = m;
    args.erase("event");
    if (name == "dragCross") svc_->request("dragCross", std::move(args), [this](const std::string &why, const Json &) { log_(why.empty() ? "[drag] the Full KVM service crosses with it" : "[drag] the Full KVM service didn’t cross: " + why); });
    else svc_->send(name, std::move(args));
    return;
  }
  if (!viaService() || !kKvmEvents.count(name)) Helper::event(name, m);
}

} // namespace td
