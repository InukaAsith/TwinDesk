// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "mpris.h"
#include "js.h"
#include <cmath>

namespace td {

using S = std::string;

namespace {
constexpr const char *kPath = "/org/mpris/MediaPlayer2", *kPlayer = "org.mpris.MediaPlayer2.Player";

// Past a string that starts at k ('…' or "…", as gdbus prints them); npos: none there.
size_t past(const S &t, size_t k) {
  if (k >= t.size() || (t[k] != '\'' && t[k] != '"')) return S::npos;
  const char q = t[k++];
  for (; k < t.size(); k++) {
    if (t[k] == '\\') { // . isn't a line's end
      if (++k >= t.size() || t[k] == '\n' || t[k] == '\r') return S::npos;
    } else if (t[k] == q) return k + 1;
  }
  return S::npos;
}
S unquote(const S &s) {
  const char q = s[0];
  S a, o;
  for (size_t k = 1; k + 1 < s.size(); k++) {
    if (s[k] == '\\' && k + 2 < s.size()) k++, a += s[k] == 'n' ? '\n' : s[k] == 't' ? '\t' : s[k];
    else a += s[k];
  }
  for (size_t k = 0; k < a.size(); k++) if (a[k] != '\\' || k + 1 >= a.size() || a[k + 1] != q) o += a[k];
  return o;
}
// After its type, if it has one: "@as ", "int64 ".
size_t pastType(const S &t, size_t k) {
  size_t n = k;
  if (n < t.size() && t[n] == '@') n++;
  const size_t from = n;
  while (n < t.size() && (islower(uint8_t(t[n])) || isdigit(uint8_t(t[n])))) n++;
  return n > from && n < t.size() && t[n] == ' ' ? n + 1 : k;
}
template <class F> bool each(const S &t, const S &key, F at) { // the first 'key': <… that at() takes
  const S head = "'" + key + "': <";
  for (size_t k = t.find(head); k != S::npos; k = t.find(head, k + 1)) if (at(k + head.size())) return true;
  return false;
}
} // namespace

S Mpris::field(const S &t, const S &key) {
  S o;
  each(t, key, [&](size_t k) {
    const size_t from = pastType(t, k), end = past(t, from);
    if (end == S::npos || end >= t.size() || t[end] != '>') return false;
    o = unquote(t.substr(from, end - from));
    return true;
  });
  return o;
}
std::vector<S> Mpris::list(const S &t, const S &key) {
  std::vector<S> o;
  each(t, key, [&](size_t k) {
    if (t.compare(k, 4, "@as ") == 0) k += 4;
    if (k >= t.size() || t[k] != '[') return false;
    std::vector<S> l;
    for (k++; k < t.size() && t[k] != ']';) {
      if (t[k] != '\'' && t[k] != '"') { k++; continue; }
      const size_t end = past(t, k);
      if (end == S::npos) return false;
      l.push_back(unquote(t.substr(k, end - k))), k = end;
    }
    if (t.compare(k, 2, "]>") != 0) return false;
    o = std::move(l);
    return true;
  });
  return o;
}
std::optional<double> Mpris::num(const S &t, const S &key) {
  std::optional<double> o;
  each(t, key, [&](size_t k) {
    const auto at = [&](size_t from) {
      size_t n = from + (from < t.size() && t[from] == '-');
      const size_t digits = n;
      while (n < t.size() && isdigit(uint8_t(t[n]))) n++;
      if (n == digits || n >= t.size() || t[n] != '>') return false;
      o = strtod(t.substr(from, n - from).c_str(), nullptr);
      return true;
    };
    return at(pastType(t, k));
  });
  return o;
}

void Mpris::gdbus(Args a, Said done) {
  a.insert(a.begin(), "gdbus");
  run_(a, 3000, [done, alive = alive_](const S *out) { if (*alive) done(out); });
}
void Mpris::call(const S &dest, const S &method, const Args &more, Said done) {
  Args a{"call", "--session", "--dest", dest, "--object-path", kPath, "--method", method};
  a.insert(a.end(), more.begin(), more.end());
  gdbus(std::move(a), std::move(done));
}

Json Mpris::read(const S &name, const S &out) {
  const S status = field(out, "PlaybackStatus"), title = field(out, "xesam:title");
  if (title.empty() || status.empty() || status == "Stopped") return {};
  if (status == "Playing") last_[name] = now_();
  const auto pos = num(out, "Position");
  S app = name.substr(S("org.mpris.MediaPlayer2.").size()), artist;
  app = app.substr(0, app.find('.'));
  for (const S &x : list(out, "xesam:artist")) artist += (artist.empty() ? "" : ", ") + x;
  return Json{{"name", name}, {"app", app}, {"title", title}, {"artist", artist}, {"album", field(out, "xesam:album")}, {"playing", status == "Playing"},
    {"position", pos ? Json(std::floor(*pos / 1e6)) : Json()}, {"duration", std::floor(num(out, "mpris:length").value_or(0) / 1e6)}, {"artUrl", field(out, "mpris:artUrl")}, {"track", field(out, "mpris:trackid")}};
}

void Mpris::now(std::function<void(const Playing &)> done) {
  gdbus({"call", "--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus", "--method", "org.freedesktop.DBus.ListNames"}, [this, done](const S *out) {
    if (!out) return done({});
    struct All {
      std::vector<Json> players;
      size_t left = 0;
    };
    auto all = std::make_shared<All>();
    std::vector<S> names;
    const S head = "'org.mpris.MediaPlayer2.";
    for (size_t k = out->find(head); k != S::npos; k = out->find(head, k)) {
      const size_t from = k + 1, end = out->find('\'', k + head.size());
      if (end == S::npos) break;
      if (end == k + head.size()) { k = end; continue; }
      names.push_back(out->substr(from, end - from)), k = end + 1;
    }
    const auto pick = [this, done, all] {
      std::vector<Json> l;
      for (const Json &p : all->players) if (p) l.push_back(p);
      std::stable_sort(l.begin(), l.end(), [&](const Json &a, const Json &b) {
        if (a["playing"].yes() != b["playing"].yes()) return a["playing"].yes();
        const auto at = [&](const Json &p) {
          const auto x = last_.find(p["name"].s());
          return x == last_.end() ? int64_t(0) : x->second;
        };
        return at(a) > at(b);
      });
      done({true, l.empty() ? Json() : l[0]});
    };
    if (names.empty()) return pick();
    all->players.resize(names.size()), all->left = names.size();
    for (size_t k = 0; k < names.size(); k++)
      call(names[k], "org.freedesktop.DBus.Properties.GetAll", {kPlayer}, [this, all, k, name = names[k], pick](const S *o) {
        if (o && !o->empty()) all->players[k] = read(name, *o);
        if (!--all->left) pick();
      });
  });
}

void Mpris::act(const S &cmd, std::function<void(bool)> done) {
  const char *method = cmd == "toggle" ? "PlayPause" : cmd == "play" ? "Play" : cmd == "pause" ? "Pause" : cmd == "next" ? "Next" : cmd == "previous" ? "Previous" : nullptr;
  if (!method) return done(false);
  now([this, method = S(kPlayer) + "." + method, done](const Playing &p) {
    if (!p.player) return done(false);
    call(p.player["name"].s(), method, {}, [done](const S *out) { done(out != nullptr); });
  });
}

void Mpris::seek(double sec, std::function<void(bool)> done) {
  now([this, sec, done](const Playing &p) {
    if (!p.player) return done(false);
    const double to = std::floor(std::max(0.0, std::isnan(sec) ? 0 : sec) * 1e6 + 0.5);
    const S name = p.player["name"].s(), track = p.player["track"].s(), m = kPlayer;
    const Json pos = p.player["position"];
    const auto whole = [](double v) { return "int64 " + Json(v).text(); };
    const auto by = [this, name, m, pos, to, whole, done] {
      if (pos.kind() == Json::Null) return done(false);
      call(name, m + ".Seek", {whole(to - pos.num() * 1e6)}, [done](const S *out) { done(out != nullptr); });
    };
    const bool path = !track.empty() && track[0] == '/' && std::all_of(track.begin(), track.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '/'; });
    if (!path) return by();
    call(name, m + ".SetPosition", {"objectpath '" + track + "'", whole(to)}, [done, by](const S *out) { out && !out->empty() ? done(true) : by(); });
  });
}

} // namespace td
