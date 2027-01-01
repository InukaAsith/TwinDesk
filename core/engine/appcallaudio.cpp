// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appcallaudio.h"

namespace td {

std::unique_ptr<AncsCalls::Audio> appCallAudio(const AppPart &p, PhoneHub::AudioHooks h, bool iphone, std::function<Json()> picks, std::string &no) {
#ifdef _WIN32
  const std::filesystem::path root = std::filesystem::weakly_canonical(p.app / ".."), bin = root / "windows-helper" / "bin", program = bin / "macshare-calls.exe", package = bin / "twindesk-calls.msix";
  CallAudioWindows::Hooks w;
  w.line = callProgram(p.loop, program.u8string());
  w.there = [program, package] { return std::filesystem::exists(program) && std::filesystem::exists(package); };
  w.package = CallAudioWindows::registers(p.loop, (p.app / "scripts").u8string(), package.u8string(), root.u8string());
  w.certificate = (bin / "twindesk-calls.cer").u8string(), w.guard = iphone, w.log = p.log;
  if (picks) w.picks = std::move(picks);
  return std::make_unique<CallAudioWindows>(p.loop, std::move(h), std::move(w), no);
#elif defined(__APPLE__)
  (void)iphone, (void)no, (void)picks;
  const std::filesystem::path program = p.app / ".." / "mac-helper" / ".build" / "release" / "macshare-calls";
  CallAudioMac::Hooks m;
  m.line = callProgram(p.loop, program.u8string()), m.there = [program] { return std::filesystem::exists(program); };
  return std::make_unique<CallAudioMac>(p.loop, std::move(h), std::move(m));
#else
  (void)iphone, (void)no;
  CallAudioLinux::Hooks l = CallAudioLinux::programs(p.loop);
  if (picks) l.picks = std::move(picks);
  return std::make_unique<CallAudioLinux>(p.loop, std::move(h), std::move(l));
#endif
}

} // namespace td
