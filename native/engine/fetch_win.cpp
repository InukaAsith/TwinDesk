// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows: WinHTTP, with the proxy and the certificates Windows has.
#include "fetch.h"
#include "windows/text.h"
#include <winhttp.h>

namespace td {
namespace {

struct Handle {
  HINTERNET h;
  explicit Handle(HINTERNET x) : h(x) {}
  ~Handle() { if (h) WinHttpCloseHandle(h); }
  operator HINTERNET() const { return h; }
};
std::string why(DWORD e = GetLastError()) {
  if (e == ERROR_WINHTTP_TIMEOUT) return "GitHub didn’t answer in time";
  if (e == ERROR_WINHTTP_NAME_NOT_RESOLVED || e == ERROR_WINHTTP_CANNOT_CONNECT || e == ERROR_WINHTTP_CONNECTION_ERROR) return "Couldn’t reach GitHub";
  if (e == ERROR_WINHTTP_SECURE_FAILURE) return "GitHub’s certificate isn’t valid here";
  return "Couldn’t reach GitHub (" + std::to_string(e) + ")";
}

} // namespace

std::string fetchNow(const Fetch::Ask &ask, Fetch::Into &into) {
  const auto began = GetTickCount64();
  const std::wstring url = wide(ask.url);
  URL_COMPONENTS u{};
  u.dwStructSize = sizeof u, u.dwHostNameLength = u.dwUrlPathLength = u.dwExtraInfoLength = DWORD(-1);
  if (!WinHttpCrackUrl(url.c_str(), DWORD(url.size()), 0, &u)) return why();
  const bool safe = u.nScheme == INTERNET_SCHEME_HTTPS;
  const Handle session(WinHttpOpen(nullptr, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
  if (!session) return why();
  const int most = ask.ms ? ask.ms : 60000;
  WinHttpSetTimeouts(session, most, std::min(most, 30000), most, most);
  DWORD tls = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | 0x2000; // 1.3, where Windows has it
  if (!WinHttpSetOption(session, WINHTTP_OPTION_SECURE_PROTOCOLS, &tls, sizeof tls)) tls = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2, WinHttpSetOption(session, WINHTTP_OPTION_SECURE_PROTOCOLS, &tls, sizeof tls);
  const Handle host(WinHttpConnect(session, std::wstring(u.lpszHostName, u.dwHostNameLength).c_str(), u.nPort, 0));
  if (!host) return why();
  const std::wstring path = std::wstring(u.lpszUrlPath, u.dwUrlPathLength) + std::wstring(u.lpszExtraInfo, u.dwExtraInfoLength);
  const Handle r(WinHttpOpenRequest(host, wide(ask.method).c_str(), path.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, safe ? WINHTTP_FLAG_SECURE : 0));
  if (!r) return why();
  DWORD follow = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
  WinHttpSetOption(r, WINHTTP_OPTION_REDIRECT_POLICY, &follow, sizeof follow);
  DWORD hops = DWORD(ask.hops), none = WINHTTP_DISABLE_REDIRECTS;
  if (hops) WinHttpSetOption(r, WINHTTP_OPTION_MAX_HTTP_AUTOMATIC_REDIRECTS, &hops, sizeof hops);
  else WinHttpSetOption(r, WINHTTP_OPTION_DISABLE_FEATURE, &none, sizeof none);
  for (const auto &[k, v] : ask.headers) WinHttpAddRequestHeaders(r, wide(k + ": " + v).c_str(), DWORD(-1), WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE);
  if (!WinHttpSendRequest(r, WINHTTP_NO_ADDITIONAL_HEADERS, 0, ask.sends ? const_cast<char *>(ask.body.data()) : WINHTTP_NO_REQUEST_DATA, DWORD(ask.body.size()), DWORD(ask.body.size()), 0) || !WinHttpReceiveResponse(r, nullptr)) return why();
  DWORD status = 0, n = sizeof status;
  if (!WinHttpQueryHeaders(r, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &n, WINHTTP_NO_HEADER_INDEX)) return why();
  DWORD all = 0;
  WinHttpQueryHeaders(r, WINHTTP_QUERY_RAW_HEADERS_CRLF, WINHTTP_HEADER_NAME_BY_INDEX, WINHTTP_NO_OUTPUT_BUFFER, &all, WINHTTP_NO_HEADER_INDEX);
  std::wstring heads(all / sizeof(wchar_t), 0);
  if (all && WinHttpQueryHeaders(r, WINHTTP_QUERY_RAW_HEADERS_CRLF, WINHTTP_HEADER_NAME_BY_INDEX, heads.data(), &all, WINHTTP_NO_HEADER_INDEX)) {
    heads.resize(all / sizeof(wchar_t));
    for (size_t at = 0, e; (e = heads.find(L"\r\n", at)) != std::wstring::npos; at = e + 2) into.header(narrow(std::wstring_view(heads).substr(at, e - at)));
  }
  std::wstring at(8192, 0);
  DWORD size = DWORD(at.size() * sizeof(wchar_t));
  if (WinHttpQueryOption(r, WINHTTP_OPTION_URL, at.data(), &size)) into.from(narrow(at.c_str()));
  wchar_t text[32] = L"";
  n = sizeof text;
  const bool told = WinHttpQueryHeaders(r, WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_HEADER_NAME_BY_INDEX, text, &n, WINHTTP_NO_HEADER_INDEX);
  const uint64_t length = told ? _wcstoui64(text, nullptr, 10) : 0;
  if (!into.head(int(status), length)) return "";
  std::vector<char> b(64 * 1024);
  for (uint64_t all = 0;;) {
    if (into.ended()) return "";
    if (ask.ms && GetTickCount64() - began > ULONGLONG(ask.ms)) return why(ERROR_WINHTTP_TIMEOUT);
    DWORD got = 0;
    if (!WinHttpReadData(r, b.data(), DWORD(b.size()), &got)) return why();
    if (!got) return told && all != length ? "The connection ended too early" : "";
    all += got;
    if (!into.data(b.data(), got)) return "";
  }
}

} // namespace td
