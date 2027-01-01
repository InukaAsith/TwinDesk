// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugin.h"
#include <fstream>
#include <winhttp.h>

namespace td {
namespace plugin {
namespace {

std::string lower(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
std::string bare(const std::string &url) { return url.substr(0, url.find_first_of("?#")); }
std::string plain(const std::string &s) { // %20 as it is
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    if (s[k] == '%' && k + 2 < s.size() && isxdigit(static_cast<unsigned char>(s[k + 1])) && isxdigit(static_cast<unsigned char>(s[k + 2]))) o += char(strtoul(s.substr(k + 1, 2).c_str(), nullptr, 16)), k += 2;
    else o += s[k];
  }
  return o;
}

struct Net { // one of WinHTTP's, closed
  HINTERNET h = nullptr;
  explicit Net(HINTERNET x) : h(x) {}
  ~Net() { if (h) WinHttpCloseHandle(h); }
  Net(const Net &) = delete;
};

} // namespace

bool inside(const std::string &url, const std::string &root) {
  const std::string at = lower(bare(url));
  if (root.empty() || at.find("%2f") != at.npos || at.find("%5c") != at.npos || at.find("%00") != at.npos) return false;
  const std::string a = lower(plain(at)), r = lower(plain(root));
  return a.rfind(r, 0) == 0 && a.find("/../", r.size() - 1) == a.npos;
}

std::string page(const std::string &url, const std::string &stream) {
  std::string path = plain(bare(url)).substr(strlen("file:")); // ///C:/… or //a computer/…
  if (path.rfind("///", 0) == 0) path.erase(0, 3);
  for (char &c : path) if (c == '/') c = '\\';
  std::ifstream f(wide(path).c_str(), std::ios::binary);
  std::string s{std::istreambuf_iterator<char>(f), {}};
  if (s.empty()) return "";
  const size_t host = stream.find('/', strlen("http://"));
  const std::string there = stream.empty() ? "" : " " + stream.substr(0, host);
  if (!there.empty() && s.find("Content-Security-Policy") != s.npos)
    for (size_t at = 0; (at = s.find("td-stream:", at)) != s.npos;) {
      at += strlen("td-stream:");
      if (at < s.size() && s[at] != '/') s.insert(at, there), at += there.size();
    }
  const std::string l = lower(s), meta = "<meta http-equiv=\"Content-Security-Policy\" content=\"connect-src file: data: blob: td-stream:" + there + "\">";
  size_t at = 0;
  for (const char *tag : {"<head", "<!doctype"}) {
    const size_t x = l.find(tag), after = x == l.npos ? x : x + strlen(tag);
    if (after >= l.size() || (l[after] != '>' && !isspace(static_cast<unsigned char>(l[after])))) continue; // <header>
    const size_t e = l.find('>', after);
    if (e == l.npos) continue;
    at = e + 1;
    break;
  }
  return s.insert(at, meta);
}

Got fetch(const std::string &url, const std::string &range) {
  Got g;
  const std::wstring u = wide(url);
  URL_COMPONENTS c{};
  wchar_t host[256];
  c.dwStructSize = sizeof c, c.lpszHostName = host, c.dwHostNameLength = DWORD(std::size(host)), c.dwUrlPathLength = DWORD(-1), c.dwExtraInfoLength = DWORD(-1);
  if (!WinHttpCrackUrl(u.c_str(), 0, 0, &c)) return g;
  const std::wstring path = std::wstring(c.lpszUrlPath, c.dwUrlPathLength) + std::wstring(c.lpszExtraInfo, c.dwExtraInfoLength);
  const Net on(WinHttpOpen(L"TwinDesk", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
  const Net to(on.h ? WinHttpConnect(on.h, host, c.nPort, 0) : nullptr);
  const Net ask(to.h ? WinHttpOpenRequest(to.h, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_ESCAPE_DISABLE | WINHTTP_FLAG_ESCAPE_DISABLE_QUERY) : nullptr);
  if (!ask.h) return g;
  const std::wstring line = range.empty() || range.find_first_of("\r\n") != range.npos ? L"" : L"Range: " + wide(range);
  if (!WinHttpSendRequest(ask.h, line.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : line.c_str(), DWORD(line.size()), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) || !WinHttpReceiveResponse(ask.h, nullptr)) return g;
  DWORD status = 0, n = sizeof status;
  WinHttpQueryHeaders(ask.h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &n, WINHTTP_NO_HEADER_INDEX);
  n = 0;
  WinHttpQueryHeaders(ask.h, WINHTTP_QUERY_RAW_HEADERS_CRLF, WINHTTP_HEADER_NAME_BY_INDEX, nullptr, &n, WINHTTP_NO_HEADER_INDEX);
  std::wstring head(n / sizeof(wchar_t) + 1, L'\0');
  if (WinHttpQueryHeaders(ask.h, WINHTTP_QUERY_RAW_HEADERS_CRLF, WINHTTP_HEADER_NAME_BY_INDEX, head.data(), &n, WINHTTP_NO_HEADER_INDEX)) {
    g.headers = narrow(head.c_str());
    g.headers.erase(0, g.headers.find("\r\n") == g.headers.npos ? g.headers.size() : g.headers.find("\r\n") + 2); // without HTTP/1.1 200 OK
    while (!g.headers.empty() && strchr("\r\n", g.headers.back())) g.headers.pop_back();
  }
  char b[65536];
  while (WinHttpReadData(ask.h, b, sizeof b, &n) && n) {
    if (g.body.size() + n > 256u << 20) return Got{};
    g.body.append(b, n);
  }
  g.status = int(status);
  return g;
}

} // namespace plugin
} // namespace td
