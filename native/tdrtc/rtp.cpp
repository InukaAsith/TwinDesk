// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "rtp.h"
#include <algorithm>

namespace td::rtc {
namespace {

constexpr size_t kPackets = 4096, kFrame = 16 << 20; // more than this waiting, or in one picture, isn't real
constexpr int kTries = 8;
const Bytes kStart("\0\0\0\1", 4);

int type(Codec c, View nal) { return c == Codec::H264 ? nal[0] & 31 : nal[0] >> 1 & 63; }
bool keyNal(Codec c, int t) { return c == Codec::H264 ? t == 5 : t >= 16 && t <= 21; } // IDR; H.265's whole IRAP range

template <class F> void nals(View b, F f) {
  size_t at = b.find(View("\0\0\1", 3));
  while (at != View::npos) {
    const size_t from = at + 3, next = b.find(View("\0\0\1", 3), from);
    size_t end = next == View::npos ? b.size() : next;
    while (end > from && b[end - 1] == 0) end--; // the next one's longer start code, or padding
    if (end > from) f(b.substr(from, end - from));
    at = next;
  }
}

} // namespace

bool Rtp::parse(View b) {
  In in{b};
  const int a = in.u8(), p = in.u8();
  if (a >> 6 != 2) return false;
  marker = p >> 7, pt = p & 127;
  seq = in.u16(), time = in.u32(), ssrc = in.u32();
  in.take(size_t(a & 15) * 4);
  ext.clear();
  if (a & 0x10) {
    const int kind = in.u16();
    In e{in.take(size_t(in.u16()) * 4)};
    const bool one = kind == 0xbede, two = kind >> 4 == 0x100;
    while ((one || two) && e.ok && e.left()) {
      const int id = one ? 0 : e.u8(), x = one ? e.u8() : 0;
      if (one ? x == 0 : id == 0) continue; // padding
      if (one && x >> 4 == 15) break;
      const size_t n = one ? size_t(x & 15) + 1 : e.u8();
      const View v = e.take(n);
      if (e.ok) ext[one ? x >> 4 : id] = Bytes(v);
    }
  }
  size_t end = b.size();
  if (a & 0x20 && end) end -= std::min<size_t>(end, uint8_t(b[end - 1]));
  if (!in.ok || end < in.at) return false;
  body = b.substr(in.at, end - in.at);
  return true;
}

bool isKey(Codec c, View frame) {
  if (c == Codec::Opus) return true;
  bool key = false;
  nals(frame, [&](View n) { key = key || keyNal(c, type(c, n)); });
  return key;
}

std::vector<Bytes> packetize(Codec c, View frame, size_t max) {
  std::vector<Bytes> out;
  if (c == Codec::Opus) return out.emplace_back(frame), out;
  const size_t head = c == Codec::H264 ? 1 : 2;
  std::vector<View> few; // small ones that go together: the parameter sets, mostly
  size_t size = 0;
  const auto flush = [&] {
    if (few.size() == 1) out.emplace_back(few[0]);
    else if (!few.empty()) {
      Bytes b;
      if (c == Codec::H264) {
        int nri = 0;
        for (const View n : few) nri = std::max(nri, n[0] & 0x60);
        put8(b, unsigned(nri | 24));
      } else put8(b, 48 << 1), put8(b, 1);
      for (const View n : few) put16(b, unsigned(n.size())), b.append(n);
      out.push_back(std::move(b));
    }
    few.clear(), size = 0;
  };
  nals(frame, [&](View n) {
    if (n.size() < head + 1) return;
    if (n.size() + 2 + head <= max) {
      if (size + n.size() + 2 + head > max) flush();
      few.push_back(n), size += n.size() + 2;
      return;
    }
    flush();
    if (n.size() <= max) return void(out.emplace_back(n));
    const int t = type(c, n);
    const View data = n.substr(head);
    const size_t room = max - head - 1;
    for (size_t at = 0; at < data.size(); at += room) {
      const unsigned flag = (at == 0 ? 0x80 : 0) | (at + room >= data.size() ? 0x40 : 0);
      Bytes b;
      if (c == Codec::H264) put8(b, unsigned((n[0] & 0xe0) | 28));
      else put8(b, unsigned((uint8_t(n[0]) & 0x81) | 49 << 1)), b += n[1];
      put8(b, flag | unsigned(t));
      out.push_back(b.append(data.substr(at, room)));
    }
  });
  flush();
  return out;
}

// ---- frames again ----

int64_t Assembler::whole(uint16_t seq) {
  if (top_ < 0) return top_ = seq + 65536; // room for one that comes late
  return top_ + int16_t(uint16_t(seq - uint16_t(top_)));
}

void Assembler::add(const Rtp &p, int64_t now) {
  const bool first = top_ < 0;
  const int64_t n = whole(p.seq);
  if (first) next_ = n;
  if (n < next_ && !begun_ && next_ - n < 100) { // the very first ones changed places
    for (int64_t k = n + 1; k < next_; k++) if (!waiting_.count(k)) holes_[k] = {now, 0, 0};
    next_ = n;
  }
  if (n < next_ || n > top_ + int64_t(kPackets) || waiting_.size() >= kPackets) {
    if (n < next_ && n > next_ - 1000) return; // late, or twice
    waiting_.clear(), holes_.clear(), top_ = n, next_ = n; // it started again somewhere else
    if (codec_ != Codec::Opus && !needKey_) needKey_ = true, onLost ? onLost() : void();
  }
  for (int64_t k = top_ + 1; k < n; k++) holes_[k] = {now, 0, 0};
  top_ = std::max(top_, n);
  if (const auto h = holes_.find(n); h != holes_.end()) filled(h->second, now), holes_.erase(h);
  if (atOnce && codec_ == Codec::Opus) {
    begun_ = true;
    if (!p.body.empty() && onFrame) onFrame({Bytes(p.body), p.time, true});
    waiting_[n] = {p.time, p.marker, Bytes()}; // it has been
    return drain();
  }
  waiting_[n] = {p.time, p.marker, Bytes(p.body)};
  if (!holes_.empty() && codec_ != Codec::Opus) jump(n);
  drain();
}

// A whole picture that stands alone is here, behind something missing: nothing before it is worth waiting for.
void Assembler::jump(int64_t n) {
  const auto at = waiting_.find(n);
  auto to = at, from = at;
  while (!to->second.marker) {
    const auto x = std::next(to);
    if (x == waiting_.end() || x->first != to->first + 1 || x->second.time != at->second.time) return;
    to = x;
  }
  while (from != waiting_.begin()) {
    const auto x = std::prev(from);
    if (x->first != from->first - 1 || x->second.time != at->second.time) break;
    from = x;
  }
  if (from->first <= holes_.begin()->first || from->second.body.size() < 6) return;
  View b = from->second.body;
  if (type(codec_, b) == (codec_ == Codec::H264 ? 24 : 48)) b.remove_prefix(codec_ == Codec::H264 ? 3 : 4);
  const int t = type(codec_, b);
  if (codec_ == Codec::H264 ? t != 7 : t != 32 && t != 33) return; // it doesn't start here
  next_ = from->first;
  waiting_.erase(waiting_.begin(), from), holes_.erase(holes_.begin(), holes_.lower_bound(next_));
  needKey_ = true, config_ = false;
}

// It came after all. Too soon after asking to be the answer: it was only late, and next time we wait that long first.
void Assembler::filled(const Hole &h, int64_t now) {
  const double took = double(now - h.since);
  if (h.times == 0 || (h.times == 1 && now - h.asked < rtt_ * 3 / 4)) late_ = std::min(std::max(late_ * 0.995, took + 1), 30.0);
  else late_ *= 0.99;
}

void Assembler::drain() {
  for (;;) {
    const auto from = waiting_.begin();
    if (from == waiting_.end() || from->first != next_) return;
    if (from->second.body.empty()) { // padding: sent to measure the line
      waiting_.erase(from), next_++;
      continue;
    }
    if (codec_ == Codec::Opus) {
      Frame f{std::move(from->second.body), from->second.time, true};
      waiting_.erase(from), next_++, begun_ = true;
      if (onFrame) onFrame(std::move(f));
      continue;
    }
    // A picture: to its marker, or to where the next one starts.
    auto to = from;
    int64_t n = next_;
    bool end = false;
    for (; to != waiting_.end() && to->first == n; ++to, n++) {
      if (to->second.time != from->second.time) { end = true; break; }
      if (to->second.marker) { ++to, n++, end = true; break; }
    }
    if (!end) return;
    Frame f;
    f.time = from->second.time;
    bool good = true;
    for (auto x = from; x != to && good; ++x) good = open(x->second, f.data, f.key) && f.data.size() <= kFrame;
    waiting_.erase(from, to), next_ = n;
    f.key = f.key && config_; // no use without its settings
    config_ = false;
    if (!good || f.data.empty()) {
      if (!good && !needKey_) needKey_ = true, onLost ? onLost() : void();
      continue;
    }
    if (needKey_ && !f.key) { // nothing to build it on
      if (onLost) onLost();
      continue;
    }
    needKey_ = false, begun_ = true;
    if (onFrame) onFrame(std::move(f));
  }
}

bool Assembler::open(const Packet &p, Bytes &out, bool &key) {
  const size_t head = codec_ == Codec::H264 ? 1 : 2;
  const View b = p.body;
  if (b.size() <= head) return b.empty();
  const int t = type(codec_, b);
  const auto nal = [&](View n) {
    config_ = config_ || type(codec_, n) == (codec_ == Codec::H264 ? 7 : 33);
    key = key || keyNal(codec_, type(codec_, n));
    out.append(kStart).append(n);
  };
  if (t == (codec_ == Codec::H264 ? 24 : 48)) { // several
    In in{b.substr(head)};
    while (in.left()) {
      const View n = in.take(in.u16());
      if (!in.ok || n.size() < head) return false;
      nal(n);
    }
    return true;
  }
  if (t == (codec_ == Codec::H264 ? 28 : 49)) { // a piece
    if (b.size() < head + 2) return false;
    const uint8_t f = uint8_t(b[head]);
    if (f & 0x80) {
      Bytes h;
      if (codec_ == Codec::H264) put8(h, unsigned((b[0] & 0xe0) | (f & 31)));
      else put8(h, unsigned((uint8_t(b[0]) & 0x81) | (f & 63) << 1)), h += b[1];
      nal(h);
    }
    else if (out.empty()) return false;
    out.append(b.substr(head + 1));
    return true;
  }
  if (codec_ == Codec::H264 ? t == 0 || t > 23 : t > 47) return false;
  nal(b);
  return true;
}

std::vector<uint16_t> Assembler::missing(int64_t now, int rtt) {
  std::vector<uint16_t> l;
  rtt_ = rtt;
  for (auto &[n, h] : holes_) {
    if (!h.times && double(now - h.since) < late_) continue;
    if (h.times >= kTries || (h.times && now - h.asked < std::max(rtt + rtt / 4, 10)) || l.size() >= 256) continue;
    h.times++, h.asked = now;
    l.push_back(uint16_t(n));
  }
  return l;
}

void Assembler::tick(int64_t now, int rtt) {
  if (holes_.empty()) return;
  const int64_t patience = codec_ == Codec::Opus ? std::clamp(rtt * 2, 40, 120) : std::clamp(rtt * 4, 120, 600);
  int64_t gone = -1;
  for (const auto &[n, h] : holes_) if (now - h.since > patience) gone = n;
  if (codec_ != Codec::Opus && holes_.size() > 60) gone = holes_.rbegin()->first; // the line broke down: a new start is sooner
  if (gone >= 0) lost(gone);
}

// What's up to here won't come. Sound goes on with what's next; a picture needs a new start.
void Assembler::lost(int64_t upTo) {
  holes_.erase(holes_.begin(), holes_.upper_bound(upTo));
  if (codec_ == Codec::Opus) {
    while (next_ <= upTo) { // what did come before it is still played
      const auto x = waiting_.begin();
      if (x == waiting_.end() || x->first > upTo) { next_ = upTo + 1; break; }
      next_ = x->first;
      drain();
    }
    return drain();
  }
  waiting_.erase(waiting_.begin(), waiting_.upper_bound(upTo));
  next_ = upTo + 1;
  // The rest of that picture is no use either: on to the next one's first packet.
  const auto x = waiting_.find(next_);
  if (x != waiting_.end()) {
    const uint32_t t = x->second.time;
    for (auto y = x; y != waiting_.end() && y->first == next_ && y->second.time == t;) {
      const bool last = y->second.marker;
      y = waiting_.erase(y), next_++;
      if (last) break;
    }
  }
  needKey_ = true;
  if (onLost) onLost();
  drain();
}

// ---- RTCP ----

namespace {

void begin(Bytes &b, int count, int type) { put8(b, 0x80 | unsigned(count)), put8(b, unsigned(type)), put16(b, 0); }
void end(Bytes &b, size_t from) {
  while ((b.size() - from) % 4) b += '\0';
  set16(b, from + 2, unsigned((b.size() - from) / 4 - 1));
}
void block(Bytes &b, const Report &r) {
  put32(b, r.ssrc), put8(b, unsigned(r.lost)), put24(b, uint32_t(std::clamp<int64_t>(r.total, 0, 0x7fffff)));
  put32(b, r.top), put32(b, r.jitter), put32(b, r.lsr), put32(b, r.dlsr);
}

} // namespace

void RtcpOut::sender(uint32_t ssrc, uint64_t ntp, uint32_t time, uint32_t packets, uint32_t bytes, const std::vector<Report> &r) {
  const size_t from = b.size(), n = std::min<size_t>(r.size(), 31);
  begin(b, int(n), 200), put32(b, ssrc), put64(b, ntp), put32(b, time), put32(b, packets), put32(b, bytes);
  for (size_t k = 0; k < n; k++) block(b, r[k]);
  end(b, from);
}
void RtcpOut::receiver(uint32_t ssrc, const std::vector<Report> &r) {
  const size_t from = b.size(), n = std::min<size_t>(r.size(), 31);
  begin(b, int(n), 201), put32(b, ssrc);
  for (size_t k = 0; k < n; k++) block(b, r[k]);
  end(b, from);
}
void RtcpOut::name(uint32_t ssrc, const std::string &cname) {
  const size_t from = b.size();
  begin(b, 1, 202), put32(b, ssrc), put8(b, 1), put8(b, unsigned(cname.size())), b += cname, put8(b, 0);
  end(b, from);
}
void RtcpOut::nack(uint32_t me, uint32_t ssrc, const std::vector<uint16_t> &l) {
  const size_t from = b.size();
  begin(b, 1, 205), put32(b, me), put32(b, ssrc);
  for (size_t k = 0; k < l.size();) {
    const uint16_t first = l[k++];
    unsigned more = 0;
    for (; k < l.size() && uint16_t(l[k] - first - 1) < 16; k++) more |= 1u << uint16_t(l[k] - first - 1);
    put16(b, first), put16(b, more);
  }
  end(b, from);
}
void RtcpOut::pli(uint32_t me, uint32_t ssrc) {
  const size_t from = b.size();
  begin(b, 1, 206), put32(b, me), put32(b, ssrc), end(b, from);
}
void RtcpOut::bye(uint32_t ssrc) {
  const size_t from = b.size();
  begin(b, 1, 203), put32(b, ssrc), end(b, from);
}
void RtcpOut::feedback(uint32_t me, const Feedback &f) {
  int64_t start = -1;
  for (const int64_t t : f.at) if (t >= 0) { start = t; break; }
  if (start < 0) return;
  const int64_t reference = start / 256; // of 64 ms
  Bytes symbols, deltas;
  int64_t last = reference * 256;
  size_t n = 0;
  for (; n < f.at.size() && n < 0xffff; n++) {
    if (f.at[n] < 0) { symbols += '\0'; continue; }
    const int64_t d = f.at[n] - last;
    if (d < -32768 || d > 32767) break; // the rest goes in the next one
    last = f.at[n];
    if (d >= 0 && d < 256) symbols += '\1', put8(deltas, unsigned(d));
    else symbols += '\2', put16(deltas, unsigned(uint16_t(int16_t(d))));
  }
  const size_t from = b.size();
  begin(b, 15, 205), put32(b, me), put32(b, f.ssrc), put16(b, f.base), put16(b, unsigned(n)), put24(b, uint32_t(reference & 0xffffff)), put8(b, f.count);
  for (size_t k = 0; k < n;) {
    size_t run = 1;
    while (k + run < n && symbols[k + run] == symbols[k] && run < 0x1fff) run++;
    if (run >= 7 || k + run == n) put16(b, unsigned(symbols[k]) << 13 | unsigned(run)), k += run;
    else {
      unsigned v = 0xc000; // seven, two bits each
      for (int j = 0; j < 7; j++) v |= (k < n ? unsigned(symbols[k]) : 0u) << (12 - 2 * j), k++;
      put16(b, v);
    }
  }
  b += deltas;
  end(b, from);
}

void RtcpIn::read(View b) const {
  In in{b};
  while (in.left() >= 4) {
    const int a = in.u8(), type = in.u8(), count = a & 31;
    View v = in.take(size_t(in.u16()) * 4);
    if (!in.ok || a >> 6 != 2) return;
    if (a & 0x20 && !v.empty()) v = v.substr(0, v.size() - std::min<size_t>(v.size(), uint8_t(v.back())));
    In p{v};
    const uint32_t from = p.u32();
    if (type == 200 || type == 201) {
      if (type == 200) {
        const uint64_t ntp = p.u64();
        const uint32_t time = p.u32();
        p.u64();
        if (p.ok && sender) sender(from, ntp, time);
      }
      for (int k = 0; k < count; k++) {
        Report r;
        r.ssrc = p.u32(), r.lost = p.u8(), r.total = p.u24(), r.top = p.u32(), r.jitter = p.u32(), r.lsr = p.u32(), r.dlsr = p.u32();
        if (!p.ok) break;
        if (report) report(from, r);
      }
    } else if (type == 203) {
      if (p.ok && count && bye) bye(from);
    } else if (type == 205 && count == 1) {
      const uint32_t ssrc = p.u32();
      while (p.left() >= 4) {
        const uint16_t first = p.u16(), more = p.u16();
        if (!nack) continue;
        nack(ssrc, first);
        for (int k = 0; k < 16; k++) if (more >> k & 1) nack(ssrc, uint16_t(first + 1 + k));
      }
    } else if (type == 206 && count == 1) {
      const uint32_t ssrc = p.u32();
      if (p.ok && key) key(ssrc);
    } else if (type == 206 && count == 4) { // FIR says who in each entry
      p.u32();
      while (p.left() >= 8) {
        const uint32_t ssrc = p.u32();
        p.u32();
        if (key) key(ssrc);
      }
    } else if (type == 205 && count == 15) {
      Feedback f;
      f.ssrc = p.u32(), f.base = p.u16();
      const size_t n = p.u16();
      int64_t t = int64_t(p.u24()) * 256;
      f.count = p.u8();
      std::vector<uint8_t> s;
      while (p.ok && s.size() < n) {
        const unsigned c = p.u16();
        if (!(c >> 15)) s.insert(s.end(), std::min<size_t>(c & 0x1fff, n - s.size()), uint8_t(c >> 13 & 3));
        else if (c >> 14 & 1) for (int k = 12; k >= 0; k -= 2) s.push_back(uint8_t(c >> k & 3));
        else for (int k = 13; k >= 0; k--) s.push_back(uint8_t(c >> k & 1));
        if (!(c >> 15) && !(c & 0x1fff)) return; // says nothing, for ever
      }
      s.resize(std::min(s.size(), n));
      for (const uint8_t x : s) {
        if (x == 1) t += p.u8();
        else if (x == 2) t += int16_t(p.u16());
        f.at.push_back(x == 1 || x == 2 ? t : -1);
      }
      if (p.ok && feedback) feedback(f);
    }
  }
}

} // namespace td::rtc
