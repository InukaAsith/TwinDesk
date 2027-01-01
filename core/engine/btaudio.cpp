// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "btaudio.h"
#include "jstext.h"
#include <cstring>

namespace td {
namespace {

constexpr int kRetryMs[] = {3000, 10000, 30000, 60000};
constexpr char kSource[] = "0000110a-0000-1000-8000-00805f9b34fb"; // the phone's side: it sends the sound
std::string small(const std::string &s) { return js::lower(js::trim(s)); }
bool address(const std::string &s) {
  return s.size() == 17 && std::all_of(s.begin(), s.end(), [](char c) { return (c >= '0' && c <= ':') || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f'); });
}
std::string big(std::string s) {
  for (char &c : s) if (c >= 'a' && c <= 'z') c = char(c - 32);
  return s;
}
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> l;
  for (size_t at = 0; at <= s.size();) {
    const size_t end = std::min(s.find('\n', at), s.size());
    l.push_back(js::trim(s.substr(at, end - at))), at = end + 1;
  }
  return l;
}

} // namespace

void BtAudio::closed() { phone_ = Json(), apply(); }

void BtAudio::hubState(const Json &m) {
  if (!js::truthy(m)) return;
  const Json &bt = m["bt"];
  const Json was = phone_ ? phone_["name"] : Json();
  phone_ = Json{{"name", js::cut(js::orNone(bt["name"]), 100)}, {"bonded", bt["bonded"].kind() == Json::Bool ? bt["bonded"] : Json()}};
  if (was.text() != phone_["name"].text() || is("needs-pair") || is("choose")) apply();
}

void BtAudio::said(const std::string &s) {
  if (s == "opened") set("playing");
  else if (is("playing")) retry("the phone went"); // dropped: again in a moment
}

void BtAudio::apply() {
  loop_.cancel(timer_), timer_ = 0;
  if (!enabled() || !connected()) {
    tries_ = 0;
    if (is("off")) return;
    set("off"); // first: its 'closed' isn't a drop
    return on_.close([](const std::string &) {});
  }
  if (is("playing") || is("connecting")) return;
  set("looking");
  on_.list([this, alive = alive_](const std::string &why, const Json &l) {
    if (!*alive) return;
    if (!why.empty()) return error_ = why, set("unavailable");
    devices_ = l.kind() == Json::Array ? l : Json(Json::List{});
    const Json now = on_.phone();
    if (!enabled() || !connected()) return apply();
    const std::string saved = on_.cfg()["phoneBtDevice"].s(), name = small(!phone_["name"].s().empty() ? phone_["name"].s() : now["name"].s());
    // Never just the first one: that may be another phone paired before.
    const Json *d = nullptr;
    for (const Json &x : devices_.list()) if (!d && x["id"].is(saved.c_str())) d = &x;
    for (const Json &x : devices_.list()) if (!d && !name.empty() && small(js::str(x["name"])) == name) d = &x;
    if (!d) return set(devices_.list().empty() ? "needs-pair" : "choose");
    connect(std::string((*d)["id"].s()));
  });
}

void BtAudio::pick(const std::string &id) {
  if (std::none_of(devices_.list().begin(), devices_.list().end(), [&](const Json &d) { return d["id"].is(id.c_str()); })) return;
  on_.keep(id);
  tries_ = 0;
  set("looking");
  on_.close([this, id, alive = alive_](const std::string &) { if (*alive) connect(id); });
}

void BtAudio::connect(const std::string &id) {
  id_ = id;
  if (!on_.cfg()["phoneBtDevice"].is(id.c_str())) on_.keep(id);
  set("connecting");
  on_.open(id, [this, alive = alive_](const std::string &why) {
    if (!*alive) return;
    if (!why.empty()) return retry(why);
    tries_ = 0, error_.clear(), set("playing");
  });
}

void BtAudio::retry(const std::string &why) {
  error_ = js::cut(why, 160);
  set("failed");
  const size_t k = tries_++;
  loop_.cancel(timer_), timer_ = 0;
  if (k < std::size(kRetryMs)) timer_ = loop_.after(kRetryMs[k], [this] {
    timer_ = 0;
    if (enabled() && connected()) state_ = "off", apply();
  });
}

void BtAudio::stop() {
  loop_.cancel(timer_), timer_ = 0;
  set("off");
  on_.close([](const std::string &) {});
}

Json BtAudio::view() const {
  const Json now = on_.phone();
  const auto d = std::find_if(devices_.list().begin(), devices_.list().end(), [&](const Json &x) { return x["id"].is(id_.c_str()); });
  const std::string phone = !phone_["name"].s().empty() ? phone_["name"].s() : !now["name"].s().empty() ? now["name"].s() : "the phone",
    dev = d != devices_.list().end() && js::truthy((*d)["name"]) ? js::str((*d)["name"]) : phone;
  const std::string text = is("looking") ? "Looking for it…" : is("connecting") ? "Connecting to " + dev + "…" : is("playing") ? dev + "’s sound plays here"
    : is("choose") ? "Which of the paired devices is the phone?" : is("needs-pair") ? "Not paired with " + phone + " over classic Bluetooth: pair them in Bluetooth settings first"
    : is("failed") ? "Didn’t connect: " + (error_.empty() ? "the phone didn’t answer" : error_) + ". Trying again…" : is("unavailable") ? (error_.empty() ? "Bluetooth is off on this computer" : error_) : "";
  return Json{{"on", enabled()}, {"state", state_}, {"text", text}, {"devices", is("choose") || is("playing") ? devices_ : Json(Json::List{})}, {"device", id_}, {"bonded", phone_ ? phone_["bonded"] : Json()}};
}

// ---- BlueZ ----

void BtPlug::list(BtAudio::Listed done) {
  const auto got = [this, done, alive = alive_](const std::string &why, const std::string &out) {
    if (!*alive) return;
    if (!why.empty()) return done(why, Json());
    const auto l = std::make_shared<Look>();
    l->done = done;
    for (const std::string &x : lines(out)) {
      if (small(x.substr(0, 6)) != "device") continue;
      const size_t a = x.find_first_not_of(" \t", 6);
      if (a == x.npos || a == 6 || !address(x.substr(a, 17)) || a + 17 >= x.size() || !strchr(" \t", x[a + 17])) continue;
      l->all.emplace_back(x.substr(a, 17), js::trim(x.substr(a + 17)));
    }
    look(l, 0);
  };
  run_({"bluetoothctl", "devices", "Paired"}, 8000, [this, got, alive = alive_](const std::string &why, const std::string &out) {
    if (!*alive) return;
    if (why.empty() && out.find("Device ") != out.npos) return got("", out);
    run_({"bluetoothctl", "paired-devices"}, 8000, got); // BlueZ before 5.65
  });
}

void BtPlug::look(std::shared_ptr<Look> l, size_t k) {
  if (k == l->all.size()) return l->done("", l->found);
  run_({"bluetoothctl", "info", l->all[k].first}, 8000, [this, l, k, alive = alive_](const std::string &no, const std::string &info) {
    if (!*alive) return;
    if (no.empty() && js::lower(info).find(kSource) != info.npos) l->found.push(Json{{"id", big(l->all[k].first)}, {"name", l->all[k].second}});
    look(l, k + 1);
  });
}

void BtPlug::path(const std::string &mac, std::function<void(const std::string &, const std::string &)> done) { // /org/bluez/hci0/dev_AA_BB_CC_DD_EE_FF, any adapter
  std::string tail = "/dev_" + big(mac);
  std::replace(tail.begin(), tail.end(), ':', '_');
  run_({"busctl", "--system", "tree", "--list", "org.bluez"}, 8000, [tail, done](const std::string &why, const std::string &out) {
    if (!why.empty()) return done(why, "");
    for (const std::string &l : lines(out)) if (l.size() >= tail.size() && l.compare(l.size() - tail.size(), tail.size(), tail) == 0) return done("", l);
    done("BlueZ doesn’t know that device", "");
  });
}

void BtPlug::open(const std::string &id, BtAudio::Done done) {
  if (!address(id)) return done("not a Bluetooth address");
  path(id, [this, id, done, alive = alive_](const std::string &why, const std::string &p) {
    if (!*alive) return;
    if (!why.empty()) return done(why);
    run_({"gdbus", "call", "--system", "--dest", "org.bluez", "--object-path", p, "--method", "org.bluez.Device1.ConnectProfile", kSource}, 30000, [this, id, done, alive](const std::string &no, const std::string &) {
      if (!*alive) return;
      if (!no.empty()) return done(no);
      open_ = id, said_("opened"), done("");
    });
  });
}

void BtPlug::close(BtAudio::Done done) {
  const std::string id = std::exchange(open_, "");
  if (id.empty()) return done("");
  const auto over = [this, done, alive = alive_](const std::string &why, const std::string &) { if (*alive) said_("closed"), done(why); };
  path(id, [this, over, alive = alive_](const std::string &why, const std::string &p) {
    if (!*alive) return;
    if (!why.empty()) return over(why, "");
    run_({"gdbus", "call", "--system", "--dest", "org.bluez", "--object-path", p, "--method", "org.bluez.Device1.DisconnectProfile", kSource}, 8000, over);
  });
}

} // namespace td
