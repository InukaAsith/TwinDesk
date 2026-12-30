// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "safe.h"
#include "js.h"
#include "store.h"
#include <openssl/evp.h>
#include <openssl/rand.h>
#ifdef __APPLE__
#include <Security/Security.h>
#endif
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <dpapi.h>
#endif

namespace td {

namespace {

const Json kNone{std::initializer_list<std::pair<std::string, Json>>{}};
constexpr size_t kNonce = 12, kTag = 16;
const unsigned char *raw(const std::string &s) { return reinterpret_cast<const unsigned char *>(s.data()); }
unsigned char *raw(std::string &s) { return reinterpret_cast<unsigned char *>(s.data()); }

std::string keyOf(const std::string &pass, int rounds) {
  std::string k(16, 0);
  if (PKCS5_PBKDF2_HMAC_SHA1(pass.data(), int(pass.size()), reinterpret_cast<const unsigned char *>("saltysalt"), 9, rounds, 16, raw(k)) != 1) k.clear();
  return k;
}
struct Cipher {
  EVP_CIPHER_CTX *c = EVP_CIPHER_CTX_new();
  ~Cipher() { EVP_CIPHER_CTX_free(c); }
};
// Its text, or none. gcm: the nonce before it, the tag after it.
Safe::Bytes crypt(bool seal, bool gcm, const std::string &key, const std::string &in) {
  Cipher x;
  const std::string iv = gcm ? in.substr(0, kNonce) : std::string(16, ' ');
  if (!x.c || key.size() != (gcm ? 32 : 16) || in.size() > 64 * 1024 * 1024 || (gcm && in.size() < kNonce + (seal ? 0 : kTag))) return std::nullopt;
  const std::string body = !gcm ? in : seal ? in.substr(kNonce) : in.substr(kNonce, in.size() - kNonce - kTag);
  std::string out(body.size() + 32, 0);
  int n = 0, m = 0;
  if (EVP_CipherInit_ex(x.c, gcm ? EVP_aes_256_gcm() : EVP_aes_128_cbc(), nullptr, raw(key), raw(iv), seal) != 1) return std::nullopt;
  if (EVP_CipherUpdate(x.c, raw(out), &n, raw(body), int(body.size())) != 1) return std::nullopt;
  if (gcm && !seal) {
    std::string tag = in.substr(in.size() - kTag);
    if (EVP_CIPHER_CTX_ctrl(x.c, EVP_CTRL_GCM_SET_TAG, int(kTag), tag.data()) != 1) return std::nullopt;
  }
  if (EVP_CipherFinal_ex(x.c, raw(out) + n, &m) != 1) return std::nullopt;
  out.resize(size_t(n + m));
  if (gcm && seal) {
    std::string tag(kTag, 0);
    if (EVP_CIPHER_CTX_ctrl(x.c, EVP_CTRL_GCM_GET_TAG, int(kTag), tag.data()) != 1) return std::nullopt;
    out = iv + out + tag;
  }
  return out;
}

} // namespace

// Ours first. Asked once: again only when there's none and one is to be made.
const std::vector<std::string> &Safe::keys(bool make) {
  if (asked_ && (!make || !keys_.empty())) return keys_;
  asked_ = true, keys_.clear();
  if (s_.kind != Kind::Windows) {
    if (s_.passwords) for (const auto &p : s_.passwords(make)) keys_.push_back(keyOf(p, s_.kind == Kind::Mac ? 1003 : 1));
    return keys_;
  }
  const Store store(s_.state.parent_path());
  const std::string name = s_.state.filename().string();
  Json state = store.read(name, kNone);
  const std::string kept = js::unbase64(state["os_crypt"]["encrypted_key"].s());
  if (kept.rfind("DPAPI", 0) == 0) {
    // One that doesn't open stays: Windows may have its reasons today, and what it seals would be lost for good.
    if (const Bytes k = s_.unprotect(kept.substr(5)); k && k->size() == 32) keys_.push_back(*k);
    return keys_;
  }
  if (!make || state.kind() != Json::Object || !kept.empty()) return keys_;
  std::string k(32, 0);
  if (RAND_bytes(raw(k), 32) != 1) return keys_;
  const Bytes p = s_.protect(k);
  if (!p) return keys_;
  Json os = state["os_crypt"].kind() == Json::Object ? state["os_crypt"] : kNone;
  os.set("encrypted_key", js::base64("DPAPI" + *p));
  state.set("os_crypt", os);
  if (store.write(name, state)) keys_.push_back(k);
  return keys_;
}

Safe::Bytes Safe::seal(const std::string &text) {
  const auto &l = keys(true);
  if (l.empty()) return std::nullopt;
  const bool gcm = s_.kind == Kind::Windows;
  std::string in = text;
  if (gcm) {
    std::string nonce(kNonce, 0);
    if (RAND_bytes(raw(nonce), int(kNonce)) != 1) return std::nullopt;
    in = nonce + text;
  }
  const Bytes o = crypt(true, gcm, l[0], in);
  return o ? Bytes((s_.kind == Kind::Linux ? "v11" : "v10") + *o) : o;
}
Safe::Bytes Safe::open(const std::string &sealed) {
  const std::string kind = sealed.substr(0, 3), body = sealed.size() > 3 ? sealed.substr(3) : "";
  if (s_.kind == Kind::Windows && kind != "v10") return sealed.empty() ? std::nullopt : s_.unprotect(sealed);
  std::vector<std::string> l;
  if (s_.kind != Kind::Linux && kind == "v10") l = keys(false);
  else if (kind == "v10") l = {keyOf("peanuts", 1), keyOf("", 1)};
  else if (s_.kind == Kind::Linux && kind == "v11") l = keys(false), l.push_back(keyOf("", 1));
  for (const auto &k : l) if (const Bytes o = crypt(false, s_.kind == Kind::Windows, k, body)) return o;
  return std::nullopt;
}

std::string Safe::keep(const std::string &text) {
  if (text.empty()) return "";
  const Bytes o = seal(text);
  return o ? "enc:" + js::base64(*o) : "plain:" + text;
}
std::string Safe::unkeep(const std::string &v) {
  if (v.rfind("plain:", 0) == 0) return v.substr(6);
  if (v.rfind("enc:", 0) != 0) return v;
  return open(js::unbase64(v.substr(4))).value_or("");
}

#ifdef __APPLE__
Safe::System Safe::here(const std::string &app, const std::filesystem::path &) {
  System s{Kind::Mac, {}, {}, {}, {}};
  s.passwords = [app](bool make) {
    const auto text = [](const std::string &t) { return CFStringCreateWithBytes(nullptr, reinterpret_cast<const UInt8 *>(t.data()), CFIndex(t.size()), kCFStringEncodingUTF8, false); };
    // Electron's name for it. Older ones had the app's own, which newer ones rename.
    const CFStringRef service = text(app + " Safe Storage"), account = text(app + " Key"), old = text(app);
    const auto read = [&](CFStringRef account, std::string &to) {
      const void *k[] = {kSecClass, kSecAttrService, kSecAttrAccount, kSecReturnData}, *v[] = {kSecClassGenericPassword, service, account, kCFBooleanTrue};
      const CFDictionaryRef q = CFDictionaryCreate(nullptr, k, v, 4, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
      CFTypeRef d = nullptr;
      const OSStatus e = SecItemCopyMatching(q, &d);
      if (e == errSecSuccess && d) to.assign(reinterpret_cast<const char *>(CFDataGetBytePtr(CFDataRef(d))), size_t(CFDataGetLength(CFDataRef(d))));
      if (d) CFRelease(d);
      CFRelease(q);
      return e;
    };
    std::string pass;
    if (read(account, pass) == errSecItemNotFound && read(old, pass) == errSecItemNotFound && make) { // only when there is none: not when the person said no
      std::string r(16, 0);
      if (RAND_bytes(raw(r), 16) == 1) {
        const std::string p = js::base64(r);
        const CFDataRef d = CFDataCreate(nullptr, raw(p), CFIndex(p.size()));
        const void *k[] = {kSecClass, kSecAttrService, kSecAttrAccount, kSecValueData}, *v[] = {kSecClassGenericPassword, service, account, d};
        const CFDictionaryRef q = CFDictionaryCreate(nullptr, k, v, 4, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
        if (SecItemAdd(q, nullptr) == errSecSuccess) pass = p;
        CFRelease(q), CFRelease(d);
      }
    }
    CFRelease(service), CFRelease(account), CFRelease(old);
    return pass.empty() ? std::vector<std::string>{} : std::vector<std::string>{pass};
  };
  return s;
}
#endif
#ifdef _WIN32
Safe::System Safe::here(const std::string &, const std::filesystem::path &settings) {
  const auto dpapi = [](bool seal, const std::string &in) -> Bytes {
    std::string b = in;
    DATA_BLOB from{DWORD(b.size()), reinterpret_cast<BYTE *>(b.data())}, to{0, nullptr};
    if (!(seal ? CryptProtectData(&from, L"", nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &to) : CryptUnprotectData(&from, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &to))) return std::nullopt;
    const std::string o(reinterpret_cast<const char *>(to.pbData), to.cbData);
    LocalFree(to.pbData);
    return o;
  };
  return {Kind::Windows, {}, [dpapi](const std::string &s) { return dpapi(true, s); }, [dpapi](const std::string &s) { return dpapi(false, s); }, settings / "Local State"};
}
#endif

} // namespace td
