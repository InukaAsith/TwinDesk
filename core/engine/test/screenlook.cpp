// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../screenlook.h"
#include "../words.h"
#include "world.h"
#include <memory>
using namespace td;
namespace {
ScreenLook look;
std::unique_ptr<Words> words;
// A Mac's window, with the calls Screens makes (screens.cpp).
Json mac(const Json &q) {
  static Json settings, remote;
  static std::string peer;
  static bool there = false, here = false;
  const Json &a = q.at(2);
  const Json &op = q.at(1);
  if (op.is("new")) look = ScreenLook(), look.mac(), words = std::make_unique<Words>("../../shared/lang", a.s()), settings = Json{{"bar", "top"}, {"framegen", false}}, remote = Json(), peer = "", there = here = false;
  else if (op.is("join")) here = true, peer = a.s(), remote = Json();
  else if (op.is("gone")) here = false, look.gone();
  else if (op.is("opened")) { if (!std::exchange(there, true)) look.opened(here ? peer : "", remote); }
  else if (op.is("remote")) {
    const bool began = a["on"].yes() && remote && !remote["on"].yes();
    remote = a, look.remote(a);
    if (began && !std::exchange(there, true)) look.opened(peer, a); // it opens by itself
  }
  else if (op.is("offer")) look.offer();
  else if (op.is("line")) look.line(a.s());
  else if (op.is("picture")) look.picture();
  else if (op.is("failed")) look.failed(a.s());
  else if (op.is("stop")) look.peer(peer), look.stop();
  else if (op.is("pacing")) settings = a;
  return there ? look.over([](const std::string &k, const Json &v) { return (*words)(k, v); }, settings, Json()) : Json();
}
Json took(const std::string &op, const Json &q) {
  static Json settings, stats;
  if (op == "mac") return mac(q);
  const Json &a = q.at(1), &b = q.at(2);
  if (op == "new") look.fresh(), words = std::make_unique<Words>("../../shared/lang", a.s()), settings = Json{{"bar", "top"}, {"framegen", false}}, stats = Json();
  else if (op == "remote") look.remote(a);
  else if (op == "info") look.info(a.s());
  else if (op == "offer") look.offer();
  else if (op == "line") look.line(a.s());
  else if (op == "picture") look.picture();
  else if (op == "failed") look.failed(a.s());
  else if (op == "stop") look.stop(), stats = Json();
  else if (op == "pacing") settings = a;
  else if (op == "files") look.files(a, b.s());
  else if (op == "numbers") look.numbers(!look.numbers());
  else if (op == "stats") stats = a;
  Json o = look.over([](const std::string &k, const Json &v) { return (*words)(k, v); }, settings, stats);
  return o;
}
} // namespace
int main() { return questions(took); }
