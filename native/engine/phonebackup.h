// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What's kept here of a phone: the photos of the albums picked (shared/photo-backup.js) and its contacts as a .vcf
// (shared/{contacts-backup,vcard}.js). Off at first. No timers but a pass that waits and the daily one; nothing goes over Bluetooth.
// On the main thread; the disk is on one of its own.
#pragma once
#include "inorder.h"
#include "phonehub.h"

namespace td {

namespace vcard {
std::string card(const Json &contact); // as vCard 3.0, "BEGIN:VCARD\r\n…"
int count(const std::string &text); // how many a .vcf has
} // namespace vcard

class PhotoBackup final : public PhoneHub::Backup {
public:
  struct Hooks {
    std::function<std::optional<PhoneHub::Peer>()> peer;
    std::function<bool()> ble; // it's here over Bluetooth
    std::function<bool()> can; // Photos is on, and the phone says media.backup
    std::function<void(const Json &)> send;
    std::function<void()> policy, change; // the phone watches its library only while this wants it; the view
    std::function<std::string()> uuid;
    // Its files, taken quietly into a folder (Receive::expect with backup, its `on`).
    std::function<void(const std::string &batch, const std::string &dir, std::function<void(bool ok, const std::vector<std::string> &placed)>)> expect;
    std::function<bool()> busy; // files of the person's own are coming
    std::function<void(const std::string &file, std::function<void(const std::string &error)>)> trash; // may be missing
    std::function<void(std::function<void(const std::string &dir)>)> choose; // "": given up
    std::function<void(const std::string &dir)> reveal;
    std::function<void(const std::string &)> log;
    std::string file, pictures; // what's kept of it (photo-backup.json); the person's Pictures
  };
  PhotoBackup(Clock &clock, Loop *loop, Hooks h); // loop null: tests
  ~PhotoBackup() override;
  static bool on(const std::string &file); // for a phone: PhoneHub::Hooks::backupOn

  Json view() const override;
  void act(const Json &r) override;
  void stop() override;
  void kick(bool now) override;
  bool wanted() const override;
  void answer(const Json &m) override;

private:
  struct Done {
    std::string path, album; // below the folder
    double size = -1;
    uint64_t n = 0; // as they came
  };
  struct Phone {
    void put(const std::string &key, std::string path, std::string album, double size);
    std::vector<const std::pair<const std::string, Done> *> inOrder() const;
    uint64_t n = 0;
    Json its; // all but what follows
    std::map<std::string, Done> done;
    std::map<std::string, double> failed; // when: not asked again for a while
  };
  struct Item {
    std::string key, id, name, album, dir;
    double size = 0;
  };
  struct Pass {
    std::string id, root, before;
    std::vector<std::pair<std::string, std::string>> albums;
    size_t album = 0, at = 0;
    int page = 0;
    bool whole = true; // every album was listed
    std::vector<Item> todo;
    std::set<std::string> seen;
    std::vector<std::string> missing;
  };
  using P = std::shared_ptr<Pass>;
  struct Wait {
    int timer = 0;
    std::function<void(const Json &)> done;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  std::string phone() const; // its id; "": none
  Phone *its(const std::string &id) const; // its settings, all off the first time
  static std::string folder(const Json &c, const std::string &pictures);
  bool can() const;
  bool live(const std::string &id) const { return !gone_ && phone() == id && can(); }
  void save();
  void set(const std::string &id, const char *state, size_t left = 0, const char *error = "");
  void changed();
  void wait(const std::string &key, double ms, std::function<void(const Json &)> fn);
  void resolve(const std::string &key, const Json &v);
  void list(const P &p);
  void listed(const P &p, const Json &m);
  void copy(const P &p);
  void fetch(const P &p);
  void got(const P &p, const Json &r);
  void copied(const P &p);
  void remove(const P &p, size_t at);
  void trash(const P &p, std::vector<std::string> keys);
  void clean(const P &p, std::vector<std::string> keys, const std::string &file, bool same);
  void idle(const P &p);
  void finish();

  Clock &clock_;
  const Hooks h_;
  Json data_; // the file's; of the phones in phones_, what it was
  mutable std::map<std::string, Phone> phones_;
  std::map<std::string, Json> status_;
  std::map<std::string, Wait> waits_;
  bool running_ = false, again_ = false, gone_ = false;
  int64_t last_ = 0;
  int later_ = 0, dirty_ = 0, stops_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_;
};

class ContactsBackup final : public PhoneHub::Backup {
public:
  struct Hooks {
    std::function<std::optional<PhoneHub::Peer>()> peer;
    std::function<bool()> ble;
    std::function<Json()> state; // the phone's {on, perm}; null: it can't
    std::function<void(const Json &)> send;
    std::function<void()> change;
    std::function<std::string()> ref; // 16 hex digits
    std::function<void(std::function<void(const std::string &dir)>)> choose;
    std::function<void(const std::string &file)> reveal;
    std::function<void(const std::string &)> log;
    std::string file, documents; // contacts-backup.json
  };
  using Result = std::function<void(const Json &)>; // {ok, count, file, kept, same?} or {ok: false, error}
  ContactsBackup(Clock &clock, Loop *loop, Hooks h);
  ~ContactsBackup() override;
  static bool on(const std::string &file); // once a day, for a phone: PhoneHub::Hooks::contactsOn

  Json view() const override;
  void act(const Json &r) override;
  void stop() override;
  void kick(bool = false) override; // the daily one, if it's due
  void answer(const Json &m) override; // contacts.dump
  void run(bool daily, Result done);

private:
  struct Run;
  using R = std::shared_ptr<Run>;
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  std::string phone() const;
  Json *its() const;
  std::string file(const Json &c) const;
  std::string cant() const;
  void save();
  void ask(const R &r);
  void page(const R &r, const Json &a);
  void whole(const R &r);
  void over(const R &r, const Json &result);
  void fail(const R &r, const std::string &error);

  Clock &clock_;
  const Hooks h_;
  mutable Json data_ = Json{{"phones", Json{}}};
  R now_;
  Json running_; // {done, total}
  std::string error_, ref_; // ref_: of the answer that's waited for
  std::function<void(const Json *, const std::string &error)> answer_;
  int timer_ = 0, late_ = 0, stops_ = 0;
  bool gone_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_;
};

} // namespace td
