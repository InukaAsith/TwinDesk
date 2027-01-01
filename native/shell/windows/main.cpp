// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-shell [--app=<folder>] [arguments]: the windows here, the app's engine in a process beside it.
#include "shelfwindow.h"
#include "window.h"
#include <shellapi.h>
#include <shlobj.h>

namespace td {

constexpr UINT kPosted = WM_APP + 1;

Window *Shell::window(const Json &which) const {
  const auto x = windows.find(which.i());
  return x == windows.end() ? nullptr : x->second.get();
}
HWND Shell::hwnd(const Json &which) const {
  if (const auto s = shelves.find(which.i()); s != shelves.end()) return s->second->hwnd();
  const Window *w = window(which);
  return w ? w->hwnd() : nullptr;
}
void Shell::post(std::function<void()> fn) const {
  auto *p = new std::function<void()>(std::move(fn));
  // The window's list of messages has an end; the engine waits for its place in it.
  while (!PostMessageW(hidden, kPosted, 0, reinterpret_cast<LPARAM>(p))) {
    if (GetLastError() != ERROR_NOT_ENOUGH_QUOTA) return void(delete p);
    Sleep(1);
  }
}

void Shell::answer(const Json &m, Json v) {
  if (m["s"]) engine->answer(std::move(v));
  else if (m["i"]) engine->result(m["i"], std::move(v));
}

static System *gSystem;
static bool gLog;

void Shell::on(const Json &m) {
  const std::string &op = m["op"].s();
  Json out;
  bool answered = false;
  if (op == "win.new") windows[m["id"].i()] = std::make_unique<Window>(*this, m);
  else if (op == "win.gone") {
    // Out of the list first: ending a window says things to it.
    const auto x = windows.find(m["id"].i());
    if (x == windows.end()) return;
    const auto w = std::move(x->second);
    windows.erase(x);
  } else if (op.rfind("win.", 0) == 0) {
    if (Window *w = window(m["id"])) {
      w->on(op, m, out);
      answered = op == "win.eval";
    } else if (m["i"]) answered = true, engine->failed(m["i"], "the window is gone");
  } else if (op == "shelf.new") shelves[m["id"].i()] = std::make_shared<ShelfWindow>(*this, m);
  else if (op == "shelf.gone") {
    if (const auto x = shelves.find(m["id"].i()); x != shelves.end()) {
      const auto s = std::move(x->second);
      shelves.erase(x);
    }
  } else if (op.rfind("shelf.", 0) == 0) {
    if (const auto x = shelves.find(m["id"].i()); x != shelves.end()) std::shared_ptr<ShelfWindow>(x->second)->on(op, m);
  } else if (op == "windows") {
    Json l = Json::List{};
    for (const auto &[n, w] : windows) l.push(w->told());
    out = Json{{"list", l}, {"blind", false}};
  } else if (op == "bye") {
    code = m["code"].i(), again = m["again"];
    shelves.clear(), windows.clear(); // gone at once; the engine ends by itself
  } else if (!gSystem || (!gSystem->on(op, m, out, answered) && gLog)) fprintf(stderr, "[shell] not here: %s\n", op.c_str());
  if (!answered) answer(m, std::move(out));
}

static LRESULT CALLBACK hears(HWND w, UINT m, WPARAM a, LPARAM b) {
  if (m == kPosted) {
    const std::unique_ptr<std::function<void()>> fn(reinterpret_cast<std::function<void()> *>(b));
    (*fn)();
    return 0;
  }
  LRESULT r = 0;
  return gSystem && gSystem->said(m, a, b, r) ? r : DefWindowProcW(w, m, a, b);
}

static std::wstring env(const wchar_t *name) {
  wchar_t b[32768];
  const DWORD n = GetEnvironmentVariableW(name, b, 32768);
  return n && n < 32768 ? std::wstring(b, n) : L"";
}
static bool there(const std::string &p) { return GetFileAttributesW(wide(p).c_str()) != INVALID_FILE_ATTRIBUTES; }
// path, and what comes after it on the command line. wait: for its end, with its answer.
static int run(const std::vector<std::string> &command, bool wait) {
  std::wstring line;
  for (const auto &x : command) quote(line, wide(x));
  STARTUPINFOW s{};
  s.cb = sizeof s, s.dwFlags = STARTF_USESTDHANDLES;
  s.hStdInput = GetStdHandle(STD_INPUT_HANDLE), s.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE), s.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  if (!wait) s.dwFlags = 0;
  PROCESS_INFORMATION p{};
  if (!CreateProcessW(nullptr, line.data(), nullptr, nullptr, wait, wait ? CREATE_NO_WINDOW : 0, nullptr, nullptr, &s, &p)) return 127;
  DWORD code = 0;
  if (wait) WaitForSingleObject(p.hProcess, INFINITE), GetExitCodeProcess(p.hProcess, &code);
  CloseHandle(p.hThread), CloseHandle(p.hProcess);
  return int(code);
}
static int fail(const std::string &why) {
  fprintf(stderr, "%s\n", why.c_str());
  if (env(L"TWINDESK_SHELL_QUIET").empty()) MessageBoxW(nullptr, wide(why).c_str(), L"TwinDesk", MB_ICONERROR);
  return 1;
}

static int start() {
  int argc = 0;
  wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  wchar_t self[32768];
  GetModuleFileNameW(nullptr, self, 32768);
  const std::string exe = narrow(self), here = exe.substr(0, exe.find_last_of('\\'));
  std::string app;
  // TwinDesk without Node.js: "<this program's name> Engine.exe" beside it, or --engine= (native/engine/app.cpp).
  std::string own = exe.substr(0, exe.size() - 4) + " Engine.exe";
  if (!there(own)) own.clear();
  std::vector<std::string> rest;
  for (int k = 1; k < argc; k++) {
    const std::string a = narrow(argv[k]);
    if (a.rfind("--app=", 0) == 0) app = a.substr(6);
    else if (a.rfind("--engine=", 0) == 0) own = a.substr(9);
    else rest.push_back(a);
  }
  LocalFree(argv);
  // A package: this program, node and app\ in one folder. A checkout: node\ here, any Node.js.
  // An installed one: resources\app, as the installers before have it.
  const std::string root = here + (there(here + "\\resources\\app\\windows\\package.json") ? "\\resources\\app" : "\\app");
  const bool packaged = app.empty() && there(root + "\\windows\\package.json");
  const std::string js = packaged ? root + "\\native\\shell\\node" : here + "\\..\\node";
  const std::string node = there(here + "\\node.exe") ? here + "\\node.exe" : !env(L"TWINDESK_NODE").empty() ? narrow(env(L"TWINDESK_NODE")) : "node.exe";
  // As Electron with ELECTRON_RUN_AS_NODE: what TwinDesk starts of itself (fullkvm).
  if (!env(L"ELECTRON_RUN_AS_NODE").empty()) {
    SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", nullptr);
    rest.insert(rest.begin(), node);
    return run(rest, true);
  }
  if (packaged) app = root + "\\windows";
  else if (app.empty() && !rest.empty() && rest[0][0] != '-') app = rest[0], rest.erase(rest.begin());
  if (app.empty()) return fail("twindesk-shell --app=<folder>");
  gLog = !env(L"TWINDESK_SHELL_LOG").empty();

  if (FAILED(OleInitialize(nullptr))) return fail("TwinDesk: no COM");
  WNDCLASSW c{};
  c.lpfnWndProc = hears, c.hInstance = GetModuleHandleW(nullptr), c.lpszClassName = L"TwinDeskShell";
  RegisterClassW(&c);
  int code;
  Json again;
  {
    Shell shell;
    shell.hidden = CreateWindowExW(WS_EX_TOOLWINDOW, c.lpszClassName, L"", WS_POPUP, 0, 0, 0, 0, nullptr, nullptr, c.hInstance, nullptr);
    System system(shell);
    gSystem = &system;
    std::vector<std::string> command = own.empty() ? std::vector<std::string>{node, js + "\\start.js", app} : std::vector<std::string>{own, app};
    command.insert(command.end(), rest.begin(), rest.end());
    std::vector<std::string> env{"TWINDESK_SHELL=" + exe};
    if (packaged) env.push_back("TWINDESK_PACKAGED=1");
    Engine engine(command, env, [&shell](std::function<void()> f) { shell.post(std::move(f)); });
    if (!engine.ok()) return fail("TwinDesk: " + command[0] + " didn't start");
    shell.engine = &engine;
    engine.on = [&](Json m) { shell.on(m); };
    engine.ended = [&](int s) { shell.shelves.clear(), shell.windows.clear(), shell.code = s, PostQuitMessage(0); };
    MSG m;
    while (GetMessageW(&m, nullptr, 0, 0) > 0) TranslateMessage(&m), DispatchMessageW(&m);
    code = shell.code, again = shell.again;
    Window::closeBrowser();
    gSystem = nullptr;
  }
  if (again) {
    std::vector<std::string> a{again["exe"].s()};
    for (const Json &x : again["args"].list()) a.push_back(x.s());
    run(a, false);
  }
  OleUninitialize();
  return code;
}

} // namespace td

int WINAPI wWinMain(HINSTANCE, HINSTANCE, wchar_t *, int) { return td::start(); }
