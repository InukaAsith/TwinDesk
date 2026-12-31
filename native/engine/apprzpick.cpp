// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apprzpick.h"
namespace td {
AppRzPick::AppRzPick(const AppPart &p, Hooks h)
    : chooser(RzPick::Hooks{h.cursorWorkArea, [this](int id, const Json &b) { open(id, b); }, [this] { page_.reset(); },
                            [this](auto fn) {
                              p_.loop.post([weak = std::weak_ptr<bool>(alive_), fn] {
                                if (!weak.expired()) fn();
                              });
                            }}),
      p_(p), h_(std::move(h)) {}
void AppRzPick::open(int id, const Json &b) {
  Pages::Want w;
  auto dir = p_.app / ".." / "shared";
  w.page = dir / "rzpick.html";
  w.preload = dir / "preload-rzpick.js";
  w.title = "ReZume";
  w.query = {{"language", b["language"].s()}};
  w.at = {b["x"].i(), b["y"].i(), b["width"].i(), b["height"].i()};
  w.taskbar = w.resizable = w.minimizable = w.maximizable = false;
  w.top = true;
#ifdef __APPLE__
  w.transparent = true;
  w.background = "#00000000";
#else
  w.background = h_.dark() ? "#2a2a2c" : "#ffffff";
#endif
  Pages::Heard heard;
  auto weak = std::weak_ptr<bool>(alive_);
  heard.asked = [this, id, weak](auto &c, auto &, auto reply) { reply(!weak.expired() && c == "rzpick:ask" ? chooser.ask(id) : Json()); };
  heard.said = [this, id, weak](auto &c, auto &args) {
    if (!weak.expired() && c == "rzpick:answer") chooser.answer(id, args.at(0));
  };
  focused_ = false;
  heard.happened = [this, id, weak](auto &e, auto &m) {
    if (weak.expired() || !chooser.ask(id)) return;
    if (e == "load") page_->show(true);
    if (e == "state" && m["focused"].yes()) focused_ = true;
    if (e == "closed" || (e == "state" && focused_ && m["focused"].is(false))) chooser.answer(id, {});
  };
  page_ = p_.pages.open(w, std::move(heard));
  if (!page_) chooser.finish();
}
}
