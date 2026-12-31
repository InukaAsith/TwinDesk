// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An AirPlay receiver: shared/airplay/{receiver,advertise,dacp}.js, after UxPlay (https://github.com/FDH2/UxPlay, GPL-3.0;
// lib/raop*.c, lib/dnssd.c) and RPiPlay before it: all credit for the protocol is theirs. An iPhone, iPad or Mac lists this
// computer under Screen Mirroring and sends its screen here (H.264, AAC-ELD), or an app its music (ALAC).
// All of it on one loop, which is meant to be a thread of its own (airplayhost.h).
#pragma once
#include "airplaykeys.h"
#include "http.h"
#include "json.h"
#include "sockets.h"
#include <set>

namespace td::airplay {

// ---- on the network: _airplay._tcp and _raop._tcp over multicast DNS ----

struct Near { // one of this computer's addresses
  std::string address, netmask;
  bool operator==(const Near &o) const { return address == o.address && netmask == o.netmask; }
};
std::vector<Near> nears(); // mdnshost.js ipv4s: without tunnels, bridges and the like
using Txt = std::vector<std::pair<std::string, std::string>>;
std::string txtData(const Txt &t);

struct Records { // what's said of it
  std::string name, host, raopName;
  int port = 0;
  Txt airplay, raop;
  struct Send {
    std::string bytes, by, to; // by: the address whose network it goes out on ("": as the system has it); to: "" is everyone
    int port = 5353;
  };
  std::string hello(const std::string &ip) const;
  std::string goodbye(const std::string &ip) const;
  std::vector<Send> answer(std::string_view query, const std::string &from, int port, const std::vector<Near> &l) const;
};

class Advertiser {
public:
  Advertiser(Loop &loop, Records r, std::function<void(const std::string &)> log);
  ~Advertiser(); // says goodbye
  Advertiser(const Advertiser &) = delete;
  Advertiser &operator=(const Advertiser &) = delete;

private:
  void open();
  void shut();
  void join(const std::vector<Near> &l);
  void announce();
  void hello();
  void read();
  void send(const Records::Send &s);
  void poll();
  Loop &loop_;
  const Records r_;
  const std::function<void(const std::string &)> log_;
  int fd_ = -1, poll_ = 0, retry_ = 0, again_ = 0;
  std::set<std::string> joined_;
  std::vector<Near> last_;
};

// ---- Play/Pause, Next and Previous back to the sender ----

struct Remote {
  std::string ip, id, remote; // the DACP-ID and Active-Remote headers
};
int srvPort(std::string_view answer, const std::string &id); // its remote control's port, or 0
class Dacp {
public:
  Dacp(Clock &clock, Sockets &net, std::function<void(const std::string &)> log) : clock_(clock), net_(net), log_(std::move(log)) {}
  ~Dacp();
  void send(const Remote &to, const std::string &cmd, std::function<void(bool)> done); // playpause, nextitem, previtem, play, pause

private:
  struct Ask;
  void find(const Remote &to, std::function<void(int)> done);
  Clock &clock_;
  Sockets &net_;
  const std::function<void(const std::string &)> log_;
  std::map<std::string, int> ports_; // "ip id", as found
  std::set<std::shared_ptr<Ask>> asks_;
};

// ---- the receiver ----

struct Info {
  std::string id, name, model, ip;
  int64_t since = 0;
  bool mirroring = false;
  Json json() const { return Json{{"id", id}, {"name", name}, {"model", model}, {"ip", ip}, {"since", since}, {"mirroring", mirroring}}; }
};
struct Meta {
  std::string title, artist, album;
};
Meta dmapMeta(std::string_view b);

class Receiver {
public:
  struct Options {
    std::string name;
    std::filesystem::path dir;
    int width = 1920, height = 1080, fps = 60, port = 7000;
    bool advertise = true; // false: tests
  };
  struct Hooks { // each may be missing. All from its loop
    std::function<void(const Info &)> session;
    std::function<void(const std::string &avcC, const std::string &codec, int w, int h)> config; // w, h: 0: not said
    std::function<void(std::string data, bool key)> frame;
    std::function<void(int ct, int spf, std::string data, int seq)> audio; // ct 2: ALAC, music's; 4: AAC-LC; 8: AAC-ELD, mirroring's
    std::function<void(double db)> volume; // -144: muted
    std::function<void(const Meta &)> meta;
    std::function<void(const std::string &data, const std::string &type)> art; // "": none
    std::function<void(double position, double duration)> progress; // seconds
    std::function<void(const Remote &)> remote; // the sender's remote control is known
    std::function<void()> flush, end, change;
    std::function<void(const std::string &)> log;
  };
  Receiver(Loop &loop, Options o, Hooks h);
  ~Receiver();
  Receiver(const Receiver &) = delete;
  Receiver &operator=(const Receiver &) = delete;

  void start();
  void stop();
  void end(); // stop the one mirroring now
  Json view() const; // {on, error, port, name, session}
  const Identity &identity() const { return me_; }
  bool allowMusic = true; // false: music-only senders are refused

private:
  class Session;
  friend class Session;
  void claim(Session &s);
  void release(Session &s);
  void trace(const std::string &line);
  void log(const std::string &s) const { if (h_.log) h_.log(s); }
  Txt airplayTxt() const, raopTxt() const;

  Loop &loop_;
  Options o_;
  const Hooks h_;
  Identity me_;
  std::unique_ptr<HttpServer> server_;
  std::unique_ptr<Advertiser> adv_;
  std::string error_;
  std::set<std::shared_ptr<Session>> conns_;
  Session *active_ = nullptr;
  int port_ = 0, traced_ = 0;
};

} // namespace td::airplay
