// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "filesmesh.h"
#include "uri.h"

namespace td {

// A session's view of the engine: its key before every id.
class FilesMesh::Session::View final : public Ranges {
public:
  View(FilesMesh &all, Fx2 &fx2) : key(std::to_string(++all.n_)), all_(all), fx2_(fx2), pre_(key + '~') { all_.views_[key] = this; }
  ~View() override {
    fx2_.resetKey(key);
    setTokens({}, {});
    all_.views_.erase(key);
    fx2_.need('s' + key, false);
  }
  const std::string key;

  bool ready() override { return fx2_.ready(); }
  bool client() override { return fx2_.client(); }
  int plainPort() override { return 0; }
  void setPlain(bool) override {}
  void setTokens(const std::vector<std::string> &l, const std::vector<std::string> &) override {
    const std::string t = l.empty() ? "" : l[0];
    const auto x = all_.tokens_.find(key);
    if ((x == all_.tokens_.end() ? "" : x->second) == t) return;
    if (t.empty()) all_.tokens_.erase(key);
    else all_.tokens_[key] = t;
    all_.tokens();
  }
  void reset() override { fx2_.resetKey(key); } // this session's files only
  void cancel(const std::string &id) override { fx2_.cancel(pre_ + id); }
  void serve(const std::string &id, const std::string &path, int64_t size, Bytes bytes, const Json &rs, Done done) override { fx2_.serve(pre_ + id, path, size, std::move(bytes), rs, std::move(done)); }
  void put(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) override { fx2_.put(pre_ + id, path, size, to, std::move(bytes), rs, std::move(done)); }
  void pull(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) override { fx2_.pull(pre_ + id, path, size, to, std::move(bytes), rs, std::move(done)); }

private:
  FilesMesh &all_;
  Fx2 &fx2_;
  const std::string pre_;
};

FilesMesh::Session::Session(FilesMesh &all, std::string id, Files::Hooks h, std::function<std::string()> token) : all_(all), id_(std::move(id)), token_(std::move(token)) {
  h.active = [&all] { if (all.active) all.active(); };
  h.fallback = [&all](const std::string &from, const std::string &to, const std::string &why) { if (all.onFallback) all.onFallback(from, to, why); };
  if (all.ranges_) view_ = std::make_unique<View>(all, *all.ranges_);
  files_ = std::make_unique<Files>(all.loop_, all.disk_, all.net_, std::move(h), view_.get());
  for (const auto &fn : all.pressures_) files_->pressure(fn);
  for (const auto &r : all.receivers_) files_->receiver(r);
}
FilesMesh::Session::~Session() = default;

void FilesMesh::Session::changed(bool up) {
  files_->reset();
  if (view_) all_.ranges_->need('s' + view_->key, up); // the engine stays up while the session is
}

FilesMesh::~FilesMesh() {
  sessions_.clear();
  if (ranges_) ranges_->want = nullptr, ranges_->doneRecv = nullptr, ranges_->failedRecv = nullptr, ranges_->bytesRecv = nullptr;
}

FilesMesh::Session &FilesMesh::session(const std::string &device, Files::Hooks hooks, std::function<std::string()> token) {
  auto &s = sessions_[device];
  if (!s) s.reset(new Session(*this, device, std::move(hooks), std::move(token)));
  return *s;
}
FilesMesh::Session *FilesMesh::find(const std::string &device) const {
  const auto x = sessions_.find(device);
  return x == sessions_.end() ? nullptr : x->second.get();
}

void FilesMesh::pressure(std::function<bool(const std::string &, std::function<void()>)> fn) {
  for (const auto &[id, s] : sessions_) s->files_->pressure(fn);
  pressures_.push_back(std::move(fn));
}
void FilesMesh::receiver(FileReceiver r) {
  for (const auto &[id, s] : sessions_) s->files_->receiver(r);
  receivers_.push_back(std::move(r));
}

// ---- the engine's events, to the session of the key ----

FilesMesh::Session::View *FilesMesh::view(std::string &id) const {
  const size_t at = id.find('~');
  const auto x = at == std::string::npos ? views_.end() : views_.find(id.substr(0, at));
  if (x == views_.end()) return nullptr;
  id.erase(0, at + 1);
  return x->second;
}
void FilesMesh::route() {
  if (!ranges_) return;
  ranges_->want = [this](std::string id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply) {
    if (const auto v = view(id); v && v->want) v->want(id, size, rs, std::move(reply));
    else reply({});
  };
  ranges_->doneRecv = [this](std::string id, const std::vector<std::string> &hashes) { if (const auto v = view(id); v && v->doneRecv) v->doneRecv(id, hashes); };
  ranges_->failedRecv = [this](std::string id, bool early, const std::string &why) { if (const auto v = view(id); v && v->failedRecv) v->failedRecv(id, early, why); };
  ranges_->bytesRecv = [this](std::string id, int64_t n) { if (const auto v = view(id); v && v->bytesRecv) v->bytesRecv(id, n); };
}
void FilesMesh::tokens() {
  std::vector<std::string> l;
  for (const auto &[key, t] : tokens_) l.push_back(key + '=' + t);
  ranges_->setTokens(l, {});
}

// ---- our server's ----

bool FilesMesh::request(const HttpServer::AskedPtr &a) {
  const std::string *theirs = a->request.header("x-twindesk-fx");
  if (!theirs || theirs->empty()) return false;
  for (const auto &[id, s] : sessions_) {
    const std::string t = s->token_ ? s->token_() : "";
    if (!t.empty() && uri::same(*theirs, t)) return s->files_->request(a);
  }
  return false;
}

// ---- hello and welcome ----

std::string FilesMesh::token(const Json &w) {
  const std::string t = w["fx"].s();
  return t.size() == 32 && t.find_first_not_of("0123456789abcdef") == std::string::npos ? t : "";
}
int FilesMesh::fx2Port(const Json &w) {
  const Json &p = w["fx2"]["port"];
  const double n = p.kind() == Json::Number ? p.num() : 0;
  return n > 0 && n < 65536 && n == int(n) ? int(n) : 0;
}
std::optional<FilesSession> FilesMesh::guest(const std::string &token, int fx2Port, const std::string &transport, const std::string &address, int port, const std::string &fp) {
  if (token.empty()) return {};
  FilesSession s;
  s.token = token, s.transport = transport, s.address = address, s.port = port, s.fp = fp;
  s.fx2 = fx2Port > 0, s.fx2Port = fx2Port;
  return s;
}
std::optional<FilesSession> FilesMesh::host(const std::string &token, bool fx2, const std::string &transport, const std::string &address) {
  if (token.empty()) return {};
  FilesSession s;
  s.host = true, s.token = token, s.transport = transport, s.address = address, s.fx2 = fx2;
  return s;
}

// ---- a device's, for the features ----

Files *FilesMesh::Way::cur() const {
  const auto s = all_.find(device_());
  return s ? s->files_.get() : nullptr;
}
void FilesMesh::Way::send(const std::string &id, const std::string &path, int64_t size, Files::Bytes bytes, Files::Done done, const Json &rs) const {
  if (Files *const f = cur()) return f->send(id, path, size, std::move(bytes), std::move(done), rs);
  all_.loop_.post([done = std::move(done)] {
    const FileError e{"no fast files", true};
    done(&e, "");
  });
}
void FilesMesh::Way::cancel(const std::string &id) const {
  for (const auto &[device, s] : all_.sessions_) s->files_->cancel(id);
}
Json FilesMesh::Way::describe() const {
  return cur() ? cur()->describe() : Json{{"next", "chunk"}, {"why", "peer"}, {"plain", false}, {"last", Json()}};
}

} // namespace td
