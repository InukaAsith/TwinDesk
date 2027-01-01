// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Has a text field of this computer the keys? A phone that shows this screen asks after a tap, so that its keyboard comes
// up by itself. Windows: UI Automation. macOS: Accessibility. Linux on X11: the text pointer is over it; on Wayland
// nobody can tell, and it never answers.
#pragma once
#include "loop.h"
#include <functional>
#include <memory>

namespace td {

class TextField {
public:
  static std::shared_ptr<TextField> make(Loop &loop); // textfield_win.cpp, textfield_linux.cpp, textfield_mac.mm
  virtual ~TextField() = default;
  void ask(std::function<void(bool)> fn); // one at a time: asked again meanwhile, only the newest is answered

protected:
  explicit TextField(Loop &loop) : loop_(loop) {}
  enum Seen { No, Yes, Unknown };
  virtual Seen look() = 0; // on a thread of its own: another program may be slow to say

private:
  Loop &loop_;
  struct State {
    std::function<void(bool)> next;
    bool busy = false;
  };
  void run();
  std::shared_ptr<State> state_ = std::make_shared<State>();
  std::weak_ptr<TextField> self_;
  friend struct TextFieldMade;
};

// For make(): it has to be able to outlive its owner while a look is going on.
struct TextFieldMade {
  template <class T> static std::shared_ptr<TextField> of(std::shared_ptr<T> t) { return t->self_ = t, t; }
};

} // namespace td
