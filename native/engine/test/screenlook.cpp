// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../screenlook.h"
#include "../words.h"
#include "world.h"
#include <memory>
using namespace td;
namespace {
ScreenLook look;
std::unique_ptr<Words> words;
Json took(const std::string &op, const Json &q) {
  static Json settings, stats;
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
