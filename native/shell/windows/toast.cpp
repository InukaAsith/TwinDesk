// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' notifications. It knows the app by its AppUserModelID, which needs a name in the registry (or a shortcut in the
// Start menu). Microsoft's compiler only: MinGW hasn't these headers.
#include "shell.h"
#include <windows.data.xml.dom.h>
#include <windows.ui.notifications.h>
#include <wrl/event.h>
#include <wrl/wrappers/corewrappers.h>

namespace td {

using namespace ABI::Windows::UI::Notifications;
using namespace ABI::Windows::Data::Xml::Dom;
using namespace ABI::Windows::Foundation;
using Microsoft::WRL::Callback;
using Microsoft::WRL::Wrappers::HString;
using Microsoft::WRL::Wrappers::HStringReference;

struct Toasts::Data {
  Shell &shell;
  Said said;
  struct One {
    ComPtr<IToastNotification> toast;
    std::string file; // its picture
  };
  std::map<int, One> all;
  ComPtr<IToastNotifier> notifier;
  std::string as; // the name the notifier is for

  Data(Shell &s, Said fn) : shell(s), said(std::move(fn)) {}
  ~Data() {
    for (const auto &x : all) forget(x.second);
  }
  static void forget(const One &o) {
    if (!o.file.empty()) DeleteFileW(wide(o.file).c_str());
  }
  void gone(int id) {
    const auto x = all.find(id);
    if (x != all.end()) forget(x->second), all.erase(x);
  }
  HRESULT ready() {
    const std::string id = shell.id.empty() ? "TwinDesk.Native" : shell.id;
    if (notifier && as == id) return S_OK;
    const std::wstring n = wide(shell.name);
    RegSetKeyValueW(HKEY_CURRENT_USER, (L"Software\\Classes\\AppUserModelId\\" + wide(id)).c_str(), L"DisplayName", REG_SZ, n.c_str(), DWORD((n.size() + 1) * sizeof(wchar_t)));
    ComPtr<IToastNotificationManagerStatics> m;
    HRESULT r = RoGetActivationFactory(HStringReference(RuntimeClass_Windows_UI_Notifications_ToastNotificationManager).Get(), IID_PPV_ARGS(&m));
    HString s;
    s.Set(wide(id).c_str());
    if (SUCCEEDED(r)) r = m->CreateToastNotifierWithId(s.Get(), notifier.ReleaseAndGetAddressOf());
    if (SUCCEEDED(r)) as = id;
    return r;
  }
};

static std::string escaped(const std::string &s) {
  std::string o;
  for (const char c : s) {
    if (c == '&') o += "&amp;";
    else if (c == '<') o += "&lt;";
    else if (c == '>') o += "&gt;";
    else if (c == '"') o += "&quot;";
    else if (static_cast<unsigned char>(c) >= 32 || c == '\n' || c == '\t') o += c;
  }
  return o;
}
static std::string text(const HString &s) {
  UINT32 n = 0;
  const wchar_t *w = s.GetRawBuffer(&n);
  return narrow({w, n});
}

Toasts::Toasts(Shell &s, Said said) : d_(std::make_shared<Data>(s, std::move(said))) {}
Toasts::~Toasts() = default;

void Toasts::show(const Json &m) {
  const int id = m["id"].i();
  Data::One one;
  std::string xml = m["xml"].s();
  if (xml.empty()) {
    std::string picture, actions;
    if (const std::string b = un64(m["icon"].s()); !b.empty()) {
      wchar_t dir[MAX_PATH + 1], file[MAX_PATH + 1];
      if (GetTempPathW(MAX_PATH, dir) && GetTempFileNameW(dir, L"td", 0, file)) {
        one.file = narrow(file);
        const HANDLE h = CreateFileW(file, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_TEMPORARY, nullptr);
        DWORD n;
        if (h != INVALID_HANDLE_VALUE) WriteFile(h, b.data(), DWORD(b.size()), &n, nullptr), CloseHandle(h);
        picture = "<image placement=\"appLogoOverride\" src=\"" + escaped(one.file) + "\"/>";
      }
    }
    if (m["reply"]) actions = "<input id=\"reply\" type=\"text\" placeHolderContent=\"" + escaped(m["reply"].s()) + "\"/><action content=\"Reply\" arguments=\"reply\" hint-inputId=\"reply\"/>";
    int n = 0;
    for (const Json &a : m["actions"].list()) actions += "<action content=\"" + escaped(a.s()) + "\" arguments=\"a" + std::to_string(n++) + "\"/>";
    if (actions.empty() && m["stay"]) actions = "<action activationType=\"system\" arguments=\"dismiss\" content=\"\"/>"; // one that stays has to have a button
    xml = "<toast launch=\"click\"" + std::string(m["stay"] ? " scenario=\"reminder\"" : "") + "><visual><binding template=\"ToastGeneric\">" + picture + "<text>" + escaped(m["title"].s()) + "</text><text>" + escaped(m["body"].s()) + "</text></binding></visual>" +
          (actions.empty() ? "" : "<actions>" + actions + "</actions>") + (m["silent"] ? "<audio silent=\"true\"/>" : "") + "</toast>";
  }

  ComPtr<IInspectable> made;
  ComPtr<IXmlDocumentIO> io;
  ComPtr<IXmlDocument> doc;
  ComPtr<IToastNotificationFactory> f;
  HString s;
  s.Set(wide(xml).c_str());
  HRESULT r = d_->ready();
  if (SUCCEEDED(r)) r = RoActivateInstance(HStringReference(RuntimeClass_Windows_Data_Xml_Dom_XmlDocument).Get(), &made);
  if (SUCCEEDED(r)) r = made.As(&io);
  if (SUCCEEDED(r)) r = io->LoadXml(s.Get());
  if (SUCCEEDED(r)) r = made.As(&doc);
  if (SUCCEEDED(r)) r = RoGetActivationFactory(HStringReference(RuntimeClass_Windows_UI_Notifications_ToastNotification).Get(), IID_PPV_ARGS(&f));
  if (SUCCEEDED(r)) r = f->CreateToastNotification(doc.Get(), &one.toast);
  if (SUCCEEDED(r)) {
    // They come on a thread of Windows'.
    const Shell *shell = &d_->shell;
    const IToastNotification *which = one.toast.Get();
    const auto tell = [shell, weak = std::weak_ptr<Data>(d_), id, which](const char *what, int n, std::string text) {
      shell->post([weak, id, which, what, n, text = std::move(text)] {
        const auto d = weak.lock();
        if (!d) return;
        const auto x = d->all.find(id);
        if (x == d->all.end() || x->second.toast.Get() != which) return; // one there was before
        d->said(id, what, n, text);
        if (*what == 'f' || (*what == 'c' && what[2] == 'o')) d->gone(id); // failed, close
      });
    };
    EventRegistrationToken t;
    one.toast->add_Activated(Callback<ITypedEventHandler<ToastNotification *, IInspectable *>>([tell](IToastNotification *, IInspectable *a) {
      ComPtr<IToastActivatedEventArgs> e;
      ComPtr<IToastActivatedEventArgs2> e2;
      HString h, said;
      if (a && SUCCEEDED(a->QueryInterface(IID_PPV_ARGS(&e)))) e->get_Arguments(h.GetAddressOf());
      const std::string args = text(h);
      if (args == "reply") {
        ComPtr<Collections::IPropertySet> set;
        ComPtr<Collections::IMap<HSTRING, IInspectable *>> map;
        ComPtr<IInspectable> v;
        ComPtr<IPropertyValue> p;
        if (SUCCEEDED(a->QueryInterface(IID_PPV_ARGS(&e2))) && SUCCEEDED(e2->get_UserInput(&set)) && SUCCEEDED(set.As(&map)) && SUCCEEDED(map->Lookup(HStringReference(L"reply").Get(), &v)) && SUCCEEDED(v.As(&p))) p->GetString(said.GetAddressOf());
        tell("reply", 0, text(said));
      } else if (args.size() > 1 && args[0] == 'a' && isdigit(static_cast<unsigned char>(args[1]))) tell("action", atoi(args.c_str() + 1), "");
      else tell("click", 0, "");
      return S_OK;
    }).Get(), &t);
    one.toast->add_Dismissed(Callback<ITypedEventHandler<ToastNotification *, ToastDismissedEventArgs *>>([tell](IToastNotification *, IToastDismissedEventArgs *) { return tell("close", 0, ""), S_OK; }).Get(), &t);
    one.toast->add_Failed(Callback<ITypedEventHandler<ToastNotification *, ToastFailedEventArgs *>>([tell](IToastNotification *, IToastFailedEventArgs *) { return tell("failed", 0, "Windows didn't show it"), S_OK; }).Get(), &t);
    r = d_->notifier->Show(one.toast.Get());
  }
  if (FAILED(r)) {
    Data::forget(one);
    char why[48];
    snprintf(why, sizeof why, "no notifications here (%08lx)", static_cast<unsigned long>(r));
    return d_->said(id, "failed", 0, why);
  }
  d_->gone(id); // the same one again
  d_->all[id] = std::move(one);
  d_->said(id, "show", 0, "");
}

void Toasts::close(int id) {
  const auto x = d_->all.find(id);
  if (x != d_->all.end() && d_->notifier) d_->notifier->Hide(x->second.toast.Get());
}

} // namespace td
