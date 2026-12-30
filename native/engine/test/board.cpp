// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's real clipboard through board.h, for board.js: one question a line in, its answer out, and copies as
// they're seen.
#include "../board.h"
#include "../crypto.h"
#include "../js.h"
#include "lines.h"
#include <atomic>
#include <chrono>
#include <future>
#include <iostream>
#include <thread>
#ifndef _WIN32
#include <ctime>
#endif

using namespace td;

int main() {
  Loop loop;
  const auto one = [](const char *k, Json v) {
    Json m = Json({});
    m.set(k, std::move(v));
    return m;
  };
  const auto say = [](const Json &m) { std::cout << m.text() << std::endl; };
  const auto board = systemBoard(loop, [&](const Clip::Copy &c) { say(Json{{"copied", true}, {"concealed", c.concealed}, {"remote", c.remote}, {"initial", c.initial}}); }, [&](const std::string &l) { say(one("log", l)); });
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
    else if (op == "files") board->files([&](bool some) { say(one("files", some)); });
    else if (op == "formats") board->formats([&](const std::vector<std::string> &l) {
      Json x = Json::List{};
      for (const std::string &f : l) x.push(f);
      say(one("formats", x));
    });
    else if (op == "picture") board->picture([&](const Board::Look &p) { say(one("picture", look(p, true))); });
    else if (op == "put") board->putText(m["text"].s(), ok);
    else if (op == "put picture") {
      board->decode(std::make_shared<const std::string>(js::unbase64(m["png"].s())), [&](const Board::Look &p) {
        if (!p) return say(one("ok", false)); // `ok` is gone by now
        board->putPicture(p, [&, p](bool good) { say(Json{{"ok", good}, {"picture", look(p, false)}, {"thumb", p->thumb}}); });
      });
    } else if (op == "held") { // the longest this thread is kept from anything else while a big picture comes and goes:
      // most: between two ticks, work: what it computed itself in between, idle: a thread that has nothing to do, for a busy computer
      const auto last = std::make_shared<std::chrono::steady_clock::time_point>(), start = std::make_shared<std::chrono::steady_clock::time_point>();
      const auto most = std::make_shared<double>(0);
      const auto work = std::make_shared<double>(0), spent = std::make_shared<double>(0);
      const auto done = std::make_shared<bool>(false);
      const auto cpu = [] {
#ifdef _WIN32
        FILETIME a, b, kernel{}, user{};
        GetThreadTimes(GetCurrentThread(), &a, &b, &kernel, &user);
        const auto ms = [](FILETIME t) { return double(uint64_t(t.dwHighDateTime) << 32 | t.dwLowDateTime) / 1e4; };
        return ms(kernel) + ms(user);
#else
        timespec t{};
        clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
        return double(t.tv_sec) * 1000 + double(t.tv_nsec) / 1e6;
#endif
      };
      const auto over = std::make_shared<std::atomic<bool>>(false);
      const auto idle = std::make_shared<std::future<double>>(std::async(std::launch::async, [over] {
        double most = 0;
        for (auto last = std::chrono::steady_clock::now(); !*over;) {
          std::this_thread::sleep_for(std::chrono::milliseconds(1));
          const auto now = std::chrono::steady_clock::now();
          most = std::max(most, std::chrono::duration<double, std::milli>(now - last).count()), last = now;
        }
        return most;
      }));
      const auto tick = std::make_shared<std::function<void()>>();
      const auto ms = [](auto d) { return std::chrono::duration<double, std::milli>(d).count(); };
      auto png = std::make_shared<const std::string>(js::unbase64(m["png"].s()));
      *tick = [&, last, most, work, spent, cpu, done, tick, ms] {
        const auto now = std::chrono::steady_clock::now();
        *most = std::max(*most, ms(now - *last)), *last = now;
        const double c = cpu();
        *work = std::max(*work, c - *spent), *spent = c;
        if (!*done) loop.after(1, *tick);
      };
      loop.after(20, [&, last, most, work, spent, cpu, done, tick, ms, start, idle, over, png] { // once the question itself is put away: with a picture in it, that takes a while too
        *start = *last = std::chrono::steady_clock::now(), *spent = cpu();
        loop.after(1, *tick);
        board->decode(png, [&, most, work, idle, over, done, start, ms, tick](const Board::Look &p) {
          board->putPicture(p, [&, most, work, idle, over, done, start, ms, tick](bool) {
            board->picture([&, most, work, idle, over, done, start, ms, tick](const Board::Look &) {
              *done = true, (*tick)(), *tick = nullptr, *over = true;
              say(Json{{"most", *most}, {"work", *work}, {"idle", idle->get()}, {"took", ms(std::chrono::steady_clock::now() - *start)}});
            });
          });
        });
      });
    } else if (op == "watch") board->watch(m["on"].yes()), ok(true);
  };
  lines(loop, [&](const std::string &line) {
    Json m;
    if (Json::parse(line, m)) op(m);
  });
}
