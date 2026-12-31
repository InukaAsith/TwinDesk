// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A window's picture and ffmpeg's output, as test/phonepicture.js says them; `real`: a file of HEVC through the real one.
#include "../phonepicture.h"
#include <fstream>
#include <iostream>
#include <iterator>

using namespace td;

namespace {
Json said = Json::List{};
void say(Json v) { said.push(std::move(v)); }
std::string hex(const std::string &b) {
  static const char *const d = "0123456789abcdef";
  std::string o;
  for (const char c : b) o += d[uint8_t(c) >> 4], o += d[c & 15];
  return o;
}
std::string bytes(const std::string &h) {
  std::string o;
  for (size_t i = 0; i + 1 < h.size(); i += 2) o += char(std::stoi(h.substr(i, 2), nullptr, 16));
  return o;
}
struct Fake final : PhonePicture::Run {
  std::function<void(const std::string &)> out, ended;
  void write(std::string b) override { say(Json::List{"write", hex(b)}); }
};
Json frame(const Scrcpy::Frame &f) { return Json::List{"out", f.config, f.key, double(f.pts), hex(f.data)}; }

int real(const char *file) { // each packet that comes, a line; then how it ended
  Loop loop;
  std::ifstream in(file, std::ios::binary);
  const std::string all((std::istreambuf_iterator<char>(in)), {});
  int n = 0;
  PhonePicture p(PhonePicture::real(loop, [](const std::string &s) { std::cerr << s << '\n'; }), [&](Scrcpy::Frame &&f) { std::cout << frame(f).text() << '\n', n++; }, true);
  std::string why;
  p.h264([&](const std::string &w) { why = w, loop.stop(); });
  if (!all.empty()) p.frame({false, true, 0, all});
  std::function<void(int)> look = [&](int was) { // no more came for a while
    loop.after(1500, [&, was] { n && n == was ? loop.stop() : look(n); });
  };
  look(0);
  loop.after(20000, [&] { loop.stop(); });
  loop.run();
  std::cout << Json{{"why", why}}.text() << '\n';
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 1) return real(argv[1]);
  std::unique_ptr<PhonePicture> p;
  Fake *run = nullptr;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    const std::string &what = m.at(0).s();
    said = Json::List{};
    if (what == "new")
      p = std::make_unique<PhonePicture>([&](std::vector<std::string> c, std::function<void(const std::string &)> out, std::function<void(const std::string &)> ended) {
        Json l = Json::List{};
        for (const auto &x : c) l.push(x);
        say(Json::List{"spawn", l});
        auto r = std::make_unique<Fake>();
        r->out = std::move(out), r->ended = std::move(ended), run = r.get();
        return r;
      }, [](Scrcpy::Frame &&f) { say(frame(f)); }, m.at(1).yes());
    if (what == "frame") p->frame({m.at(1).yes(), m.at(2).yes(), int64_t(m.at(3).num()), bytes(m.at(4).s())});
    if (what == "h264") p->h264([](const std::string &w) { say(Json::List{"ended", w}); });
    if (what == "piece") std::function<void(const std::string &)>(run->out)(bytes(m.at(1).s()));
    if (what == "over") std::function<void(const std::string &)>(run->ended)(m.at(1).s());
    if (what == "nals") {
      Json l = Json::List{};
      for (const size_t i : H264Units::nals(bytes(m.at(1).s()))) l.push(double(i));
      say(l);
    }
    std::cout << said.text() << '\n';
  }
}
