// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appprogress.h"
#include "places.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {

#ifdef __APPLE__
constexpr bool kMac = true;
#else
constexpr bool kMac = false;
#endif
int pct(double n, double total) { return int(std::min(99.0, std::floor(n / total * 100))); }
[[maybe_unused]] std::string quoted(const std::string &s) { // a GVariant string
  std::string o = "'";
  for (const char c : s) {
    if (c == '\\' || c == '\'') o += '\\';
    o += c;
  }
  return o + "'";
}

} // namespace

void AppProgress::popup(const char *kind, const Json &text, bool done) {
  const int64_t now = p_.loop.now();
  if (!done && now - popped_ < 250) return;
  popped_ = now, h_.popup(kind, text);
}

void AppProgress::coming(const std::string &id, const Receive::Progress &b) {
#ifdef __APPLE__
  moved(In, id + "|" + b.batch, b.got, b.total);
  if (!h_.title && !b.flick) return; // with several devices only what was flicked is told (flick-live.js)
#endif
  live_[In].who = id;
  if (!b.flick && p_.loop.now() - b.at < 400) return; // small batches: only the "Pasted" / "Received" popup
  const double got = b.total ? b.got : b.done, total = b.total ? b.total : std::max(1, b.count);
  const std::string name = h_.name(id);
  const std::string key = b.kind == "paste" ? b.count == 1 ? "Pasting {count} file from {name}" : "Pasting {count} files from {name}"
                                            : b.count == 1 ? "Receiving {count} file from {name}" : "Receiving {count} files from {name}";
  const Json vars{{"count", b.count}, {"name", name}, {"percent", pct(got, total)}};
  popup("driven", Json{{"key", key + " · {percent} %"}, {"vars", vars}});
  progress(In, h_.t(key, vars), h_.t("From {name}", Json{{"name", name}}), got, total, name);
}

void AppProgress::came(const std::string &id, const Receive::Ended &b) {
#ifdef __APPLE__
  moved(In, id + "|" + b.batch, 0, -1);
#endif
  if (b.flick && !live_[In].at) live_[In].at = 1; // said also when it was in at once
  const Json vars{{"count", b.files}};
  done(In, b.files ? h_.t(b.files == 1 ? "Received {count} file" : "Received {count} files", vars) : h_.t("Nothing arrived", Json()), places::kWindows && !b.files ? "" : kMac && h_.title && !b.files ? "" : h_.t("From {name}", Json{{"name", h_.name(id)}}));
}

void AppProgress::going(const std::string &id, const FileSender::Progress &b) {
#ifdef __APPLE__
  const std::string key = id + "|" + b.batch;
  const auto first = way_[Out].find(key);
  const bool late = first != way_[Out].end() && p_.loop.now() - first->second.at >= 400;
  moved(Out, key, b.sent, b.done ? -1 : b.bytes);
  if (!b.flick && (!h_.title || (!b.done && !late))) return;
#endif
  live_[Out].who = id;
  if (!b.flick && !(b.bytes > 5 * 1024 * 1024)) return; // a flick: always
  const std::string name = h_.name(id);
  const Json many{{"count", b.items}};
  const Json file = b.items > 1 ? Json{{"key", "{count} items"}, {"vars", many}} : Json(b.name);
  const std::string label = b.items > 1 ? h_.t("{count} items", many) : b.name;
  if (b.done) {
    if (b.flick && !live_[Out].at) live_[Out].at = 1;
    done(Out, b.ok ? h_.t("Sent {file}", Json{{"file", label}}) : h_.t("Not everything arrived", Json()), h_.t((!places::kWindows && !(kMac && h_.title)) || b.ok ? "On {name}" : "On {name}: some files didn’t make it", Json{{"name", name}}));
    if (kMac) return; // the notification says it
    return popup("away", Json{{"key", b.ok ? "Sent {file} to {name}" : "Not everything arrived on {name}"}, {"vars", Json{{"file", file}, {"name", name}}}}, true);
  }
  if (!kMac || way_[In].empty()) popup("away", Json{{"key", "Sending {file} to {name} · {percent} %"}, {"vars", Json{{"file", file}, {"name", name}, {"percent", pct(b.sent, std::max(1.0, b.bytes))}}}});
  progress(Out, h_.t("Sending {file}", Json{{"file", label}}), h_.t("To {name}", Json{{"name", name}}), b.sent, b.bytes, name);
}

void AppProgress::closed(const std::string &id, const std::string &name) {
#ifdef __APPLE__
  for (auto &w : way_) for (auto x = w.begin(); x != w.end();) x = x->first.rfind(id + "|", 0) == 0 || h_.title ? w.erase(x) : std::next(x);
  titled();
  if (!h_.title) return;
#endif
  for (const Tag t : {In, Out})
    if (live_[t].who.empty() || live_[t].who == id) done(t, h_.t("Files stopped", Json()), h_.t("{name} disconnected", Json{{"name", name}}));
}

void AppProgress::progress(Tag tag, const std::string &title, const std::string &body, double got, double total, const std::string &name) {
  Live &l = live_[tag];
#ifdef __APPLE__ // macOS' have no bar: said once, then how it ended. With several devices only that
  (void)got, (void)total, (void)name;
  if (!h_.title) l.at = 1;
  else if (!l.at) l.at = 1, p_.window.send("note", Json{{"id", l.id = unsigned(p_.number())}, {"title", title}, {"body", body}, {"silent", true}});
  return;
#else
  if (l.busy || p_.loop.now() - l.at < 500) return;
  l.at = std::max<int64_t>(1, p_.loop.now());
  const int part = total > 0 ? pct(got, total) : -1;
#ifdef _WIN32
  (void)body;
  p_.helper.send("toastProgress", Json{{"aumid", h_.aumid}, {"tag", tag == In ? "recv" : "send"}, {"title", title}, {"status", name}, {"value", total > 0 ? got / total : -1.0}, {"label", part >= 0 ? std::to_string(part) + " %" : ""}});
#else
  (void)name;
  notify(tag, title, part >= 0 ? body + " · " + std::to_string(part) + " %" : body, part >= 0 ? "{'value': <int32 " + std::to_string(part) + ">, 'transient': <true>}" : "{'transient': <true>}", 0, l.id, false);
#endif
#endif
}

// The bar's notification says how it ended.
void AppProgress::done(Tag tag, const std::string &title, const std::string &body) {
  Live &l = live_[tag];
  if (!l.id && !l.busy && !l.at) return;
#ifdef __APPLE__
  l.at = 0;
  if (const unsigned was = std::exchange(l.id, 0u)) p_.window.send("note.close", Json{{"id", was}});
  p_.window.send("note", Json{{"id", p_.number()}, {"title", title}, {"body", body}, {"silent", true}});
#elif defined(_WIN32)
  l.at = 0;
  p_.helper.send("toastDone", Json{{"aumid", h_.aumid}, {"tag", tag == In ? "recv" : "send"}, {"title", title}, {"text", body}});
#else
  l.at = 0;
  if (l.busy && !l.id) return void(l.pending = {title, body});
  notify(tag, title, body, "{}", 5000, std::exchange(l.id, 0u), true);
#endif
}

#ifdef __APPLE__
// ↓ coming in, ↑ going out, beside the menu bar icon: twice a second at most.
void AppProgress::moved(Tag tag, const std::string &key, double got, double total) {
  if (total < 0) way_[tag].erase(key);
  else {
    Way &w = way_[tag][key];
    if (!w.at) w.at = std::max<int64_t>(1, p_.loop.now());
    w.got = got, w.total = total;
  }
  if (!h_.title || timer_) return;
  timer_ = p_.loop.after(500, [this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) timer_ = 0, titled(); });
}
void AppProgress::titled() {
  if (!h_.title) return;
  std::string t;
  for (const Tag tag : {In, Out}) {
    double got = 0, total = 0;
    for (const auto &[key, w] : way_[tag]) if (w.total > 0) got += w.got, total += w.total;
    if (total > 0) t += (tag == In ? " ↓" : " ↑") + std::to_string(pct(got, total)) + "%";
  }
  if (t != title_) h_.title(title_ = t);
}
#endif

// org.freedesktop.Notifications through gdbus (glib's, on every desktop), each replacing the last, with the `value` hint, which KDE and
// others draw as a bar; GNOME shows the percentage in the text.
void AppProgress::notify(Tag tag, const std::string &title, const std::string &body, const std::string &hints, int ms, unsigned replace, bool last) {
#ifdef __linux__
  Live &l = live_[tag];
  l.busy = true;
  Program::Options o;
  o.ms = 5000;
  l.run = std::make_unique<Program>(p_.loop, std::vector<std::string>{"gdbus", "call", "--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications", "--method", "org.freedesktop.Notifications.Notify",
    quoted("TwinDesk"), std::to_string(replace), quoted(h_.icon), quoted(title), quoted(body), "[]", hints, std::to_string(ms)}, o, [this, tag, last](const Program::Result &r) {
    Live &l = live_[tag];
    l.busy = false;
    const size_t at = r.code ? r.out.npos : r.out.find("uint32 ");
    const unsigned id = at == r.out.npos ? 0 : unsigned(strtoul(r.out.c_str() + at + 7, nullptr, 10));
    if (const auto p = std::exchange(l.pending, std::nullopt)) notify(tag, p->first, p->second, "{}", 5000, id, true);
    else if (id && !last) l.id = id;
  });
#else
  (void)tag, (void)title, (void)body, (void)hints, (void)ms, (void)replace, (void)last;
#endif
}

} // namespace td
