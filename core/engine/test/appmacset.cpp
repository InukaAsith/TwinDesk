// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A switch of the Mac's page, from its name and value to what settings.json holds after it (appmacset.js): a line [file, name, value] in, the file out.
#include "../appmac.h"
#include "../appmacpage.h"
#include <iostream>

using namespace td;

int main() {
  // As app.cpp's call() has them: which part of the settings a call changes.
  static const std::map<std::string, const char *> parts{{"setPhone", "phone"}, {"setMount", "mount"}, {"setPcScreen", "pcScreen"}, {"setMonitor", "monitor"}, {"setKvm", "kvm"}, {"setTerminal", "terminal"}, {"setFiles", "files"},
    {"setNotifs", "notifs"}, {"setPcApps", "pcApps"}, {"setMacApps", "macApps"}, {"setAudio", "audio"}, {"setApp", "app"}, {"setUpdates", "updates"}, {"setKeys", "keys"}, {"setClipboard", "clipboard"}};
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return 1;
    mac::Settings mine;
    Json now = mine.open(q.at(0));
    const auto did = [&](const std::string &name, const Json &v) {
      const auto at = parts.find(name);
      if (at != parts.end()) mac::Settings::apply(now, at->second, v);
    };
    const auto l = mac::asked(q.at(1).s(), q.at(2), Json(), mine.file());
    if (!l) did(q.at(1).s(), q.at(2));
    else for (const mac::Call &c : *l) {
      if (c.name != "mac:file") { did(c.name, c.arg); continue; }
      const std::string &part = c.arg["part"].s();
      Json all = mine.file()[part];
      for (const auto &[k, v] : c.arg["values"].map()) {
        all.set(k, v);
        if (now[part].kind() == Json::Object) now.ref(part).set(k, v);
      }
      mine.file().set(part, all);
    }
    std::cout << mine.save(now).text() << "\n";
  }
}
