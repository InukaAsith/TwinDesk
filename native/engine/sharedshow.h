// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's screen that goes to other computers too (phonerelay.h), besides the window it may be in here: an iPhone's through our cable, an
// Android phone's for the mesh. Who watches gets what it says after its window did; what the picture is so far is kept for who comes later.
#pragma once
#include "phoneshow.h"
#include <optional>

namespace td {

class SharedShow : public PhoneShow {
public:
  struct Eyes {
    std::function<void(uint32_t w, uint32_t h)> size;
    std::function<void(const Scrcpy::Frame &)> video;
    std::function<void(const Scrcpy::Why &)> closed;
  };
  int look(Eyes e) { return eyes_.emplace_back(++next_, std::make_shared<Eyes>(std::move(e))), next_; }
  void away(int id) { eyes_.erase(std::remove_if(eyes_.begin(), eyes_.end(), [&](const auto &x) { return x.first == id; }), eyes_.end()); }
  const std::optional<std::pair<uint32_t, uint32_t>> &size() const { return size_; }
  virtual const std::string &config() const { // the latest parameter sets, for one that says them only once
    static const std::string none;
    return none;
  }
  bool closed() const override { return closed_; }

protected:
  std::string config_;
  SharedShow(PhoneViews::ShowHooks h, ShowTo to) : h_(std::move(h)), to_(std::move(to)) {}
  // Each may be the last thing it does: false when it's gone since.
  bool sized(uint32_t w, uint32_t h) {
    const auto here = std::weak_ptr<bool>(here_);
    size_ = {w, h};
    if (h_.size) h_.size(w, h);
    return all(here, [&](const Eyes &e) { if (e.size) e.size(w, h); });
  }
  bool framed(Scrcpy::Frame &&f) {
    const auto here = std::weak_ptr<bool>(here_);
    if (f.config) config_ = f.data;
    if (!all(here, [&](const Eyes &e) { if (e.video) e.video(f); })) return false;
    if (to_.video) to_.video(std::move(f));
    return !here.expired();
  }
  void shut(const Scrcpy::Why &w) { // once
    if (std::exchange(closed_, true)) return;
    const auto here = std::weak_ptr<bool>(here_);
    if (h_.closed) h_.closed(w);
    all(here, [&](const Eyes &e) { if (e.closed) e.closed(w); });
  }
  void log(const std::string &s) const { if (to_.log) to_.log(s); }
  std::function<bool()> here() const { return [w = std::weak_ptr<bool>(here_)] { return !w.expired(); }; } // whether this still is
  template <class F> auto safe(F f) {
    return [here = std::weak_ptr<bool>(here_), f = std::move(f)](auto &&...a) mutable { if (!here.expired()) f(std::forward<decltype(a)>(a)...); };
  }

private:
  template <class F> bool all(const std::weak_ptr<bool> &here, F fn) {
    if (here.expired()) return false;
    for (const auto &e : std::vector<std::pair<int, std::shared_ptr<Eyes>>>(eyes_)) {
      if (std::any_of(eyes_.begin(), eyes_.end(), [&](const auto &x) { return x.first == e.first; })) fn(*e.second);
      if (here.expired()) return false;
    }
    return true;
  }
  const PhoneViews::ShowHooks h_;
  const ShowTo to_;
  std::vector<std::pair<int, std::shared_ptr<Eyes>>> eyes_;
  int next_ = 0;
  std::optional<std::pair<uint32_t, uint32_t>> size_;
  bool closed_ = false;
  std::shared_ptr<bool> here_ = std::make_shared<bool>(true);
};

} // namespace td
