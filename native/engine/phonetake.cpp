// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonetake.h"
#include "js.h"

namespace td {

PhoneTake::PhoneTake(Loop &loop, const std::string &program, const std::string &ip, int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone)
    : child_(loop, {program, "take"}, [bytes = std::move(bytes), gone](const Json &m) {
        if (m["say"].is("video")) return bytes(js::unbase64(m["data"].s()));
        if (m["say"].is("failed")) gone();
      }, gone, 16u << 20) {
  child_.say(Json{{"op", "take"}, {"ip", ip}, {"port", port}, {"key", key}});
}
void PhoneTake::tell(std::string_view b) { child_.say(Json{{"op", "tell"}, {"data", js::base64(b)}}); }

PhoneHear::PhoneHear(Loop &loop, const std::string &program, const std::string &ip, int port, int ms, const std::string &key, std::function<void(bool)> on)
    : child_(loop, {program}, [this, on](const Json &m) {
        if (m["t"].is("audio.ice")) joined_ = true;
        if (!joined_ || !m.has("receiving") || m["receiving"].yes() == heard_) return;
        on(heard_ = !heard_);
      }, [this, on] { if (std::exchange(heard_, false)) on(false); }) {
  child_.say(Json{{"t", "open"}, {"id", ""}});
  child_.say(Json{{"t", "audio.offer"}, {"id", ""}, {"dir", "m2w"}, {"session", 1}, {"at", ip}, {"lane", Json{{"port", port}, {"key", key}, {"ms", ms}}}});
}

} // namespace td
