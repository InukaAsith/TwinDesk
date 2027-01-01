// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// applockprompt.cpp in a program of its own, for applockprompt.js, which is its window: it does what that says, and says what's called.
#include "../applockprompt.h"
#include "../fullkvmhelper.h"
#include <iostream>
using namespace td;

int main(int, char **argv) {
  Loop loop;
  Json sys, facts;
  std::unique_ptr<Pages> pages;
  std::unique_ptr<AppLockPrompt> prompt;
  const auto say = [](const std::string &s) { std::cout << "> " << s << std::endl; };
  WindowPipe window(loop, [&](const Json &m) {
    if (m["e"].is("facts")) facts = m["v"];
    else if (m["e"].is("show")) prompt->show(int(m["seconds"].i()), m["away"].yes(), [&] { say("cancel"), prompt->hide(); }, [&] { say("ready"); });
    else if (m["e"].is("update")) prompt->update(int(m["seconds"].i()));
    else if (m["e"].is("hide")) prompt->hide();
    else if (m["e"].is("quit")) loop.stop();
    else pages->event(m);
  }, [&] { loop.stop(); });
  sys = window.ask("hello");
  int n = 0;
  pages = std::make_unique<Pages>(window, argv[1], [&] { return ++n; });
  Helper helper(loop, {nullptr, nullptr, nullptr});
  AppPart part{loop, window, *pages, helper, argv[1], argv[1], [&] { return ++n; }, nullptr, nullptr, [] {}, [&](const std::string &s) { say(s); }, nullptr, nullptr, [&]() -> const Json & { return sys; }, nullptr, {}, nullptr, nullptr, nullptr};
  AppLockPrompt::Hooks h;
  const std::string lang = getenv("PROMPT_LANG");
  h.words = [words = Words(std::string(argv[1]) + "/../shared/lang", lang)] { return words; };
  h.unlocked = [&] { return !facts["locked"].yes(); }, h.dark = [&] { return facts["dark"].yes(); }, h.wayland = getenv("PROMPT_WAYLAND")[0] == '1';
  prompt = std::make_unique<AppLockPrompt>(part, h);
  window.listen();
  say("up");
  loop.run();
  prompt.reset();
  return 0;
}
