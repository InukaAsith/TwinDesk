// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugstore.h"
#include "crypto.h"
#include "places.h"
#include <array>
#include <openssl/evp.h>
#include <set>
#ifndef _WIN32
#include <sys/stat.h>
#endif

namespace td::plug {

const char *const kStore = "https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/";
const char *const kReleases = "https://api.github.com/repos/InukaAsith/twindesk-plugins/releases";
const char *const kKey = "KfZaWujx4+kQqRJvdWPVo6jbJOq1UCfZtaI1QNyfMGk=";

namespace {

constexpr size_t kMaxUnpacked = 300 * 1024 * 1024, kMaxFiles = 2000;

bool ed25519(const std::string &text, const std::string &sig, const std::string &key) {
  if (key.size() != 32 || sig.size() != 64) return false;
  EVP_PKEY *k = EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, reinterpret_cast<const unsigned char *>(key.data()), key.size());
  EVP_MD_CTX *c = EVP_MD_CTX_new();
  const bool ok = k && c && EVP_DigestVerifyInit(c, nullptr, nullptr, nullptr, k) == 1 &&
      EVP_DigestVerify(c, reinterpret_cast<const unsigned char *>(sig.data()), sig.size(), reinterpret_cast<const unsigned char *>(text.data()), text.size()) == 1;
  EVP_MD_CTX_free(c), EVP_PKEY_free(k);
  return ok;
}
bool https(const Json &u) {
  std::string s = u.s().substr(0, 9);
  for (char &c : s) c = char(tolower(uint8_t(c)));
  return u.kind() == Json::String && s.size() == 9 && !s.compare(0, 8, "https://") && !strchr("/?#:@\\ ", s[8]);
}
std::string text(const Json &v, size_t max) { return js::truthy(v) ? js::cut(js::str(v), max) : ""; } // String(v || '').slice(0, max)
bool hash(const Json &v) { return v.kind() == Json::String && isHex(v.s(), 64); }
bool isDate(const std::string &s) {
  for (size_t k = 0; k < s.size(); k++) if (k == 4 || k == 7 ? s[k] != '-' : !isdigit(uint8_t(s[k]))) return false;
  return s.size() == 10;
}
bool isIcon(const Json &v) { // shown as an image: no script in it runs
  static const std::string head = "data:image/svg+xml;base64,";
  const std::string &s = v.s();
  size_t end = s.size();
  while (end && s[end - 1] == '=') end--;
  return v.kind() == Json::String && s.size() <= 24000 && !s.compare(0, head.size(), head) && end > head.size() && std::all_of(s.begin() + long(head.size()), s.begin() + long(end), [](char c) { return isalnum(uint8_t(c)) || c == '+' || c == '/'; });
}
bool isPicture(const Json &v) { // media/<id>/<name>.png
  const std::string &s = v.s();
  const size_t e = s.find('/', 6);
  if (v.kind() != Json::String || s.compare(0, 6, "media/") != 0 || e == std::string::npos || !isId(s.substr(6, e - 6)) || s.size() < e + 6 || s.compare(s.size() - 4, 4, ".png") != 0) return false;
  return std::all_of(s.begin() + long(e) + 1, s.end() - 4, [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '-'; });
}

uint32_t crc32(std::string_view b) {
  static const auto table = [] {
    std::array<uint32_t, 256> t{};
    for (uint32_t n = 0; n < 256; n++) {
      uint32_t c = n;
      for (int k = 0; k < 8; k++) c = c & 1 ? 0xedb88320u ^ c >> 1 : c >> 1;
      t[n] = c;
    }
    return t;
  }();
  uint32_t c = ~0u;
  for (const char x : b) c = table[(c ^ uint8_t(x)) & 255] ^ c >> 8;
  return ~c;
}

struct Bits { // deflate's, from the lowest up. Past the end: zeros, and `over`
  std::string_view in;
  size_t at = 0;
  uint32_t held = 0;
  int have = 0;
  bool over = false;
  uint32_t take(int n) {
    while (have < n) {
      if (at >= in.size()) return over = true, 0;
      held |= uint32_t(uint8_t(in[at++])) << have, have += 8;
    }
    const uint32_t v = held & ((1u << n) - 1);
    held >>= n, have -= n;
    return v;
  }
};
struct Codes { // Huffman's: how many of each length, and the symbols in order
  std::array<uint16_t, 16> count{};
  std::array<uint16_t, 288> symbol{};
  bool make(const uint8_t *lengths, size_t n, bool few = true) { // false: more codes than there can be, or too few. few: one short one alone will do
    count.fill(0);
    for (size_t k = 0; k < n; k++) count[lengths[k]]++;
    std::array<uint16_t, 16> at{};
    int left = 1;
    for (size_t k = 1; k < 16; k++) if ((left = left * 2 - count[k]) < 0) return false;
    for (size_t k = 1; k < 15; k++) at[k + 1] = uint16_t(at[k] + count[k]);
    for (size_t k = 0; k < n; k++) if (lengths[k]) symbol[at[lengths[k]]++] = uint16_t(k);
    return left == 0 || size_t(count[0]) == n || (few && size_t(count[0] + count[1]) == n);
  }
  int next(Bits &b) const { // -1: none
    int code = 0, first = 0, index = 0;
    for (size_t k = 1; k < 16; k++) {
      code |= int(b.take(1));
      if (b.over) return -1;
      const int n = count[k];
      if (code - n < first) return symbol[size_t(index + code - first)];
      index += n, first = (first + n) << 1, code <<= 1;
    }
    return -1;
  }
};

} // namespace

bool inflate(std::string_view in, size_t most, std::string &out) {
  static const uint16_t base[] = {3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
  static const uint8_t more[] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
  static const uint16_t dists[] = {1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
  static const uint8_t order[] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
  Bits b{in};
  out.clear();
  for (bool last = false; !last;) {
    last = b.take(1);
    const uint32_t type = b.take(2);
    if (b.over || type == 3) return false;
    if (type == 0) {
      b.held = 0, b.have = 0;
      const uint32_t n = b.take(16), not_ = b.take(16);
      if (b.over || (n ^ 0xffff) != not_ || in.size() - b.at < n || out.size() + n > most) return false;
      out.append(in.substr(b.at, n)), b.at += n;
      continue;
    }
    Codes lit, dist;
    std::array<uint8_t, 320> len{};
    if (type == 1) {
      for (size_t k = 0; k < 288; k++) len[k] = k < 144 ? 8 : k < 256 ? 9 : k < 280 ? 7 : 8;
      lit.make(len.data(), 288);
      len.fill(5), dist.make(len.data(), 30);
    } else {
      const size_t nl = b.take(5) + 257, nd = b.take(5) + 1, nc = b.take(4) + 4;
      for (size_t k = 0; k < nc; k++) len[order[k]] = uint8_t(b.take(3));
      Codes c;
      if (b.over || nl > 286 || nd > 30 || !c.make(len.data(), 19, false)) return false;
      std::array<uint8_t, 320> l{};
      for (size_t k = 0; k < nl + nd;) {
        const int s = c.next(b);
        if (s < 0) return false;
        if (s < 16) {
          l[k++] = uint8_t(s);
          continue;
        }
        if (s == 16 && !k) return false;
        const uint8_t v = s == 16 ? l[k - 1] : 0;
        size_t n = s == 16 ? 3 + b.take(2) : s == 17 ? 3 + b.take(3) : 11 + b.take(7);
        if (b.over || k + n > nl + nd) return false;
        while (n--) l[k++] = v;
      }
      if (!l[256] || !lit.make(l.data(), nl) || !dist.make(l.data() + nl, nd)) return false;
    }
    for (;;) {
      const int s = lit.next(b);
      if (s < 0 || s > 285) return false;
      if (s == 256) break;
      if (s < 256) {
        if (out.size() >= most) return false;
        out += char(s);
        continue;
      }
      const size_t n = base[s - 257] + b.take(more[s - 257]);
      const int d = dist.next(b);
      if (d < 0 || d > 29) return false;
      const size_t back = dists[d] + b.take(d < 4 ? 0 : d / 2 - 1);
      if (b.over || back > out.size() || out.size() + n > most) return false;
      for (size_t k = 0; k < n; k++) out += out[out.size() - back];
    }
  }
  return true;
}

Index parseIndex(const std::string &t, const std::string &sig, const std::string &key, double minSerial) {
  if (!ed25519(t, js::unbase64(trim(sig)), js::unbase64(key))) return {Json(), "The plugin list isn’t signed by TwinDesk"};
  Json v;
  if (!Json::parse(t, v) || !v["format"].is(1) || !whole(v["serial"]) || v["plugins"].kind() != Json::Array) return {Json(), "The plugin list is damaged"};
  if (v["serial"].num() < minSerial) return {Json(), "The plugin list is older than the last one"};
  return {std::move(v), ""};
}

Json pick(const Json &index, const std::string &system, const std::string &arch, const std::string &version) {
  Json out(Json::List{});
  for (const Json &p : index["plugins"].list()) {
    if (p["id"].kind() != Json::String || !isId(p["id"].s()) || p["versions"].kind() != Json::Array) continue;
    Json best;
    bool any = false, lacks = false, late = false; // late: this TwinDesk is newer than a version of it takes
    std::string min; // the lowest TwinDesk one of its versions takes, when this one is too old for all
    for (const Json &v : p["versions"].list()) {
      if (v["version"].kind() != Json::String || !isVersion(v["version"].s())) continue;
      const Json *f = nullptr;
      for (const Json &x : v["files"].list()) if ((x["os"].is("any") || x["os"].is(system)) && (x["arch"].is("any") || x["arch"].is(arch))) {
        f = &x;
        break;
      }
      if (!f || !https((*f)["url"]) || !hash((*f)["sha256"])) continue;
      any = true;
      if (const Json &takes = v["twindesk"]; js::truthy(takes) && (takes.kind() != Json::String || !satisfies(version, takes.s()))) {
        const std::string first = from(js::str(takes));
        if (!first.empty() && satisfies(version, ">=" + first)) late = true;
        else if (!first.empty() && (min.empty() || !satisfies(first, ">=" + min))) min = first;
        continue;
      }
      // It can't do without something this TwinDesk doesn't have.
      const auto &must = v["must"].list();
      if ((v.has("api") && !v["api"].is(kApi)) || std::any_of(must.begin(), must.end(), [](const Json &c) { return !cap(js::str(c)); })) {
        lacks = true;
        continue;
      }
      if (best && compare(v["version"].s(), best["version"].s()) <= 0) continue;
      Json needs(Json::List{}), systems(Json::List{});
      for (const Json &c : v["needs"].list()) if (cap(js::str(c))) needs.push(c);
      for (const Json &x : v["files"].list()) {
        const Json &s = x["os"];
        if ((s.is("any") || s.is("mac") || s.is("win") || s.is("linux")) && std::none_of(systems.list().begin(), systems.list().end(), [&](const Json &y) { return y.is(s.s()); })) systems.push(s);
      }
      const double size = number((*f)["size"]);
      best = Json{{"version", v["version"]}, {"notes", text(v["notes"], 2000)}, {"needs", needs}, {"url", (*f)["url"]}, {"sha256", (*f)["sha256"]}, {"size", std::isnan(size) ? 0 : size},
          {"date", v["date"].kind() == Json::String && isDate(v["date"].s()) ? v["date"].s() : ""}, {"systems", systems}};
    }
    Json pictures(Json::List{});
    for (const Json &x : p["pictures"].list()) if (pictures.list().size() < 10 && isPicture(x["file"]) && hash(x["sha256"])) pictures.push(Json{{"file", x["file"]}, {"sha256", x["sha256"]}, {"text", text(x["text"], 200)}});
    Json o{{"id", p["id"]}, {"name", js::truthy(p["name"]) ? text(p["name"], 60) : p["id"].s()}, {"description", text(p["description"], 300)}, {"author", text(p["author"], 100)}, {"license", text(p["license"], 40)},
        {"homepage", https(p["homepage"]) ? p["homepage"] : Json("")}, {"featured", p["featured"].yes()}, {"theme", p["theme"].yes()}, {"icon", isIcon(p["icon"]) ? p["icon"] : Json("")}, {"about", text(p["about"], 20000)}, {"pictures", pictures}};
    if (whole(p["downloads"]) && p["downloads"].num() >= 0) o.set("downloads", p["downloads"]); // a list without them: none shown
    if (best) for (const auto &[k, v] : best.map()) o.set(k, v);
    else o.set("version", ""), o.set("why", !any ? "system" : late && min.empty() && !lacks ? "old" : "newer"), o.set("min", min);
    out.push(std::move(o));
  }
  return out;
}

bool count(const Json &releases, Json &counts) {
  for (const Json &r : releases.list()) {
    // <id>-<version>…: the id is as long as it can be
    const std::string &t = r["tag_name"].s();
    std::string id;
    for (size_t k = 2; k < std::min<size_t>(41, t.size()); k++) {
      if (t[k] != '-' || !isId(t.substr(0, k))) continue;
      size_t e = k + 1, dots = 0, digits = 0;
      for (; e < t.size() && (isdigit(uint8_t(t[e])) || (t[e] == '.' && digits && dots < 2)); e++) t[e] == '.' ? (dots++, digits = 0) : digits++;
      if (dots == 2 && digits) id = t.substr(0, k);
    }
    if (id.empty()) continue;
    for (const Json &a : r["assets"].list()) if (whole(a["download_count"]) && a["download_count"].num() > 0) counts.set(id, counts[id].num() + a["download_count"].num());
  }
  return releases.list().size() >= 100;
}

bool isDownload(const std::string &bytes, const Json &entry) { return hash(entry["sha256"]) && sha256Hex(bytes) == entry["sha256"].s(); }
std::string picture(const std::string &bytes, const Json &p) { return isDownload(bytes, p) ? "data:image/png;base64," + js::base64(bytes) : ""; }

std::string unzip(const std::string &z, const std::string &dir) {
  static const std::string bad = "The plugin’s file is damaged";
  const auto u16 = [&](size_t at) { return at + 2 <= z.size() ? size_t(uint8_t(z[at]) | uint8_t(z[at + 1]) << 8) : 0; };
  const auto u32 = [&](size_t at) { return u16(at) | u16(at + 2) << 16; };
  if (z.size() < 22) return bad;
  size_t end = z.size() - 22;
  for (const size_t stop = end > 65535 ? end - 65535 : 0; u32(end) != 0x06054b50; end--) if (end == stop) return bad;
  const size_t count = u16(end + 10);
  size_t at = u32(end + 16), total = 0;
  if (count > kMaxFiles) return bad;
  std::set<std::string> seen;
  for (size_t n = 0; n < count; n++) {
    if (at + 46 > z.size() || u32(at) != 0x02014b50) return bad;
    const size_t method = u16(at + 10), crc = u32(at + 16), packed = u32(at + 20), size = u32(at + 24), len = u16(at + 28), local = u32(at + 42), mode = u16(at + 40);
    if (at + 46 + len > z.size()) return bad;
    const std::string name = z.substr(at + 46, len);
    at += 46 + len + u16(at + 30) + u16(at + 32);
    if ((mode & 0170000) == 0120000) return bad; // a link
    if (!name.empty() && name.back() == '/') continue;
    // Names every system writes the same way: no drive, no "..", no Windows device, no trailing dot or space.
    if (name.empty() || name.size() > 200) return bad;
    std::string folder, file, all;
    for (size_t k = 0; k <= name.size();) {
      const size_t to = std::min(name.find('/', k), name.size());
      const std::string part = name.substr(k, to - k);
      k = to + 1;
      const auto letter = [](char c) { return isalnum(uint8_t(c)) || strchr("_@+-", c); };
      if (part.empty() || !part[0] || !letter(part[0]) || part.back() == '.' || part.back() == ' ' || !std::all_of(part.begin(), part.end(), [&](char c) { return c && (letter(c) || c == '.' || c == ' '); }) || places::safeName(part, true) != part) return bad;
      if (!file.empty()) folder = places::join(folder.empty() ? dir : folder, file);
      file = part;
    }
    for (const char c : name) all += char(tolower(uint8_t(c)));
    if (!seen.insert(all).second) return bad;
    total += size;
    if (total > kMaxUnpacked || local + 30 > z.size() || u32(local) != 0x04034b50) return bad;
    const size_t start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start > z.size() || z.size() - start < packed) return bad;
    const std::string_view raw = std::string_view(z).substr(start, packed);
    std::string data;
    if (method == 0) data = raw;
    else if (method != 8 || !inflate(raw, std::max<size_t>(1, size), data)) return bad;
    if (data.size() != size || crc32(data) != crc) return bad;
    if (!folder.empty()) if (std::string e = places::folder(folder); !e.empty()) return e;
    const std::string to = places::join(folder.empty() ? dir : folder, file);
    if (std::string e = places::create(to, data); !e.empty()) return e;
#ifndef _WIN32
    if (!name.compare(0, 4, "bin/")) chmod(to.c_str(), 0755);
#endif
  }
  return "";
}

} // namespace td::plug
