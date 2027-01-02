// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "clipone.h"
#include "js.h"

namespace td {

using clip::Item;
using clip::Queue;

namespace {
constexpr int kPoll = 500, kAway = 2000, kPicturePolls = 6, kEcho = 3000;

std::string kb(size_t bytes) { return Json::number(std::floor(double(bytes) / 1024 + 0.5)); }
bool no(const Json &x) { return x.kind() == Json::Bool && !x; } // === false
std::string keys(const std::string &acc) { // cursorlock.js keysLabel, on a Mac
  if (acc.empty()) return "None";
  static const std::map<std::string, std::string> names = {{"Scrolllock", "Scroll Lock"}, {"Control", "⌃"}, {"Alt", "⌥"}, {"Shift", "⇧"}, {"Command", "⌘"}, {"Super", "⌘"}};
  std::string o;
  for (size_t at = 0; at <= acc.size();) {
    const size_t e = std::min(acc.find('+', at), acc.size());
    const std::string one = acc.substr(at, e - at);
    const auto n = names.find(one);
    o += n == names.end() ? one : n->second;
    at = e + 1;
  }
  return o;
}
} // namespace

ClipOne::ClipOne(Clock &c, Board &b, Sys sys, Hooks h)
    : ClipBase(c, b, sys, h.log), h_(std::move(h)), queue_(c), out_(c, h_.send, [this] { return h_.backlog ? h_.backlog() : 0; }, [this] { return canSendPicture(); }), in_(c) {
  if (sys_ == Linux) away_ = clock_.after(kAway, [this] { awayLook(); });
}
ClipOne::~ClipOne() {
  alive_.reset();
  clock_.cancel(away_);
  stopPoll();
}

std::string ClipOne::name() const {
  const std::string n = h_.name ? h_.name() : "";
  return n.empty() ? "the other device" : n;
}

// ---- from the link ----

void ClipOne::message(const Json &m, uint64_t session, const void *socket) {
  if (busy_) return later_.push_back([this, m, session, socket] { message(m, session, socket); });
  const std::string &t = m["t"].s();
  if (t == "clip") return got(m);
  if (t == "clip.request") return sendIfChanged("request");
  if (t == "clip.queue") return gotQueue(m, session, socket);
  if (t == "clip.image") return gotPicture(in_.header(m));
  if (t == "clip.image.part") return gotPicture(in_.part(m));
  if (t != "clip.policy") return;
  refuses_ = no(m["accept"]), peerPictures_ = m["images"].yes();
  if (m["queue"].yes() && !refuses_) flush(session, socket);
  changed();
}
void ClipOne::welcome(uint64_t session) {
  if (busy_) return later_.push_back([this, session] { welcome(session); });
  if (sys_ == Mac) {
    const std::string pair = h_.pair ? h_.pair(session) : "";
    if (!owner_ || owner_->pair != pair) queue_.take();
    owner_.reset();
    if (!pair.empty()) owner_ = Owner{session, pair};
    ++epoch_;
  } else if (sys_ == Windows) ++generation_, sent_.reset(), received_.reset();
  refuses_ = peerPictures_ = false;
  dropPictures();
  if (sys_ != Mac) return apply();
  sendPolicy();
  macWatch();
}
void ClipOne::closed() {
  if (busy_) return later_.push_back([this] { closed(); });
  if (sys_ == Mac) ++epoch_, checkPair();
  else ++generation_, stopPoll();
  peerPictures_ = false;
  dropPictures();
  if (sys_ == Mac) macWatch();
}

void ClipOne::apply() {
  if (busy_) return later_.push_back([this] { apply(); });
  if (sys_ == Windows) ++reads_;
  if (sys_ == Mac) {
    ++epoch_;
    if (!queues()) queue_.take();
    macWatch(true);
  }
  recent_.trim(cfg()["historySize"].num());
  if (sys_ != Mac) {
    if (cfg()["enabled"] && cfg()["send"] && cfg()["mode"].is("instant") && connected()) startPoll();
    else stopPoll();
  }
  sendPolicy();
  changed();
}
void ClipOne::sendPolicy() {
  h_.send(Json{{"t", "clip.policy"}, {"accept", cfg()["enabled"] && cfg()["receive"]}, {"images", takesPictures()}, {"queue", true}});
}

// ---- a copy made here ----

void ClipOne::startPoll() {
  if (poll_) return;
  poll_ = std::make_shared<Poll>();
  // New copies only: what's already on the clipboard when instant mode starts stays here.
  board_.text(safe([this, p = poll_](const Text &t) {
    if (t && poll_ == p) seen_ = t;
    p->reading = false;
  }));
  board_.formats(safe([this, p = poll_](const std::vector<std::string> &l) { if (poll_ == p) formats_ = clip::joined(l, ","); }));
  copied_ = false;
  poll_->timer = clock_.after(kPoll, [this] { look(); });
}
void ClipOne::stopPoll() {
  if (poll_) clock_.cancel(poll_->timer);
  poll_ = nullptr;
}
void ClipOne::look() {
  const auto p = poll_;
  p->timer = clock_.after(kPoll, [this] { look(); });
  if (p->reading || putting_ || busy_) return; // one at a time: wl-paste and Klipper may take 2 s (#586)
  p->reading = true;
  board_.text(safe([this, p](const Text &t) {
    if (!t || poll_ != p || putting_) return void(p->reading = false);
    board_.formats(safe([this, p, t = *t](const std::vector<std::string> &l) {
      if (poll_ != p) return void(p->reading = false);
      const std::string f = clip::joined(l, ",");
      const bool picture = t.empty() && canSendPicture() && clip::anyPicture(l) && (copied_ || f != formats_ || (!watched_ && ++ticks_ % kPicturePolls == 0));
      copied_ = false, formats_ = f;
      if (seen_ == t && !picture) return void(p->reading = false);
      const Text seen = seen_;
      if (sys_ == Linux || t.empty()) seen_ = t;
      send("instant", [this, p, t, seen](bool handled) {
        p->reading = false;
        if (sys_ == Windows && handled && poll_ == p && seen_ == seen) seen_ = t;
      });
    }));
  }));
}

void ClipOne::copied(const Copy &c) {
  if (busy_) return later_.push_back([this, c] { copied(c); });
  watched_ = copied_ = true;
  if (sys_ != Mac) {
    if (!connected()) queueNow();
    return;
  }
  ++epoch_;
  concealed_ = c.concealed, remote_ = c.remote;
  if (!connected() && !c.initial && !c.remote) return queueNow();
  // Instant mode sends new copies only, not what was on the clipboard when it began.
  if (cfg()["mode"].is("instant") && !c.initial) sendIfChanged("instant");
}

void ClipOne::send(const std::string &why, Done done) {
  if (busy_) return later_.push_back([this, why, done = std::move(done)] { send(why, done); });
  if (!cfg()["enabled"] || !cfg()["send"] || !connected()) return done(false);
  if (refuses_) return skip(sys_ == Mac ? name() + " doesn’t take the clipboard" : "{name} doesn't accept {me}’s clipboard"), done(false);
  if (sys_ == Mac) return macSend(why), done(false);
  sys_ == Windows ? windowsSend(std::move(done)) : linuxSend(std::move(done));
}
void ClipOne::linuxSend(Done done) {
  board_.text(safe([this, done = std::move(done)](const Text &t) {
    if (!t) return done(false);
    if (quiet(*t)) return sent_ = t, done(true); // a code copied by itself: kept here only
    if (!t->empty() && (sent_ == t || received_ == t)) return done(false);
    const auto go = [this, t = *t, done](bool concealed) {
      if (!t.empty()) return void(sendText(t, concealed)), done(false);
      offer(concealed, [this, done](const std::string &r) { offered(r), done(false); });
    };
    if (!cfg()["skipConcealed"]) return go(false);
    board_.info(safe([go](const Board::Info &i) { go(i.concealed); }));
  }));
}
void ClipOne::windowsSend(Done done) {
  // Asked together: no other copy comes between the text and whether it's a password.
  struct Both {
    Text text;
    bool concealed = false;
    int left = 2;
  };
  const auto both = std::make_shared<Both>();
  const auto one = [this, both, generation = generation_, sequence = ++reads_, done = std::move(done)] {
    if (--both->left) return;
    if (!both->text) return done(false);
    const std::string &t = *both->text;
    if (quiet(t)) return sent_ = t, done(true); // a code copied by itself: kept here only
    if (generation != generation_ || sequence != reads_ || !cfg()["enabled"] || !cfg()["send"] || refuses_ || !connected()) return done(false);
    const auto go = [this, both, done] {
      const std::string &t = *both->text;
      if (t.empty()) return offer(both->concealed, [this, done](const std::string &r) { offered(r), done(false); });
      done(sent_ == t || received_ == t || sendText(t, both->concealed));
    };
    if (sent_ == t || received_ == t) return go();
    skippedApp(safe([this, both, go, done](bool out) {
      if (!out) return go();
      sent_ = both->text; // not tried again
      skip("skipped a copy from a program left out");
      done(true);
    }));
  };
  board_.text(safe([both, one](const Text &t) { both->text = t, one(); }));
  if (cfg()["skipConcealed"]) board_.info(safe([both, one](const Board::Info &i) { both->concealed = i.concealed, one(); }));
  else one();
}
bool ClipOne::sendText(const std::string &t, bool concealed) {
  if (concealed) return sent_ = t, skip("skipped a password (concealed item)"), true;
  const double max = cfg()["maxKB"].num();
  if (double(t.size()) > max * 1024 || t.size() > clip::kMaxText) return sent_ = t, skip("skipped " + kb(t.size()) + " KB (over " + Json::number(max) + " KB)"), true;
  dropPictures();
  if (sys_ == Mac) sent_ = t;
  if (!h_.send(Json{{"t", "clip"}, {"text", t}}) && sys_ != Mac) return false;
  sent_ = t, sentAt_ = clock_.now();
  remember("out", t);
  skip_.clear();
  changed();
  return true;
}

// Windows, Clipboard › Leave out these apps: the program in front made this copy.
void ClipOne::skippedApp(std::function<void(bool)> fn) {
  if (sys_ != Windows || cfg()["skipApps"].list().empty() || !h_.front) return fn(false);
  const Json l = cfg()["skipApps"];
  h_.front(safe([l, fn = std::move(fn)](std::string exe) {
    for (char &c : exe) c = char(c >= 'A' && c <= 'Z' ? c | 32 : c);
    fn(!exe.empty() && std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(exe); }));
  }));
}

void ClipOne::skip(const std::string &why) {
  if (skip_ == why) return;
  skip_ = why;
  changed();
}
void ClipOne::remember(Item i, std::optional<double> at) {
  // What went out last is no longer on the other side once something came in, and the other way round (#223).
  (i.dir == "in" ? sent_ : received_).reset();
  i.at = at.value_or(double(clock_.now()));
  recent_.add(std::move(i), cfg());
  if (h_.remembered && !recent_.all().empty()) h_.remembered(recent_.all().front());
}
void ClipOne::remember(const char *dir, const std::string &text, std::optional<double> at) {
  Item i;
  i.dir = dir, i.text = text;
  remember(std::move(i), at);
}
void ClipOne::request() {
  if (busy_) return later_.push_back([this] { request(); });
  h_.send(Json{{"t", "clip.request"}});
}

// ---- a copy from the other device ----

void ClipOne::got(const Json &m) {
  // A phone can say our last text back while a newer copy here is being read.
  if (sys_ == Mac && m["text"].kind() == Json::String && sent_ == m["text"].s() && (reading_ || !pending_.empty())) return;
  if (!cfg()["enabled"] || !cfg()["receive"] || !clip::allowed(m["text"])) return;
  const std::string t = m["text"].s();
  if (sys_ == Mac) return macGot(t);
  if (sys_ == Linux) {
    dropPictures();
    received_ = t;
    return put(t, [this, t](const std::string &landed) {
      remember("in", t);
      if (landed != t) sent_ = landed; // the old text still there is not a new copy
      changed();
    });
  }
  // Ours coming straight back (a phone's own clipboard watch), or the same one twice: not written again, or Windows'
  // clipboard history (Win+V) would hold it twice.
  const int64_t now = clock_.now();
  if (sent_ == t && now - sentAt_ < kEcho) return;
  const bool again = received_ == t && now - receivedAt_ < kEcho;
  receivedAt_ = now, ++reads_;
  if (!again) board_.putText(t, [](bool) {});
  dropPictures();
  received_ = seen_ = t; // so instant mode doesn't send it back
  remember("in", t);
  changed();
}

// ---- the Mac ----

// Watched only while a copy has somewhere to go.
void ClipOne::macWatch(bool force) {
  const bool on = cfg()["enabled"] && cfg()["send"] && (connected() || (!no(cfg()["queue"]) && owner_));
  if (!force && macWatching_ == on) return;
  macWatching_ = on;
  board_.watch(on);
}
bool ClipOne::macDefer(const std::string &why) { // while a clip is being put on the clipboard nothing is read: again after it
  if (!receiving_) return false;
  if (why != "instant" || pending_.empty()) pending_ = why;
  return true;
}
bool ClipOne::macValid(const std::string &why, uint64_t sequence) {
  return sequence == reads_ && connected() && cfg()["enabled"] && cfg()["send"] && !refuses_ && !macDefer(why);
}
void ClipOne::macConcealed(const std::string &why, std::function<void(bool)> fn) { // the watch's word may be old for a request
  if (why == "instant") return fn(concealed_);
  board_.info(safe([fn = std::move(fn)](const Board::Info &i) { fn(i.concealed); }));
}
void ClipOne::macSend(const std::string &why) {
  if (why == "instant" && remote_) return; // from another Apple device: it goes on the switch (#211)
  if (macDefer(why)) return;
  ++reading_;
  macRead(why, ++reads_);
}
void ClipOne::macRead(const std::string &why, uint64_t sequence) {
  const auto end = [this] { --reading_; };
  const auto text = [this, why, sequence, end](const std::string &t, bool far) {
    if (!macValid(why, sequence) || quiet(t)) return end();
    // Files copied in Finder: their names and icon are on it too, which aren't the copy. They go with the Files tab's shortcuts.
    board_.files(safe([this, why, sequence, end, t, far](bool files) {
      if (!macValid(why, sequence)) return end();
      if (files) {
        sent_ = t;
        const Json f = h_.files ? h_.files() : Json();
        skip(f["shortcuts"] ? "files aren’t sent by ⌘C: copy them with " + keys(f["copyKeys"].s()) + ", paste with " + keys(f["pasteKeys"].s())
                            : "files aren’t sent by ⌘C: turn on the shortcuts in Files");
        return end();
      }
      if (t.empty()) return far ? end() : (macPicture(why), end()); // a picture of another Apple device's isn't read
      if (sent_ == t || received_ == t) return end();
      const auto go = [this, end, t](bool concealed) { sendText(t, concealed), end(); };
      if (!cfg()["skipConcealed"]) return go(false);
      macConcealed(why, [this, why, sequence, end, go](bool concealed) { macValid(why, sequence) ? go(concealed) : end(); });
    }));
  };
  if (remote_) return board_.remoteText(safe([this, text, end](const Text &t) {
    if (t) return text(*t, true);
    if (remote_) return skip("the copy from another Apple device took too long to read"), end();
    board_.text(safe([text, end](const Text &t) { t ? text(*t, false) : end(); }));
  }));
  board_.text(safe([text, end](const Text &t) { t ? text(*t, false) : end(); }));
}
void ClipOne::macPicture(const std::string &why) {
  if (!canSendPicture()) return;
  ++reading_;
  const auto go = [this](bool concealed) {
    offer(concealed, [this](const std::string &r) { offered(r), --reading_; });
  };
  if (cfg()["skipConcealed"]) macConcealed(why, go);
  else go(false);
}
void ClipOne::macEnd() {
  if (--receiving_ || pending_.empty()) return;
  const std::string why = std::exchange(pending_, {});
  if (why == "instant" && !cfg()["mode"].is("instant")) return;
  sendIfChanged(why);
}
void ClipOne::macGot(const std::string &t) {
  ++epoch_;
  const uint64_t sequence = ++receives_;
  ++receiving_;
  const auto write = [this, sequence, t](bool differs) {
    if (sequence != receives_) return macEnd(); // a newer clip or picture came in meanwhile
    const auto on = [this, sequence, t](bool ok) {
      if (ok && sequence >= applied_) {
        applied_ = sequence, ++reads_;
        dropPictures();
        received_ = t;
        remember("in", t);
        changed();
      }
      macEnd();
    };
    if (differs) board_.putText(t, safe(on));
    else on(true);
  };
  const auto far = [this, t, write](bool remote) { // one from another Apple device isn't read to compare: that fetches it
    if (remote) return write(true);
    board_.text(safe([this, t, write](const Text &now) { now ? write(*now != t) : macEnd(); }));
  };
  if (cfg()["send"]) return far(remote_); // the watch says so only while it's on
  board_.info(safe([far](const Board::Info &i) { far(i.remote); }));
}

// ---- pictures ----

// No text on the clipboard: its picture, if there is one and it's new.
void ClipOne::offer(bool concealed, std::function<void(std::string)> done) {
  if (!canSendPicture()) return done("");
  board_.picture(safe([this, concealed, done = std::move(done)](const Board::Look &p) {
    if (!p || p->look == pictureSent_ || p->look == pictureReceived_) return done("");
    pictureSent_ = p->look;
    if (concealed) return done("skipped a picture marked private");
    if (p->png.empty() || p->png.size() > clip::kMaxPicture) return done("skipped a picture over 10 MB");
    const Board::Bytes png(p, &p->png);
    out_.send(png, {p->w, p->h, {}}, safe([this, p, png, done](bool ok) {
      if (!ok) return done("");
      Item i;
      i.dir = "out", i.picture = true, i.png = png, i.size = png->size(), i.w = p->w, i.h = p->h, i.thumb = p->thumb;
      remember(std::move(i));
      changed();
      done("sent");
    }));
  }));
}
void ClipOne::offered(const std::string &r) {
  if (r == "sent") skip_.clear(), changed();
  else if (!r.empty()) skip(r);
}

void ClipOne::putPicture(const Board::Look &p, std::function<void(bool)> done) {
  pictureReceived_ = p->look; // before the clipboard changes: a look at it must know already
  board_.putPicture(p, safe([this, p, done = std::move(done)](bool ok) {
    if (!ok) return log("picture not copied"), done(false);
    board_.picture(safe([this, p, done](const Board::Look &now) {
      pictureReceived_ = now && !now->look.empty() ? now->look : p->look; // as the clipboard holds it now
      done(true);
    }));
  }));
}
void ClipOne::gotPicture(std::optional<clip::Received> r) {
  if (!r || !takesPictures() || !clip::fits(r->png)) return;
  const auto pic = std::make_shared<const clip::Received>(std::move(*r));
  open(Board::Bytes(pic, &pic->png), [this, pic](const Board::Look &p) {
    if (!p) return;
    out_.cancel(); // theirs is newer than one of ours still going
    if (sys_ == Mac) ++receiving_, ++receives_;
    putPicture(p, [this, p, pic](bool ok) {
      if (ok) {
        Item i;
        i.dir = "in", i.picture = true, i.shot = pic->shot, i.png = Board::Bytes(pic, &pic->png), i.size = pic->png.size(), i.w = pic->w ? pic->w : p->w, i.h = pic->h ? pic->h : p->h, i.thumb = p->thumb;
        remember(std::move(i));
        if (h_.popup) h_.popup(Json{{"key", pic->shot ? "Screenshot from {name} copied: paste it with {keys}" : "Picture from {name} copied: paste it with {keys}"}, {"vars", Json{{"name", name()}, {"keys", sys_ == Mac ? "⌘V" : "Ctrl+V"}}}});
        changed();
        if (sys_ == Mac) ++reads_;
      }
      if (sys_ == Mac) macEnd();
    });
  });
}

// ---- Recent ----

void ClipOne::copyHistory(size_t n) { // back on the clipboard: it then goes out by the normal rules
  if (busy_) return later_.push_back([this, n] { copyHistory(n); });
  if (n >= recent_.all().size()) return;
  const Item h = recent_.all()[n];
  const bool out = h.dir == "out";
  if (h.picture) {
    if (sys_ != Mac) seen_ = "";
    if (h.png) open(h.png, [this, out](const Board::Look &p) {
      if (!p) return;
      if (!out) return putPicture(p, [](bool) {});
      board_.putPicture(p, safe([this](bool ok) { ok ? pictureSent_.clear() : log("picture not copied"); }));
    });
    return;
  }
  if (sys_ == Linux) {
    if (out) sent_.reset();
    return put(h.text, [this, t = h.text](const std::string &landed) { if (landed != t) sent_ = landed; });
  }
  board_.putText(h.text, [](bool) {});
  if (sys_ == Mac) {
    if (out) sent_.reset();
    return;
  }
  ++reads_, seen_.reset();
  if (sent_ == h.text) sent_.reset();
  if (received_ == h.text) received_.reset();
}
void ClipOne::clearHistory() {
  if (busy_) return later_.push_back([this] { clearHistory(); });
  if (h_.cleared) h_.cleared();
  recent_.clear();
  changed();
}
void ClipOne::removeHistory(size_t n, double at) {
  if (busy_) return later_.push_back([this, n, at] { removeHistory(n, at); });
  const auto was = recent_.take(n, at);
  if (!was) return;
  if (h_.removed) h_.removed(*was);
  changed();
}
void ClipOne::recent(std::function<std::vector<clip::Item>(std::vector<clip::Item>)> change) {
  if (busy_) return later_.push_back([this, change] { recent(change); });
  recent_.put(change(recent_.all()));
}
void ClipOne::pinHistory(size_t n, bool on) {
  if (busy_) return later_.push_back([this, n, on] { pinHistory(n, on); });
  if (recent_.pin(n, on)) changed();
}
Json ClipOne::view() const {
  Json history = Json::List{};
  for (const Item &i : recent_.all()) history.push(clip::Recent::view(i));
  return Json{{"peerAccepts", !refuses_}, {"peerImages", peerPictures_}, {"imageSupport", true}, {"lastSkip", skip_}, {"queued", queue_.size()}, {"history", std::move(history)}};
}

// ---- copies made while the other device is away ----

bool ClipOne::queues() const { return cfg()["enabled"] && cfg()["send"] && !no(cfg()["queue"]); }

void ClipOne::checkPair() { // a pairing stays the same across connections and is another after pairing again
  if (!owner_ || (h_.pair && h_.pair(owner_->session) == owner_->pair)) return;
  owner_.reset(), ++epoch_;
  queue_.take();
  macWatch();
  changed();
}
void ClipOne::awayLook() { // nothing tells of copies on Linux
  away_ = clock_.after(kAway, [this] { awayLook(); });
  if (connected() || !queues()) return awaySeen_.reset(); // what was there when it went isn't a copy
  board_.text(safe([this](const Text &t) {
    if (!t) return;
    const Text was = std::exchange(awaySeen_, t);
    if (was && was != t) queueNow();
  }));
}
void ClipOne::queueNow() {
  if (sys_ == Mac) {
    checkPair();
    const auto can = [this] { return queues() && !connected() && !remote_ && !(concealed_ && cfg()["skipConcealed"]); };
    if (!owner_ || !can()) return;
    return board_.text(safe([this, can, epoch = epoch_](const Text &t) {
      checkPair();
      if (epoch != epoch_ || !can() || !t || t->empty() || quiet(*t)) return;
      if (queue_.add(*t, cfg()["maxKB"].num())) changed();
    }));
  }
  if (!queues() || connected()) return;
  board_.text(safe([this, hide = bool(cfg()["skipConcealed"])](const Text &t) {
    if (!t || t->empty() || quiet(*t)) return;
    const auto keep = [this, t = *t] {
      skippedApp([this, t](bool out) { if (!out && queue_.add(t, cfg()["maxKB"].num())) changed(); });
    };
    if (!hide) return keep();
    board_.info(safe([keep](const Board::Info &i) { if (!i.concealed) keep(); }));
  }));
}
void ClipOne::flush(uint64_t session, const void *socket) {
  if (sys_ == Mac) {
    checkPair();
    if (!queues() || !h_.live || !h_.live(session, socket) || !owner_ || owner_->session != session) return;
  } else if (!cfg()["enabled"] || !cfg()["send"] || !connected()) return;
  if (!queue_.size()) return;
  const auto items = queue_.take();
  if (!h_.send(Queue::message(items)) && sys_ != Mac) {
    for (const auto &x : items) queue_.add(x.text, cfg()["maxKB"].num());
    return;
  }
  for (const auto &x : items) remember("out", x.text, x.at);
  changed();
}
// In Recent; on the clipboard only the latest, and only if that's wanted.
void ClipOne::gotQueue(const Json &m, uint64_t session, const void *socket) {
  const auto allowed = [this, session, socket] {
    return cfg()["enabled"] && cfg()["receive"] && (sys_ != Mac || (h_.live && h_.live(session, socket) && h_.pair && !h_.pair(session).empty()));
  };
  if (!allowed()) return;
  const auto items = Queue::of(m, clock_.now());
  if (items.empty()) return;
  const uint64_t epoch = ++epoch_;
  for (const auto &x : items) remember("in", x.text, x.at);
  const std::string t = items.back().text;
  if (sys_ == Linux && cfg()["queueLatest"]) {
    received_ = t;
    return put(t, [this, t](const std::string &landed) {
      if (landed != t) sent_ = landed;
      changed();
    });
  }
  if (sys_ == Windows && cfg()["queueLatest"]) return board_.text(safe([this, t](const Text &now) {
    if (now != t) board_.putText(t, [](bool) {});
    received_ = seen_ = t;
    changed();
  }));
  changed();
  if (sys_ != Mac || !cfg()["queueLatest"]) return;
  const uint64_t sequence = ++receives_;
  ++receiving_;
  const auto write = [this, sequence, epoch, allowed, t](const Text &now) {
    if (sequence != receives_ || epoch != epoch_ || !allowed() || !cfg()["queueLatest"]) return macEnd();
    const auto on = [this, sequence, t](bool ok) {
      if (ok && sequence >= applied_) applied_ = sequence, ++reads_, received_ = t;
      macEnd();
    };
    if (now == t) on(true);
    else board_.putText(t, safe(on));
  };
  if (remote_) write({});
  else board_.text(safe(write));
}

} // namespace td
