// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmaccut.h"
#include "js.h"
#include <algorithm>
#include <iomanip>
#include <sstream>

namespace td::mac {
namespace {

constexpr int kPoll = 100, kIdleOff = 8000;
bool good(const std::string &id) {
  return !id.empty() && id.size() <= 200 && id.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-") == std::string::npos;
}
double number(const Json &v) { return v.num(); }

} // namespace

CutApps::A CutApps::at(const std::string &id) const {
  for (const auto &[k, a] : launched_) if (k == id) return a;
  return nullptr;
}
void CutApps::later(int ms, std::function<void()> fn) {
  clock_.after(ms, [fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) fn(); });
}
bool CutApps::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (t == "apps.list") list();
  else if (t == "app.launch") launch(js::truthy(m["id"]) ? js::str(m["id"]) : "");
  else if (t == "app.focus") quiet("appFocus", Json{{"wid", number(m["wid"])}});
  else if (t == "app.close") { if (!unfollow(number(m["wid"]))) quiet("appClose", Json{{"wid", number(m["wid"])}}); }
  else return false;
  return true;
}
void CutApps::closed() {
  if (on_.connected()) return;
  unadopt(); // ReZume's windows back where they were here
  stop();
  holdVirtual(false);
  if (std::exchange(auto_, false)) on_.share(false);
}
void CutApps::list() {
  if (!on_.allowed()) return on_.send(Json{{"t", "apps.result"}, {"apps", Json::List{}}, {"why", "off"}});
  on_.request("appsList", Json(std::initializer_list<std::pair<std::string, Json>>{}), safe([this](const std::string &why, const Json &r) {
    if (why.empty()) on_.send(Json{{"t", "apps.result"}, {"apps", r["apps"]}});
    else on_.send(Json{{"t", "apps.result"}, {"apps", Json::List{}}, {"why", why}});
  }));
}
void CutApps::opening() { // opening one turns screen sharing on if it was off
  if (!on_.sharing()) auto_ = true, on_.share(true);
  emptySince_ = 0;
}
void CutApps::launch(const std::string &id) {
  const auto reply = [this, id](const std::string &why) {
    Json m{{"t", "app.launched"}, {"id", id}, {"ok", why.empty()}};
    if (!why.empty()) m.set("why", why);
    on_.send(m);
  };
  if (!on_.allowed()) return reply("off");
  if (!good(id) || id.rfind("com.apple.Siri", 0) == 0 || id.rfind("com.apple.siri", 0) == 0) return reply("not offered");
  opening();
  on_.request("appLaunch", Json{{"appId", id}}, safe([this, id, reply](const std::string &why, const Json &r) {
    if (!why.empty()) return reply(why);
    A a = at(id);
    if (!a) launched_.emplace_back(id, std::make_shared<App>());
    *(at(id)) = App{};
    const double pid = r["pid"].num();
    at(id)->pid = pid;
    reply("");
    last_.clear(), start();
    // New windows appear a moment after: onto the shared display a few times.
    for (const int ms : {300, 1000, 2500}) later(ms, [this, pid] { onto(pid); });
    on_.changed();
  }));
}
bool CutApps::adopt(const std::string &id) { // ReZume: the windows of an app that's open here
  if (!good(id) || !on_.connected()) return false;
  if (const A had = at(id)) {
    had->skip.clear(), last_.clear();
    had->rz ? rzOnto(had) : onto(had->pid);
    return true;
  }
  opening();
  on_.request("appLaunch", Json{{"appId", id}}, safe([this, id](const std::string &why, const Json &r) {
    if (!why.empty()) return on_.log("[apps] ReZume window not sent: " + why);
    const A a = std::make_shared<App>();
    a->pid = r["pid"].num(), a->rz = true;
    if (at(id)) for (auto &x : launched_) { if (x.first == id) x.second = a; }
    else launched_.emplace_back(id, a);
    last_.clear(), start();
    for (const int ms : {0, 300, 1000, 2500}) later(ms, [this, id, a] { if (at(id) == a) rzOnto(a); });
    on_.changed();
  }));
  return true;
}
void CutApps::unadopt(const std::string &app) {
  for (auto x = launched_.begin(); x != launched_.end();) {
    App &a = *x->second;
    if (!a.rz || (!app.empty() && x->first != app)) { ++x; continue; }
    for (const auto &[wid, home] : std::map(a.home)) if (!a.skip.count(wid)) sendBack(a, wid);
    x = launched_.erase(x);
  }
  last_.clear();
}
bool CutApps::unfollow(double wid) { // closed there: it isn't closed here
  for (const Json &w : windows_.list()) {
    if (w["wid"].num() != wid) continue;
    const A a = at(w["id"].s());
    if (!a || !a->rz) return false;
    a->skip.insert(wid), sendBack(*a, wid), last_.clear();
    return true;
  }
  return false;
}
void CutApps::rzOnto(const A &a) {
  const auto b = on_.target();
  if (!b) return;
  on_.request("appWindows", Json{{"pids", Json::List{a->pid}}}, safe([this, a, b = *b](const std::string &, const Json &r) {
    int i = 0;
    for (const Json &w : r["windows"].list()) {
      const double wid = w["wid"].num(), x = w["x"].num(), y = w["y"].num();
      if (a->skip.count(wid)) continue;
      if (x < b.x + b.w && x + w["w"].num() > b.x && y < b.y + b.h && y + w["h"].num() > b.y) continue; // there already
      a->home.emplace(wid, std::pair(x, y));
      quiet("appPlace", Json{{"wid", wid}, {"x", b.x + 40 + 30 * i}, {"y", b.y + 60 + 30 * i}});
      i++;
    }
  }));
}
void CutApps::sendBack(App &a, double wid) {
  auto at = on_.work();
  at.first += 60, at.second += 60;
  if (const auto h = a.home.find(wid); h != a.home.end()) at = h->second, a.home.erase(h);
  quiet("appPlace", Json{{"wid", wid}, {"x", at.first}, {"y", at.second}});
}
void CutApps::onto(double pid) {
  if (const auto t = on_.target()) quiet("appMove", Json{{"pid", pid}, {"bounds", Json{{"x", t->x}, {"y", t->y}, {"width", t->w}, {"height", t->h}}}});
}
void CutApps::start() {
  holdVirtual(true);
  if (!timer_) timer_ = clock_.after(kPoll, [this] { timer_ = 0, poll(); });
}
void CutApps::stop() { clock_.cancel(std::exchange(timer_, 0)); }
void CutApps::holdVirtual(bool on) {
  if ((on && !on_.mayHold()) || holding_ == on) return;
  holding_ = on, on_.hold(on);
}
void CutApps::idle(bool empty) { // the apps are done: what we turned on goes off
  if (!empty) return void(emptySince_ = 0);
  if (!emptySince_) emptySince_ = clock_.now();
  const bool long_ = clock_.now() - emptySince_ > kIdleOff;
  if (long_) holdVirtual(false);
  if (auto_ && long_) auto_ = false, on_.share(false), on_.log("[apps] no app windows left: screen sharing off again");
  if (launched_.empty() && !auto_) holdVirtual(false), stop();
}
void CutApps::poll() {
  timer_ = clock_.after(kPoll, [this] { timer_ = 0, poll(); });
  if (launched_.empty() || !on_.connected()) return idle(true);
  const auto t = on_.target();
  if (!t || asking_) return;
  Json pids = Json::List{};
  for (const auto &x : launched_) pids.push(x.second->pid);
  asking_ = true;
  on_.request("appWindows", Json{{"pids", pids}}, safe([this, t = *t](const std::string &why, const Json &r) {
    asking_ = false;
    if (why.empty() && r["windows"].kind() == Json::Array) match(r["windows"], t);
  }));
}
void CutApps::match(const Json &all, const Area &b) {
  Json wins = Json::List{};
  std::ostringstream key; // at 1/1000 of the picture: a point's jitter while it's resized isn't sent
  key << std::fixed << std::setprecision(3);
  std::set<double> alive;
  for (const Json &w : all.list()) {
    const double pid = w["pid"].num(), x = w["x"].num(), y = w["y"].num(), ww = w["w"].num(), h = w["h"].num();
    alive.insert(pid);
    const auto a = std::find_if(launched_.begin(), launched_.end(), [&](const auto &l) { return l.second->pid == pid; });
    if ((a != launched_.end() && a->second->skip.count(w["wid"].num())) || !(x < b.x + b.w && x + ww > b.x && y < b.y + b.h && y + h > b.y)) continue;
    const double at[] = {(x - b.x) / b.w, (y - b.y) / b.h, ww / b.w, h / b.h};
    Json o{{"wid", w["wid"]}, {"title", w["title"]}, {"x", at[0]}, {"y", at[1]}, {"w", at[2]}, {"h", at[3]}};
    if (a != launched_.end()) o.set("id", a->first);
    wins.push(o);
    key << w["wid"].text() << w["title"].text();
    for (const double v : at) key << "," << v;
    key << ";";
  }
  for (auto x = launched_.begin(); x != launched_.end();) x = !alive.count(x->second->pid) && !on_.alive(x->second->pid) ? launched_.erase(x) : std::next(x); // it quit
  idle(wins.list().empty());
  const std::string k = "[" + key.str();
  if (k == last_) return;
  last_ = k, windows_ = wins;
  auto [pw, ph] = on_.picture();
  on_.send(Json{{"t", "app.windows"}, {"windows", wins}, {"pw", pw > 0 ? pw : b.pw}, {"ph", ph > 0 ? ph : b.ph}});
  on_.changed();
}
void CutApps::apply(bool onVirtual) {
  if (!onVirtual) holdVirtual(false);
  if (!on_.allowed()) {
    const bool had = !launched_.empty() || timer_;
    launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [](const auto &x) { return !x.second->rz; }), launched_.end());
    last_.clear();
    if (launched_.empty()) {
      stop();
      if (had) on_.send(Json{{"t", "app.windows"}, {"windows", Json::List{}}});
    }
  }
  on_.changed();
}
Json CutApps::launched() const {
  Json l = Json::List{};
  for (const auto &x : launched_) l.push(x.first);
  return l;
}

} // namespace td::mac
