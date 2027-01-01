// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appairplay.h"
#include "discovery.h"
#include "imgsize.h"
#include "js.h"
#include "lantype.h"
#include <cmath>

namespace td {

namespace {
#ifdef _WIN32
constexpr const char *kOs = "win32";
#else
constexpr const char *kOs = "linux";
#endif
AirPlayHost::Box box(const Json &b) { return {b["x"].num(), b["y"].num(), b["width"].num(), b["height"].num()}; }
} // namespace

class AppAirplay::Win : public AirPlayHost::Window {
public:
  Win(AppAirplay &a, const AirPlayHost::Look &k) : a_(a) {
    Pages::Want o;
    const auto from = a.p_.app / ".." / "shared" / "airplay";
    o.page = from / "viewer.html", o.preload = from / "preload-viewer.js";
    o.title = k.title, o.background = "#000000", o.frame = true, o.autoplay = true, o.taskbar = k.taskbar;
    o.at.w = 420, o.at.h = 860;
    const AirPlayHost::Box r = main();
    o.at.x = int(std::round(r.x + (r.w - o.at.w) / 2)), o.at.y = int(std::round(r.y + (r.h - o.at.h) / 2));
    at_ = {double(o.at.x), double(o.at.y), double(o.at.w), double(o.at.h)};
    Pages::Heard e;
    e.said = [this](const std::string &c, const Json &m) {
      AirPlayHost &h = *a_.host_;
      if (c == "airplay:ready") h.ready();
      else if (c == "airplay:size") h.size(m.at(0)["w"].num(), m.at(0)["h"].num());
      else if (c == "airplay:control") if (const std::string &x = m.at(0).s(); x.compare(0, 4, "key:") || !h.key(x.substr(4))) h.control(x);
    };
    e.happened = [this, me = this](const std::string &what, const Json &m) { // me: MSVC takes `this` in the inner lambda's list for the lambda
      if (what == "load" && m["at"].is("done")) // Esc leaves full screen, F11 changes it, before the page has them
        page_->run("addEventListener('keydown',(e)=>{if(e.key==='Escape'||e.key==='F11'){if(e.key==='F11')e.preventDefault();window.airplay.control('key:'+e.key)}},true)");
      if (what == "state") {
        at_ = box(m["bounds"]), inset_ = box(m["inset"]);
        if (const bool f = m["full"].yes(); f != full_) full_ = f, a_.host_->wentFull(f);
      }
      if (what == "closed") a_.p_.loop.post([a = &a_, alive = std::weak_ptr<bool>(a_.alive_), me] { if (!alive.expired() && a->win_ == me) a->host_->closed(); });
    };
    page_ = a.p_.pages.open(o, std::move(e));
    if (k.show) page_->show(true);
    if (k.full) full_ = true, page_->set("full", true);
    a.win_ = this;
  }
  ~Win() override { if (a_.win_ == this) a_.win_ = nullptr; }

  std::function<void(const Json &)> teller() override { return [t = page_->teller()](const Json &m) { t("airplay:in", m); }; }
  void title(const std::string &s) override { page_->set("title", s); }
  void show() override { page_->show(true); }
  void full(bool on) override { page_->set("full", on); }
  bool isFull() const override { return full_; }
  AirPlayHost::Box bounds() const override { return at_; }
  AirPlayHost::Box area() const override { // of the screen it's on most
    AirPlayHost::Box best = main();
    double most = 0;
    for (const Json &d : a_.p_.system()["displays"].list()) {
      const AirPlayHost::Box b = box(d["bounds"]);
      const double w = std::min(b.x + b.w, at_.x + at_.w) - std::max(b.x, at_.x), h = std::min(b.y + b.h, at_.y + at_.h) - std::max(b.y, at_.y);
      if (w > 0 && h > 0 && w * h > most) most = w * h, best = box(d["workArea"]);
    }
    return best;
  }
  void ratio(double r) override { page_->set("aspect", r); }
  void contentSize(int w, int h) override { at_.w = w + inset_.w, at_.h = h + inset_.h, place(); }
  void position(int x, int y) override { at_.x = x, at_.y = y, place(); }

private:
  void place() { page_->place({int(std::round(at_.x)), int(std::round(at_.y)), int(std::round(at_.w)), int(std::round(at_.h))}); }
  AirPlayHost::Box main() const {
    const Json &l = a_.p_.system()["displays"];
    for (const Json &d : l.list()) if (d["primary"].yes()) return box(d["workArea"]);
    return l.at(0) ? box(l.at(0)["workArea"]) : AirPlayHost::Box{0, 0, 1280, 800};
  }
  AppAirplay &a_;
  std::unique_ptr<Pages::Page> page_;
  AirPlayHost::Box at_, inset_;
  bool full_ = false;
};

AppAirplay::AppAirplay(AppPart part, std::function<std::string()> name, T t) : p_(std::move(part)) {
  AirPlayHost::Hooks h;
  h.name = std::move(name), h.t = std::move(t), h.pushState = p_.push, h.log = p_.log;
  h.opts = [this] {
    const Json &w = p_.settings()["web"];
    return AirPlayHost::Opts{!w["airplayMusic"].is(false), !w["airplaySound"].is(false), w["airplayFull"].is(true)};
  };
  h.open = [this](const AirPlayHost::Look &k) { return std::make_unique<Win>(*this, k); };
  h.display = [this]() -> std::pair<int, int> {
    const Json &l = p_.system()["displays"];
    Json d = l.at(0);
    for (const Json &x : l.list()) if (x["primary"].yes()) d = x;
    const double k = d["scaleFactor"].num(1), w = d["bounds"]["width"].num() * k, ht = d["bounds"]["height"].num() * k;
    return w > 0 && ht > 0 ? std::pair{int(std::round(w)), int(std::round(ht))} : std::pair{1920, 1080};
  };
  h.thumb = [this](const std::string &b, std::function<void(const std::string &)> done) { // the shell makes it smaller
    const auto s = imgsize::size(b);
    if (!s || !imgsize::fits(b, imgsize::kPhoto)) return done("");
    p_.window.call("image", Json{{"data", js::base64(b)}, {"ops", Json::List{Json{{"resize", Json::List{160, std::max(1, int(std::round(160.0 * s->h / s->w)))}}}}}, {"out", "png"}},
      [done = std::move(done)](const Json &x) { done(x.s().empty() ? "" : "data:image/png;base64," + x.s()); });
  };
  h.via = [](const std::string &ip) -> std::string {
    const std::string k = lantype::kindOf(lantype::ifaceFor(ip, Ifaces::list(true)), kOs, lantype::here());
    return k == "Thunderbolt" || k == "Ethernet" ? "ethernet" : k == "Wi-Fi" ? "wifi" : "";
  };
  host_ = std::make_unique<AirPlayHost>(p_.loop, p_.data, std::move(h));
}

} // namespace td
