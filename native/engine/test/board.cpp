// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's real clipboard through board.h, for board.js: one question a line in, its answer out, and copies as
// they're seen.
#include "../board.h"
#include "../crypto.h"
#include "../js.h"
#include <chrono>
#include <iostream>
#include <unistd.h>

using namespace td;

int main() {
  Loop loop;
  const auto one = [](const char *k, Json v) {
    Json m = Json({});
    m.set(k, std::move(v));
    return m;
  };
  const auto say = [](const Json &m) { std::cout << m.text() << std::endl; };
  const auto board = systemBoard(loop, [&](const Clip::Copy &c) { say(Json{{"copied", true}, {"concealed", c.concealed}, {"remote", c.remote}, {"initial", c.initial}}); });
  const auto look = [](const Board::Look &p, bool all) -> Json {
    if (!p) return Json();
    Json m = Json{{"w", p->w}, {"h", p->h}, {"look", p->look}, {"size", double(p->png.size())}};
    if (all) m.set("png", js::base64(p->png));
    return m;
  };
  const auto op = [&](const Json &m) {
    const std::string &op = m["op"].s();
    const auto text = [&](const std::optional<std::string> &t) { say(one("text", t ? Json(*t) : Json())); };
    const auto ok = [&](bool good) { say(one("ok", good)); };
    if (op == "text") board->text(text);
    else if (op == "remote") board->remoteText(text);
    else if (op == "info") board->info([&](Board::Info i) { say(Json{{"concealed", i.concealed}, {"remote", i.remote}}); });
    else if (op == "formats") board->formats([&](const std::vector<std::string> &l) {
      Json x = Json::List{};
      for (const std::string &f : l) x.push(f);
      say(one("formats", x));
    });
    else if (op == "picture") board->picture([&](const Board::Look &p) { say(one("picture", look(p, true))); });
    else if (op == "put") board->putText(m["text"].s(), ok);
    else if (op == "put picture") {
      board->decode(std::make_shared<const std::string>(js::unbase64(m["png"].s())), [&](const Board::Look &p) {
        if (!p) return ok(false);
        board->putPicture(p, [&, p](bool good) { say(Json{{"ok", good}, {"picture", look(p, false)}, {"thumb", p->thumb}}); });
      });
    } else if (op == "held") { // the longest this thread is kept from anything else while a big picture comes and goes
      const auto last = std::make_shared<std::chrono::steady_clock::time_point>(), start = std::make_shared<std::chrono::steady_clock::time_point>();
      const auto most = std::make_shared<double>(0);
      const auto done = std::make_shared<bool>(false);
      const auto tick = std::make_shared<std::function<void()>>();
      const auto ms = [](auto d) { return std::chrono::duration<double, std::milli>(d).count(); };
      auto png = std::make_shared<const std::string>(js::unbase64(m["png"].s()));
      *start = *last = std::chrono::steady_clock::now();
      *tick = [&, last, most, done, tick, ms] {
        const auto now = std::chrono::steady_clock::now();
        *most = std::max(*most, ms(now - *last)), *last = now;
        if (!*done) loop.after(1, *tick);
      };
      loop.after(1, *tick);
      board->decode(std::move(png), [&, most, done, start, ms, tick](const Board::Look &p) {
        board->putPicture(p, [&, most, done, start, ms, tick](bool) {
          board->picture([&, most, done, start, ms, tick](const Board::Look &) {
            *done = true, (*tick)(), *tick = nullptr;
            say(Json{{"most", *most}, {"took", ms(std::chrono::steady_clock::now() - *start)}});
          });
        });
      });
    } else if (op == "watch") board->watch(m["on"].yes()), ok(true);
  };
  std::string in;
  loop.watch(0, false, [&](bool, bool) {
    char b[65536];
    const ssize_t n = read(0, b, sizeof b);
    if (n <= 0) return loop.stop();
    in.append(b, size_t(n));
    for (size_t at; (at = in.find('\n')) != std::string::npos;) {
      Json m;
      if (Json::parse(in.substr(0, at), m)) op(m);
      in.erase(0, at + 1);
    }
  });
  loop.run();
}
