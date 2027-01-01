// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appapi.h"
#include "program.h"
#include <filesystem>
#include <fstream>

namespace td {

namespace fs = std::filesystem;

AppApi::AppApi(const AppPart &part, Hooks h) : p_(part), h_(std::move(h)), file_((p_.data / "local-api.json").u8string()) {
  const bool several = bool(p_.peers);
  const PairFeatures all = pairFeatures(false);
  ControlApi::Hooks c;
  for (const PairFeature &f : all) {
    Ids ways;
    for (const char *d : {"out", "in"}) if (!f.dir(d).empty()) ways.push_back(d);
    c.features.emplace_back(f.name, ways);
  }
  c.known = [this, several] { return several ? ids() : Ids{ControlApi::kPeer}; };
  c.selected = [this, several] { return several ? h_.selected() : ControlApi::kPeer; };
  c.get = [this, several, all](const std::string &id, const std::string &feature, const std::string &dir) {
    if (several) return h_.pairs.may(id, feature.c_str(), dir == "out");
    for (const PairFeature &f : all) if (const PairPath &p = f.dir(dir); f.name == feature && !p.empty()) return p_.settings()[p[0]][p[1]].yes();
    return false;
  };
  c.set = [this](const std::string &id, const std::string &feature, const std::string &dir, bool on) { h_.pairs.set(id, feature, dir, on); };
  c.audio = [this] { return p_.settings()["audio"]; };
  c.setAudio = [this](const Json &partial) { h_.set("audio", partial); };
  if (several) c.reapplyAudio = h_.sound;
  c.kvm = [this, several] {
    const KvmInput::Seen &s = h_.kvm.seen();
    const std::string mode = s.view["mode"].s().empty() ? "home" : s.view["mode"].s();
    return std::pair(mode, several ? s.partner : mode == "home" ? "" : ControlApi::kPeer);
  };
  control_ = std::make_unique<ControlApi>(std::move(c));

  LocalApi::Hooks a;
  a.file = file_, a.control = control_.get(), a.clipboard = h_.clipboard, a.log = p_.log;
  a.status = [this](const Reply &r) {
    const auto c = p_.peer();
    r(true, Json{{"connected", bool(c)}, {"device", c ? c->name : ""}});
  };
  a.taskAlerts = h_.tasks;
  if (several) a.send = [](const std::vector<std::string> &, const Reply &r) { r(true, Json()); }; // the window's Send files; not here yet
  else a.send = [this](const std::vector<std::string> &paths, const Reply &r) { h_.send(paths, [r](const std::string &went) { r(true, went.empty() ? Json() : Json(went)); }); };
  if (several) {
    layout_ = std::make_unique<LayoutApi>();
    layout_->there = [this](const std::function<void()> &fn) { h_.kvm.mesh([&](MeshKvm &, LayoutSync &l) { layout_->sync = &l, fn(); }); };
    layout_->cursor = [this](const std::string &id) { return h_.pairs.may(id, "cursor", true) && h_.pairs.may(id, "cursor", false); };
    layout_->setCursor = [this](const std::string &id, bool on) {
      if (id != h_.self) h_.pairs.set(id, "cursor", "out", on), h_.pairs.set(id, "cursor", "in", on);
    };
    layout_->known = [this] { Ids l = ids(); return l.insert(l.begin(), h_.self), l; };
    a.layout = layout_.get();
    if (h_.debug) a.debug = [this](const std::string &what, const Json &body, const Reply &r) { h_.debug->api(what, body, [r](Json v) { r(true, std::move(v)); }); };
  }
  api_ = std::make_unique<LocalApi>(p_.loop, std::move(a));
}

Ids AppApi::ids() const {
  Ids l;
  const Json all = h_.peers();
  for (const Json &p : all.list()) l.push_back(p["id"].s());
  return l;
}
// bin/twindesk-notify: runs shared/twindesk-notify.js with this program, so a terminal needs no Node.js.
std::string AppApi::launcher() const {
  try {
    const fs::path bin = p_.data / "bin", script = bin / "twindesk-notify.js";
    const std::string self = Program::self();
    if (self.empty()) return "";
    fs::create_directories(bin);
    const auto put = [](const fs::path &at, const std::string &text) {
      std::ofstream f(at, std::ios::binary | std::ios::trunc);
      f << text;
      f.close();
      if (!f) throw std::runtime_error("couldn't write " + at.u8string());
    };
    std::ifstream f(p_.app / ".." / "shared" / "twindesk-notify.js", std::ios::binary);
    if (!f) throw std::runtime_error("no twindesk-notify.js");
    put(script, std::string(std::istreambuf_iterator<char>(f), {}));
#ifdef _WIN32
    const fs::path at = bin / "twindesk-notify.cmd";
    put(at, "@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n\"" + self + "\" \"%~dp0twindesk-notify.js\" %*\r\n");
#else
    const fs::path at = bin / "twindesk-notify";
    const auto quoted = [](const std::string &s) {
      std::string o = "'";
      for (const char c : s) c == '\'' ? o += "'\\''" : o += c;
      return o + "'";
    };
    put(at, "#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec " + quoted(self) + " " + quoted(script.u8string()) + " \"$@\"\n");
    fs::permissions(at, fs::perms(0755));
#endif
    return at.u8string();
  } catch (const std::exception &e) {
    p_.log(std::string("[api] launcher: ") + e.what());
    return "";
  }
}
void AppApi::apply() {
  const bool on = p_.settings()["app"]["localApi"].yes();
  if (on != api_->on()) on ? void((api_->start(), notify_ = launcher())) : api_->stop();
  p_.push();
}

Json AppApi::get(const std::string &what) const {
  return what == "layout" ? layout_ ? layout_->get() : Json() : what == "pair" ? control_->pairs() : what == "audio" ? control_->audio() : what == "kvm" ? control_->kvm() : Json();
}
Json AppApi::post(const std::string &what, const Json &body, std::string &wrong) {
  if (what == "layout" && !layout_) return wrong = "not in Multi-device", Json();
  if (what != "layout" && what != "pair" && what != "audio") return wrong = "No such thing", Json();
  ControlApi::Done d = what == "layout" ? layout_->set(body) : what == "pair" ? control_->setPair(body) : control_->setAudio(body);
  return wrong = d.error, d.body;
}

} // namespace td
