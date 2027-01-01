// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (rezume.h) in TwinDesk without Node.js: what's in front here, documents opened in place, the chooser, its notification and
// button (main.js's loadReZume, and mesh/main.js's with one device picked). Made the first time it's on; until then only the other
// side's question is answered.
#pragma once
#include "appmediapos.h"
#include "apppart.h"
#include "apprzpick.h"
#include "apprzsolo.h"
#include "front.h"
#include "rezume.h"
#include "rzlive.h"
#include "rzshelf.h"

namespace td {

class AppAndroid;

class AppReZume {
public:
  struct Hooks {
    bool several = false, x11 = false;
    std::string start; // what starts TwinDesk, for the taskbar's button; self: its program
    std::string self;
    std::function<std::string()> peer; // the other side's name
    std::function<Json(const std::string &id)> session; // several: {name, os}
    std::function<bool(const std::string &id)> select;  // several: Files' device
    std::function<AppAndroid *(const std::string &id)> phone; // null: it's none
    std::function<bool(const std::string &id, const std::string &path, const std::string &batch)> sendFile;
    std::function<void(const std::string &id, const std::string &batch, const std::string &dir)> expectFile; // dir "": where they go
    std::function<std::pair<std::string, std::string>()> tls;
    std::function<void(const std::string &why, std::function<void()> then, std::function<void()> failed)> wifi;
    std::function<bool()> canAdopt; // an app's windows, one device at a time
    std::function<bool(const std::string &)> adopt;
    std::function<void(const std::string &)> unadopt;
    std::function<void(bool)> accept;
    std::function<bool(const std::string &keys, std::function<void()>)> hold;
    std::function<void(const std::string &keys)> release;
    std::function<void(const char *kind, const Json &)> popup;
    std::function<std::string()> language;
    std::function<bool()> dark;
    std::function<void(const Json &)> offer; // for plugins
  };
  AppReZume(const AppPart &p, Hooks h);
  ~AppReZume();
  AppReZume(const AppReZume &) = delete;
  AppReZume &operator=(const AppReZume &) = delete;

  void load();  // if it's on
  void apply(); // its settings changed
  void act(const Json &m); // the page's rezumeDo
  void welcome(const std::string &id), closed(const std::string &id);
  bool message(const Json &m, const std::string &from);
  bool received(const Json &batch) { return rz_ && rz_->received(batch); }
  bool event(const Json &m) { return shelf_ && shelf_->event(m); }
  Json view();
  std::string partnerName() const; // several
  Json tray(); // null: nothing there

private:
  AppAndroid *phone() const { return h_.phone(h_.several ? solo_->link.id() : ""); }
  std::string partner(); // several: selected for its files; "": nobody
  void start();
  void clear() const; // the copies

  const AppPart p_;
  const Hooks h_;
  const std::filesystem::path cache_;
  std::unique_ptr<AppRzSolo> solo_; // several
  std::unique_ptr<Disk> disk_;
  std::unique_ptr<front::Front> front_;
  std::unique_ptr<host::Tools> tools_;
  std::unique_ptr<AppMediaPos> media_;
  std::unique_ptr<AppRzPick> pick_;
  std::unique_ptr<LiveShare> live_;
  std::unique_ptr<RzShelf> shelf_;
  std::unique_ptr<ReZume> rz_;
  ReZume::Adb adb_;
  Json area_; // where the chooser opens
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
