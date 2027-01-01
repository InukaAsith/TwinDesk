// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/chats.js: Messages' chat apps, a phone's WhatsApp, Instagram, Telegram… conversations kept here per phone.
//   chat.want {on}                      to the phone: send them
//   chat.conv {key, app, appName, name, group, id?, reply, pic?, avatar?, items: [{at, from, text, me}]}   from it
//   notif.reply {id, text}, chat.pic {ref, id, app, chat, image, text}   to it: an answer, a picture
//   chat.picd {ref, ok, opened, error?} from it: how that went
// One device at a time: `solo`, and ids aren't looked at. Several: each phone's conversations under its own id; the one the
// Messages page shows (who) is answered. Writing them is done away from the loop.
#pragma once
#include "json.h"
#include "loop.h"
#include <filesystem>
#include <memory>
#include <optional>

namespace td {

class Chats {
public:
  struct Hooks {
    std::function<bool()> want;                              // settings.ui.chats
    std::function<std::string()> who;                        // the phone shown; "": none
    std::function<bool(const std::string &id)> phone;        // several devices: this one is a phone
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<void()> change;
    std::function<void(std::function<void()> job)> away;     // runs it on another thread
    std::function<void(const std::string &)> log;
  };
  Chats(Clock &c, bool solo, const std::filesystem::path &dir, Hooks h);
  ~Chats();
  Chats(const Chats &) = delete;
  Chats &operator=(const Chats &) = delete;

  // From the links. Several devices: welcome() for the ones connected already, too.
  void welcome(const std::string &id = {});
  void closed(const std::string &id = {});
  void message(const std::string &from, const Json &m); // chat.*

  void sync(); // the switch changed: the phones are told
  bool reply(const std::string &key, const Json &text, const Json &image = {}, bool remove = false);
  void clear();
  Json view(); // this phone's, newest first; null: it never sent any
  void stop(); // at quit: written now

private:
  struct Item {
    double at = 0;
    std::string from, text;
    bool me = false, local = false;
    std::string pic, ref; // "": none
    std::optional<std::string> error; // it failed once, with what the phone said
  };
  struct Conv {
    std::string key, app, appName, name, id;
    bool group = false, pic = false, reply = false;
    std::shared_ptr<const std::string> avatar; // up to 60 KB: not copied to be written
    double at = 0;
    std::vector<Item> items;
  };
  using Convs = std::vector<Conv>; // in the order they came
  using Phones = std::vector<std::pair<std::string, Convs>>;
  struct File;
  static Json json(const Item &i);
  static std::string text(const Phones &p);
  void load();
  void save();
  Convs *convs(const std::string &id);
  bool live() const;
  void conv(const Json &m, const std::string &from);
  void went(const Json &m, const std::string &from);
  bool picture(Conv *c, const std::string &text, const std::string &image);
  bool remove(const std::string &key);
  void typed(Conv &c, Item i);

  Clock &clock_;
  const bool solo_;
  const Hooks h_;
  const std::shared_ptr<File> file_;
  std::vector<std::pair<std::string, std::optional<bool>>> up_; // connected phones, and what each was told
  Phones phones_;
  bool heard_ = false; // one came since the start
  int timer_ = 0;
};

} // namespace td
