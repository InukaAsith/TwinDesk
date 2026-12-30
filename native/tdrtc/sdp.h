// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Session descriptions (RFC 8866, RFC 8829): what of one we use, read and written.
#pragma once
#include "rtp.h"

namespace td::rtc {

struct Format {
  int pt = 0;
  Codec codec = Codec::None;
  std::string fmtp;
  bool nack = false, pli = false, feedback = false;
};
struct Media {
  std::string mid;
  bool video = false, off = false; // off: port 0
  bool sends = true, receives = true; // the one who wrote it
  std::vector<Format> formats; // in order of preference; only what we know
  std::vector<std::string> pts; // every one of the line, for refusing it
  std::map<std::string, int> ext;
  uint32_t ssrc = 0;
};
struct Candidate {
  std::string ip, type;
  int port = 0;
  uint32_t priority = 0;
  bool parse(View s); // "candidate:…"; false: not one for us (TCP, a .local name)
};
struct Description {
  std::string ufrag, pwd, fingerprint, setup; // fingerprint: sha256, plain hex
  std::vector<Media> media;
  std::vector<Candidate> candidates;
  bool parse(View s);
  std::string text(uint64_t id, const std::string &cname) const;
};

extern const char *const kFeedbackExt, *const kDelayExt;

} // namespace td::rtc
