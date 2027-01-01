// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "vddwin.h"
#include "jstext.h"
#include <algorithm>

namespace td {
namespace {

// A pinned release, the driver alone: the "x86" one is x64 despite its name. Windows on ARM needs the ARM64 one.
#define VDD_RELEASE "https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/25.7.23/"
struct Driver { const char *url, *sha256; };
constexpr Driver kX64{VDD_RELEASE "VirtualDisplayDriver-x86.Driver.Only.zip", "E24210692B442B39AF763536330CE78B423F19342B7A7792C26DE3944E418B3A"};
constexpr Driver kArm{VDD_RELEASE "VirtualDisplayDriver-ARM64.Driver.Only.zip", "DCD487161469C726BAB60F174A7E7F70EE02AFD437CAD0D5C0E6755953DE5A25"};
constexpr const char *kSettings = "C:\\VirtualDisplayDriver\\vdd_settings.xml";
constexpr const char *kAdapter = "virtual display driver"; // the device's name in MttVDD.inf
constexpr const char *kMonitor = "MTT1337";                // its monitor's EDID id
constexpr const char *kDeclined = "The administrator prompt was declined";

bool has(const std::string &s, const char *x) { return s.find(x) != std::string::npos; }
bool space(char c) { return c == ' ' || (c >= '\t' && c <= '\r'); }
bool digit(char c) { return c >= '0' && c <= '9'; }

// Reads on through the driver's settings: each step that fits moves it, and after one that doesn't it stands still.
struct Reader {
  const std::string &s;
  size_t at;
  bool ok = true;
  Reader &gap() { while (ok && at < s.size() && space(s[at])) at++; return *this; }
  Reader &tag(std::string_view t) { ok = ok && s.compare(at, t.size(), t) == 0; if (ok) at += t.size(); return *this; }
  Reader &number(std::string &n) {
    const size_t from = at;
    while (ok && at < s.size() && digit(s[at])) at++;
    n = s.substr(from, at - from);
    return ok = ok && !n.empty(), *this;
  }
};
double value(const std::string &n) { return n.size() > 15 ? 1e15 : std::stod(n); }

// "\\.\DISPLAY10" after "\\.\DISPLAY9".
bool before(const std::string &a, const std::string &b) {
  size_t i = 0, k = 0;
  while (i < a.size() && k < b.size()) {
    if (digit(a[i]) && digit(b[k])) {
      std::string x, y;
      while (i < a.size() && digit(a[i])) x += a[i++];
      while (k < b.size() && digit(b[k])) y += b[k++];
      if (value(x) != value(y)) return value(x) < value(y);
    } else {
      const auto low = [](char c) { return c >= 'A' && c <= 'Z' ? char(c + 32) : c; };
      if (low(a[i]) != low(b[k])) return low(a[i]) < low(b[k]);
      i++, k++;
    }
  }
  return a.size() - i < b.size() - k;
}
std::string wrong(const std::string &r) { return r.compare(0, 7, "error: ") == 0 ? r.substr(7) : r; }

} // namespace

void VddWin::set(std::initializer_list<std::pair<const char *, Json>> l) {
  for (const auto &[k, v] : l) state_.set(k, v);
  on_.change();
}

// Is the driver there, and are our tasks? At start, which switches a monitor left on by a crash off.
void VddWin::check(Next done) {
  on_.script("vdd-status", {}, false, 30000, safe([this, done = std::move(done)](const std::string &why, const std::string &out) {
    const auto end = [done] { if (done) done(); };
    const std::string text = js::trim(out);
    Json r;
    if (!why.empty() || !Json::parse(text.empty() ? "{}" : text, r)) {
      set({{"checked", true}, {"message", "Couldn’t check the display driver: " + (why.empty() ? "its answer makes no sense" : why)}});
      return end();
    }
    set({{"checked", true}, {"installed", js::truthy(r["device"]) && js::truthy(r["tasks"])}, {"on", r["status"].is("OK")}});
    if (state_["installed"].yes() && state_["on"].yes() && !wanted_ && extras_.empty()) setOn(false, [end](bool, std::optional<Monitor>) { end(); });
    else end();
  }));
}

void VddWin::install(Next done) {
  const auto over = [done] { if (done) done(); };
  if (!state_["busy"].s().empty()) return over();
  set({{"busy", "install"}, {"message", ""}});
  const std::string log = file("vdd-result.txt"), zip = file("vdd-driver.zip");
  const auto end = safe([this, log, zip, over](bool ok) {
    on_.remove(log), on_.remove(zip);
    state_.set("busy", "");
    check(safe([this, ok, over] {
      // Installed, yet Windows doesn't report the device and its tasks (#116): say so, not just "Not installed".
      if (ok && !state_["installed"].yes()) set({{"message", "The display driver was installed, but Windows doesn’t report it back yet. Restart TwinDesk, or this PC, and check again"}});
      over();
    }));
  });
  const auto arm = std::make_shared<bool>(false);
  const auto failed = [this, end, arm](const std::string &why) {
    // Windows on ARM takes only drivers Microsoft signed (Virtual-Display-Driver#465). Install works again once such a one is pinned.
    state_.set("message", has(js::lower(why), "cancel") ? std::string(kDeclined)
      : *arm && has(why, "800B0109") ? "Extend isn’t available on Windows on ARM yet: Windows there accepts only Microsoft-signed display drivers, and the virtual display driver’s ARM64 build isn’t one (Virtual-Display-Driver#465)"
      : "Installing the display driver failed: " + why);
    end(false);
  };
  on_.remove(log);
  // The driver has to match Windows, not this app (an x64 one runs on ARM too): Windows is asked. 12: ARM64.
  on_.script("vdd-whoami", {}, false, 60000, safe([=](const std::string &why, const std::string &out) {
    if (!why.empty()) return failed(why);
    const std::string both = js::trim(out);
    const auto gap = std::find_if(both.begin(), both.end(), space);
    const std::string sid(both.begin(), gap), rest = js::trim(std::string(gap, both.end()));
    *arm = std::string(rest.begin(), std::find_if(rest.begin(), rest.end(), space)) == "12";
    if (sid.compare(0, 4, "S-1-") || sid.size() < 5 || !std::all_of(sid.begin() + 4, sid.end(), [](char c) { return digit(c) || c == '-'; })) return failed("couldn’t read this account’s id");
    const Driver d = *arm ? kArm : kX64;
    if (const std::string no = on_.refuse("vdd-install"); !no.empty()) return failed(no); // before anything is downloaded
    set({{"message", "Downloading the display driver…"}});
    on_.fetch(d.url, d.sha256, zip, safe([=](const std::string &why) { // here, before the prompt: through Windows' proxy (#348)
      if (!why.empty()) return failed(why);
      set({{"message", ""}});
      on_.script("vdd-install", {{"Helper", here_.program}, {"UserSid", sid}, {"Log", log}, {"File", zip}, {"Sha256", d.sha256}}, true, 300000, safe([=](const std::string &why, const std::string &) {
        if (!why.empty()) return failed(why);
        const auto r = on_.read(log);
        const std::string said = r ? js::trim(*r) : "error: the setup didn’t finish";
        if (said != "ok") return failed(wrong(said));
        state_.set("message", "");
        end(true);
      }));
    }));
  }));
}

void VddWin::remove(Next done) {
  const auto over = [done] { if (done) done(); };
  if (!state_["busy"].s().empty()) return over();
  set({{"busy", "remove"}, {"message", ""}});
  const std::string log = file("vdd-result.txt");
  const auto go = safe([this, log, over] {
    on_.script("vdd-remove", {{"Log", log}}, true, 120000, safe([this, log, over](const std::string &why, const std::string &) {
      std::string bad = why;
      if (bad.empty()) {
        const auto r = on_.read(log);
        const std::string said = r ? js::trim(*r) : "error: it didn’t finish";
        if (said != "ok") bad = wrong(said);
        if (said != "ok" && bad.empty()) bad = " ";
      }
      if (!bad.empty()) state_.set("message", has(js::lower(bad), "cancel") ? std::string(kDeclined) : "Removing the display driver failed: " + (bad == " " ? "" : bad));
      on_.remove(log);
      state_.set("busy", "");
      check(over);
    }));
  });
  if (state_["on"].yes()) setOn(false, [go](bool, std::optional<Monitor>) { go(); });
  else go();
}

// Left on, the pointer went off the screen's edge into a monitor nothing shows (#528).
void VddWin::shutdown(Next done) {
  const bool any = state_["on"].yes() || wanted_ || !extras_.empty() || mon_ || !extraMons_.empty();
  closing_ = true; // nothing switches it on again on the way out
  if (state_["installed"].yes() && any) task(false, done ? std::move(done) : [] {});
  else if (done) done();
}

// ---- how many, and how large ----

// Switches the driver on, off, or off and on, to match. Resolves when they're there.
void VddWin::setExtras(const Json &list, Next done) {
  std::vector<Extra> next;
  for (const Json &v : list.list()) next.push_back({v["slot"], v["width"].i(), v["height"].i()});
  const auto over = [done] { if (done) done(); };
  if (std::equal(next.begin(), next.end(), extras_.begin(), extras_.end(), [](const Extra &a, const Extra &b) { return a.slot.text() == b.slot.text() && a.w == b.w && a.h == b.h; })) return over();
  const bool had = !extras_.empty();
  extras_ = next;
  bool added = false;
  for (const auto &v : next) added = addMode(v.w, v.h) || added;
  setOn(wanted_, [over](bool, std::optional<Monitor>) { over(); }, added || (had && next.empty())); // the last one gone: back to one monitor, or none
}

// <monitors><count>n</count> in the driver's settings; true when it changed. They're read when the device starts.
bool VddWin::writeCount(int n) {
  auto xml = on_.read(kSettings);
  if (!xml) return false; // the driver's own count
  for (size_t p = 0; (p = xml->find("<monitors>", p)) != std::string::npos; p++) {
    Reader r{*xml, p};
    std::string was;
    r.tag("<monitors>").gap().tag("<count>").gap();
    const size_t from = r.at;
    r.number(was);
    const size_t to = r.at;
    if (!r.gap().tag("</count>").ok) continue;
    if (value(was) == n) return false;
    return on_.write(kSettings, xml->replace(from, to - from, std::to_string(n)));
  }
  return false;
}

// Before it's switched on: the size wanted has to be one of the driver's. A portrait one (a phone's) is its landscape one.
bool VddWin::addMode(int w, int h) {
  const int wide = std::max(w, h), high = std::min(w, h);
  const auto read = on_.read(kSettings);
  if (!read) return false; // the driver's own sizes
  // A size under 640 × 480 or a portrait one (older phone Extends added them) keeps the whole monitor from coming on.
  std::string xml;
  size_t kept = 0;
  bool there = false;
  for (size_t p = 0; (p = read->find("<resolution>", p)) != std::string::npos;) {
    Reader r{*read, p};
    std::string a, b;
    const size_t end = r.tag("<resolution>").gap().tag("<width>").gap().number(a).gap().tag("</width>").gap().tag("<height>").gap().number(b).gap().tag("</height>").ok ? read->find("</resolution>", r.at) : std::string::npos;
    if (end == std::string::npos) { p++; continue; }
    const size_t after = end + 13;
    if (value(a) < 640 || value(b) < 480 || value(a) < value(b)) {
      while (p > kept && space((*read)[p - 1])) p--;
      xml.append(*read, kept, p - kept), kept = after;
    }
    p = after;
  }
  xml.append(*read, kept, std::string::npos);
  const bool dropped = xml != *read;
  if (dropped && !on_.write(kSettings, xml)) return false;
  for (size_t p = 0; !there && (p = xml.find("<width>", p)) != std::string::npos; p++) {
    Reader r{xml, p};
    there = r.tag("<width>").gap().tag(std::to_string(wide)).gap().tag("</width>").gap().tag("<height>").gap().tag(std::to_string(high)).gap().tag("</height>").ok;
  }
  const size_t last = xml.find("</resolutions>");
  if (there || last == std::string::npos) return dropped;
  xml.insert(last, "    <resolution>\n            <width>" + std::to_string(wide) + "</width>\n            <height>" + std::to_string(high)
    + "</height>\n            <refresh_rate>60</refresh_rate>\n        </resolution>\n    ");
  return on_.write(kSettings, xml);
}

// ---- on and off ----

void VddWin::task(bool on, Next then) {
  if (on && closing_) return then();
  const std::vector<std::string> c{here_.schtasks, "/run", "/tn", on ? "\\MacShare\\Extend on" : "\\MacShare\\Extend off"};
  on_.run(c, 15000, safe([this, c, then = std::move(then)](bool ok) {
    if (!ok) state_.set("message", "Couldn’t switch the virtual monitor: Command failed: " + c[0] + " " + c[1] + " " + c[2] + " " + c[3]);
    then();
  }));
}

// done once the monitor is there or gone, or the time is up. With added ones the driver stays on for them.
void VddWin::setOn(bool on, Done done, bool force) {
  wanted_ = on;
  if (!done) done = [](bool, std::optional<Monitor>) {};
  if (!state_["installed"].yes()) return done(false, {});
  if (extras_.empty() && !force) { // one monitor, as before there were added ones
    writeCount(1);
    return task(on, safe([this, on, done] { turn(on, loop_.now() + 20000, false, done); }));
  }
  const int n = count();
  const bool again = (writeCount(std::max(1, n)) || force) && state_["on"].yes() && n > 0;
  const auto start = safe([this, done, n] {
    task(true, safe([this, done, n] {
      // Not on the desktop yet: Windows may show them as a Duplicate of another monitor: the helper extends them.
      until([this, n] { return int(mon_.has_value()) + int(extraMons_.size()) == n; }, loop_.now() + 20000, false,
        [this](Next then) { on_.helper("displayExtend", Json{{"monitor", kMonitor}}, [then](const std::string &, const Json &) { then(); }); },
        safe([this, done](bool ok) {
          if (ok) set({{"on", true}});
          else set({{"on", true}, {"message", "The virtual monitor didn’t appear"}});
          sizeExtras(0, safe([this, done, ok] { done(ok || mon_, mon_); }));
        }));
    }));
  });
  if (!again && n) return start();
  task(false, safe([this, done, n, start] {
    until([this] { return extraMons_.empty() && !mon_; }, loop_.now() + 15000, true, nullptr, safe([this, done, n, start](bool) {
      if (n) return start();
      set({{"on", false}});
      done(true, {});
    }));
  }));
}

// A size added to the driver's settings is read when it starts.
void VddWin::restart(Next done) {
  setOn(wanted_, [done](bool, std::optional<Monitor>) { done(); }, true);
}

// Looks at the driver's monitors until test() is true or the time is up; true when it was.
void VddWin::until(std::function<bool()> test, int64_t end, bool all, std::function<void(Next)> miss, std::function<void(bool)> then) {
  find(safe([=](bool, std::optional<Monitor>) {
    if (test()) return then(true);
    const auto next = safe([=] {
      if (loop_.now() > end) return then(false);
      loop_.after(500, safe([=] { until(test, end, all, miss, then); }));
    });
    if (miss) miss(next);
    else next();
  }), all);
}

void VddWin::turn(bool on, int64_t end, bool again, Done done) {
  find(safe([=](bool known, std::optional<Monitor> m) {
    const auto look = safe([=](bool tried) {
      if (known && m.has_value() == on) return set({{"on", on}}), done(true, m);
      const auto next = safe([=] {
        if (loop_.now() > end) {
          set({{"message", on ? "The virtual monitor didn’t appear" : "The virtual monitor didn’t go away"}});
          return done(false, {});
        }
        loop_.after(500, safe([=] { turn(on, end, tried, done); }));
      });
      // Windows remembers a Duplicate for each set of monitors; the helper extends only then.
      if (on) on_.helper("displayExtend", Json{{"monitor", kMonitor}}, [next](const std::string &, const Json &) { next(); });
      else next();
    });
    if (!on && known && m && !again && loop_.now() > end - 14000) return task(false, [look] { look(true); }); // still there after 6 s: once more
    look(again);
  }));
}

// Extend's monitor, in physical pixels. The driver's others are the added ones, in their names' order.
void VddWin::find(std::function<void(bool, std::optional<Monitor>)> done, bool all) {
  on_.helper("displays", Json(), safe([this, done = std::move(done), all](const std::string &why, const Json &r) {
    if (!why.empty()) return done(false, {});
    std::vector<Monitor> mons;
    for (const Json &d : r["displays"].list())
      if (has(js::lower(d["adapter"].s()), kAdapter)) mons.push_back({d["name"].s(), d["x"].num(), d["y"].num(), d["width"].num(), d["height"].num()});
    std::stable_sort(mons.begin(), mons.end(), [](const Monitor &a, const Monitor &b) { return before(a.name, b.name); });
    const bool first = (extras_.empty() && !all) || wanted_; // one monitor: Extend's, whatever is wanted
    mon_ = first && !mons.empty() ? std::optional<Monitor>(mons[0]) : std::nullopt;
    extraMons_.clear();
    if (all) extraMons_.assign(mons.begin() + int(mon_.has_value()), mons.end());
    else if (!extras_.empty()) for (size_t k = wanted_; k < mons.size() && extraMons_.size() < extras_.size(); k++) extraMons_.push_back(mons[k]);
    done(true, mon_);
  }));
}

void VddWin::sizeExtras(size_t k, Next then) {
  for (; k < extraMons_.size() && k < extras_.size(); k++) {
    const Monitor &m = extraMons_[k];
    const Extra &v = extras_[k];
    if (m.w == v.w && m.h == v.h) continue;
    return on_.helper("displayMode", Json{{"name", m.name}, {"width", v.w}, {"height", v.h}}, safe([this, k, then](const std::string &, const Json &) { sizeExtras(k + 1, then); })); // else it keeps its size
  }
  then();
}

Json VddWin::extrasView() const {
  Json l = Json::List{};
  for (size_t k = 0; k < extraMons_.size(); k++) {
    const Monitor &m = extraMons_[k];
    Json o;
    if (k < extras_.size()) o.set("slot", extras_[k].slot);
    o.set("name", m.name), o.set("x", m.x), o.set("y", m.y), o.set("width", m.w), o.set("height", m.h);
    l.push(o);
  }
  return l;
}

void VddWin::setMode(const Monitor &m, int w, int h, Found done) {
  on_.helper("displayMode", Json{{"name", m.name}, {"width", w}, {"height", h}}, safe([this, done = std::move(done)](const std::string &, const Json &) {
    find([done](bool, std::optional<Monitor> n) { done(std::move(n)); });
  }));
}

void VddWin::join(PcScreen::Hooks &h) {
  h.windows = true;
  h.virtualState = [this] { return PcScreen::Virtual{state_["installed"].yes(), state_["checked"].yes(), "", state_["on"].yes(), mon_}; };
  h.addMode = [this](int w, int ht) { return addMode(w, ht) && wanted_; }; // off: it reads them when it starts
  h.virtualRestart = [this](Next fn) { restart(std::move(fn)); };
  h.virtualOn = [this](bool on, Found fn) { setOn(on, [fn](bool, std::optional<Monitor> m) { fn(std::move(m)); }); };
  h.virtualFind = [this](Found fn) { find([fn](bool, std::optional<Monitor> m) { fn(std::move(m)); }); };
  h.virtualSize = [this](const Monitor &m, int w, int ht, Next fn) { setMode(m, w, ht, [fn](std::optional<Monitor>) { fn(); }); };
}

} // namespace td
