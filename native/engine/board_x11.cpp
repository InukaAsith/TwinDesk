// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's clipboard on X11, as Electron and linux/x11clip.js have it. What's copied stays with the program that copied
// it, which hands it over when asked; so do we for ours. xcb and not Xlib: with Xlib an error ends the program.
#include "apart.h"
#include "png.h"
#include <cstring>
#include <deque>
#include <cmath>
#include <thread>
#include <xcb/xcb.h>

namespace td {
namespace {

constexpr int kWait = 1000; // ms for each piece from another program, as Chromium waits
constexpr size_t kMost = 64 * 1024 * 1024; // of anything read
constexpr const char *kTexts[] = {"text/plain;charset=utf-8", "UTF8_STRING", "text/plain", "TEXT", "STRING"};

template <class T> using Reply = std::unique_ptr<T, decltype(&free)>;
template <class T> Reply<T> reply(T *t) { return Reply<T>(t, &free); }

std::string fromLatin(const std::string &s) { // STRING is Latin-1
  std::string o;
  for (const char c : s) uint8_t(c) < 0x80 ? o += c : (o += char(0xc0 | uint8_t(c) >> 6), o += char(0x80 | (c & 0x3f)));
  return o;
}

class X11Board final : public Board {
public:
  explicit X11Board(Loop &l) : loop_(l) { open(); }
  ~X11Board() override {
    shut();
    if (opener_.joinable()) opener_.join();
    std::lock_guard<std::mutex> g(away_->lock);
    away_->loop = nullptr;
  }

  void text(std::function<void(std::optional<std::string>)> fn) override {
    if (mine()) return fn(png_ ? "" : text_);
    targets([this, fn](const std::vector<xcb_atom_t> &l) {
      for (const char *t : kTexts) if (has(l, t)) return get(atom(t), [fn, latin = !strcmp(t, "STRING")](std::string s) {
        while (!s.empty() && !s.back()) s.pop_back(); // some end it with a zero
        fn(latin ? fromLatin(s) : s);
      });
      fn("");
    });
  }
  void formats(std::function<void(std::vector<std::string>)> fn) override {
    if (mine()) return fn({png_ ? "image/png" : "text/plain"});
    targets([this, fn](const std::vector<xcb_atom_t> &l) {
      std::vector<std::string> names;
      for (const xcb_atom_t a : l) names.push_back(name(a));
      fn(names);
    });
  }
  void info(std::function<void(Info)> fn) override { // KeePassXC and others mark a password with KDE's hint (shared/eclip.js)
    if (mine()) return fn({});
    targets([this, fn](const std::vector<xcb_atom_t> &l) {
      const char *const hint = "x-kde-passwordManagerHint";
      if (!has(l, hint)) return fn({});
      get(atom(hint), [fn](std::string s) {
        for (char &c : s) c = char(tolower(uint8_t(c)));
        fn({s.find("secret") != std::string::npos, false});
      });
    });
  }
  void picture(std::function<void(Look)> fn) override {
    if (mine()) return fn(png_);
    targets([this, fn](const std::vector<xcb_atom_t> &l) {
      if (!has(l, "image/png")) return fn(nullptr);
      get(atom("image/png"), [this, fn](std::string s) { opened(std::make_shared<const std::string>(std::move(s)), true, fn); });
    });
  }

  void putText(const std::string &s, std::function<void(bool)> fn) override { own(s, nullptr, fn); }
  void putPicture(Look p, std::function<void(bool)> fn) override { p && !p->png.empty() ? own("", p, fn) : fn(false); }
  void decode(Bytes file, std::function<void(Look)> fn) override { opened(std::move(file), false, fn); }

private:
  struct Ask {
    xcb_atom_t target;
    std::function<void(std::string)> fn;
  };

  struct Away { // what the thread that opens a picture may hold on to
    std::mutex lock;
    Loop *loop;
  };

  // A big one takes a second: on yet another thread, as a program that pastes ours meanwhile has to get it at once.
  // The same file read again: the same answer. small: as much as may be sent (pngOf); if not, all of it.
  void opened(Bytes file, bool small, std::function<void(Look)> fn) {
    if (file->empty()) return fn(nullptr);
    if (small && look_ && *file == *file_) return fn(look_);
    waiting_.push_back({std::move(file), small, std::move(fn)});
    if (waiting_.size() == 1) openNext();
  }
  void openNext() {
    if (opener_.joinable()) opener_.join(); // it has told us already: at its end
    opener_ = std::thread([away = away_, file = waiting_.front().file, small = waiting_.front().small, this] {
      Look p;
      if (auto b = png::open(*file)) {
        const std::string how = png::look(*b), little = png::thumb(*b);
        std::string s = png::write(*b, !small);
        for (int n = 0; small && s.size() > clip::kMaxPicture && n < 5; n++) {
          const double nw = std::max(1.0, std::round(b->w * std::sqrt(double(clip::kMaxPicture) / double(s.size())) * 0.9));
          b = png::sized(*b, unsigned(nw), unsigned(std::max(1.0, std::floor(nw * b->h / b->w))));
          s = png::write(*b);
        }
        p = std::make_shared<const Picture>(Picture{small && s.size() > clip::kMaxPicture ? "" : std::move(s), double(b->w), double(b->h), how, little});
      }
      std::lock_guard<std::mutex> g(away->lock);
      if (away->loop) away->loop->post([away, p, this] {
        if (!away->loop) return; // the board is gone: both on this thread
        const Open o = std::move(waiting_.front());
        waiting_.pop_front();
        if (o.small) file_ = o.file, look_ = p;
        if (!waiting_.empty()) openNext();
        o.fn(p);
      });
    });
  }

  // ---- the connection ----

  bool open() {
    if (x_) return true;
    int screen = 0;
    x_ = xcb_connect(nullptr, &screen);
    if (xcb_connection_has_error(x_)) return shut(), false;
    auto s = xcb_setup_roots_iterator(xcb_get_setup(x_));
    for (; screen > 0 && s.rem > 1; screen--) xcb_screen_next(&s);
    if (!s.rem) return shut(), false;
    win_ = xcb_generate_id(x_);
    const uint32_t events = XCB_EVENT_MASK_PROPERTY_CHANGE;
    xcb_create_window(x_, 0, win_, s.data->root, 0, 0, 1, 1, 0, XCB_WINDOW_CLASS_INPUT_ONLY, XCB_COPY_FROM_PARENT, XCB_CW_EVENT_MASK, &events);
    clipboard_ = atom("CLIPBOARD"), prop_ = atom("TWINDESK_CLIP"), incr_ = atom("INCR"), targets_ = atom("TARGETS"), stamp_ = atom("TIMESTAMP");
    if (!clipboard_ || !prop_ || !incr_ || !targets_ || !stamp_) return shut(), false;
    loop_.watch(fd_ = xcb_get_file_descriptor(x_), false, [this](bool, bool) { read(); });
    return true;
  }
  void shut() {
    if (fd_ >= 0) loop_.unwatch(std::exchange(fd_, -1));
    loop_.cancel(std::exchange(late_, 0)), loop_.cancel(std::exchange(soon_, 0));
    if (x_) xcb_disconnect(std::exchange(x_, nullptr));
    owner_ = false, atoms_.clear(), names_.clear();
  }
  // An answer waited for may have brought events with it, which the socket no longer tells of.
  void flush() {
    if (x_ && !soon_) soon_ = loop_.after(1, [this] { soon_ = 0, read(); });
    if (x_) xcb_flush(x_);
  }
  void read() {
    while (x_) {
      const auto e = reply(xcb_poll_for_event(x_));
      if (!e) break;
      switch (e->response_type & 0x7f) {
        case XCB_SELECTION_NOTIFY: answered(*reinterpret_cast<xcb_selection_notify_event_t *>(e.get())); break;
        case XCB_PROPERTY_NOTIFY: more(*reinterpret_cast<xcb_property_notify_event_t *>(e.get())); break;
        case XCB_SELECTION_REQUEST: asked(*reinterpret_cast<xcb_selection_request_event_t *>(e.get())); break;
        case XCB_SELECTION_CLEAR: // something else was copied
          if (mineStill()) break;
          owner_ = false, text_.clear(), png_ = nullptr;
          break;
        default: break; // an error too: whoever asked has left
      }
    }
    if (x_ && xcb_connection_has_error(x_)) shut(), drop();
  }

  xcb_atom_t atom(const char *n) {
    if (!x_) return 0;
    const auto x = atoms_.find(n);
    if (x != atoms_.end()) return x->second;
    const auto r = reply(xcb_intern_atom_reply(x_, xcb_intern_atom(x_, 0, uint16_t(strlen(n)), n), nullptr));
    return r ? atoms_[n] = r->atom : 0;
  }
  std::string name(xcb_atom_t a) {
    const auto x = names_.find(a);
    if (x != names_.end()) return x->second;
    const auto r = reply(xcb_get_atom_name_reply(x_, xcb_get_atom_name(x_, a), nullptr));
    if (names_.size() > 1000) names_.clear();
    return r ? names_[a] = std::string(xcb_get_atom_name_name(r.get()), size_t(xcb_get_atom_name_name_length(r.get()))) : "";
  }
  bool has(const std::vector<xcb_atom_t> &l, const char *n) {
    const xcb_atom_t a = atom(n);
    return a && std::find(l.begin(), l.end(), a) != l.end();
  }
  bool mineStill() {
    if (!x_) return false;
    const auto r = reply(xcb_get_selection_owner_reply(x_, xcb_get_selection_owner(x_, clipboard_), nullptr));
    return r && r->owner == win_;
  }
  bool mine() {
    if (!owner_ || !mineStill()) return false;
    return flush(), true;
  }

  // ---- asking ----

  void targets(std::function<void(std::vector<xcb_atom_t>)> fn) {
    if (!open()) return fn({});
    get(targets_, [fn = std::move(fn)](const std::string &s) {
      std::vector<xcb_atom_t> l(std::min<size_t>(s.size() / 4, 1000));
      if (!l.empty()) memcpy(l.data(), s.data(), l.size() * 4);
      fn(std::move(l));
    });
  }
  void get(xcb_atom_t target, std::function<void(std::string)> fn) { // one at a time; nothing came: ""
    if (!x_ || !target) return fn("");
    asks_.push_back({target, std::move(fn)});
    if (asks_.size() == 1) next();
  }
  void next() {
    if (!x_) return drop();
    got_.clear(), pieces_ = false;
    xcb_delete_property(x_, win_, prop_);
    xcb_convert_selection(x_, win_, clipboard_, asks_.front().target, prop_, XCB_CURRENT_TIME);
    wait(), flush();
  }
  void wait() {
    loop_.cancel(late_);
    late_ = loop_.after(kWait, [this] { late_ = 0, done(""); });
  }
  void done(std::string s) {
    if (asks_.empty()) return;
    loop_.cancel(std::exchange(late_, 0));
    const Ask a = std::move(asks_.front());
    asks_.pop_front();
    if (!asks_.empty()) next();
    a.fn(std::move(s));
  }
  void drop() {
    for (const Ask &a : std::exchange(asks_, {})) a.fn("");
  }
  void answered(const xcb_selection_notify_event_t &e) {
    if (asks_.empty() || pieces_ || e.requestor != win_ || e.selection != clipboard_ || e.target != asks_.front().target) return;
    if (e.property != prop_) return done("");
    xcb_atom_t type = 0;
    std::string s;
    if (!take(s, type)) return done("");
    if (type != incr_) return done(std::move(s));
    pieces_ = true; // it comes a piece at a time: each once we've taken the one before
    wait(), flush();
  }
  void more(const xcb_property_notify_event_t &e) {
    if (!pieces_ || asks_.empty() || e.window != win_ || e.atom != prop_ || e.state != XCB_PROPERTY_NEW_VALUE) return;
    xcb_atom_t type = 0;
    std::string s;
    if (!take(s, type) || got_.size() + s.size() > kMost) return done("");
    if (s.empty()) return done(std::move(got_));
    got_ += s;
    wait(), flush();
  }
  bool take(std::string &s, xcb_atom_t &type) {
    const auto r = reply(xcb_get_property_reply(x_, xcb_get_property(x_, 1, win_, prop_, XCB_GET_PROPERTY_TYPE_ANY, 0, kMost / 4), nullptr));
    if (!r || r->bytes_after) return false;
    type = r->type;
    s.assign(static_cast<const char *>(xcb_get_property_value(r.get())), size_t(xcb_get_property_value_length(r.get())));
    return true;
  }

  // ---- being asked ----

  void own(const std::string &s, Look p, const std::function<void(bool)> &fn) {
    if (!open()) return fn(false);
    text_ = s, png_ = std::move(p);
    xcb_set_selection_owner(x_, win_, clipboard_, XCB_CURRENT_TIME);
    owner_ = mineStill(), flush();
    fn(owner_);
  }
  void asked(const xcb_selection_request_event_t &e) {
    const xcb_atom_t to = e.property ? e.property : e.target; // an old program's none: the target
    const auto put = [&](xcb_atom_t type, uint8_t bits, size_t n, const void *d) {
      if (n * bits / 8 + 64 > size_t(xcb_get_maximum_request_length(x_)) * 4) return false; // 16 MB nearly everywhere
      return xcb_change_property(x_, XCB_PROP_MODE_REPLACE, e.requestor, to, type, bits, uint32_t(n), d), true;
    };
    bool ok = false;
    if (owner_ && e.selection == clipboard_) {
      if (e.target == targets_) {
        std::vector<xcb_atom_t> l = {targets_, stamp_};
        if (png_) l.push_back(atom("image/png"));
        else for (const char *t : kTexts) l.push_back(atom(t));
        ok = put(XCB_ATOM_ATOM, 32, l.size(), l.data());
      } else if (e.target == stamp_) {
        const uint32_t t = 0;
        ok = put(XCB_ATOM_INTEGER, 32, 1, &t);
      } else if (png_) ok = e.target == atom("image/png") && put(e.target, 8, png_->png.size(), png_->png.data());
      else for (const char *t : kTexts) if (!ok && e.target == atom(t)) ok = put(e.target == atom("TEXT") ? atom("UTF8_STRING") : e.target, 8, text_.size(), text_.data());
    }
    char b[32] = {}; // an event is always 32 bytes
    xcb_selection_notify_event_t n = {};
    n.response_type = XCB_SELECTION_NOTIFY, n.time = e.time, n.requestor = e.requestor, n.selection = e.selection, n.target = e.target, n.property = ok ? to : 0;
    memcpy(b, &n, sizeof n);
    xcb_send_event(x_, 0, e.requestor, 0, b);
    flush();
  }

  Loop &loop_;
  xcb_connection_t *x_ = nullptr;
  xcb_window_t win_ = 0;
  xcb_atom_t clipboard_ = 0, prop_ = 0, incr_ = 0, targets_ = 0, stamp_ = 0;
  std::map<std::string, xcb_atom_t> atoms_;
  std::map<xcb_atom_t, std::string> names_;
  int fd_ = -1, late_ = 0, soon_ = 0;
  std::deque<Ask> asks_;
  std::string got_, text_;
  bool pieces_ = false, owner_ = false;
  Look png_; // what we hold: this, or the text
  std::shared_ptr<Away> away_ = std::shared_ptr<Away>(new Away{{}, &loop_});
  std::thread opener_;
  struct Open {
    Bytes file;
    bool small;
    std::function<void(Look)> fn;
  };
  std::deque<Open> waiting_; // the first one is being opened
  Bytes file_; // the last one opened
  Look look_;
};

} // namespace

std::unique_ptr<Board> systemBoard(Loop &loop, std::function<void(const Clip::Copy &)> copied) {
  return std::make_unique<Apart>(loop, std::move(copied), [](Loop &l, const Apart::Copied &) { return std::make_unique<X11Board>(l); });
}

} // namespace td
