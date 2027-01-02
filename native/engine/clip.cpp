// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "clip.h"
#include "js.h"

namespace td {

using clip::Item;
using clip::Queue;

namespace {
constexpr int kPoll = 500, kAway = 2000, kPicturePolls = 6;
constexpr int kLanding[] = {0, 60, 150, 300, 500}; // clipput.js: before each look at whether a text landed

std::string count(const std::string &text) { return std::to_string(js::length(text)); }
std::string kb(size_t bytes) { return Json::number(std::floor(double(bytes) / 1024 + 0.5)); }
std::string with(std::string s, const std::string &what, const std::string &by) {
  const size_t at = s.find(what);
  return at == std::string::npos ? s : s.replace(at, what.size(), by);
}
Item text(const char *dir, const std::string &s, const std::string &from = "") {
  Item i;
  i.dir = dir, i.text = s, i.from = from;
  return i;
}
} // namespace

Clip::Clip(Clock &c, Board &b, Sys sys, std::string self, Hooks h)
    : ClipBase(c, b, sys, h.log), self_(self), h_(std::move(h)), pool_(self, c.now(), [this] {
        std::vector<clip::PoolPeer> o;
        for (const Peer &p : h_.peers()) o.push_back({p.id, p.mesh, [this, id = p.id](const Json &m) { return accepts(id) && h_.send(id, m); }});
        return o;
      }), latest_(c, self) {
  away_.timer = clock_.after(kAway, [this] { awayLook(); });
}
Clip::~Clip() {
  alive_.reset();
  if (away_.timer) clock_.cancel(away_.timer);
  stopLook();
}

// ---- who ----

std::vector<std::string> Clip::ids() const {
  std::vector<std::string> o;
  for (Peer &p : h_.peers()) o.push_back(std::move(p.id));
  return o;
}
bool Clip::here(const std::string &id) const {
  const auto l = ids();
  return std::find(l.begin(), l.end(), id) != l.end();
}
std::string Clip::nameOf(const std::string &id) const {
  for (Peer &p : h_.peers()) if (p.id == id) return std::move(p.name);
  return {};
}
std::string Clip::name(const std::string &id) const {
  const std::string n = nameOf(id);
  return n.empty() ? js::cut(id, 8) : n;
}
Clip::Device &Clip::device(const std::string &id) {
  const auto [at, fresh] = devices_.try_emplace(id, clock_);
  if (fresh) at->second.out = std::make_unique<clip::PictureOut>(clock_, [this, id](const Json &m) { return h_.send(id, m); }, [this, id] { return h_.backlog ? h_.backlog(id) : 0; }, [this, id] { return takesPicture(id); });
  return at->second;
}
// Our pair with that device: our clipboard goes there, theirs is taken here.
bool Clip::sendsTo(const std::string &id) const { return cfg()["enabled"] && (h_.consent ? h_.consent(id, true) : bool(cfg()["send"])); }
bool Clip::takes(const std::string &id) const { return cfg()["enabled"] && (h_.consent ? h_.consent(id, false) : bool(cfg()["receive"])); }
bool Clip::anySend() const {
  const auto l = ids();
  return std::any_of(l.begin(), l.end(), [&](const std::string &id) { return sendsTo(id); });
}
bool Clip::accepts(const std::string &id) const {
  const auto d = devices_.find(id);
  return here(id) && (d == devices_.end() || !d->second.refuses) && sendsTo(id);
}
bool Clip::anyAccepts() const { // with nobody connected too
  const auto l = ids();
  return l.empty() || std::any_of(l.begin(), l.end(), [&](const std::string &id) { return accepts(id); });
}

// ---- from the links ----

void Clip::message(const std::string &from, const Json &m, const void *ws) {
  if (busy_) return later_.push_back([this, from, m, ws] { message(from, m, ws); });
  const std::string &t = m["t"].s();
  if (t == "clip") return got(from, m);
  if (t == "clip.request") return sendIfChanged("request");
  if (t == "clip.queue") {
    if (sys_ != Mac || (ws && ws == socket(from))) awayGot(from, m);
  } else if (t == "clip.image") {
    gotPicture(from, device(from).in.header(m));
  } else if (t == "clip.image.part") {
    clip::PictureIn &in = device(from).in;
    const bool had = in.busy();
    auto r = in.part(m);
    if (had && !r && !in.busy()) log("a picture from " + name(from) + " was dropped at piece " + std::to_string(in.lost().got + 1) + " of " + std::to_string(in.lost().parts) + " (out of order, too slow or a wrong size)");
    gotPicture(from, std::move(r));
  } else if (t == "clip.policy") {
    const Json &a = m["accept"];
    const bool accept = !(a.kind() == Json::Bool && !a);
    Device &d = device(from);
    d.refuses = !accept, d.pictures = m["images"].yes();
    log(name(from) + " takes " + (accept ? "the clipboard" : "no clipboard") + ", " + (d.pictures ? "pictures too" : "no pictures"));
    if (sys_ != Mac || (ws && ws == socket(from))) awayPolicy(from, m);
    changed();
  }
}

void Clip::welcome(const std::string &id) {
  if (busy_) return later_.push_back([this, id] { welcome(id); });
  const std::string pair = h_.pair ? h_.pair(id) : id;
  const auto k = away_.known.find(id);
  if (k == away_.known.end() ? !pair.empty() : k->second != pair) away_.queues.erase(id);
  if (pair.empty()) away_.known.erase(id);
  else away_.known[id] = pair;
  ++away_.epoch, ++away_.paste;
  Device &d = device(id);
  d.refuses = d.pictures = false; // until its clip.policy says otherwise
  d.out->cancel(), d.in.drop();
  sendPolicy(id);
  instant();
  changed();
}

void Clip::closed(const std::string &id) {
  if (busy_) return later_.push_back([this, id] { closed(id); });
  const auto d = devices_.find(id);
  if (d != devices_.end()) d->second.refuses = d->second.pictures = false, d->second.out->cancel(), d->second.in.drop();
  if (sys_ == Mac) instant();
  else if (ids().empty()) stopLook();
  changed();
}
void Clip::forgotten(const std::string &id) {
  if (busy_) return later_.push_back([this, id] { forgotten(id); });
  if (sys_ != Mac) return;
  away_.known.erase(id), away_.queues.erase(id);
  ++away_.epoch, ++away_.paste;
  changed();
}

void Clip::apply() {
  if (busy_) return later_.push_back([this] { apply(); });
  if (sys_ == Mac) {
    ++away_.epoch, ++away_.paste;
    if (!queues()) away_.queues.clear(), away_.seen.reset();
  }
  recent_.trim(cfg()["historySize"].num());
  instant();
  for (const std::string &id : ids()) sendPolicy(id);
  changed();
}
void Clip::sendPolicy(const std::string &id) {
  h_.send(id, Json{{"t", "clip.policy"}, {"accept", takes(id)}, {"images", pictures() && takes(id)}, {"queue", true}});
}

// ---- a copy made here ----

void Clip::instant() {
  if (sys_ == Mac) return board_.watch(anySend());
  if (!cfg()["mode"].is("instant") || !anySend()) return stopLook();
  if (poll_) return;
  // New copies only: what's already on the clipboard when instant mode starts stays here.
  board_.text(safe([this](const Text &t) { if (t) seen_ = t; }));
  poll_ = clock_.after(kPoll, [this] { look(); });
}
void Clip::stopLook() {
  if (poll_) clock_.cancel(poll_);
  poll_ = 0;
}
void Clip::copied(const Copy &c) {
  if (busy_) return later_.push_back([this, c] { copied(c); });
  copied_ = watched_ = true;
  if (sys_ != Mac) return;
  concealed_ = c.concealed, remote_ = c.remote;
  if (cfg()["mode"].is("instant") && !c.initial) sendIfChanged("instant");
}

void Clip::look() {
  poll_ = clock_.after(kPoll, [this] { look(); });
  if (putting_) return;
  read([this](const std::string &t) {
    if (putting_) return;
    const bool copied = std::exchange(copied_, false);
    const auto go = [this, t](bool picture) {
      if (seen_ == t && !picture) return;
      seen_ = t;
      sendIfChanged("instant");
    };
    if (!t.empty()) return go(false);
    board_.formats(safe([this, copied, go](const std::vector<std::string> &l) {
      const std::string f = clip::joined(l, ",");
      const bool picture = clip::anyPicture(l) && (copied || f != formats_ || (!targets().empty() && !watched_ && ++ticks_ % kPicturePolls == 0));
      formats_ = f;
      go(picture);
    }));
  });
}

void Clip::read(std::function<void(std::string)> fn) {
  board_.text(safe([fn = std::move(fn)](const Text &t) { if (t) fn(*t); }));
}

void Clip::sendIfChanged(const std::string &why) {
  if (busy_) return later_.push_back([this, why] { sendIfChanged(why); });
  if (!anySend()) return;
  if (!anyAccepts()) return skip(sys_ == Mac ? "A connected device doesn’t accept this Mac’s clipboard" : "{name} doesn't accept {me}’s clipboard");
  if (sys_ == Mac) return macSend(why);
  // Asked together: no other copy comes between the text and whether it's a password.
  struct Both {
    Text text;
    bool concealed = false, failed = false;
    int left = 2;
  };
  const auto both = std::make_shared<Both>();
  const auto done = [this, both, why] {
    if (--both->left || both->failed) return;
    const std::string &t = *both->text;
    if (h_.quiet && h_.quiet(t)) return void(sent_ = t); // a code copied by itself: kept here only
    if (sys_ != Windows || sent_ == t || received_ == t) return consider(why, t, both->concealed);
    skipped(safe([this, both, why](bool out) {
      if (!out) return consider(why, *both->text, both->concealed);
      sent_ = both->text; // not tried again
      skip("skipped a copy from a program left out");
    }));
  };
  board_.text(safe([both, done](const Text &t) { both->text = t, both->failed = !t, done(); }));
  if (cfg()["skipConcealed"]) board_.info(safe([both, done](const Board::Info &i) { both->concealed = i.concealed, done(); }));
  else done();
}

void Clip::consider(const std::string &why, const std::string &t, bool concealed) {
  if (t.empty()) return offer(concealed, [this](const std::string &r) { offered(r); });
  if (sent_ == t || received_ == t) return;
  if (concealed) return sent_ = t, skip("skipped a password (concealed item)");
  publish(why, t);
}

void Clip::publish(const std::string &why, const std::string &t) {
  const double max = cfg()["maxKB"].num();
  if (double(t.size()) > max * 1024 || t.size() > clip::kMaxText) return sent_ = t, skip("skipped " + kb(t.size()) + " KB (over " + Json::number(max) + " KB)");
  dropPictures();
  const clip::Stamp stamp = latest_.copied(); // when; the pool adds where
  std::vector<std::string> to = pool_.publish(Json{{"t", "clip"}, {"text", t}, {"ts", stamp.ts}});
  for (std::string &id : to) id = name(id);
  log("text copied here (" + count(t) + " characters, " + why + "): " + (to.empty() ? "nobody took it" : "to " + clip::joined(to, ", ")));
  if (to.empty()) return;
  sent_ = t;
  remember(text("out", t));
  skip_.clear();
  changed();
}

// Windows, Clipboard › Leave out these apps: the program in front made this copy.
void Clip::skipped(std::function<void(bool)> fn) {
  if (sys_ != Windows || cfg()["skipApps"].list().empty() || !h_.front) return fn(false);
  h_.front(safe([this, fn = std::move(fn)](std::string exe) {
    for (char &c : exe) c = char(c >= 'A' && c <= 'Z' ? c | 32 : c);
    const auto &l = cfg()["skipApps"].list();
    fn(!exe.empty() && std::any_of(l.begin(), l.end(), [&](const Json &x) { return x.is(exe); }));
  }));
}

void Clip::skip(const std::string &why) {
  if (skip_ == why) return;
  skip_ = why;
  log("not sent: " + (sys_ == Mac ? why : with(with(why, "{name}", "no connected device"), "{me}", "this computer")));
  changed();
}

void Clip::remember(Item i, std::optional<double> at) {
  // What went out last is no longer on the other side once something came in, and the other way round (#223).
  (i.dir == "in" ? sent_ : received_).reset();
  i.at = at.value_or(double(clock_.now()));
  recent_.add(std::move(i), cfg());
  if (h_.remembered && !recent_.all().empty()) h_.remembered(recent_.all().front());
}

void Clip::request() {
  if (busy_) return later_.push_back([this] { request(); });
  const std::string id = h_.selected ? h_.selected() : "";
  if (!id.empty()) h_.send(id, Json{{"t", "clip.request"}});
}

// ---- a copy from another device ----

void Clip::got(const std::string &from, const Json &msg) {
  if (!cfg()["enabled"] || !takes(from) || !clip::allowed(msg["text"])) return;
  const std::string t = msg["text"].s();
  // A phone can say our last text back while a newer copy here is being read: that has no origin.
  if (sys_ == Mac && !msg.has("o") && sent_ == t && (reads_ || !pending_.empty())) return;
  const auto m = pool_.receive(from, msg);
  if (!m) return;
  const std::string &o = (*m)["o"].s();
  if (o != from && !takes(o)) return; // passed on from a device whose clipboard we don't take
  std::string who = nameOf(o);
  if (who.empty()) who = js::cut(msg["on"].s(), 100);
  if (who.empty()) who = nameOf(from);
  if (who.empty()) who = from;
  const auto said = [this, who, n = count(t), from] { return "text from " + who + " (" + n + " characters, by " + name(from) + ")"; };
  if (!latest_.accept(*m)) return log(said() + " is older than the newest copy here: not applied");

  if (sys_ == Mac) {
    const uint64_t sequence = ++receiveSequence_;
    ++receiving_;
    const auto write = [this, sequence, t, who, said](bool differs) {
      if (sequence != receiveSequence_) return log("text from " + who + ": a newer copy came in meanwhile, not applied"), macEnd();
      dropPictures();
      const auto on = [this, sequence, t, who, said](bool ok) {
        if (ok && sequence >= applied_) {
          applied_ = sequence, ++readSequence_;
          received_ = seen_ = t;
          log(said() + ": on the clipboard");
          took(t, who);
        }
        macEnd();
      };
      if (differs) board_.putText(t, safe(on));
      else on(true);
    };
    return macRemote([this, t, write](bool remote) { // one from another Apple device isn't read to compare: that fetches it
      if (remote) return write(true);
      board_.text(safe([this, t, write](const Text &now) { now ? write(*now != t) : macEnd(); }));
    });
  }
  if (sys_ == Windows) log(said() + ": on the clipboard");
  dropPictures();
  received_ = t;
  if (sys_ == Windows) {
    seen_ = t; // so instant mode doesn't send it back
    return read([this, t, who](const std::string &now) {
      if (now != t) board_.putText(t, [](bool) {});
      took(t, who);
    });
  }
  put(t, [this, t, who, said](const std::string &landed) {
    if (landed == t) log(said() + ": on the clipboard");
    remember(text("in", t, who));
    if (landed != t) sent_ = landed; // the old text still there is not a new copy
    changed();
  });
}
void Clip::took(const std::string &t, const std::string &from) {
  remember(text("in", t, from));
  changed();
}

// clipput.js: on GNOME's Wayland a write from the background may not land, without a word (#462).
void ClipBase::put(const std::string &t, std::function<void(std::string)> landed) {
  const uint64_t turn = putting_ = ++puts_;
  seen_ = t;
  board_.text(safe([this, turn, t, landed = std::move(landed)](const Text &before) {
    if (putting_ != turn) return landed(t);
    if (before == t) return putting_ = 0, landed(t);
    board_.putText(t, safe([this, turn, t, before, landed](bool) { putCheck(turn, t, before, 0, landed); }));
  }));
}
void ClipBase::putCheck(uint64_t turn, const std::string &t, const Text &before, size_t n, std::function<void(std::string)> landed) {
  auto look = safe([this, turn, t, before, n, landed = std::move(landed)] {
    if (putting_ != turn) return landed(t); // a newer one took over
    board_.text(safe([this, turn, t, before, n, landed](const Text &now) {
      if (putting_ != turn) return landed(t);
      if (!now || now != before) return putting_ = 0, landed(t); // it landed, or a new copy was made here meanwhile
      if (n + 1 < std::size(kLanding)) return putCheck(turn, t, before, n + 1, landed);
      seen_ = before, putting_ = 0;
      if (!std::exchange(putWarned_, true)) log("a clipboard update did not land (background write refused?): keeping the current clipboard, not sending it back");
      landed(*before);
    }));
  });
  if (kLanding[n]) clock_.after(kLanding[n], look);
  else look();
}

// ---- the Mac ----

bool Clip::macDefer(const std::string &why) { // while a clip is being put on the clipboard nothing is read: again after it
  if (!receiving_) return false;
  if (why != "instant" || pending_.empty()) pending_ = why;
  return true;
}
bool Clip::macValid(const std::string &why, uint64_t sequence) { return sequence == readSequence_ && cfg()["enabled"] && cfg()["send"] && !macDefer(why); }
void Clip::macRemote(std::function<void(bool)> fn) { // the watch says so only while it's on
  if (anySend()) return fn(remote_);
  board_.info(safe([fn = std::move(fn)](const Board::Info &i) { fn(i.remote); }));
}
void Clip::macConcealed(const std::string &why, std::function<void(bool)> fn) {
  if (why == "instant") return fn(concealed_);
  board_.info(safe([fn = std::move(fn)](const Board::Info &i) { fn(i.concealed); }));
}
void Clip::macEnd() {
  if (--receiving_ || pending_.empty()) return;
  const std::string why = std::exchange(pending_, {});
  if (why == "instant" && !cfg()["mode"].is("instant")) return;
  sendIfChanged(why);
}
void Clip::macSend(const std::string &why) {
  if (why == "instant" && remote_) return; // from another Apple device: it goes on the switch (#211)
  if (macDefer(why)) return;
  macRead(why, ++readSequence_);
}
void Clip::macRead(const std::string &why, uint64_t sequence) {
  ++reads_;
  if (remote_) return board_.remoteText(safe([this, why, sequence](const Text &t) {
    if (!t) skip("the copy from another Apple device took too long to read");
    else if (macValid(why, sequence) && !t->empty()) return macText(why, sequence, *t); // a picture of theirs isn't read
    --reads_;
  }));
  board_.text(safe([this, why, sequence](const Text &t) {
    if (!t || !macValid(why, sequence)) return void(--reads_);
    if (!t->empty()) return macText(why, sequence, *t);
    const auto go = [this, why, sequence](bool concealed) {
      if (!macValid(why, sequence)) return void(--reads_);
      offer(concealed, [this, why, sequence](const std::string &r) {
        if (macValid(why, sequence)) offered(r);
        --reads_;
      });
    };
    if (!targets().empty() && cfg()["skipConcealed"]) macConcealed(why, go);
    else go(false);
  }));
}
void Clip::macText(const std::string &why, uint64_t sequence, const std::string &t) {
  if ((h_.quiet && h_.quiet(t)) || sent_ == t || received_ == t) return void(--reads_);
  const auto go = [this, why, sequence, t](bool concealed) {
    if (macValid(why, sequence)) {
      if (concealed) sent_ = t, skip("skipped a password (concealed item)");
      else publish(why, t);
    }
    --reads_;
  };
  if (cfg()["skipConcealed"]) macConcealed(why, go);
  else go(false);
}
// The latest of a queue that came in.
void Clip::macQueued(const std::string &t, std::function<bool()> allowed) {
  const uint64_t sequence = ++receiveSequence_;
  ++receiving_;
  const auto write = [this, sequence, t, allowed = std::move(allowed)](const Text &now) {
    if (sequence != receiveSequence_ || !allowed()) return macEnd();
    const auto on = [this, sequence, t](bool ok) {
      if (ok && sequence >= applied_) applied_ = sequence, ++readSequence_, received_ = seen_ = away_.seen = t;
      macEnd();
    };
    if (now == t) on(true);
    else board_.putText(t, safe(on));
  };
  macRemote([this, write](bool remote) {
    if (remote) return write({});
    board_.text(safe([write](const Text &now) { write(now.value_or("")); }));
  });
}

// ---- pictures ----

bool Clip::takesPicture(const std::string &id) {
  const auto d = devices_.find(id);
  return pictures() && d != devices_.end() && d->second.pictures && accepts(id) && !(h_.ble && h_.ble(id));
}
std::vector<std::string> Clip::targets() {
  std::vector<std::string> o;
  for (const std::string &id : ids()) if (takesPicture(id)) o.push_back(id);
  return o;
}
std::string Clip::whyNot(const std::string &id) {
  if (!pictures()) return "Pictures is off here";
  if (!sendsTo(id)) return "sending the clipboard is off here";
  if (h_.ble && h_.ble(id)) return "over Bluetooth";
  return device(id).pictures ? "takes pictures" : "Pictures is off there (or an older TwinDesk)";
}
std::string Clip::whyNone() {
  if (!pictures()) return "Pictures is off here";
  std::vector<std::string> l;
  for (const std::string &id : ids()) if (accepts(id)) l.push_back(name(id) + ": " + whyNot(id));
  return l.empty() ? "sending the clipboard is off here" : clip::joined(l, "; ");
}
void Clip::dropPictures() {
  kept_.clear();
  for (auto &d : devices_) d.second.out->cancel(), d.second.in.drop();
}
Item Clip::item(Board::Bytes png, const Board::Picture &p, double w, double h, bool shot) {
  Item i;
  i.picture = true, i.shot = shot, i.size = png->size(), i.png = std::move(png), i.w = w, i.h = h, i.thumb = p.thumb;
  return i;
}

void Clip::offer(bool concealed, std::function<void(std::string)> done) {
  if (targets().empty()) return board_.formats(safe([this, done = std::move(done)](const std::vector<std::string> &l) {
    if (clip::anyPicture(l)) {
      const std::string why = whyNone();
      if (why != kept_) kept_ = why, log("a picture copied here stays here: " + why); // once
    }
    done("");
  }));
  board_.picture(safe([this, concealed, done = std::move(done)](const Board::Look &p) {
    if (!p || p->look == pictureSent_ || p->look == pictureReceived_) return done("");
    pictureSent_ = p->look;
    if (concealed) return done("skipped a picture marked private");
    sendPicture(p, done);
  }));
}
void Clip::sendPicture(const Board::Look &p, std::function<void(std::string)> done) {
  if (p->png.empty() || p->png.size() > clip::kMaxPicture) return done("skipped a picture over 10 MB");
  struct All {
    std::vector<std::string> to, others; // the others, and why not to them, as it was when it began
    std::vector<bool> went;
    size_t left;
  };
  const auto all = std::make_shared<All>();
  all->to = targets(), all->left = all->to.size() + 1, all->went.resize(all->to.size());
  for (const std::string &id : ids()) if (accepts(id) && std::find(all->to.begin(), all->to.end(), id) == all->to.end()) all->others.push_back(id);
  const auto one = [this, all, p, done = std::move(done)] {
    if (--all->left) return;
    std::vector<std::string> l, no;
    for (size_t k = 0; k < all->to.size(); k++) l.push_back(name(all->to[k]) + (all->went[k] ? " sent" : " not sent (a newer copy, or it left)"));
    for (const std::string &id : all->others) no.push_back(name(id) + " (" + whyNot(id) + ")");
    log("picture " + Json::number(p->w) + "x" + Json::number(p->h) + ", " + kb(p->png.size()) + " KB: " + clip::joined(l, ", ") + (no.empty() ? "" : "; not to " + clip::joined(no, ", ")));
    kept_.clear();
    if (std::find(all->went.begin(), all->went.end(), true) == all->went.end()) return done("");
    Item i = item(Board::Bytes(p, &p->png), *p, p->w, p->h, false);
    i.dir = "out";
    remember(std::move(i));
    changed();
    done("sent");
  };
  clip::PictureOut::Head h{p->w, p->h, latest_.copied()}; // a picture is a copy as a text is: the latest wins
  const auto png = std::shared_ptr<const std::string>(p, &p->png);
  for (size_t k = 0; k < all->to.size(); k++) device(all->to[k]).out->send(png, h, safe([all, one, k](bool ok) { all->went[k] = ok, one(); }));
  one();
}
void Clip::offered(const std::string &r) {
  if (r == "sent") skip_.clear(), changed();
  else if (!r.empty()) skip(r);
}

void ClipBase::open(Board::Bytes png, std::function<void(const Board::Look &)> fn) {
  busy_ = true;
  board_.decode(std::move(png), [this, w = std::weak_ptr<int>(alive_), fn = std::move(fn)](const Board::Look &p) {
    if (!w.lock()) return;
    busy_ = false;
    fn(p);
    while (!busy_ && !later_.empty()) {
      const auto next = std::move(later_.front());
      later_.pop_front();
      next();
    }
  });
}
void Clip::gotPicture(const std::string &from, std::optional<clip::Received> r) {
  if (!r) return;
  const std::string what = std::string(r->shot ? "screenshot " : "picture ") + Json::number(r->w) + "x" + Json::number(r->h) + ", " + kb(r->png.size()) + " KB from " + name(from);
  if (!pictures() || !takes(from)) return log(what + ": not taken, " + (pictures() ? "receiving the clipboard is off here" : "Pictures is off here"));
  const auto bytes = std::make_shared<const clip::Received>(std::move(*r));
  if (clip::fits(bytes->png)) open(Board::Bytes(bytes, &bytes->png), [this, from, what, bytes](const Board::Look &p) { openedPicture(from, what, bytes, p); });
  else openedPicture(from, what, bytes, nullptr);
}
void Clip::openedPicture(const std::string &from, const std::string &what, const std::shared_ptr<const clip::Received> &r, const Board::Look &p) {
  if (!p) return log(what + ": not a picture this computer can read, or too many pixels");
  Json stamp;
  if (r->stamp) stamp = Json{{"ts", r->stamp->ts}, {"o", r->stamp->o}};
  if (!latest_.accept(stamp)) return log(what + ": older than the newest copy here, not applied");
  for (auto &d : devices_) d.second.out->cancel(); // theirs is newer than one of ours still going
  kept_.clear();
  pictureReceived_ = p->look; // before the clipboard changes: a look at it must know already
  if (sys_ == Mac) ++receiving_, ++receiveSequence_;
  board_.putPicture(p, safe([this, p, from, what, r](bool ok) {
    if (!ok) {
      log("picture not copied");
      if (sys_ == Mac) macEnd();
      return;
    }
    board_.picture(safe([this, p, from, what, r](const Board::Look &now) {
      pictureReceived_ = now && !now->look.empty() ? now->look : p->look; // as the clipboard holds it now
      log(what + ": on the clipboard");
      std::string who = nameOf(from);
      if (who.empty()) who = "another device";
      Item i = item(Board::Bytes(r, &r->png), *p, r->w ? r->w : p->w, r->h ? r->h : p->h, r->shot);
      i.dir = "in", i.from = who;
      remember(std::move(i));
      if (h_.popup) h_.popup(Json{{"key", r->shot ? "Screenshot from {name} copied: paste it with {keys}" : "Picture from {name} copied: paste it with {keys}"}, {"vars", Json{{"name", who}, {"keys", sys_ == Mac ? "⌘V" : "Ctrl+V"}}}});
      changed();
      if (sys_ == Mac) ++readSequence_, macEnd();
    }));
  }));
}

// ---- Recent ----

void Clip::copyHistory(size_t n) { // back on the clipboard: it then goes out by the normal rules
  if (busy_) return later_.push_back([this, n] { copyHistory(n); });
  if (n >= recent_.all().size()) return;
  const Item h = recent_.all()[n];
  const bool out = h.dir == "out";
  if (h.picture) {
    if (!h.png) return;
    return open(h.png, [this, out](const Board::Look &p) {
      if (!p) return;
      if (!out) pictureReceived_ = p->look;
      board_.putPicture(p, safe([this, out, p](bool ok) {
        if (!ok) return log("picture not copied");
        if (out) return pictureSent_.clear();
        board_.picture(safe([this, p](const Board::Look &now) { pictureReceived_ = now && !now->look.empty() ? now->look : p->look; }));
      }));
    });
  }
  if (out) sent_.reset();
  if (sys_ == Linux) return put(h.text, [this, t = h.text](const std::string &landed) { if (landed != t) sent_ = landed; });
  board_.putText(h.text, [](bool) {});
  seen_ = h.text;
}
void Clip::clearHistory() {
  if (busy_) return later_.push_back([this] { clearHistory(); });
  if (h_.cleared) h_.cleared();
  recent_.clear();
  changed();
}
void Clip::removeHistory(size_t n, double at) {
  if (busy_) return later_.push_back([this, n, at] { removeHistory(n, at); });
  const auto was = recent_.take(n, at);
  if (!was) return;
  if (h_.removed) h_.removed(*was);
  changed();
}
void Clip::recent(std::function<std::vector<clip::Item>(std::vector<clip::Item>)> change) {
  if (busy_) return later_.push_back([this, change] { recent(change); });
  recent_.put(change(recent_.all()));
}
void Clip::pinHistory(size_t n, bool on) {
  if (busy_) return later_.push_back([this, n, on] { pinHistory(n, on); });
  if (recent_.pin(n, on)) changed();
}

Json Clip::view() const {
  Json history = Json::List{}, none = Json::List{};
  for (const Item &i : recent_.all()) {
    Json o = clip::Recent::view(i);
    o.set("from", i.from);
    history.push(std::move(o));
  }
  bool any = false;
  for (const std::string &id : ids()) if (accepts(id)) {
    const auto d = devices_.find(id);
    if (d != devices_.end() && d->second.pictures) any = true;
    else none.push(name(id));
  }
  size_t queued = 0;
  for (const auto &q : away_.queues) queued += q.second.size();
  return Json{{"peerAccepts", anyAccepts()}, {"peerImages", any}, {"noPictures", std::move(none)}, {"imageSupport", true}, {"lastSkip", skip_}, {"queued", queued}, {"history", std::move(history)}};
}

// ---- copies for the devices that are away ----

bool Clip::queues() const {
  const Json &c = cfg(), &q = c["queue"];
  return c["enabled"] && c["send"] && !(q.kind() == Json::Bool && !q);
}
std::vector<std::pair<std::string, std::string>> Clip::awayNow() const {
  std::vector<std::pair<std::string, std::string>> o;
  for (const auto &[id, pair] : away_.known) if (!here(id) && (!h_.paired || h_.paired(id, pair))) o.emplace_back(id, pair);
  return o;
}
void Clip::awayLook() {
  away_.timer = clock_.after(kAway, [this] { awayLook(); });
  const uint64_t epoch = ++away_.epoch;
  const auto to = queues() ? awayNow() : std::vector<std::pair<std::string, std::string>>{};
  if (to.empty()) return away_.seen.reset();
  const auto same = [this, epoch] { return epoch == away_.epoch && queues(); };
  read([this, to, same](const std::string &t) {
    if (!same()) return;
    if (!away_.seen || t.empty() || away_.seen == t || received_ == t || (h_.quiet && h_.quiet(t))) return void(away_.seen = t);
    const auto keep = [this, to, same, t] {
      skipped(safe([this, to, same, t](bool out) {
        if (out) return void(away_.seen = t);
        if (!same()) return;
        away_.seen = t;
        awayAdd(t, to);
      }));
    };
    if (!cfg()["skipConcealed"]) return keep();
    board_.info(safe([this, same, t, keep](const Board::Info &i) {
      if (!same()) return; // looked at again next time
      if (i.concealed) return void(away_.seen = t);
      keep();
    }));
  });
}
void Clip::awayAdd(const std::string &t, const std::vector<std::pair<std::string, std::string>> &to) {
  const auto now = awayNow();
  bool added = false;
  const Json &max = cfg()["maxKB"];
  for (const auto &x : to) if (std::find(now.begin(), now.end(), x) != now.end()) added |= away_.queues.try_emplace(x.first, clock_).first->second.add(t, max.num(256));
  if (added) changed();
}
void Clip::awayPolicy(const std::string &id, const Json &m) {
  const auto k = away_.known.find(id);
  const auto q = away_.queues.find(id);
  const Json &a = m["accept"];
  if (q == away_.queues.end() || !q->second.size() || k == away_.known.end() || (h_.pair && h_.pair(id) != k->second) || (h_.paired && !h_.paired(id, k->second)) || !queues() || !m["queue"].yes() || (a.kind() == Json::Bool && !a)) return;
  auto items = q->second.take();
  if (!h_.send(id, Queue::message(items))) return q->second.put(std::move(items));
  changed();
}
// Copies a device made while we were away: in Recent, and the latest on the clipboard if that's wanted.
void Clip::awayGot(const std::string &from, const Json &m) {
  const void *ws = socket(from);
  const auto allowed = [this, from, ws] { return cfg()["enabled"] && cfg()["receive"] && ws == socket(from); };
  if (!allowed()) return;
  const auto items = Queue::of(m, clock_.now());
  if (items.empty()) return;
  const uint64_t epoch = ++away_.paste;
  std::string who = nameOf(from);
  if (who.empty()) who = from;
  for (const auto &x : items) remember(text("in", x.text, who), x.at);
  changed();
  if (!cfg()["queueLatest"]) return;
  const std::string t = items.back().text;
  const auto still = [this, epoch, allowed] { return epoch == away_.paste && allowed() && cfg()["queueLatest"]; };
  if (sys_ == Mac) return macQueued(t, still);
  board_.text(safe([this, t, still](const Text &now) {
    if (!still()) return;
    received_ = seen_ = away_.seen = t;
    if (now.value_or("") != t) board_.putText(t, [](bool) {});
  }));
}

} // namespace td
