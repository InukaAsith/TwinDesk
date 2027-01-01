// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fetch.h"
#include "disk.h"
#include <atomic>
#include <cerrno>
#include <cstring>
#include <filesystem>
#include <openssl/evp.h>
#include <thread>

namespace td {

struct Fetch::State {
  std::mutex lock;
  Loop *loop; // null: nobody waits for it any more
  Ask ask;
  Progress progress;
  Done done;
  uint64_t length;
  std::atomic<bool> ended{false};
  // The thread's own
  Answer a;
  FILE *file = nullptr;
  std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> hash{EVP_MD_CTX_new(), EVP_MD_CTX_free};
  uint64_t said = 0;
  std::weak_ptr<State> me;

  void tell(std::function<void(State &)> fn) {
    std::lock_guard<std::mutex> l(lock);
    if (loop) loop->post([s = me.lock(), fn = std::move(fn)] {
      if (s && s->loop) fn(*s); // only the loop's own thread takes it away
    });
  }
  bool broke(std::string why) {
    if (a.error.empty()) a.error = std::move(why);
    return false;
  }
  bool good() const { return a.status >= 200 && a.status < 300; }
};

bool Fetch::Into::ended() const { return s_.ended; }
bool Fetch::Into::head(int status, uint64_t length) {
  if (s_.ended) return false;
  s_.a.status = status;
  if (length) s_.length = length;
  if (s_.ask.file.empty() || !s_.good()) return true;
  const auto path = std::filesystem::u8path(s_.ask.file);
#ifdef _WIN32
  s_.file = _wfopen(path.c_str(), L"wb");
#else
  s_.file = fopen(path.c_str(), "wbe");
#endif
  if (!s_.file) return s_.broke(fileError(errno, "open", s_.ask.file));
  EVP_DigestInit_ex(s_.hash.get(), EVP_sha256(), nullptr);
  return true;
}
void Fetch::Into::from(const std::string &url) { s_.a.url = url; }
void Fetch::Into::header(const std::string &line) {
  if (line.rfind("HTTP/", 0) == 0) return s_.a.headers.clear();
  const size_t at = line.find(':');
  if (at == std::string::npos || !at) return;
  std::string name = line.substr(0, at), v = line.substr(at + 1);
  for (char &c : name) if (c >= 'A' && c <= 'Z') c = char(c | 32);
  while (!v.empty() && strchr(" \t\r\n", v.back())) v.pop_back();
  v.erase(0, std::min(v.find_first_not_of(" \t"), v.size()));
  s_.a.headers.emplace_back(std::move(name), std::move(v));
}
bool Fetch::Into::data(const char *b, size_t n) {
  if (s_.ended) return false;
  if (!s_.ask.file.empty() && !s_.good()) return true; // its status says it
  s_.a.got += n;
  if (!s_.file) {
    if (s_.a.body.size() + n > s_.ask.most) return s_.broke("The answer is too long");
    s_.a.body.append(b, n);
    return true;
  }
  EVP_DigestUpdate(s_.hash.get(), b, n);
  if (fwrite(b, 1, n, s_.file) != n) return s_.broke(fileError(errno, "write"));
  if (s_.length && s_.a.got - s_.said > s_.length / 200) {
    s_.said = s_.a.got;
    s_.tell([got = s_.a.got, length = s_.length](State &s) { if (s.progress) s.progress(got, length); });
  }
  return true;
}

Fetch::Fetch(Loop &loop, Ask ask, Progress progress, Done done, uint64_t length) : s_(std::make_shared<State>()) {
  s_->loop = &loop, s_->ask = std::move(ask), s_->progress = std::move(progress), s_->done = std::move(done), s_->length = length, s_->me = s_;
  std::thread([s = s_] {
    Into into(*s);
    const bool plain = s->ask.plain && s->ask.url.rfind("http://", 0) == 0;
    std::string why = plain || s->ask.url.rfind("https://", 0) == 0 ? fetchNow(s->ask, into) : "The address isn’t a safe one";
    if (!why.empty()) s->broke(std::move(why));
    if (s->file) {
      if (fclose(s->file) != 0) s->broke(fileError(errno, "close"));
      s->file = nullptr;
      unsigned char h[32];
      EVP_DigestFinal_ex(s->hash.get(), h, nullptr);
      for (const unsigned char c : h) s->a.sha256 += "0123456789abcdef"[c >> 4], s->a.sha256 += "0123456789abcdef"[c & 15];
    }
    if (!s->a.status && s->a.error.empty()) s->broke("No answer");
    s->tell([](State &s) {
      const auto done = std::exchange(s.done, nullptr);
      if (done) done(s.a);
    });
  }).detach();
}
Fetch::~Fetch() {
  s_->ended = true;
  std::lock_guard<std::mutex> l(s_->lock);
  s_->loop = nullptr;
}

} // namespace td
