// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock on Windows (docs/full-kvm.md), the Full KVM build only: TwinDeskUnlock.dll, the
// credential provider LogonUI loads (registered by twindesk-fullkvm.exe --apply unlock-add, removed with
// the last phone or Full KVM). It knows nothing about phones: it asks the Full KVM service over
// \\.\pipe\TwinDesk.unlock (SYSTEM only; the server must be twindesk-fullkvm.exe beside this DLL) and
// hands Windows the password the service gives it, which only the phone's fingerprint or Face ID opens
// (windows/fullkvm/service/Unlock.cs).
//
//   - A tile only for a person with a phone set up and in reach: at the lock screen the one signed in to
//     this session, at the login screen (Always) any of them.
//   - Ask the phone when the lock screen opens (on): the tile is the default and asks as soon as it's
//     shown. Off: picking it asks. Either way LogonUI never waits on us: the ask runs on its own thread and
//     the tile signs in by itself (CredentialsChanged, auto logon) once the phone says yes.
//   - The phone's own Unlock: the service tells us (watch: ready) and the tile signs in by itself too.
//   - Windows refusing the password (it was changed): the service forgets it, so it isn't tried again.
//   - Password and PIN tiles stay as they are (Sign-in options).
// Plain Win32 and COM, no ATL. Built by build.cmd with the Visual C++ compiler (windows/fullkvm/build.cmd).
#define WIN32_NO_STATUS
#include <windows.h>
#undef WIN32_NO_STATUS
#include <ntstatus.h>
#include <initguid.h>
#include <credentialprovider.h>
#include <shlguid.h> // CPFG_CREDENTIAL_PROVIDER_LOGO, CPFG_CREDENTIAL_PROVIDER_LABEL
#include <ntsecapi.h>
#include <sddl.h>
#include <shlwapi.h>
#include <wtsapi32.h>
#include <new>
#include <string>
#include <vector>

#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "secur32.lib")
#pragma comment(lib, "shlwapi.lib")
#pragma comment(lib, "wtsapi32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "user32.lib")

// {6B1E1D2A-5C3F-4E8B-9A71-2D4F0C8E7B15}: UnlockSetup.Clsid in Unlock.cs.
static const CLSID CLSID_TwinDeskUnlock = { 0x6b1e1d2a, 0x5c3f, 0x4e8b, { 0x9a, 0x71, 0x2d, 0x4f, 0x0c, 0x8e, 0x7b, 0x15 } };

static LONG g_refs = 0;
static HINSTANCE g_inst = NULL;

enum { F_TILE, F_TITLE, F_STATUS, F_SUBMIT, F_COUNT };

// ---- small helpers ----

static HRESULT Dup(const wchar_t *s, PWSTR *out) { return SHStrDupW(s ? s : L"", out); }

static std::wstring Widen(const std::string &s)
{
  if (s.empty()) return std::wstring();
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), NULL, 0);
  std::wstring w(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), &w[0], n);
  return w;
}

static std::string Narrow(const std::wstring &w)
{
  if (w.empty()) return std::string();
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), NULL, 0, NULL, NULL);
  std::string s(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &s[0], n, NULL, NULL);
  return s;
}

static void Wipe(std::string &s) { if (!s.empty()) SecureZeroMemory(&s[0], s.size()); s.clear(); }
static void Wipe(std::wstring &s) { if (!s.empty()) SecureZeroMemory(&s[0], s.size() * sizeof(wchar_t)); s.clear(); }

// A string value out of one flat JSON line (what the service writes: Win.Json.Serialize), unescaped.
static bool JsonStr(const std::string &line, const char *key, std::string &out)
{
  std::string k = std::string("\"") + key + "\":\"";
  size_t at = line.find(k);
  out.clear();
  if (at == std::string::npos) return false;
  for (size_t i = at + k.size(); i < line.size(); i++) {
    char c = line[i];
    if (c == '"') return true;
    if (c == '\\' && i + 1 < line.size()) {
      char e = line[++i];
      if (e == 'u' && i + 4 < line.size()) {
        unsigned v = strtoul(line.substr(i + 1, 4).c_str(), NULL, 16);
        i += 4;
        wchar_t wc = (wchar_t)v;
        out += Narrow(std::wstring(1, wc));
      } else out += e == 'n' ? '\n' : e == 't' ? '\t' : e;
    } else out += c;
  }
  return false;
}

static bool JsonTrue(const std::string &line, const char *key)
{
  return line.find(std::string("\"") + key + "\":true") != std::string::npos;
}

static std::string JsonQuote(const std::string &s)
{
  std::string o = "\"";
  for (char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if ((unsigned char)c < 0x20) continue;
    else o += c;
  }
  return o + "\"";
}

// ---- the service's pipe ----

// The server must be the twindesk-fullkvm.exe beside this DLL (pipe names are machine-wide).
static bool OurServer(HANDLE pipe)
{
  ULONG pid = 0;
  if (!GetNamedPipeServerProcessId(pipe, &pid)) return false;
  HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!p) return false;
  wchar_t img[MAX_PATH * 2];
  DWORD n = ARRAYSIZE(img);
  BOOL ok = QueryFullProcessImageNameW(p, 0, img, &n);
  CloseHandle(p);
  if (!ok) return false;
  wchar_t mine[MAX_PATH * 2];
  if (!GetModuleFileNameW(g_inst, mine, ARRAYSIZE(mine))) return false;
  PathRemoveFileSpecW(mine);
  PathAppendW(mine, L"twindesk-fullkvm.exe");
  return lstrcmpiW(img, mine) == 0;
}

class Pipe {
 public:
  HANDLE h = INVALID_HANDLE_VALUE;
  std::string buf;
  ~Pipe() { Close(); }
  void Close() { if (h != INVALID_HANDLE_VALUE) { CloseHandle(h); h = INVALID_HANDLE_VALUE; } }
  bool Open()
  {
    for (int i = 0; i < 2; i++) {
      h = CreateFileW(L"\\\\.\\pipe\\TwinDesk.unlock", GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, NULL);
      if (h != INVALID_HANDLE_VALUE) break;
      if (GetLastError() != ERROR_PIPE_BUSY || !WaitNamedPipeW(L"\\\\.\\pipe\\TwinDesk.unlock", 500)) return false;
    }
    if (h == INVALID_HANDLE_VALUE) return false;
    if (!OurServer(h)) { Close(); return false; }
    return true;
  }
  bool Write(const std::string &line)
  {
    std::string l = line + "\n";
    DWORD w = 0;
    return WriteFile(h, l.data(), (DWORD)l.size(), &w, NULL) && w == l.size();
  }
  // One line, or false (closed, or nothing within ms; ms < 0: as long as it takes).
  bool Read(std::string &line, int ms)
  {
    ULONGLONG until = GetTickCount64() + (ms < 0 ? 0 : (ULONGLONG)ms);
    for (;;) {
      size_t nl = buf.find('\n');
      if (nl != std::string::npos) { line = buf.substr(0, nl); buf.erase(0, nl + 1); return true; }
      DWORD avail = 0;
      if (!PeekNamedPipe(h, NULL, 0, NULL, &avail, NULL)) return false;
      if (avail == 0) {
        if (ms >= 0 && GetTickCount64() >= until) return false;
        Sleep(50);
        continue;
      }
      char chunk[1024];
      DWORD got = 0;
      if (!ReadFile(h, chunk, min(avail, (DWORD)sizeof chunk), &got, NULL) || got == 0) return false;
      buf.append(chunk, got);
      if (buf.size() > 65536) return false;
    }
  }
};

// The SID of the person signed in to LogonUI's session, or "" (nobody: the login screen).
static std::wstring SessionUserSid()
{
  DWORD session = 0;
  if (!ProcessIdToSessionId(GetCurrentProcessId(), &session)) return L"";
  HANDLE tok = NULL;
  if (!WTSQueryUserToken(session, &tok)) return L"";
  std::wstring out;
  BYTE buf[256];
  DWORD n = 0;
  if (GetTokenInformation(tok, TokenUser, buf, sizeof buf, &n)) {
    LPWSTR s = NULL;
    if (ConvertSidToStringSidW(((TOKEN_USER *)buf)->User.Sid, &s)) { out = s; LocalFree(s); }
  }
  CloseHandle(tok);
  return out;
}

// ---- KERB_INTERACTIVE_UNLOCK_LOGON, packed for LogonUI (strings after the struct, as offsets) ----

static HRESULT Pack(CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus, const std::wstring &domain, const std::wstring &user, const std::wstring &password, BYTE **out, DWORD *size)
{
  DWORD cbD = (DWORD)(domain.size() * sizeof(wchar_t)), cbU = (DWORD)(user.size() * sizeof(wchar_t)), cbP = (DWORD)(password.size() * sizeof(wchar_t));
  DWORD cb = sizeof(KERB_INTERACTIVE_UNLOCK_LOGON) + cbD + cbU + cbP;
  BYTE *b = (BYTE *)CoTaskMemAlloc(cb);
  if (!b) return E_OUTOFMEMORY;
  ZeroMemory(b, cb);
  KERB_INTERACTIVE_UNLOCK_LOGON *k = (KERB_INTERACTIVE_UNLOCK_LOGON *)b;
  k->Logon.MessageType = cpus == CPUS_UNLOCK_WORKSTATION ? KerbWorkstationUnlockLogon : KerbInteractiveLogon;
  BYTE *p = b + sizeof(KERB_INTERACTIVE_UNLOCK_LOGON);
  UNICODE_STRING *fields[3] = { &k->Logon.LogonDomainName, &k->Logon.UserName, &k->Logon.Password };
  const std::wstring *vals[3] = { &domain, &user, &password };
  for (int i = 0; i < 3; i++) {
    USHORT n = (USHORT)(vals[i]->size() * sizeof(wchar_t));
    fields[i]->Length = fields[i]->MaximumLength = n;
    fields[i]->Buffer = (PWSTR)(p - b); // an offset, as LogonUI wants it packed
    if (n) CopyMemory(p, vals[i]->data(), n);
    p += n;
  }
  *out = b;
  *size = cb;
  return S_OK;
}

static HRESULT NegotiatePackage(ULONG *pkg)
{
  HANDLE lsa;
  if (LsaConnectUntrusted(&lsa) != 0) return E_FAIL;
  LSA_STRING name;
  char neg[] = "Negotiate";
  name.Buffer = neg;
  name.Length = (USHORT)strlen(neg);
  name.MaximumLength = name.Length + 1;
  NTSTATUS st = LsaLookupAuthenticationPackage(lsa, &name, pkg);
  LsaDeregisterLogonProcess(lsa);
  return st == 0 ? S_OK : E_FAIL;
}

static HBITMAP TileBitmap()
{
  // A plain tile in TwinDesk's Full KVM colour, drawn here (no resources to ship).
  BITMAPINFO bi = {};
  bi.bmiHeader.biSize = sizeof bi.bmiHeader;
  bi.bmiHeader.biWidth = 128;
  bi.bmiHeader.biHeight = -128;
  bi.bmiHeader.biPlanes = 1;
  bi.bmiHeader.biBitCount = 32;
  void *bits = NULL;
  HBITMAP bmp = CreateDIBSection(NULL, &bi, DIB_RGB_COLORS, &bits, NULL, 0);
  if (!bmp) return NULL;
  DWORD *px = (DWORD *)bits;
  for (int y = 0; y < 128; y++)
    for (int x = 0; x < 128; x++) {
      // #5e5ce6 to #3634a3, top to bottom; a white ring in the middle (a fingertip).
      int r = 0x5e + (0x36 - 0x5e) * y / 127, g = 0x5c + (0x34 - 0x5c) * y / 127, b = 0xe6 + (0xa3 - 0xe6) * y / 127;
      int dx = x - 64, dy = y - 64, d2 = dx * dx + dy * dy;
      bool ring = (d2 > 26 * 26 && d2 < 31 * 31) || (d2 > 14 * 14 && d2 < 18 * 18) || d2 < 5 * 5;
      px[y * 128 + x] = ring ? 0xFFFFFFFF : (0xFF000000 | (r << 16) | (g << 8) | b);
    }
  return bmp;
}

// ---- one person's tile ----

class Provider;

class Credential : public ICredentialProviderCredential2 {
 public:
  Credential(Provider *prov, const std::wstring &sid, CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus, const std::wstring &phones, bool ask)
    : refs_(1), prov_(prov), sid_(sid), cpus_(cpus), phones_(phones), ask_(ask)
  {
    InitializeCriticalSection(&cs_);
    InterlockedIncrement(&g_refs);
    status_ = phones.empty() ? L"Confirm on your phone" : L"Confirm on " + phones;
  }
  ~Credential()
  {
    Cancel();
    Wipe(password_);
    if (events_) events_->Release();
    DeleteCriticalSection(&cs_);
    InterlockedDecrement(&g_refs);
  }

  bool Ready() { EnterCriticalSection(&cs_); bool r = have_; LeaveCriticalSection(&cs_); return r; }
  bool Ask() const { return ask_; }
  const std::wstring &Sid() const { return sid_; }

  // Asks the service (and through it the phone) on a thread of its own; LogonUI keeps going.
  void Start()
  {
    EnterCriticalSection(&cs_);
    bool busy = thread_ != NULL || have_;
    if (!busy) {
      AddRef();
      thread_ = CreateThread(NULL, 0, TakeThread, this, 0, NULL);
      if (!thread_) Release();
    }
    LeaveCriticalSection(&cs_);
  }

  // The ask stops (its thread holds a reference, so nothing is freed under it).
  void Cancel()
  {
    EnterCriticalSection(&cs_);
    if (thread_) cancel_ = true;
    LeaveCriticalSection(&cs_);
  }

  // IUnknown
  IFACEMETHODIMP_(ULONG) AddRef() { return InterlockedIncrement(&refs_); }
  IFACEMETHODIMP_(ULONG) Release() { LONG r = InterlockedDecrement(&refs_); if (!r) delete this; return r; }
  IFACEMETHODIMP QueryInterface(REFIID riid, void **ppv)
  {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_ICredentialProviderCredential || riid == IID_ICredentialProviderCredential2) { *ppv = static_cast<ICredentialProviderCredential2 *>(this); AddRef(); return S_OK; }
    *ppv = NULL;
    return E_NOINTERFACE;
  }

  // ICredentialProviderCredential
  IFACEMETHODIMP Advise(ICredentialProviderCredentialEvents *e)
  {
    EnterCriticalSection(&cs_);
    if (events_) events_->Release();
    events_ = e;
    if (events_) events_->AddRef();
    LeaveCriticalSection(&cs_);
    return S_OK;
  }
  IFACEMETHODIMP UnAdvise()
  {
    EnterCriticalSection(&cs_);
    if (events_) events_->Release();
    events_ = NULL;
    LeaveCriticalSection(&cs_);
    return S_OK;
  }
  IFACEMETHODIMP SetSelected(BOOL *autoLogon)
  {
    *autoLogon = Ready() ? TRUE : FALSE;
    if (!Ready()) Start(); // shown (Ask the phone when the lock screen opens) or picked: the phone is asked
    return S_OK;
  }
  IFACEMETHODIMP SetDeselected() { Cancel(); return S_OK; }
  IFACEMETHODIMP GetFieldState(DWORD f, CREDENTIAL_PROVIDER_FIELD_STATE *s, CREDENTIAL_PROVIDER_FIELD_INTERACTIVE_STATE *i)
  {
    if (f >= F_COUNT || !s || !i) return E_INVALIDARG;
    *s = f == F_STATUS || f == F_SUBMIT ? CPFS_DISPLAY_IN_SELECTED_TILE : CPFS_DISPLAY_IN_BOTH;
    *i = CPFIS_NONE;
    return S_OK;
  }
  IFACEMETHODIMP GetStringValue(DWORD f, PWSTR *v)
  {
    if (f == F_TITLE) return Dup(L"TwinDesk", v);
    if (f == F_STATUS) { EnterCriticalSection(&cs_); HRESULT hr = Dup(status_.c_str(), v); LeaveCriticalSection(&cs_); return hr; }
    return E_INVALIDARG;
  }
  IFACEMETHODIMP GetBitmapValue(DWORD f, HBITMAP *b)
  {
    if (f != F_TILE || !b) return E_INVALIDARG;
    *b = TileBitmap();
    return *b ? S_OK : E_FAIL;
  }
  IFACEMETHODIMP GetCheckboxValue(DWORD, BOOL *, PWSTR *) { return E_NOTIMPL; }
  IFACEMETHODIMP GetSubmitButtonValue(DWORD f, DWORD *adjacent)
  {
    if (f != F_SUBMIT || !adjacent) return E_INVALIDARG;
    *adjacent = F_STATUS;
    return S_OK;
  }
  IFACEMETHODIMP GetComboBoxValueCount(DWORD, DWORD *, DWORD *) { return E_NOTIMPL; }
  IFACEMETHODIMP GetComboBoxValueAt(DWORD, DWORD, PWSTR *) { return E_NOTIMPL; }
  IFACEMETHODIMP SetStringValue(DWORD, PCWSTR) { return E_NOTIMPL; }
  IFACEMETHODIMP SetCheckboxValue(DWORD, BOOL) { return E_NOTIMPL; }
  IFACEMETHODIMP SetComboBoxSelectedValue(DWORD, DWORD) { return E_NOTIMPL; }
  IFACEMETHODIMP CommandLinkClicked(DWORD) { return E_NOTIMPL; }

  IFACEMETHODIMP GetSerialization(CREDENTIAL_PROVIDER_GET_SERIALIZATION_RESPONSE *r, CREDENTIAL_PROVIDER_CREDENTIAL_SERIALIZATION *cs, PWSTR *text, CREDENTIAL_PROVIDER_STATUS_ICON *icon)
  {
    *r = CPGSR_NO_CREDENTIAL_NOT_FINISHED;
    ZeroMemory(cs, sizeof *cs);
    if (text) *text = NULL;
    if (icon) *icon = CPSI_NONE;
    std::wstring user, domain, password;
    EnterCriticalSection(&cs_);
    bool have = have_;
    if (have) { user = user_; domain = domain_; password = password_; Wipe(password_); have_ = false; }
    LeaveCriticalSection(&cs_);
    if (!have) { Start(); return S_OK; } // the arrow before the phone answered: it's asked (again)
    ULONG pkg = 0;
    BYTE *b = NULL;
    DWORD cb = 0;
    HRESULT hr = Pack(cpus_, domain, user, password, &b, &cb);
    Wipe(password);
    if (SUCCEEDED(hr)) hr = NegotiatePackage(&pkg);
    if (FAILED(hr)) { if (b) { SecureZeroMemory(b, cb); CoTaskMemFree(b); } return S_OK; }
    cs->ulAuthenticationPackage = pkg;
    cs->clsidCredentialProvider = CLSID_TwinDeskUnlock;
    cs->cbSerialization = cb;
    cs->rgbSerialization = b;
    *r = CPGSR_RETURN_CREDENTIAL_FINISHED;
    return S_OK;
  }

  IFACEMETHODIMP ReportResult(NTSTATUS st, NTSTATUS, PWSTR *text, CREDENTIAL_PROVIDER_STATUS_ICON *icon)
  {
    if (text) *text = NULL;
    if (icon) *icon = CPSI_NONE;
    // The password was changed since the phone was added: the service forgets it (no lockouts from us).
    if (st == STATUS_LOGON_FAILURE || st == STATUS_WRONG_PASSWORD) {
      Pipe p;
      if (p.Open()) p.Write("{\"op\":\"bad\",\"sid\":" + JsonQuote(Narrow(sid_)) + "}");
      if (text) Dup(L"Windows didn’t accept the password: add the phone again in TwinDesk", text);
      if (icon) *icon = CPSI_ERROR;
    }
    return S_OK;
  }

  // ICredentialProviderCredential2
  IFACEMETHODIMP GetUserSid(PWSTR *sid) { return Dup(sid_.c_str(), sid); }

  // The phone said yes (or its own Unlock was approved): keep it and let LogonUI sign in.
  void Got(const std::string &user, const std::string &domain, std::string &password);
  void Status(const std::wstring &s)
  {
    ICredentialProviderCredentialEvents *e;
    EnterCriticalSection(&cs_);
    status_ = s;
    e = events_;
    if (e) e->AddRef();
    LeaveCriticalSection(&cs_);
    if (e) { e->SetFieldString(this, F_STATUS, s.c_str()); e->Release(); }
  }

 private:
  static DWORD WINAPI TakeThread(void *arg)
  {
    Credential *c = (Credential *)arg;
    c->Take();
    EnterCriticalSection(&c->cs_);
    if (c->thread_) { CloseHandle(c->thread_); c->thread_ = NULL; }
    c->cancel_ = false;
    LeaveCriticalSection(&c->cs_);
    c->Release();
    return 0;
  }

  void Take()
  {
    Pipe p;
    if (!p.Open()) { Status(L"TwinDesk’s Full KVM service isn’t running"); return; }
    p.Write("{\"op\":\"take\",\"sid\":" + JsonQuote(Narrow(sid_)) + ",\"why\":\"" + (cpus_ == CPUS_UNLOCK_WORKSTATION ? "unlock" : "logon") + "\"}");
    std::string line;
    ULONGLONG until = GetTickCount64() + 35000;
    while (GetTickCount64() < until) {
      EnterCriticalSection(&cs_);
      bool stop = cancel_;
      LeaveCriticalSection(&cs_);
      if (stop) return;
      if (!p.Read(line, 250)) { DWORD avail; if (!PeekNamedPipe(p.h, NULL, 0, NULL, &avail, NULL)) break; continue; }
      std::string v;
      if (JsonStr(line, "wait", v)) { Status(v.empty() ? L"Confirm on your phone" : L"Confirm on " + Widen(v)); continue; }
      if (JsonTrue(line, "ok")) {
        std::string user, domain, password;
        JsonStr(line, "user", user);
        JsonStr(line, "domain", domain);
        JsonStr(line, "password", password);
        Wipe(line);
        Got(user, domain, password);
        return;
      }
      std::string why;
      JsonStr(line, "why", why);
      Status(why.empty() ? L"Not confirmed on the phone" : Widen(why));
      return;
    }
    Status(L"The phone didn’t answer");
  }

  LONG refs_;
  Provider *prov_;
  std::wstring sid_;
  CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus_;
  std::wstring phones_;
  bool ask_;
  CRITICAL_SECTION cs_;
  ICredentialProviderCredentialEvents *events_ = NULL;
  std::wstring status_, user_, domain_, password_;
  bool have_ = false;
  bool cancel_ = false;
  HANDLE thread_ = NULL;
};

// ---- the provider ----

class Provider : public ICredentialProvider, public ICredentialProviderSetUserArray {
 public:
  Provider() : refs_(1) { InitializeCriticalSection(&cs_); InterlockedIncrement(&g_refs); }
  ~Provider()
  {
    StopWatch();
    Clear();
    DeleteCriticalSection(&cs_);
    InterlockedDecrement(&g_refs);
  }

  IFACEMETHODIMP_(ULONG) AddRef() { return InterlockedIncrement(&refs_); }
  IFACEMETHODIMP_(ULONG) Release() { LONG r = InterlockedDecrement(&refs_); if (!r) delete this; return r; }
  IFACEMETHODIMP QueryInterface(REFIID riid, void **ppv)
  {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_ICredentialProvider) { *ppv = static_cast<ICredentialProvider *>(this); AddRef(); return S_OK; }
    if (riid == IID_ICredentialProviderSetUserArray) { *ppv = static_cast<ICredentialProviderSetUserArray *>(this); AddRef(); return S_OK; }
    *ppv = NULL;
    return E_NOINTERFACE;
  }

  // The lock and login screens only (Windows 10 and later mostly say CPUS_LOGON for both); never CredUI.
  IFACEMETHODIMP SetUsageScenario(CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus, DWORD)
  {
    if (cpus != CPUS_LOGON && cpus != CPUS_UNLOCK_WORKSTATION) return E_NOTIMPL;
    cpus_ = cpus;
    return S_OK;
  }
  IFACEMETHODIMP SetSerialization(const CREDENTIAL_PROVIDER_CREDENTIAL_SERIALIZATION *) { return E_NOTIMPL; }

  IFACEMETHODIMP Advise(ICredentialProviderEvents *e, UINT_PTR ctx)
  {
    EnterCriticalSection(&cs_);
    if (events_) events_->Release();
    events_ = e;
    if (events_) events_->AddRef();
    ctx_ = ctx;
    LeaveCriticalSection(&cs_);
    StartWatch();
    return S_OK;
  }
  IFACEMETHODIMP UnAdvise()
  {
    StopWatch();
    EnterCriticalSection(&cs_);
    if (events_) events_->Release();
    events_ = NULL;
    LeaveCriticalSection(&cs_);
    return S_OK;
  }

  IFACEMETHODIMP GetFieldDescriptorCount(DWORD *n) { *n = F_COUNT; return S_OK; }
  IFACEMETHODIMP GetFieldDescriptorAt(DWORD i, CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR **out)
  {
    if (i >= F_COUNT || !out) return E_INVALIDARG;
    CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR *d = (CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR *)CoTaskMemAlloc(sizeof *d);
    if (!d) return E_OUTOFMEMORY;
    ZeroMemory(d, sizeof *d);
    d->dwFieldID = i;
    const wchar_t *label = L"TwinDesk";
    switch (i) {
      case F_TILE: d->cpft = CPFT_TILE_IMAGE; d->guidFieldType = CPFG_CREDENTIAL_PROVIDER_LOGO; break;
      case F_TITLE: d->cpft = CPFT_LARGE_TEXT; d->guidFieldType = CPFG_CREDENTIAL_PROVIDER_LABEL; label = L"TwinDesk Biometric unlock"; break;
      case F_STATUS: d->cpft = CPFT_SMALL_TEXT; label = L"Status"; break;
      default: d->cpft = CPFT_SUBMIT_BUTTON; label = L"Unlock"; break;
    }
    HRESULT hr = Dup(label, &d->pszLabel);
    if (FAILED(hr)) { CoTaskMemFree(d); return hr; }
    *out = d;
    return S_OK;
  }

  IFACEMETHODIMP GetCredentialCount(DWORD *count, DWORD *def, BOOL *autoLogon)
  {
    EnterCriticalSection(&cs_);
    *count = (DWORD)creds_.size();
    *def = CREDENTIAL_PROVIDER_NO_DEFAULT;
    *autoLogon = FALSE;
    for (DWORD i = 0; i < creds_.size(); i++) {
      if (creds_[i]->Ready()) { *def = i; *autoLogon = TRUE; break; } // the phone said yes: sign in now
      if (creds_[i]->Ask() && *def == CREDENTIAL_PROVIDER_NO_DEFAULT) *def = i; // the default: shown, it asks
    }
    LeaveCriticalSection(&cs_);
    return S_OK;
  }
  IFACEMETHODIMP GetCredentialAt(DWORD i, ICredentialProviderCredential **out)
  {
    EnterCriticalSection(&cs_);
    HRESULT hr = E_INVALIDARG;
    if (i < creds_.size() && out) { *out = creds_[i]; (*out)->AddRef(); hr = S_OK; }
    LeaveCriticalSection(&cs_);
    return hr;
  }

  // A tile for each person the service offers it to (a phone set up and in reach).
  IFACEMETHODIMP SetUserArray(ICredentialProviderUserArray *users)
  {
    Clear();
    if (!users) return S_OK;
    std::wstring signedIn = SessionUserSid();
    DWORD n = 0;
    users->GetCount(&n);
    for (DWORD i = 0; i < n && i < 32; i++) {
      ICredentialProviderUser *u = NULL;
      if (FAILED(users->GetAt(i, &u)) || !u) continue;
      PWSTR sid = NULL;
      if (SUCCEEDED(u->GetSid(&sid)) && sid) {
        // At the lock screen only the one signed in to this session; at the login screen anyone.
        if (signedIn.empty() || lstrcmpiW(signedIn.c_str(), sid) == 0) Offer(sid);
        CoTaskMemFree(sid);
      }
      u->Release();
    }
    return S_OK;
  }

  // The tile signs in now: LogonUI asks GetCredentialCount again and finds it ready.
  void Changed()
  {
    ICredentialProviderEvents *e;
    UINT_PTR ctx;
    EnterCriticalSection(&cs_);
    e = events_;
    ctx = ctx_;
    if (e) e->AddRef();
    LeaveCriticalSection(&cs_);
    if (e) { e->CredentialsChanged(ctx); e->Release(); }
  }

 private:
  void Offer(const std::wstring &sid)
  {
    Pipe p;
    if (!p.Open()) return;
    std::string line;
    if (!p.Write("{\"op\":\"watch\",\"sid\":" + JsonQuote(Narrow(sid)) + "}") || !p.Read(line, 1500) || !JsonTrue(line, "tile")) return;
    std::string names;
    JsonStr(line, "name", names);
    Credential *c = new (std::nothrow) Credential(this, sid, cpus_, Widen(names), JsonTrue(line, "ask"));
    if (!c) return;
    EnterCriticalSection(&cs_);
    creds_.push_back(c);
    LeaveCriticalSection(&cs_);
  }

  void Clear()
  {
    EnterCriticalSection(&cs_);
    std::vector<Credential *> old;
    old.swap(creds_);
    LeaveCriticalSection(&cs_);
    for (Credential *c : old) c->Release();
  }

  // The phone's own Unlock: the service says ready, the tile takes the password and signs in.
  void StartWatch()
  {
    if (watch_) return;
    stopWatch_ = false;
    AddRef();
    watch_ = CreateThread(NULL, 0, WatchThread, this, 0, NULL);
    if (!watch_) Release();
  }
  void StopWatch()
  {
    stopWatch_ = true;
    if (watch_) { WaitForSingleObject(watch_, 2000); CloseHandle(watch_); watch_ = NULL; }
  }
  static DWORD WINAPI WatchThread(void *arg)
  {
    Provider *self = (Provider *)arg;
    while (!self->stopWatch_) {
      std::vector<Credential *> list;
      EnterCriticalSection(&self->cs_);
      for (Credential *c : self->creds_) { c->AddRef(); list.push_back(c); }
      LeaveCriticalSection(&self->cs_);
      for (Credential *c : list) {
        if (!self->stopWatch_ && !c->Ready()) {
          Pipe p;
          std::string line;
          if (p.Open() && p.Write("{\"op\":\"watch\",\"sid\":" + JsonQuote(Narrow(c->Sid())) + "}") && p.Read(line, 1500)) {
            ULONGLONG until = GetTickCount64() + 1500;
            while (!self->stopWatch_ && GetTickCount64() < until) {
              if (p.Read(line, 200) && JsonTrue(line, "ready")) { c->Start(); break; } // takes the approved password
            }
          }
        }
        c->Release();
      }
      for (int i = 0; i < 4 && !self->stopWatch_; i++) Sleep(250);
    }
    self->Release();
    return 0;
  }

  LONG refs_;
  CRITICAL_SECTION cs_;
  CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus_ = CPUS_LOGON;
  ICredentialProviderEvents *events_ = NULL;
  UINT_PTR ctx_ = 0;
  std::vector<Credential *> creds_;
  HANDLE watch_ = NULL;
  volatile bool stopWatch_ = false;
};

void Credential::Got(const std::string &user, const std::string &domain, std::string &password)
{
  EnterCriticalSection(&cs_);
  user_ = Widen(user);
  domain_ = Widen(domain);
  Wipe(password_);
  password_ = Widen(password);
  have_ = true;
  LeaveCriticalSection(&cs_);
  Wipe(password);
  Status(L"Unlocking…");
  prov_->Changed();
}

// ---- COM ----

class Factory : public IClassFactory {
 public:
  IFACEMETHODIMP_(ULONG) AddRef() { return 2; }
  IFACEMETHODIMP_(ULONG) Release() { return 1; }
  IFACEMETHODIMP QueryInterface(REFIID riid, void **ppv)
  {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IClassFactory) { *ppv = static_cast<IClassFactory *>(this); return S_OK; }
    *ppv = NULL;
    return E_NOINTERFACE;
  }
  IFACEMETHODIMP CreateInstance(IUnknown *outer, REFIID riid, void **ppv)
  {
    if (outer) return CLASS_E_NOAGGREGATION;
    Provider *p = new (std::nothrow) Provider();
    if (!p) return E_OUTOFMEMORY;
    HRESULT hr = p->QueryInterface(riid, ppv);
    p->Release();
    return hr;
  }
  IFACEMETHODIMP LockServer(BOOL lock) { if (lock) InterlockedIncrement(&g_refs); else InterlockedDecrement(&g_refs); return S_OK; }
};

static Factory g_factory;

STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, void **ppv)
{
  if (clsid != CLSID_TwinDeskUnlock) return CLASS_E_CLASSNOTAVAILABLE;
  return g_factory.QueryInterface(riid, ppv);
}

STDAPI DllCanUnloadNow() { return g_refs > 0 ? S_FALSE : S_OK; }

BOOL WINAPI DllMain(HINSTANCE inst, DWORD why, LPVOID)
{
  if (why == DLL_PROCESS_ATTACH) { g_inst = inst; DisableThreadLibraryCalls(inst); }
  return TRUE;
}
