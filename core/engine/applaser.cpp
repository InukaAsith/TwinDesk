// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "applaser.h"
#include "places.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {

const char *const kPage = R"(<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;cursor:none}
#d{position:fixed;left:-100px;top:-100px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;
background:radial-gradient(circle,#fff 0 14%,#ff3b30 30%,rgba(255,59,48,.55) 55%,rgba(255,59,48,0) 72%);
box-shadow:0 0 18px 6px rgba(255,40,30,.55);will-change:transform}
</style><div id="d"></div><script>const d=document.getElementById('d');window.m=(x,y)=>{d.style.left=x+'px';d.style.top=y+'px'};</script>)";

} // namespace

void AppLaser::set(bool on) {
  if (on) {
    if (on_ && page_) return;
    on_ = true, last_.clear();
    p_.loop.cancel(timer_), tick();
    return;
  }
  on_ = false, there_ = false;
  p_.loop.cancel(timer_), timer_ = 0;
  page_.reset();
  *alive_ = false, alive_ = std::make_shared<bool>(true), asked_ = false; // an answer on its way is for nobody
}

void AppLaser::tick() {
  timer_ = p_.loop.after(16, [this] { tick(); });
  if (asked_) return; // the last one hasn't come yet
  asked_ = true;
  p_.window.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this, alive = alive_](const Json &c) {
    if (*alive) asked_ = false, at(c);
  });
}

void AppLaser::at(const Json &c) {
  const double x = c["x"].num(), y = c["y"].num();
  const Json *best = nullptr;
  double least = 0;
  const Json displays = p_.system()["displays"];
  for (const Json &d : displays.list()) {
    const Json &b = d["bounds"];
    const double dx = std::max({b["x"].num() - x, 0.0, x - b["x"].num() - b["width"].num() + 1}), dy = std::max({b["y"].num() - y, 0.0, y - b["y"].num() - b["height"].num() + 1});
    if (const double n = dx * dx + dy * dy; !best || n < least) best = &d, least = n;
  }
  if (!best) return;
  const Json &b = (*best)["bounds"];
  const Pages::Box box{b["x"].i(), b["y"].i(), b["width"].i(), b["height"].i()};
  const std::string id = (*best)["id"].text();
  if (!page_) open(box), display_ = id;
  else if (id != display_) display_ = id, page_->place(box); // onto another display: the window follows
  const std::string k = Json::number(x - box.x) + "," + Json::number(y - box.y);
  if (!there_ || k == last_) return;
  last_ = k;
  page_->run("m(" + k + ")");
}

void AppLaser::open(const Pages::Box &b) {
  const std::filesystem::path file = p_.data / "laser.html";
  if (places::read(file.u8string()) != kPage) places::write(file.u8string(), kPage);
  Pages::Want n;
  n.page = file, n.at = b;
  n.transparent = n.top = true, n.taskbar = n.focusable = n.resizable = n.minimizable = n.maximizable = n.shadow = false;
  Pages::Heard h;
  h.said = [](const std::string &, const Json &) {};
  h.happened = [this](const std::string &what, const Json &m) {
    if (what == "closed") { // closed under us: no dot to move, and no timer left running
      const auto was = std::move(page_);
      set(false);
    } else if (what == "load" && m["at"].is("done") && page_) there_ = true, last_.clear(), page_->show(false);
  };
  there_ = false;
  page_ = p_.pages.open(n, std::move(h));
  page_->set("through", Json{{"on", true}, {"forward", false}});
  page_->set("top", Json{{"on", true}, {"level", "screen-saver"}});
#ifdef __APPLE__
  page_->set("everywhere", Json{{"on", true}, {"full", true}});
#endif
}

} // namespace td
