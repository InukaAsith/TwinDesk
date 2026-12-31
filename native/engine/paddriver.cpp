// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "paddriver.h"
#include "child.h"
#include "jstext.h"
#include "places.h"
#include "program.h"
#ifndef _WIN32
#include <unistd.h>
#endif

namespace td::pads {
namespace {

// ViGEmBus 1.22.0 (https://github.com/nefarius/ViGEmBus, BSD-3-Clause), signed by Nefarius Software Solutions e.U.
const char *const kBus = "https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe";
const char *const kBusHash = "89220A7865076B342892F98865F3499FB7C4CFD673159E89D352C360FD014C6A";

const char *const kInstall = "\nset -e\n"
  "printf 'KERNEL==\"uinput\", SUBSYSTEM==\"misc\", MODE=\"0660\", GROUP=\"input\", TAG+=\"uaccess\", OPTIONS+=\"static_node=uinput\"\\n' > /etc/udev/rules.d/60-twindesk-uinput.rules\n"
  "printf 'uinput\\n' > /etc/modules-load.d/twindesk-uinput.conf\n"
  "modprobe uinput || true\nudevadm control --reload-rules\nudevadm trigger --action=change --sysname-match=uinput || true\nudevadm settle --timeout=5 || true\n";

struct Fed final : Driver::Feed { // deleted: its stdin ends, and two seconds later so does it (Child)
  std::unique_ptr<Child> c;
  void write(const std::string &state) override { c->write(state); }
};

std::function<std::unique_ptr<Driver::Feed>(const std::string &, bool, std::function<void(bool)>)> feeds(Loop &loop, std::vector<std::string> command) {
  return [&loop, command](const std::string &kind, bool motion, std::function<void(bool)> gone) {
    auto c = command;
    if (kind == "ds4") c.push_back("ds4"), motion ? c.push_back("motion") : void();
    auto f = std::make_unique<Fed>();
    f->c = std::make_unique<Child>(loop, c, [](const Json &) {}, [gone = std::move(gone)] { gone(true); });
    return std::unique_ptr<Driver::Feed>(std::move(f));
  };
}

bool writable(const std::string &p) {
#ifdef _WIN32
  return (void)p, false;
#else
  return access(p.c_str(), W_OK) == 0;
#endif
}
void wait(Loop &loop, const std::string &device, int tries, std::function<void(const std::string &)> done) {
  if (writable(device)) return done("");
  if (!tries) return done(device + " is there but not this user’s yet: log out and in again");
  loop.after(100, [&loop, device, tries, done] { wait(loop, device, tries - 1, done); });
}

} // namespace

std::shared_ptr<Driver> uinput(Loop &loop, const std::string &writer, Firewall::Run run, const std::string &device) {
  auto d = std::make_shared<Driver>();
  d->name = "TwinDesk Gamepad", d->kinds = {"xbox", "ds4"}, d->motion = true;
  d->check = [&loop, writer, device](auto done) {
    loop.post([writer, device, done] { done("", places::taken(writer) ? Json{{"supported", true}, {"installed", writable(device)}} : Json{{"supported", false}, {"message", "Not in this build of TwinDesk"}}); });
  };
  d->install = [&loop, device, run = std::move(run)](auto done) {
    run({"pkexec", "sh", "-c", kInstall}, 120000, [&loop, device, done](const Firewall::Ran &r) {
      if (r.code == 0) return wait(loop, device, 30, done);
      const std::string last = r.err.substr(r.err.rfind('\n') + 1);
      done(r.code == 126 ? "The password prompt was closed" : last.empty() ? "pkexec failed" : last);
    });
  };
  d->feed = feeds(loop, {writer});
  return d;
}

std::shared_ptr<Driver> vigem(Loop &loop, Windows w) {
  auto d = std::make_shared<Driver>();
  d->name = "Xbox 360 controller", d->kinds = {"xbox", "ds4"}, d->motion = true;
  using Is = std::function<void(bool)>;
  const auto status = [&loop, program = w.program](Is done) {
    Program::Options o;
    o.ms = 10000;
    const auto p = std::make_shared<std::unique_ptr<Program>>();
    *p = std::make_unique<Program>(loop, std::vector<std::string>{program, "status"}, o, [&loop, p, done](const Program::Result &r) {
      loop.post([p] { p->reset(); });
      Json m;
      done(Json::parse(js::cut(r.out, 4000), m) && m["bus"].yes());
    });
  };
  d->check = [&loop, program = w.program, status](auto done) {
    if (!places::taken(program)) return void(loop.post([done] { done("", Json{{"supported", false}, {"message", "Not in this build of TwinDesk"}}); }));
    status([done](bool on) { done("", Json{{"supported", true}, {"installed", on}}); });
  };
  // One UAC prompt: ViGEmBus's installer, quietly.
  d->install = [&loop, w, status](auto done) {
    const std::string log = w.data + "\\vigem-result.txt", file = w.data + "\\vigem-setup.exe";
    places::remove(log);
    const auto failed = [file, done](const std::string &why) {
      places::remove(file);
      done(js::lower(why).find("cancel") != std::string::npos ? "The administrator prompt was declined" : why);
    };
    const std::string no = ps::refuse(w.portable ? w.portable() : ps::Portable{}, "vigem-install"); // before downloading
    if (!no.empty()) return void(loop.post([failed, no] { failed(no); }));
    ps::fetch(loop, kBus, kBusHash, file, [w, status, log, file, failed, done](const std::string &why) {
      if (!why.empty()) return failed(why);
      w.ps(ps::elevated(w.scripts, "vigem-install", {{"File", file}, {"Sha256", kBusHash}, {"Log", log}}), 300000, [status, log, file, failed, done](const std::string &why, const std::string &) {
        if (!why.empty()) return failed(why);
        places::remove(file);
        const std::string r = ps::result(log, "error: the setup didn’t finish");
        places::remove(log);
        if (r != "ok") return done(r.compare(0, 7, "error: ") ? r : r.substr(7));
        status([done](bool on) { done(on ? "" : "ViGEmBus was installed but doesn’t answer yet: restart Windows"); });
      });
    });
  };
  d->feed = feeds(loop, {w.program, "feed"});
  return d;
}

} // namespace td::pads
