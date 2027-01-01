// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{mirrorsave,androidfull}.cpp for phonesave.js: a step a line in, what it did out.
#include "../androidfull.h"
#include "../crypto.h"
#include "../mirrorsave.h"
#include <filesystem>
#include <fstream>
#include <iostream>

using namespace td;

int main() {
  Json said = Json::List{}, web;
  std::unique_ptr<MirrorSave> save;
  std::unique_ptr<AndroidFull> full;
  std::map<int, std::function<void()>> waits; // answers of the internet that wait for their step
  int waited = 0;
  for (std::string line; std::getline(std::cin, line);) {
    Json s;
    if (!Json::parse(line, s)) return 1;
    said = Json::List{};
    const Json &w = s.at(0);
    if (w.is("save")) {
      save.reset();
      MirrorSave::Hooks h;
      h.popup = [&said](const std::string &t, const Json &v) { said.push(Json(Json::List{"popup", t, v})); };
      h.copy = [&said](std::shared_ptr<const std::string> p) { said.push(Json(Json::List{"copy", sha256Hex(*p)})); };
      h.reveal = [&said](const std::string &f) { said.push(Json(Json::List{"reveal", f})); };
      h.name = [n = s.at(2).s()] { return n; };
      h.pictures = s.at(1).s() + "/Pictures", h.videos = s.at(1).s() + "/Videos";
      save = std::make_unique<MirrorSave>(nullptr, h);
    } else if (w.is("shot")) save->shot(unhex(s.at(1).s()));
    else if (w.is("begin")) save->begin(s.at(1).i(), s.at(2).s(), s.at(3).is("webm"));
    else if (w.is("part")) save->part(s.at(1).i(), s.at(2).s(), unhex(s.at(3).s()));
    else if (w.is("end")) save->end(s.at(1).i(), s.at(2).s());
    else if (w.is("closed")) save->closed(s.at(1).i());
    else if (w.is("quit")) save.reset();
    else if (w.is("full")) {
      full.reset(), waits.clear(), waited = 0;
      web = s.at(2);
      const Json &a = s.at(1);
      full = std::make_unique<AndroidFull>(nullptr, AndroidFull::Where{a["vendor"].s(), a["dist"].s(), a["version"].s(), a["cache"].s()}, [&](Fetch::Ask ask, Fetch::Progress progress, Fetch::Done done, uint64_t length) {
        std::string head;
        for (const auto &[k, v] : ask.headers) head += k + ": " + v + ";";
        said.push(Json(Json::List{"fetch", ask.url, head}));
        waits[++waited] = [&web, ask, progress, done, length] {
          Fetch::Answer r;
          const Json &m = ask.file.empty() ? web["release"] : web["file"];
          r.status = m["status"].i(), r.error = m["error"].s();
          if (ask.file.empty() || r.status != 200) r.body = m["body"].s();
          else {
            std::ofstream f(std::filesystem::u8path(ask.file), std::ios::binary);
            std::string all;
            for (const Json &p : m["parts"].list()) f << p.s(), all += p.s(), progress(all.size(), m["length"] ? uint64_t(m["length"].num()) : length);
            r.got = all.size(), r.sha256 = sha256Hex(all);
          }
          done(r);
        };
      });
    } else if (w.is("get")) {
      const Json n = s.at(1);
      full->file([&said, n](double p) { said.push(Json(Json::List{"progress", n, p})); }, [&said, n](const std::string &path, const std::string &error) { said.push(Json(Json::List{"got", n, path, error})); });
    } else if (w.is("answer")) {
      const auto fn = std::move(waits[s.at(1).i()]);
      fn();
    }
    std::cout << said.text() << std::endl;
  }
}
