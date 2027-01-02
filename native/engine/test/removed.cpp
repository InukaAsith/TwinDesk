// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One of Recent, or some notifications, deleted: gone from the list, and from what's kept, sealed or opened.
#include "../cliprules.h"
#include "../history.h"
#include <cstdio>
#include <cstdlib>
#include <random>

using namespace td;
#define CHECK(x) do { if (!(x)) { std::fprintf(stderr, "removed: line %d: %s\n", __LINE__, #x); std::exit(1); } } while (0)

int main() {
  const auto dir = std::filesystem::temp_directory_path() / ("td-removed-" + std::to_string(std::random_device{}()));
  std::filesystem::create_directories(dir);
  const auto turn = [](std::string s) { for (char &c : s) c = char(c ^ 0x5a); return s; };
  const HistKeep::Wrap wrap{turn, turn};
  const auto clip = [](int at, const char *text, const char *way) { return Json{{"dir", way}, {"at", at}, {"text", text}}; };
  const auto texts = [](const Json &l) { std::string s; for (const Json &x : l.list()) s += x["dir"].s() + ":" + x["text"].s() + x["id"].s() + " "; return s; };
  {
    HistKeep k(dir, "clipboard", wrap);
    k.setOn(true, 7);
    k.add(Json::List{clip(1000, "a", "out")}), k.add(Json::List{clip(2000, "b", "out")}), k.add(Json::List{clip(3000, "a", "in")}), k.add(Json::List{clip(4000, "a", "out")});
    k.remove(Json::List{clip(4000, "a", "out")}); // sealed: every copy of it that way, not the one that came in
    k.add(Json::List{clip(5000, "c", "out")});
  }
  {
    HistKeep k(dir, "clipboard", wrap);
    k.setOn(true, 7);
    CHECK(texts(k.unlock(6000)) == "out:c in:a out:b ");
    k.remove(Json::List{clip(2000, "b", "out")}); // opened
    CHECK(texts(k.unlock(6000)) == "out:c in:a ");
    k.add(Json::List{clip(6000, "b", "out")}); // copied again: it's back
  }
  {
    HistKeep k(dir, "clipboard", wrap);
    k.setOn(true, 7);
    CHECK(texts(k.unlock(7000)) == "out:b out:c in:a ");
  }
  {
    HistKeep k(dir, "clipboard", wrap);
    k.setOn(true, 7);
    k.remove(Json::List{clip(6000, "b", "out")}), k.add(Json::List{clip(7000, "b", "out")}); // sealed, and copied again after
    CHECK(texts(k.unlock(8000)) == "out:b out:c in:a ");
  }
  {
    HistKeep k(dir, "notifications", wrap);
    k.setOn(true, 7);
    k.add(Json::List{Json{{"id", "n1"}, {"at", 1}}, Json{{"id", "n2"}, {"at", 2}}, Json{{"id", "n3"}, {"at", 3}}});
    k.remove(Json::List{Json{{"id", "n1"}, {"at", 1}}, Json{{"id", "n3"}, {"at", 3}}});
    CHECK(texts(k.unlock(10)) == ":n2 ");
  }
  clip::Recent r;
  const Json cfg{{"historySize", 20}};
  for (int k = 1; k <= 3; k++) { clip::Item i; i.dir = "out", i.at = k, i.text = "t" + std::to_string(k); r.add(i, cfg); }
  CHECK(!r.take(0, 9));
  CHECK(r.take(0, 2)->text == "t2" && r.all().size() == 2); // the page was a copy behind
  CHECK(r.take(1, 1)->text == "t1" && r.all().size() == 1 && r.all()[0].text == "t3");
  std::filesystem::remove_all(dir);
  puts("removed: ok");
}
