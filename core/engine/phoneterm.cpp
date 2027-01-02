// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneterm.h"
#include "js.h"
#include <algorithm>

namespace td {
namespace {
int sized(const Json &n, int most) { return std::clamp(n.kind() == Json::Number ? n.i() : 0, 2, most); }
}

PhoneTerm::~PhoneTerm() {
  alive_.reset();
  for (const auto &[n, x] : all_) if (x.timer) clock_.cancel(x.timer);
}
bool PhoneTerm::may(const std::string &id) const {
  if (!h_.on()) return false;
  const auto l = h_.allowed();
  return std::find(l.begin(), l.end(), id) != l.end();
}
PhoneTerm::It PhoneTerm::find(const std::string &of, const std::string &id) {
  return std::find_if(all_.begin(), all_.end(), [&](const auto &x) { return x.second.of == of && x.second.id == id; });
}

// The phone's Terminal page is there only for a computer that says it can.
void PhoneTerm::can(const std::string &id) {
  const auto p = h_.peer(id);
  if (!p || !p->phone) return;
  Json m{{"t", "term.can"}, {"on", h_.on()}, {"allowed", may(id)}, {"name", h_.name}};
  if (const Json s = h_.ssh ? h_.ssh() : Json(); js::truthy(s)) m.set("ssh", s);
  h_.send(id, m);
}
void PhoneTerm::welcome(const std::string &id) { can(id); }
void PhoneTerm::closed(const std::string &id) { // a lock screen or a walk past the Wi-Fi: its shells wait for it
  bool any = false;
  for (auto &[n, x] : all_) {
    if (x.of != id || !x.there) continue;
    x.there = false, x.ahead = 0, any = true;
    x.pty->pause(false);
    x.timer = clock_.after(kAwayMs, [this, n = n] { const It i = all_.find(n); if (i != all_.end()) i->second.timer = 0, drop(i, ""); });
  }
  if (any) h_.changed();
}

bool PhoneTerm::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  if (t != "term.open" && t != "term.in" && t != "term.size" && t != "term.ack" && t != "term.close" && t != "term.allow") return false;
  const auto p = h_.peer(from);
  const std::string &id = m["id"].s();
  if (!p || !p->phone) return true;
  if (t == "term.allow") return allow(from, m["on"].yes()), true;
  if (id.empty() || id.size() > 40) return true;
  if (t == "term.open") return open(from, id, sized(m["cols"], 500), sized(m["rows"], 300)), true;
  const It i = find(from, id);
  if (i == all_.end()) { // ended meanwhile, or not allowed yet
    if (const auto a = asking_.find(from); a != asking_.end() && a->second.id == id) {
      if (t == "term.close") a->second.id.clear();
      return true;
    }
    if (t == "term.in") h_.send(from, Json{{"t", "term.end"}, {"id", id}, {"why", ""}});
    return true;
  }
  One &x = i->second;
  if (t == "term.in") {
    const std::string b = js::unbase64(m["d"].s());
    if (b.size() <= 1024 * 1024) x.pty->write(b);
  } else if (t == "term.size") x.pty->size(sized(m["cols"], 500), sized(m["rows"], 300));
  else if (t == "term.close") drop(i, "");
  else if (const double n = m["n"].kind() == Json::Number ? m["n"].num() : 0; n > 0) {
    x.ahead -= size_t(std::min(n, double(x.ahead)));
    if (x.ahead < kAhead / 2) x.pty->pause(false);
  }
  return true;
}

void PhoneTerm::open(const std::string &of, const std::string &id, int cols, int rows) {
  const auto end = [&](const char *why) { h_.send(of, Json{{"t", "term.end"}, {"id", id}, {"why", why}}); };
  if (!h_.on()) return end("off");
  if (may(of)) return start(of, id, cols, rows);
  if (!h_.ask) return end("not_allowed");
  h_.send(of, Json{{"t", "term.wait"}, {"id", id}});
  const bool already = asking_.count(of);
  asking_[of] = {id, cols, rows};
  if (!already) ask(of);
}

// The phone's own switch: on, the person here is asked; off, it may no longer.
void PhoneTerm::allow(const std::string &of, bool on) {
  if (!on) return set(of, false);
  if (!h_.on() || may(of) || !h_.ask) return can(of);
  if (asking_.try_emplace(of).second) ask(of);
}

void PhoneTerm::ask(const std::string &of) {
  const auto p = h_.peer(of);
  h_.ask(p ? p->name : "", [this, of, w = std::weak_ptr<bool>(alive_)](bool yes) {
    if (w.expired()) return;
    const Want k = asking_[of];
    asking_.erase(of);
    if (yes) set(of, true);
    if (!h_.peer(of)) return;
    if (!yes) can(of); // its switch goes back
    if (k.id.empty()) return;
    if (yes && may(of)) return start(of, k.id, k.cols, k.rows);
    h_.send(of, Json{{"t", "term.end"}, {"id", k.id}, {"why", "not_allowed"}});
  });
}

void PhoneTerm::start(const std::string &of, const std::string &id, int cols, int rows) {
  if (const It i = find(of, id); i != all_.end()) { // it came back to one it left
    One &x = i->second;
    if (x.timer) clock_.cancel(std::exchange(x.timer, 0));
    x.there = true, x.ahead = 0;
    h_.send(of, Json{{"t", "term.opened"}, {"id", id}, {"back", true}});
    draw(x, std::string()), x.pty->size(cols, rows);
    return h_.changed();
  }
  if (std::count_if(all_.begin(), all_.end(), [&](const auto &x) { return x.second.of == of; }) >= kMost) return h_.send(of, Json{{"t", "term.end"}, {"id", id}, {"why", "many"}});
  const int n = ++next_;
  Pty::Hooks k;
  k.out = [this, n](const std::string &b) { if (const It i = all_.find(n); i != all_.end()) draw(i->second, b); };
  k.end = [this, n] { if (const It i = all_.find(n); i != all_.end()) drop(i, "done"); };
  std::string why;
  auto pty = h_.open(cols, rows, std::move(k), why);
  if (!pty) return h_.log("no shell: " + why), h_.send(of, Json{{"t", "term.end"}, {"id", id}, {"why", "failed"}, {"text", why}});
  One &x = all_[n];
  x.of = of, x.id = id, x.pty = std::move(pty);
  h_.send(of, Json{{"t", "term.opened"}, {"id", id}, {"back", false}});
  h_.log("a shell for " + of.substr(0, 8)), h_.changed();
}

// b empty: all that's kept, for a phone that came back.
void PhoneTerm::draw(One &x, const std::string &b) {
  const std::string now = b.empty() ? x.kept : b;
  if (!b.empty()) {
    x.kept += b;
    if (x.kept.size() > kKept * 2) { // from a line's start
      const size_t at = x.kept.find('\n', x.kept.size() - kKept);
      x.kept.erase(0, at == std::string::npos ? x.kept.size() - kKept : at + 1);
    }
  }
  if (!x.there) return;
  for (size_t at = 0; at < now.size(); at += kPiece) h_.send(x.of, Json{{"t", "term.out"}, {"id", x.id}, {"d", js::base64(std::string_view(now).substr(at, kPiece))}});
  x.ahead += now.size();
  if (x.ahead > kAhead) x.pty->pause(true);
}

void PhoneTerm::drop(It i, const char *why) {
  if (i->second.timer) clock_.cancel(i->second.timer);
  const One x = std::move(i->second);
  all_.erase(i);
  if (x.there) h_.send(x.of, Json{{"t", "term.end"}, {"id", x.id}, {"why", why}});
  h_.changed();
}

void PhoneTerm::set(const std::string &id, bool on) {
  auto l = h_.allowed();
  const auto at = std::find(l.begin(), l.end(), id);
  if (on == (at != l.end()) || id.empty() || id.size() > 64) return;
  on ? void(l.push_back(id)) : void(l.erase(at));
  if (l.size() > 32) l.erase(l.begin());
  h_.allow(l);
  apply();
  if (!on) can(id); // the others are told there
}
void PhoneTerm::apply() {
  for (It i = all_.begin(); i != all_.end();) {
    const It x = i++;
    if (!may(x->second.of)) drop(x, "not_allowed");
  }
  std::set<std::string> told;
  for (const std::string &id : h_.allowed()) if (told.insert(id).second) can(id);
}

Json PhoneTerm::view(const Json &known) const {
  Json o = Json::List{};
  for (const Json &d : known.list()) {
    const std::string &id = d["id"].s(), &os = d["os"].s();
    if (id.empty() || (os != "android" && os != "ios")) continue;
    const auto n = std::count_if(all_.begin(), all_.end(), [&](const auto &x) { return x.second.of == id; });
    o.push(Json{{"id", id}, {"name", d["name"]}, {"on", may(id)}, {"open", int(n)}});
  }
  return o;
}

} // namespace td
