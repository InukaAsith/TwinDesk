// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "screenlook.h"
#include <cmath>
#include <cstdio>

namespace td {

void ScreenLook::opened(const std::string &peer, const Json &r) {
  if (!mac_ || session_) return;
  name_ = peer;
  if (peer.empty()) return wait("Waiting for the other computer…"), void(as_ = true);
  wait(r && !r["on"].yes() && r["remote"].yes() ? "Starting " + peer + "’s screen…" : "Choose what to share in TwinDesk on " + peer), as_ = true;
}
void ScreenLook::gone() {
  if (!mac_) return;
  session_ = seen_ = false, name_.clear();
  wait("Waiting for the other computer…");
}
void ScreenLook::info(const std::string &name) {
  if (mac_) return;
  name_ = name;
  if (!session_) wait(named("Waiting for {name}…", "Waiting for the other computer…"), Json{{"name", name_}});
}
void ScreenLook::offer() {
  session_ = true, seen_ = false;
  if (mac_) return wait("Connecting…");
  wait(named("Connecting to {name}…", "Connecting to the other computer…"), Json{{"name", name_}});
}
void ScreenLook::line(const std::string &s) {
  if (!session_) return;
  if (s == "failed" || (mac_ && s == "disconnected")) wait("Reconnecting…");
  else if (mac_) return s == "connected" && seen_ ? wait("") : void(); // else the next picture takes it away
  else if (s == "disconnected") wait("The video connection was interrupted…");
  else if (s == "connected" && seen_) wait("");
}
void ScreenLook::picture() { seen_ = true, wait(""); }
void ScreenLook::failed(const std::string &error) { session_ = true, seen_ = false, wait(mac_ ? "Could not show the screen: {error}" : "Could not start the video: {error}", Json{{"error", error}}); }
void ScreenLook::stop() {
  session_ = seen_ = false;
  wait(named("{name} stopped sharing", "The other computer stopped sharing"), Json{{"name", name_}});
}
// While its picture isn't here, what is happening.
void ScreenLook::remote(const Json &r) {
  remote_ = r;
  if (mac_ || session_ || !r) return;
  if (r["on"].yes()) wait(named("Waiting for {name}…", "Waiting for the picture…"), Json{{"name", name_}});
  else wait(r["remote"].yes() ? "Starting the screen over there…" : "Not sharing. Turn on sharing over there.");
}

Json ScreenLook::over(const std::function<std::string(const std::string &, const Json &)> &t, const Json &settings, const Json &st) const {
  Json o{{"wait", wait_.empty() ? Json() : Json{{"text", as_ ? wait_ : t(wait_, vars_)}, {"close", t("Close", Json())}}}};

  // The bar. No state from there (an older app): only what works here.
  const Json &r = remote_;
  const bool on = r && r["on"].yes(), can = on && r["remote"].yes();
  Json l = Json::List{};
  const auto button = [&](const char *id, const char *text, bool lit, bool off) { l.push(Json{{"id", id}, {"text", t(text, Json())}, {"on", lit}, {"off", off}}); };
  for (const auto &[id, text] : {std::pair("extend", "Extend"), std::pair("mirror", "Mirror")})
    for (const Json &m : r["modes"].list()) if (m.is(id)) { button(id, text, on && r["mode"].is(id), !can); break; }
  if (mac_ || !l.list().empty()) l.push(Json());
  button("fg", "Frame generation", settings["framegen"].yes(), false);
  button("pin", "Keep on top", false, false);
  button("full", "Full screen", false, false);
  if (on || mac_) l.push(Json());
  if (on) button("stop", "Stop", false, !can);
  const std::string side = settings["bar"].s();
  o.set("bar", Json{{"side", side.empty() ? "top" : side}, {"buttons", l}, {"hide", t("Hide bar", Json())}});

  if (mac_) o.set("mac", true);

  o.set("framegen", settings["framegen"].yes());

  if (numbers_) {
    std::string s;
    if (!session_) s = t("no video session", Json());
    else if (!st) s = t("waiting for video…", Json());
    else {
      const auto whole = [&](const char *k) { return st[k].kind() == Json::Number ? Json(std::round(st[k].num())) : Json("?"); };
      const auto fixed = [&](const char *k, int n) -> Json {
        if (st[k].kind() != Json::Number) return "?";
        char b[40];
        snprintf(b, sizeof b, "%.*f", n, st[k].num());
        return b;
      };
      const Json v{{"width", whole("width")}, {"height", whole("height")}, {"fps", whole("fps")}, {"mbps", fixed("mbps", 1)}, {"codec", st["codec"] ? st["codec"] : Json("?")}, {"decoder", st["decoder"] ? st["decoder"] : Json("?")},
        {"hardware", st["hw"].yes() ? t(" (hw)", Json()) : ""}, {"buffer", fixed("bufferMs", 0)}, {"decode", fixed("decodeMs", 1)}, {"processing", fixed("delayMs", 0)}, {"rtt", whole("rttMs")}, {"lost", whole("lost")}, {"nack", whole("nack")},
        {"pli", whole("pli")}, {"dropped", whole("dropped")}, {"freezes", whole("freezes")}, {"keyframes", whole("keyframes")}};
      for (const char *k : {"{width}×{height}  {fps} fps  {mbps} Mbps", "{codec}  decoder {decoder}{hardware}", "jitter buffer {buffer} ms  decode {decode} ms  rx→decoded {processing} ms",
                            "network RTT {rtt} ms  lost {lost}  nack {nack}  pli {pli}", "dropped {dropped}  freezes {freezes}  keyframes {keyframes}"}) s += (s.empty() ? "" : "\n") + t(k, v);
    }
    o.set("numbers", s);
  }

  const auto mb = [](double n) {
    char b[40];
    snprintf(b, sizeof b, "%.*f MB", n < 10485760 ? 1 : 0, n / 1048576);
    return std::string(b);
  };
  if (const Json &c = files_["current"]; c) {
    const double size = c["size"].num(), sent = c["sent"].num();
    o.set("drop", Json{{"kind", ""}, {"text", t(c["count"].num() > 1 ? "Sending {name} ({index} of {count}), {percent}%  {sent} / {size}" : "Sending {name}, {percent}%  {sent} / {size}",
      Json{{"name", c["name"]}, {"index", c["index"].num() + 1}, {"count", c["count"]}, {"percent", size > 0 ? std::floor(sent / size * 100) : 100.0}, {"sent", mb(sent)}, {"size", mb(size)}})}});
  } else if (const Json &e = files_["last"]; e) {
    std::string text = e["text"].s();
    if (e["messageKey"]) {
      Json v{{"name", peer_}, {"Name", peer_}};
      for (const auto &[k, x] : e["messageVars"].map()) v.set(k, x);
      text = t(e["messageKey"].s(), v);
    }
    const std::string name = e["itemCount"].num() > 1 ? t("{count} items", Json{{"count", e["itemCount"]}}) : e["name"].s();
    o.set("drop", Json{{"kind", e["ok"].yes() ? "ok" : "bad"}, {"text", (name.empty() ? "" : name + ": ") + text}});
  }
  return o;
}

} // namespace td
