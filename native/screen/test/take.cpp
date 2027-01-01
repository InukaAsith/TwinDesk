// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's own screen over TdStream: a phone that isn't there sends pictures as Mirror.kt packs them, on a line that loses some
// packets; engine/nativescreen.cpp takes them through the real program. take-test <tdscreen>
#include "../../engine/crypto.h"
#include "../../engine/js.h"
#include "../../engine/nativescreen.h"
#include "../../engine/phonetake.h"
#include "tdstream.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <thread>

using namespace td;
using Clk = std::chrono::steady_clock;

static int64_t us() { return std::chrono::duration_cast<std::chrono::microseconds>(Clk::now().time_since_epoch()).count(); }
static void check(bool ok, const char *what) {
  if (!ok) printf("take: %s\n", what), exit(1);
}

// The phone: key frames carry the size and the decoder's setup before them, so each can be the first.
struct Phone {
  std::string key = randomHex(32);
  tds *t;
  std::atomic<bool> on{true};
  std::atomic<int> sent{0};
  std::mutex m;
  std::vector<std::string> told;
  std::thread thread;
  explicit Phone(int w, int fps = 60) {
    uint8_t k[32];
    for (size_t i = 0; i < 32; i++) k[i] = uint8_t(strtoul(key.substr(i * 2, 2).c_str(), nullptr, 16));
    t = tds_open(1, k, 0, fps, 8e6, 5e5, 2e7, [this] {
      tds_callbacks cb{};
      cb.ctx = this;
      cb.message = [](void *c, const uint8_t *d, size_t n) {
        auto *p = static_cast<Phone *>(c);
        std::lock_guard<std::mutex> l(p->m);
        p->told.emplace_back(reinterpret_cast<const char *>(d), n);
      };
      return cb;
    }());
    check(t, "no socket for the phone");
    thread = std::thread([this, w, fps] {
      uint32_t last = 0;
      while (on) {
        std::this_thread::sleep_for(std::chrono::microseconds(1000000 / fps - 200));
        size_t bytes = 0;
        uint32_t refs = 0;
        if (tds_get_stats(t).heard_ms > 1000 || !tds_next(t, &bytes, &refs)) continue;
        Scrcpy::Frame f;
        f.key = !last || refs != last, f.pts = us(), f.data = std::string(size_t(3000 + sent % 7 * 2500), char('a' + sent % 20));
        std::string p;
        if (f.key) {
          Scrcpy::Frame c;
          c.config = true, c.data = "setup";
          p = Packets::size(uint32_t(w), 2400) + Packets::packet(c);
        }
        p += Packets::packet(f);
        last = tds_push(t, uint32_t(us()), f.key ? 0 : last, reinterpret_cast<const uint8_t *>(p.data()), p.size());
        sent++;
      }
    });
  }
  ~Phone() { on = false, thread.join(), tds_close(t); }
  Json state(const Json &want) const { return {{"t", "phone.mirror.state"}, {"on", true}, {"w", 1080}, {"h", 2400}, {"sw", 1080}, {"sh", 2400}, {"key", want["key"]}, {"tds", Json{{"port", int(tds_port(t))}, {"key", key}, {"hands", hands}}}}; }
  bool hands = true;
};

int main(int, char **argv) {
  Loop loop;
  NativeScreens all;
  Json want;
  int pictures = 0, setups = 0, wide = 0, programs = 0, closed = 0;
  double late = 0, worst = 0;
  bool began = false;
  NativeScreen::Hooks h;
  h.peer = [] { return std::make_optional(NativeScreen::Peer{"android", false}); };
  std::vector<std::string> session; // phone.in's
  h.send = [&](const Json &m) { m["t"].is("phone.in") ? session.push_back(m.text()) : void(want = m); };
  h.waiting = [] {};
  h.size = [&](uint32_t w, uint32_t) { wide = int(w); };
  h.closed = [&](const Scrcpy::Why &) { closed++; };
  h.video = [&](Scrcpy::Frame &&f) {
    if (f.config) return void((check(f.data == "setup" && wide > 0, "a setup that isn't one"), setups++));
    check(setups > 0 && !f.data.empty() && f.data.find_first_not_of(f.data[0]) == std::string::npos, "a picture that isn't whole");
    const double ms = double(us() - f.pts) / 1000;
    pictures++, late += ms, worst = std::max(worst, ms);
  };
  h.take = [&](int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone) {
    programs++;
    return std::make_shared<PhoneTake>(loop, argv[1], "127.0.0.1", port, key, std::move(bytes), std::move(gone));
  };
  auto s = std::make_unique<NativeScreen>(loop, all, NativeScreen::Options{}, h, randomHex(16));
  s->start([&](const Scrcpy::Why *e) { began = !e; });
  check(want["tds"].yes(), "the phone isn't asked for it");

  auto phone = std::make_unique<Phone>(1080);
  s->state(phone->state(want)), s->state(phone->state(want)); // as when it's turned
  check(began && programs == 1, "two programs for one stream");
  s->key(android::Down, 29); // before the line: in the session at least, and the same number on both ways
  for (int k = 0; k < 40; k++) loop.after(400 + k * 10, [&, k] { s->key(k % 2, 30 + k); });
  int before = 0;
  loop.after(1500, [&] {
    check(pictures > 60 && wide == 1080, "too few pictures");
    printf("take: %d of %d pictures, %.1f ms late, worst %.1f\n", pictures, phone->sent.load(), late / pictures, worst);
    {
      std::lock_guard<std::mutex> l(phone->m);
      check(session.size() == 41 && phone->told == session, "what it's told isn't the same both ways");
      for (size_t k = 0; k < session.size(); k++) {
        Json m;
        check(Json::parse(session[k], m) && m["no"].i() == int(k) + 1 && m["for"].s() == want["key"].s(), "a number");
      }
    }
    phone = std::make_unique<Phone>(720, 120); // it started again
    pictures = 0, late = worst = 0;
    s->state(phone->state(want));
  });
  loop.after(2500, [&] {
    check(programs == 2 && wide == 720, "nothing after it started again");
    printf("take: 120 a second: %d of %d pictures, %.1f ms late, worst %.1f\n", pictures, phone->sent.load(), late / pictures, worst);
    check(pictures > 70, "too few pictures at 120 a second");
    // It goes back to the request by itself: TdStream's ends with it.
    Mirrored *m = all.find(want["key"].s());
    check(m, "not found for the request");
    const int n = m->stream([] {});
    before = pictures;
    Scrcpy::Frame f;
    f.key = true, f.pts = us(), f.data = "zz";
    check(m->feed(n, Packets::size(500, 1000) + Packets::packet(f)) && wide == 500 && pictures == before + 1, "the request's picture");
  });
  loop.after(3300, [&] {
    check(pictures == before + 1, "TdStream goes on beside the request");
    s->state(phone->state(want));
    check(programs == 2, "the same stream again after the request took over");
    phone = std::make_unique<Phone>(640);
    s->state(phone->state(want));
  });
  loop.after(4000, [&] {
    check(wide == 640, "nothing the third time");
    session.clear();
    s->key(android::Down, 31);
    check(session.size() == 1, "not in the session");
    s->stop(); // with pictures on their way
    check(closed == 1, "not closed");
    s.reset(), phone.reset();
    before = pictures;
  });
  loop.after(4400, [&] {
    check(pictures == before, "pictures after the end");
    loop.stop();
  });
  loop.run();
  puts("take: all well");
}
