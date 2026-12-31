// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What's in use in the window in front, for ReZume: a page, a document or the app itself. */activity.js, shared/browsertabs.js
// (a tab's address from the browser's own files) and shared/docfind.js (the file a title names). The files are read on Disk's
// threads. engine/test/front.js holds it against today's.
#pragma once
#include "child.h"
#include "deckhost.h"
#include "disk.h"
#include "json.h"
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace td::front {

enum System { Linux, Mac, Windows };
#ifdef _WIN32
constexpr System kHere = Windows;
#elif defined(__APPLE__)
constexpr System kHere = Mac;
#else
constexpr System kHere = Linux;
#endif
using Texts = std::vector<std::string>;

struct Tab {
  std::string url, title;
};
std::string family(const std::string &app); // firefox, chromium or ""
bool titleMatches(const std::string &window, const std::string &title);
bool titleShows(const std::string &title, const std::string &name);
std::pair<std::string, std::string> splitTitle(const std::string &title); // the page, the app
bool mozLz4(const std::string &file, std::string &out);

std::string clean(const std::string &title);
std::string fileUrlPath(const std::string &url, System s = kHere);
Texts titleNames(const std::string &title);
bool media(const std::string &name);
Texts parseVlcIni(const std::string &text, System s = kHere);
bool isVlc(const std::string &app);

// What reads the files; what it read last is kept. Any thread.
class Files {
public:
  explicit Files(System s = kHere);
  std::optional<Tab> tab(const std::string &app, const std::string &window);
  std::string named(const std::string &title, const Texts &files); // nameMatch
  std::string inFolders(const std::string &title, const Texts &dirs);
  Texts vlc();
  std::string player(const std::string &app, const std::string &title);
  std::string document(const std::string &title, const std::string &app); // Linux: docOf
  std::string icon(const std::string &app); // Linux: a picture's file
  static bool there(const std::string &p);
  static bool isFile(const std::string &p);

private:
  struct Used {
    std::string path;
    double at = 0;
  };
  struct Rows {
    double at = 0, walAt = 0, walSize = 0;
    std::vector<Tab> rows;
  };
  struct Names {
    double at = 0;
    Texts names;
  };
  std::optional<Tab> firefox(const Texts &roots, const std::string &window);
  std::optional<Tab> chromium(const Texts &roots, bool single, const std::string &window);
  bool rows(const std::string &file, double at, const Rows *&out);
  const Texts &namesIn(const std::string &dir);
  std::vector<Used> recent(), kde();
  std::string folders(const std::string &title, const Texts &dirs);
  std::string playing(const std::string &app, const std::string &title);

  const System system_;
  std::string home_, local_, roaming_, support_, config_, data_;
  std::mutex lock_;
  std::string session_, vlcFile_;
  double sessionAt_ = 0, vlcAt_ = 0, recentAt_ = 0, kdeAt_ = 0;
  Json windows_;
  Texts vlc_;
  std::vector<Used> recent_, kde_;
  std::map<std::string, Rows> histories_;
  std::map<std::string, Names> listing_;
};

// detect() as today: null, {why}, or {kind: web | doc | app, url | path, title, app, appName}.
class Front {
public:
  using Done = std::function<void(const Json &)>;
  struct Hooks {
    std::function<void(const char *cmd, Json args, int ms, std::function<void(const std::string &why, const Json &)>)> request; // the helper. Linux: only with X11
    std::function<bool()> docs; // the Mac: ReZume may offer documents
    std::string self;           // Windows: this program
    std::string tools = "/usr/bin/"; // the Mac's; the test has its own
  };
  Front(Loop &loop, Disk &disk, Hooks hooks, System s = kHere);
  ~Front();
  Front(const Front &) = delete;

  void detect(Done done);
  void appIcon(const std::string &app, std::function<void(const std::string &)> done); // a data: URL; "": none
  void stop();

private:
  struct Asked {
    std::function<void(const Json &)> fn;
    int timer = 0;
  };
  void linux_(Done done);
  void mac(Done done);
  void windows(Done done);
  void busAsk(std::function<void(const Json &)> done); // AT-SPI
  void busOver();
  void spotlight(Texts names, size_t k, std::function<void(const std::string &)> done);
  void find(const std::string &name, std::function<void(const std::string &)> done);
  // job on a thread, what it said here; none after we're gone
  template <class T> void read(std::function<T()> job, std::function<void(const T &)> then);

  Loop &loop_;
  Disk &disk_;
  Hooks on_;
  const System system_;
  std::shared_ptr<Files> files_;
  host::Tools tools_;
  std::unique_ptr<Child> bus_;
  bool dead_ = false;
  std::vector<std::shared_ptr<Asked>> waiting_;
  std::map<std::string, std::string> paths_; // the Mac: bundle id → its .app
  std::string namedKey_, namedFile_;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

} // namespace td::front
