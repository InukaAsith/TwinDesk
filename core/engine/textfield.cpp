// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "textfield.h"
#include <thread>

namespace td {

void TextField::ask(std::function<void(bool)> fn) {
  state_->next = std::move(fn);
  if (!state_->busy) run();
}

void TextField::run() {
  const auto me = self_.lock();
  if (!me) return;
  state_->busy = true;
  auto fn = std::move(state_->next);
  state_->next = nullptr;
  // The loop is the program's own: it's there until the program ends.
  std::thread([me, fn = std::move(fn), loop = &loop_]() mutable {
    const Seen seen = me->look();
    loop->post([me = std::move(me), fn = std::move(fn), seen] {
      me->state_->busy = false;
      if (me->state_->next) return me->run();
      if (seen != Unknown) fn(seen == Yes);
    });
  }).detach();
}

} // namespace td
