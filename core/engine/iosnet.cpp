// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "iosnet.h"
#include "js.h"
#include "jstext.h"
#include "uri.h"
#include <algorithm>

namespace td {
namespace {
constexpr int kPool = 3; // connections kept waiting per device
constexpr int kRetryMs = 4000, kAskMs = 3 * 60 * 1000;
constexpr size_t kMaxLine = 200, kMuch = 1 << 20;

std::string escaped(const std::string &s) {
  std::string o;
  for (const char c : s) c == '&' ? o += "&amp;" : c == '<' ? o += "&lt;" : c == '>' ? o += "&gt;" : o += c;
  return o;
}
std::string plain(std::string s) {
  for (const auto &[from, to] : {std::pair<const char *, char>{"&lt;", '<'}, {"&gt;", '>'}, {"&amp;", '&'}})
    for (size_t i = 0, n = strlen(from); (i = s.find(from, i)) != s.npos; i++) s.replace(i, n, 1, to);
  return s;
}
uint32_t little(const std::string &b, size_t at) { return uint32_t(uint8_t(b[at])) | uint32_t(uint8_t(b[at + 1])) << 8 | uint32_t(uint8_t(b[at + 2])) << 16 | uint32_t(uint8_t(b[at + 3])) << 24; }
std::string upper(const std::string &s) { // a serial without its dashes
  std::string o;
  for (const char c : s) if (c != '-') o += c >= 'a' && c <= 'z' ? char(c - 32) : c;
  return o;
}
Json connecting(int64_t id) { return Json{{"MessageType", "Connect"}, {"DeviceID", double(id)}, {"PortNumber", ((IosNet::kAppPort & 0xff) << 8) | (IosNet::kAppPort >> 8)}}; }
} // namespace

namespace plist {
std::string write(const Json &dict) {
  std::string b;
  for (const auto &[k, v] : dict.map()) {
    b += "<key>" + escaped(k) + "</key>";
    b += v.kind() == Json::Number ? "<integer>" + std::to_string(int32_t(v.num())) + "</integer>" : v.kind() == Json::Bool ? (v.yes() ? "<true/>" : "<false/>") : "<string>" + escaped(js::str(v)) + "</string>";
  }
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict>" + b + "</dict></plist>";
}

struct Reader {
  struct Token { std::string tag, text; }; // tag: as it stands, for one with a text without its end
  std::vector<Token> all;
  size_t at = 0;
  explicit Reader(const std::string &x) {
    for (size_t i = x.find('<'); i != x.npos; i = x.find('<', i)) {
      const size_t e = x.find('>', i);
      if (e == x.npos) return;
      const size_t next = token(x, x.substr(i, e - i + 1), e + 1);
      i = next ? next : i + 1;
    }
  }
  size_t token(const std::string &x, const std::string &tag, size_t from) { // where it ends; 0: it's none
    for (const char *t : {"<true/>", "<false/>", "<string/>", "<dict>", "</dict>", "<array>", "</array>"}) if (tag == t) return all.push_back({tag, ""}), from;
    for (const char *t : {"key", "string", "integer", "data"}) {
      if (tag != "<" + std::string(t) + ">") continue;
      const size_t n = x.find('<', from);
      const std::string end = "</" + std::string(t) + ">";
      if (n == x.npos || x.compare(n, end.size(), end) != 0) return 0;
      const std::string text = x.substr(from, n - from);
      const size_t digits = !text.empty() && text[0] == '-';
      if (!strcmp(t, "integer") && (digits == text.size() || text.find_first_not_of("0123456789", digits) != text.npos)) return 0;
      return all.push_back({tag, text}), n + end.size();
    }
    return 0;
  }
  Json value(int deep) {
    if (at >= all.size()) return Json();
    const Token t = all[at++];
    if (t.tag == "<dict>" || t.tag == "<array>") {
      const bool dict = t.tag == "<dict>";
      Json o = dict ? Json{std::initializer_list<std::pair<std::string, Json>>{}} : Json(Json::List{});
      if (deep > 50) return at = all.size(), o;
      while (at < all.size() && all[at].tag != (dict ? "</dict>" : "</array>")) {
        if (!dict) { o.push(value(deep + 1)); continue; }
        const Token k = all[at++];
        o.set(k.tag == "<key>" ? k.text : "", value(deep + 1));
      }
      return at++, o;
    }
    if (t.tag == "<true/>" || t.tag == "<false/>") return t.tag == "<true/>";
    if (t.tag == "<string/>") return "";
    if (t.tag == "<string>") return plain(t.text);
    if (t.tag == "<integer>") return strtod(t.text.c_str(), nullptr);
    return Json();
  }
};
Json read(const std::string &xml) {
  Reader r(xml);
  while (r.at < r.all.size() && r.all[r.at].tag != "<dict>") r.at++;
  const Json v = r.value(0);
  return v.kind() == Json::Object ? v : Json{std::initializer_list<std::pair<std::string, Json>>{}};
}
} // namespace plist

// ---- usbmuxd ----

std::shared_ptr<Mux> Mux::open(Sockets &net) {
  const auto m = std::make_shared<Mux>();
  m->me_ = m;
#ifdef _WIN32
  m->sock_ = net.tcp("127.0.0.1", 27015); // Apple Mobile Device Service
#else
  m->sock_ = net.local("/var/run/usbmuxd");
#endif
  const auto with = [w = m->me_](auto fn) { return [w, fn](auto &&...a) { if (const auto s = w.lock()) fn(*s, a...); }; };
  m->sock_->onOpen = with([](Mux &s) { if (s.onOpen) s.onOpen(); });
  m->sock_->onData = with([](Mux &s, std::string_view d) { s.data(d); });
  m->sock_->onClose = with([](Mux &s, const std::string &) { s.over(); });
  return m;
}
void Mux::over() {
  close();
  if (const auto fn = onClose) fn(); // a copy: it may be another one's by then
}
void Mux::close() { if (const auto s = std::exchange(sock_, nullptr)) s->destroy(); }
void Mux::write(std::string b) { if (sock_) sock_->write(std::move(b)); }
void Mux::send(const Json &dict, uint32_t tag) {
  if (!sock_) return;
  Json all{{"ClientVersionString", "TwinDesk"}, {"ProgName", "TwinDesk"}, {"kLibUSBMuxVersion", 3}};
  for (const auto &[k, v] : dict.map()) all.set(k, v);
  const std::string b = plist::write(all);
  std::string h;
  for (const uint32_t n : {uint32_t(16 + b.size()), 1u, 8u, tag}) for (int k = 0; k < 4; k++) h += char(n >> (8 * k) & 255);
  sock_->write(h + b);
}
void Mux::data(std::string_view d) {
  if (onRaw) {
    const auto fn = onRaw;
    return fn(d);
  }
  buf_.append(d);
  while (sock_ && buf_.size() >= 16) {
    const uint32_t len = little(buf_, 0);
    if (len < 16 || len > 1 << 20) return over();
    if (buf_.size() < len) return;
    const std::string body = buf_.substr(16, len - 16), rest = buf_.substr(len);
    buf_ = rest;
    if (onMessage) onMessage(plist::read(body), rest);
    if (onRaw) return; // the rest belongs to the device's port
  }
}

// ---- the devices ----

struct IosNet::Ask {
  std::shared_ptr<Mux> mux;
  std::string line;
  int timer = 0;
  Linked done;
};

IosNet::IosNet(Clock &clock, Sockets &net, Hooks h) : clock_(clock), net_(net), h_(std::move(h)) { listen(); }
IosNet::~IosNet() {
  alive_.reset();
  if (listener_) listener_->close();
  for (const auto &w : all_) {
    const D d = w.lock();
    if (!d) continue;
    if (d->retry) clock_.cancel(d->retry);
    for (const auto &m : std::exchange(d->muxes, {})) m->close();
    for (const auto &m : std::exchange(d->waiting, {})) m->close();
  }
  for (const auto &j : joins_) j->dev->close(), j->here->destroy();
  for (const auto &a : asks_) {
    clock_.cancel(a->timer);
    if (a->mux) a->mux->close();
  }
}
std::vector<IosNet::Device> IosNet::view() const {
  std::vector<Device> l;
  for (const D &d : devs_) l.push_back({d->serial, d->app});
  return l;
}
IosNet::D IosNet::find(int64_t id) const {
  for (const D &d : devs_) if (d->id == id) return d;
  return nullptr;
}

void IosNet::listen() {
  listener_ = Mux::open(net_);
  Mux *const m = listener_.get();
  m->onOpen = [m] { m->send(Json{{"MessageType", "Listen"}}); };
  m->onMessage = safe([this](const Json &msg, const std::string &) {
    const Json &p = msg["Properties"];
    if (msg["MessageType"].is("Attached") && p["ConnectionType"].is("USB")) attached(int64_t(msg["DeviceID"].num()), p["SerialNumber"].s());
    else if (msg["MessageType"].is("Detached")) detached(int64_t(msg["DeviceID"].num()));
  });
  m->onClose = safe([this] {
    while (!devs_.empty()) detached(devs_[0]->id);
    clock_.after(kRetryMs, safe([this] { listen(); })); // usbmuxd restarted (or isn't there)
  });
}
void IosNet::attached(int64_t id, const std::string &serial) {
  if (find(id)) return;
  const D d = std::make_shared<Dev>();
  d->id = id, d->serial = serial;
  devs_.push_back(d);
  all_.erase(std::remove_if(all_.begin(), all_.end(), [](const auto &w) { return w.expired(); }), all_.end());
  all_.push_back(d);
  fill(id);
}
void IosNet::detached(int64_t id) {
  const D d = find(id);
  if (!d) return;
  if (d->retry) clock_.cancel(std::exchange(d->retry, 0));
  for (const auto &s : std::exchange(d->waiting, {})) s->close(), clock_.after(200, safe([this, id] { fill(id); }));
  devs_.erase(std::find(devs_.begin(), devs_.end(), d));
  if (d->app) h_.change();
}
void IosNet::fill(int64_t id) { // kPool connections waiting on the device's app
  const D d = find(id);
  if (d) while (int(d->waiting.size()) + d->opening < kPool) open(d);
}
void IosNet::open(const D &d) {
  d->opening++;
  const auto m = Mux::open(net_);
  d->muxes.insert(m);
  const std::weak_ptr<Mux> w = m;
  const auto failed = safe([this, d, w] {
    const auto m = w.lock();
    if (!m || !d->muxes.erase(m)) return;
    d->opening--;
    m->close();
    if (d->app) d->app = false, h_.change();
    if (d->retry) clock_.cancel(std::exchange(d->retry, 0));
    if (find(d->id) == d) d->retry = clock_.after(kRetryMs, safe([this, d] { d->retry = 0, fill(d->id); })); // TwinDesk isn't running there
  });
  m->onOpen = [w, id = d->id] { if (const auto m = w.lock()) m->send(connecting(id)); };
  m->onClose = failed;
  m->onMessage = safe([this, d, w, failed](const Json &msg, const std::string &rest) {
    const auto m = w.lock();
    if (!m || !msg["MessageType"].is("Result")) return;
    if (!msg["Number"].is(0)) return failed();
    d->muxes.erase(m), d->opening--;
    if (!d->app) d->app = true, h_.change();
    waits(d, m, rest);
  });
}
std::string IosNet::hello(const char *word) const { return std::string(word) + " " + h_.id + " " + uri::encode(name_.empty() ? "Mac" : name_) + "\n"; }

void IosNet::waits(const D &d, const std::shared_ptr<Mux> &m, const std::string &rest) { // greeted, then "OPEN <port>"
  d->waiting.insert(m);
  m->write(hello("TDUSB1"));
  const std::weak_ptr<Mux> w = m;
  m->onClose = safe([this, d, w] {
    const auto m = w.lock();
    if (m && d->waiting.erase(m)) clock_.after(200, safe([this, id = d->id] { fill(id); }));
  });
  m->onRaw = safe([this, d, w, line = std::make_shared<std::string>(rest)](std::string_view b) {
    const auto m = w.lock();
    if (!m) return;
    line->append(b);
    const size_t nl = line->find('\n');
    if (nl == line->npos) return line->size() > kMaxLine ? m->over() : void();
    const std::string said = js::trim(line->substr(0, nl)), after = line->substr(nl + 1);
    d->waiting.erase(m);
    fill(d->id); // another one waits in its place
    int port = 0;
    if (said.rfind("OPEN ", 0) == 0 && said.size() > 5 && said.size() <= 10 && said.find_first_not_of("0123456789", 5) == said.npos) port = atoi(said.c_str() + 5);
    if (port == kSession) port = ports_.session; // the app knows it by its standard number
    if (!port || (port != ports_.session && port != kRelay && port != ports_.files)) return m->close();
    join(m, port, after);
  });
}

void IosNet::join(const std::shared_ptr<Mux> &dev, int port, const std::string &first) {
  const auto j = std::make_shared<Join>();
  j->dev = dev, j->here = net_.tcp("127.0.0.1", port);
  joins_.insert(j);
  const std::weak_ptr<Join> w = j;
  const auto end = safe([this, w] {
    const auto j = w.lock();
    if (j && joins_.erase(j)) j->dev->close(), j->here->destroy();
  });
  dev->sock().pause(true);
  dev->onClose = end;
  dev->onRaw = [w](std::string_view b) {
    const auto j = w.lock();
    if (!j) return;
    j->here->write(std::string(b));
    if (j->here->waiting() > kMuch) j->dev->sock().pause(true);
  };
  dev->sock().onEnd = [w] { if (const auto j = w.lock()) j->here->end(); };
  dev->sock().onDrain = [w] { if (const auto j = w.lock()) j->here->pause(false); };
  j->here->onClose = [end](const std::string &) { end(); };
  j->here->onOpen = [w, first] {
    const auto j = w.lock();
    if (!j) return;
    if (!first.empty()) j->here->write(first);
    j->here->onData = [w](std::string_view b) {
      const auto j = w.lock();
      if (!j) return;
      j->dev->write(std::string(b));
      if (j->dev->sock().waiting() > kMuch) j->here->pause(true);
    };
    j->here->onEnd = [w] { if (const auto j = w.lock()) j->dev->sock().end(); };
    j->here->onDrain = [w] { if (const auto j = w.lock()) j->dev->sock().pause(false); };
    j->dev->sock().pause(false);
  };
}

void IosNet::askLink(const std::string &serial, Linked done) {
  const auto it = std::find_if(devs_.begin(), devs_.end(), [&](const D &d) { return upper(d->serial) == upper(serial); });
  if (it == devs_.end()) return done("", "");
  const auto a = std::make_shared<Ask>();
  a->done = std::move(done), a->mux = Mux::open(net_);
  asks_.insert(a);
  const std::weak_ptr<Ask> w = a;
  const auto end = safe([this, w](const std::string &id, const std::string &name) {
    const auto a = w.lock();
    if (!a || !asks_.erase(a)) return;
    clock_.cancel(a->timer);
    if (a->mux) a->mux->close();
    a->done(id, name);
  });
  a->timer = clock_.after(kAskMs, [end] { end("", ""); });
  const auto line = [w, end](std::string_view d) {
    const auto a = w.lock();
    if (!a) return;
    a->line.append(d);
    const size_t nl = a->line.find('\n');
    if (nl == a->line.npos) return a->line.size() > kMaxLine ? end("", "") : void();
    const std::string s = js::trim(a->line.substr(0, nl)); // LINKED <its device id> <its name>
    const size_t e = std::min(s.find(' ', 7), s.size());
    const std::string id = s.rfind("LINKED ", 0) == 0 ? s.substr(7, e - 7) : "", name = e < s.size() ? s.substr(e + 1) : "";
    const bool good = id.size() >= 8 && id.size() <= 128 && std::all_of(id.begin(), id.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '-'; }) &&
                      (e == s.size() || (!name.empty() && name.find_first_of(" \t\r\v\f") == name.npos));
    if (!good) return end("", "");
    const std::string said = uri::decode(name);
    end(id, said.empty() ? "iPhone" : js::cut(said, 80));
  };
  a->mux->onOpen = [w, id = (*it)->id] { if (const auto a = w.lock(); a && a->mux) a->mux->send(connecting(id)); };
  a->mux->onClose = [end] { end("", ""); };
  a->mux->onMessage = safe([this, w, end, line](const Json &msg, const std::string &rest) {
    const auto a = w.lock();
    if (!a || !msg["MessageType"].is("Result")) return;
    if (!msg["Number"].is(0)) return end("", "");
    a->mux->write(hello("TDLINK1"));
    a->mux->onRaw = line;
    (void)rest; // it says nothing before it's greeted
  });
}

// ---- its thread ----

IosNetThread::IosNetThread(Loop &main, const std::string &id, const std::string &name, std::function<void()> change) : main_(main), net_(loop_) {
  loop_.post([this, id, name, change = std::move(change), alive = std::weak_ptr<bool>(alive_)] {
    IosNet::Hooks h;
    h.id = id;
    h.change = [this, change, alive] {
      main_.post([this, change, alive, v = it_->view()] { if (!alive.expired()) view_ = v, change(); });
    };
    it_ = std::make_unique<IosNet>(loop_, net_, h);
    it_->name(name);
  });
  thread_ = std::thread([this] { loop_.run(), it_.reset(); });
}
IosNetThread::~IosNetThread() {
  alive_.reset();
  loop_.stop();
  thread_.join();
}
void IosNetThread::name(const std::string &n) { loop_.post([this, n] { it_->name(n); }); }
void IosNetThread::ports(IosNet::Ports p) { loop_.post([this, p] { it_->ports(p); }); }
void IosNetThread::askLink(const std::string &serial, IosNet::Linked done) {
  loop_.post([this, serial, done = std::move(done), alive = std::weak_ptr<bool>(alive_)] {
    it_->askLink(serial, [this, done, alive](const std::string &id, const std::string &name) { main_.post([done, alive, id, name] { if (!alive.expired()) done(id, name); }); });
  });
}

} // namespace td
