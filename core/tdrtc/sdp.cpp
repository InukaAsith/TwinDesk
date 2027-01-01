// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sdp.h"
#include <algorithm>
#include <cstdlib>

namespace td::rtc {

const char *const kFeedbackExt = "http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01";
const char *const kDelayExt = "http://www.webrtc.org/experiments/rtp-hdrext/playout-delay";

namespace {

constexpr size_t kText = 256 * 1024, kMedia = 16;

std::vector<std::string> split(View s, char c) {
  std::vector<std::string> l;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find(c, at), s.size());
    if (e > at) l.emplace_back(s.substr(at, e - at));
    at = e + 1;
  }
  return l;
}
int number(const std::string &s) { return s.empty() || s.size() > 9 || s.find_first_not_of("0123456789") != std::string::npos ? -1 : atoi(s.c_str()); }
std::string lower(std::string s) {
  for (char &c : s) c = char(tolower(uint8_t(c)));
  return s;
}
const char *name(Codec c) { return c == Codec::H264 ? "H264/90000" : c == Codec::H265 ? "H265/90000" : "opus/48000/2"; }

} // namespace

bool Candidate::parse(View s) {
  if (s.substr(0, 2) == "a=") s.remove_prefix(2);
  if (s.substr(0, 10) != "candidate:") return false;
  const auto l = split(s.substr(0, s.find_first_of("\r\n")), ' ');
  if (l.size() < 8 || lower(l[2]) != "udp" || l[1] != "1" || l[6] != "typ") return false;
  ip = l[4], port = number(l[5]), type = l[7];
  priority = uint32_t(strtoull(l[3].c_str(), nullptr, 10));
  return port > 0 && port < 65536 && ip.find_first_not_of("0123456789abcdefABCDEF.:") == std::string::npos;
}

bool Description::parse(View s) {
  if (s.size() > kText || s.substr(0, 2) != "v=") return false;
  std::vector<std::pair<int, std::string>> names; // rtpmap of the media being read
  *this = {};
  bool gsend = true, grecv = true;
  const auto done = [&] {
    if (media.empty()) return;
    auto &f = media.back().formats;
    f.erase(std::remove_if(f.begin(), f.end(), [](const Format &x) { return x.codec == Codec::None || (x.codec == Codec::H264 && x.fmtp.find("packetization-mode=1") == std::string::npos); }), f.end());
  };
  for (std::string l : split(s, '\n')) {
    if (!l.empty() && l.back() == '\r') l.pop_back();
    if (l.size() < 2 || l[1] != '=') return false;
    if (l[0] == 'm') {
      done();
      const auto w = split(View(l).substr(2), ' ');
      if (w.size() < 4 || media.size() >= kMedia) return false;
      Media m;
      m.video = w[0] == "video", m.off = w[1] == "0" || (w[0] != "video" && w[0] != "audio") || w[2].find("SAVPF") == std::string::npos;
      m.sends = gsend, m.receives = grecv;
      for (size_t k = 3; k < w.size(); k++) {
        m.pts.push_back(w[k]);
        const int pt = number(w[k]);
        if (pt >= 0 && pt < 128) m.formats.push_back({pt});
      }
      media.push_back(std::move(m));
      continue;
    }
    if (l[0] != 'a') continue;
    const size_t c = l.find(':');
    const std::string key = l.substr(2, c == std::string::npos ? c : c - 2), v = c == std::string::npos ? "" : l.substr(c + 1);
    Media *const m = media.empty() ? nullptr : &media.back();
    if (key == "ice-ufrag") ufrag = v;
    else if (key == "ice-pwd") pwd = v;
    else if (key == "setup") setup = v;
    else if (key == "fingerprint") {
      if (lower(v.substr(0, 8)) == "sha-256 ") {
        fingerprint = lower(v.substr(8));
        fingerprint.erase(std::remove(fingerprint.begin(), fingerprint.end(), ':'), fingerprint.end());
      }
    } else if (key == "sendrecv" || key == "sendonly" || key == "recvonly" || key == "inactive") {
      const bool sends = key[0] == 's', receives = key == "sendrecv" || key == "recvonly";
      if (m) m->sends = sends, m->receives = receives;
      else gsend = sends, grecv = receives;
    } else if (key == "candidate") {
      Candidate x;
      if (x.parse(l) && candidates.size() < 64) candidates.push_back(x);
    } else if (!m) continue;
    else if (key == "mid") m->mid = v;
    else if (key == "ssrc") {
      if (!m->ssrc) m->ssrc = uint32_t(strtoul(v.c_str(), nullptr, 10));
    } else if (key == "extmap") {
      const auto w = split(v, ' ');
      const int id = w.size() < 2 ? -1 : number(w[0].substr(0, w[0].find('/')));
      if (id > 0 && id < 15) m->ext[w[1]] = id;
    } else if (key == "rtpmap" || key == "fmtp" || key == "rtcp-fb") {
      const size_t sp = v.find(' ');
      if (sp == std::string::npos) continue;
      const std::string pt = v.substr(0, sp), what = v.substr(sp + 1);
      for (Format &f : m->formats) {
        if (pt != "*" && f.pt != number(pt)) continue;
        if (key == "fmtp") f.fmtp = what;
        else if (key == "rtpmap") f.codec = lower(what) == "h264/90000" ? Codec::H264 : lower(what) == "h265/90000" ? Codec::H265 : lower(what) == "opus/48000/2" ? Codec::Opus : Codec::None;
        else if (what == "nack") f.nack = true;
        else if (what == "nack pli") f.pli = true;
        else if (what == "transport-cc") f.feedback = true;
      }
    }
  }
  done();
  return !media.empty() && ufrag.size() >= 4 && pwd.size() >= 22 && fingerprint.size() == 64;
}

std::string Description::text(uint64_t id, const std::string &cname) const {
  const std::string n = "\r\n";
  std::string o = "v=0\r\no=- " + std::to_string(id) + " 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE", fp;
  for (const Media &m : media) if (!m.off) o += " " + m.mid;
  o += "\r\na=msid-semantic: WMS" + n;
  for (size_t k = 0; k < fingerprint.size(); k++) fp += (k && k % 2 == 0 ? ":" : ""), fp += char(toupper(fingerprint[k]));
  for (const Media &m : media) {
    o += std::string(m.video ? "m=video " : "m=audio ") + (m.off ? "0" : "9") + " UDP/TLS/RTP/SAVPF";
    if (m.off) for (const auto &p : m.pts) o += " " + p;
    else for (const Format &f : m.formats) o += " " + std::to_string(f.pt);
    o += "\r\nc=IN IP4 0.0.0.0\r\na=mid:" + m.mid + n;
    if (m.off) {
      o += "a=inactive" + n;
      continue;
    }
    o += "a=rtcp:9 IN IP4 0.0.0.0\r\na=ice-ufrag:" + ufrag + "\r\na=ice-pwd:" + pwd + "\r\na=ice-options:trickle\r\na=fingerprint:sha-256 " + fp + "\r\na=setup:" + setup + n;
    for (const auto &e : m.ext) o += "a=extmap:" + std::to_string(e.second) + " " + e.first + n;
    o += std::string(m.sends && m.receives ? "a=sendrecv" : m.sends ? "a=sendonly" : m.receives ? "a=recvonly" : "a=inactive") + n;
    if (m.sends) o += "a=msid:" + cname + " " + cname + m.mid + n;
    o += "a=rtcp-mux\r\na=rtcp-rsize" + n;
    for (const Format &f : m.formats) {
      const std::string pt = std::to_string(f.pt);
      o += "a=rtpmap:" + pt + " " + name(f.codec) + n;
      if (f.feedback) o += "a=rtcp-fb:" + pt + " transport-cc" + n;
      if (f.nack) o += "a=rtcp-fb:" + pt + " nack" + n;
      if (f.pli) o += "a=rtcp-fb:" + pt + " nack pli\r\na=rtcp-fb:" + pt + " ccm fir" + n;
      if (!f.fmtp.empty()) o += "a=fmtp:" + pt + " " + f.fmtp + n;
    }
    if (m.sends) o += "a=ssrc:" + std::to_string(m.ssrc) + " cname:" + cname + "\r\na=ssrc:" + std::to_string(m.ssrc) + " msid:" + cname + " " + cname + m.mid + n;
  }
  return o;
}

} // namespace td::rtc
