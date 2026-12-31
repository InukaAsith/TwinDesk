// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "notifpop.h"
#include "jstext.h"

namespace td {

namespace {
constexpr int kWidth = 380, kCapsule = 360, kGap = 8, kShowMs = 7000, kDoneMs = 4000;
constexpr size_t kMost = 3;
double whole(double v) { return std::floor(v + 0.5); } // Math.round
} // namespace

NotifPop::~NotifPop() {
  for (const auto &p : pops_) clock_.cancel(p->timer);
}

void NotifPop::fill(Pop &p, const Json &it, const std::string &from, const std::string &code, const std::string &icon) {
  const auto or0 = [&](const char *k, Json other) { return js::truthy(it[k]) ? it[k] : other; };
  p.item = it, p.code = code;
  p.view = Json{{"app", or0("appName", or0("app", ""))}, {"from", from}, {"title", or0("title", "")}, {"subtitle", or0("subtitle", "")}, {"body", or0("body", "")}, {"at", or0("at", clock_.now())}, {"icon", icon},
    {"pic", or0("pic", "")}, {"avatar", or0("avatar", "")}, {"live", it["live"]}, {"code", code}, {"actions", or0("actions", Json::List{})}, {"reply", it["reply"].yes()}, {"dismiss", true}};
}

void NotifPop::show(const Json &item, const std::string &from, const std::string &code, const std::string &icon) {
  const std::string &id = item["id"].s();
  if (id.empty()) return;
  if (item["live"] && std::find(shut_.begin(), shut_.end(), id) != shut_.end()) return;
  if (const auto had = std::find_if(pops_.begin(), pops_.end(), [&](const auto &p) { return p->id == id; }); had != pops_.end()) {
    const auto p = *had;
    fill(*p, item, from, code, icon);
    p->window->state(p->view);
    return arm(p);
  }
  const auto p = std::make_shared<Pop>();
  p->key = ++next_, p->id = id;
  fill(*p, item, from, code, icon);
  pops_.insert(pops_.begin(), p);
  while (pops_.size() > kMost) close(std::shared_ptr<Pop>(pops_.back()));
  p->capsule = h_.settings()["look"].is("capsule");
  p->window = h_.window(p->key, p->capsule, p->capsule ? kCapsule : kWidth, int(p->h));
  place();
  arm(p);
}

void NotifPop::gone(const std::string &id) {
  for (const auto &p : pops_) if (p->id == id) return close(std::shared_ptr<Pop>(p));
}
void NotifPop::closeAll() {
  while (!pops_.empty()) close(std::shared_ptr<Pop>(pops_.front()));
}

// By itself: a while after it last changed, not with the pointer on it or Reply open; one that fills stays until it's done.
void NotifPop::arm(const std::shared_ptr<Pop> &p) {
  clock_.cancel(p->timer), p->timer = 0;
  const Json &l = p->item["live"];
  if (p->hover || p->typing || (l && !l["done"].yes())) return;
  p->timer = clock_.after(l ? kDoneMs : kShowMs, [this, p] { close(p); });
}

void NotifPop::close(const std::shared_ptr<Pop> &p) {
  const auto at = std::find(pops_.begin(), pops_.end(), p);
  if (at == pops_.end()) return;
  clock_.cancel(p->timer);
  if (const Json &l = p->item["live"]; l && !l["done"].yes() && std::find(shut_.begin(), shut_.end(), p->id) == shut_.end()) {
    shut_.push_back(p->id);
    if (shut_.size() > 50) shut_.erase(shut_.begin());
  }
  pops_.erase(at);
  p->window.reset();
  place();
}
void NotifPop::closed(int window) {
  const auto p = std::find_if(pops_.begin(), pops_.end(), [&](const auto &x) { return x->key == window; });
  if (p == pops_.end()) return;
  clock_.cancel((*p)->timer);
  pops_.erase(p);
  place();
}

void NotifPop::place() {
  const PopWindow::Box a = h_.area();
  const Json &at = h_.settings()["at"];
  double off = 12, top = 10;
  for (const auto &p : pops_) {
    if (!p->window) continue;
    if (p->capsule) {
      const double x = at.is("left") ? a.x + 12 : at.is("right") ? a.x + a.w - kCapsule - 12 : a.x + (a.w - kCapsule) / 2;
      p->window->place({whole(x), whole(a.y + top), kCapsule, p->h});
      top += p->h + kGap;
      continue;
    }
    p->window->place({a.x + a.w - kWidth - 12, whole(bottom_ ? a.y + a.h - off - p->h : a.y + off), kWidth, p->h});
    off += p->h + kGap;
  }
}

void NotifPop::said(int window, const Json &m) {
  const auto at = std::find_if(pops_.begin(), pops_.end(), [&](const auto &x) { return x->key == window; });
  if (at == pops_.end()) return;
  const std::shared_ptr<Pop> p = *at;
  const Json &what = m["do"];
  if (what.is("get")) p->window->state(p->view);
  else if (what.is("size")) {
    p->h = std::max(p->capsule ? 40.0 : 60.0, std::min(560.0, whole(js::number(m["h"]))));
    place();
    if (!std::exchange(p->shown, true)) p->window->show();
  } else if (what.is("hover")) p->hover = m["on"].yes(), arm(p);
  else if (what.is("typing")) p->typing = true, arm(p), p->window->focus();
  // What reached nobody (the phone went away) keeps its window, and what was typed with it.
  else if (what.is("act")) { if (h_.act(p->id, m["i"])) close(p); }
  else if (what.is("reply")) { if (m["text"].kind() == Json::String && !js::trim(m["text"].s()).empty() && h_.reply(p->id, js::cut(m["text"].s(), 5000))) close(p); }
  else if (what.is("copy")) { if (!p->code.empty()) h_.copy(p->code); }
  else if (what.is("open")) h_.open(p->item), close(p);
  else if (what.is("close")) close(p);
  else if (what.is("dismiss") && h_.dismiss(p->id)) close(p);
}

} // namespace td
