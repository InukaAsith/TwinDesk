// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// front.cpp for front.js: a question on stdin, an answer on stdout.
#include "../front.h"
#include "../js.h"
#include <iostream>
using namespace td;
using namespace td::front;

namespace {
System of(const Json &s) { return s.is("win32") ? Windows : s.is("darwin") ? Mac : Linux; }
Json texts(const Texts &t) { return Json::List(t.begin(), t.end()); }
Texts list(const Json &l) {
  Texts o;
  for (const Json &x : l.list()) o.push_back(js::str(x));
  return o;
}
// What was asked of Front, till it answers.
struct Here {
  Loop loop;
  Disk disk{loop};
  Json helper, asked = Json::List{};
  bool docs = true;
  Front front;
  Here(System s, bool x11, const std::string &tools) : front(loop, disk, hooks(x11, tools), s) {}
  Front::Hooks hooks(bool x11, const std::string &tools) {
    Front::Hooks h;
    if (x11) h.request = [this](const char *cmd, Json args, int, std::function<void(const std::string &, const Json &)> f) {
      asked.push(Json::List{cmd, args});
      loop.post([this, f] { helper.kind() == Json::String ? f(helper.s(), Json()) : f("", helper); });
    };
    h.docs = [this] { return docs; }, h.self = "C:\\TwinDesk\\TwinDesk.exe", h.tools = tools;
    return h;
  }
};
} // namespace

int main() {
  std::map<std::string, std::unique_ptr<Here>> on;
  std::map<std::string, std::unique_ptr<Files>> files;
  for (std::string line; std::getline(std::cin, line);) {
    Json q, o;
    if (!Json::parse(line, q)) return 2;
    const std::string &op = q.at(0).s();
    const Json &a = q.at(1), &b = q.at(2), &c = q.at(3);
    if (op == "family") o = family(a.s());
    else if (op == "matches") o = titleMatches(a.s(), b.s());
    else if (op == "shows") o = titleShows(a.s(), b.s());
    else if (op == "split") { const auto [p, n] = splitTitle(a.s()); o = Json::List{p, n}; }
    else if (op == "lz4") { std::string s; if (mozLz4(js::unbase64(a.s()), s)) o = js::base64(s); }
    else if (op == "clean") o = clean(a.s());
    else if (op == "path") o = fileUrlPath(a.s(), of(b));
    else if (op == "names") o = texts(titleNames(a.s()));
    else if (op == "media") o = media(a.s());
    else if (op == "ini") o = texts(parseVlcIni(a.s(), of(b)));
    else if (op == "vlc") o = isVlc(a.s());
    else if (op == "icon") o = Files(Linux).icon(a.s());
    else if (op == "folders") { auto &f = files[b.s()]; if (!f) f = std::make_unique<Files>(of(b)); o = f->inFolders(a.s(), list(c)); }
    else if (op == "detect") { // system, X11, the helper's answer, documents, where the Mac's tools are
      auto &h = on[a.s() + (b.yes() ? "+" : "")];
      if (!h) h = std::make_unique<Here>(of(a), b.yes() || a.is("win32"), q.at(5).s());
      h->helper = c, h->docs = q.at(4).yes(), h->asked = Json::List{};
      h->front.detect([&](const Json &v) { o = Json::List{v, h->asked}, h->loop.stop(); });
      h->loop.run(); // also after an answer at once: it takes the stop
    } else return 4;
    std::cout << o.text() << std::endl;
  }
}
