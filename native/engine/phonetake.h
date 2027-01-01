// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's own screen over TdStream (UDP) instead of one long HTTPS request, where one lost packet holds up all after it: `tdscreen
// take` receives it, and what the phone packed into each picture comes out as it was. The phone goes back to the request by itself
// when nothing of it gets through.
#pragma once
#include "child.h"
#include "phoneinput.h"

namespace td {

class PhoneTake final : public PhoneLine {
public:
  // bytes: scrcpy's packets, whole ones. Both on the loop; this may be deleted in either.
  PhoneTake(Loop &loop, const std::string &program, const std::string &ip, int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone);
  void tell(std::string_view b) override;

private:
  Child child_;
};

// Its sound by the sound lane (docs/protocol.md): tdsound plays it, on the default speaker.
class PhoneHear {
public:
  // on: it's heard there now, or not any more; on the loop, and this may be deleted in it.
  PhoneHear(Loop &loop, const std::string &program, const std::string &ip, int port, int ms, const std::string &key, std::function<void(bool)> on);

private:
  bool joined_ = false, heard_ = false;
  Child child_;
};

} // namespace td
