// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mpris.js pick(prefer). Prefer a browser only among equally active players.
#include "appmediapos.h"
#include <regex>
namespace td {
using S = std::string;
AppMediaPos::AppMediaPos(const AppPart &a, Hooks h)
    : media(MediaPos::Hooks{h.os, h.run,
                            [&helper = a.helper](MediaPos::Done done) {
                              helper.request("deckMedia", Json{std::initializer_list<std::pair<S, Json>>{}},
                                             [done](auto &err, auto &m) { done(err.empty() ? m : Json()); });
                            },
                            [this](auto done) { browser(done); }}),
      h_(std::move(h)), clock_(a.loop) {}
void AppMediaPos::browser(std::function<void(const Mpris::Playing &)> done) {
  auto weak = std::weak_ptr<bool>(alive_);
  h_.run({"gdbus", "call", "--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus", "--method",
          "org.freedesktop.DBus.ListNames"},
         3000, [this, weak, done](const S *out) {
           if (weak.expired()) return;
           if (!out || out->size() > 1048576) return done({});
           const S head = "'org.mpris.MediaPlayer2.";
           std::vector<S> names;
           for (size_t at = 0; names.size() < 256;) {
             auto k = out->find(head, at);
             if (k == S::npos) break;
             auto end = out->find('\'', k + head.size());
             if (end == S::npos) break;
             if (end > k + head.size() && end - k <= 256) names.push_back(out->substr(k + 1, end - k - 1));
             at = end + 1;
           }
           if (names.empty()) return done({true, {}});
           struct Pick {
             size_t left = 0, index = 0;
             int rank = -1;
             int64_t last = 0;
             Json player;
           };
           auto best = std::make_shared<Pick>();
           best->left = names.size();
           for (size_t i = 0; i < names.size(); i++) {
             auto name = names[i];
             h_.run({"gdbus", "call", "--session", "--dest", name, "--object-path", "/org/mpris/MediaPlayer2", "--method",
                     "org.freedesktop.DBus.Properties.GetAll", "org.mpris.MediaPlayer2.Player"},
                    3000, [this, weak, done, best, name, i](const S *text) {
                      if (weak.expired()) return;
                      if (text && text->size() <= 1048576) {
                        auto status = Mpris::field(*text, "PlaybackStatus");
                        if (!status.empty() && status != "Stopped" && !Mpris::field(*text, "xesam:title").empty()) {
                          static const std::regex browserName("chrom|firefox|brave|vivaldi|opera|edge|librewolf|zen", std::regex::icase);
                          auto app = name.substr(sizeof("org.mpris.MediaPlayer2.") - 1);
                          int rank = (status == "Playing" ? 2 : 0) + std::regex_search(app.substr(0, app.find('.')), browserName);
                          if (status == "Playing") last_[name] = clock_.now();
                          auto at = last_[name];
                          if (rank > best->rank || (rank == best->rank && (at > best->last || (at == best->last && i < best->index)))) {
                            best->rank = rank;
                            best->last = at;
                            best->index = i;
                            auto pos = Mpris::num(*text, "Position");
                            best->player = Json{{"position", pos ? Json(std::floor(*pos / 1e6)) : Json()}};
                          }
                        }
                      }
                      if (!--best->left) done({true, best->player});
                    });
           }
         });
}
}
