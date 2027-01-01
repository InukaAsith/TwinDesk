// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The speakers through WASAPI, and this PC's sound without TwinDesk's own: Windows' process loopback (build 20348 on, so Windows 11
// in practice), as windows-helper's SoundCapture.cs takes it. Older: all of the default speaker's, as today through Chromium.
#include "../sound.h"
#include <atomic>
#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <avrt.h>
#include <devicetopology.h>
#include <mmdeviceapi.h>
#include <thread>
#include <tlhelp32.h>
#include <wrl/client.h>
#include <wrl/implements.h>
#include <initguid.h> // the next one's key is made here
#include <functiondiscoverykeys_devpkey.h>

namespace td {

using namespace Microsoft::WRL;

namespace {

struct Com {
  const HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  ~Com() { if (SUCCEEDED(hr)) CoUninitialize(); }
};
std::string utf8(const wchar_t *w) {
  if (!w) return "";
  std::string s(size_t(std::max(1, WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr))) - 1, 0);
  WideCharToMultiByte(CP_UTF8, 0, w, -1, s.data(), int(s.size()) + 1, nullptr, nullptr);
  return s;
}
std::wstring wide(const std::string &s) {
  std::wstring w(size_t(std::max(1, MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, nullptr, 0))) - 1, 0);
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, w.data(), int(w.size()) + 1);
  return w;
}
std::string why(const char *what, HRESULT hr) {
  char b[100];
  snprintf(b, sizeof b, "%s failed (0x%08lX)", what, static_cast<unsigned long>(hr));
  return b;
}
ComPtr<IMMDeviceEnumerator> enumerator() {
  ComPtr<IMMDeviceEnumerator> e;
  CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&e));
  return e;
}
std::string idOf(IMMDevice *d) {
  LPWSTR w = nullptr;
  if (!d || FAILED(d->GetId(&w))) return "";
  const std::string s = utf8(w);
  CoTaskMemFree(w);
  return s;
}
// What Chromium puts behind the name: the other side tells a headset by it (soundroute sameHeadset).
std::string suffix(IMMDevice *d) {
  ComPtr<IDeviceTopology> t;
  ComPtr<IConnector> c;
  LPWSTR w = nullptr;
  if (FAILED(d->Activate(__uuidof(IDeviceTopology), CLSCTX_ALL, nullptr, &t)) || FAILED(t->GetConnector(0, &c)) || FAILED(c->GetDeviceIdConnectedTo(&w))) return "";
  std::string s = utf8(w);
  CoTaskMemFree(w);
  for (char &x : s) x = char(tolower(uint8_t(x)));
  if (s.find("#bth") != std::string::npos || s.find("\\bth") != std::string::npos) return " (Bluetooth)";
  const size_t v = s.find("vid_"), p = s.find("pid_");
  return v != std::string::npos && p != std::string::npos ? " (" + s.substr(v + 4, 4) + ":" + s.substr(p + 4, 4) + ")" : "";
}
WAVEFORMATEX format(bool floats) {
  WAVEFORMATEX f{};
  f.wFormatTag = floats ? WAVE_FORMAT_IEEE_FLOAT : WAVE_FORMAT_PCM, f.nChannels = 2, f.nSamplesPerSec = kSoundRate, f.wBitsPerSample = floats ? 32 : 16;
  f.nBlockAlign = WORD(f.nChannels * f.wBitsPerSample / 8), f.nAvgBytesPerSec = f.nSamplesPerSec * f.nBlockAlign;
  return f;
}
constexpr DWORD kConvert = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
constexpr REFERENCE_TIME kBuffer = 200000; // 20 ms

// The threads of a stream: `run` until it's told to stop.
class Stream : public SoundStream {
public:
  ~Stream() override { end(), CloseHandle(ready_); }
  bool dead() const override { return dead_; }

protected:
  void begin(std::function<void()> run) {
    thread_ = std::thread([run] {
      const Com com;
      DWORD n = 0;
      const HANDLE t = AvSetMmThreadCharacteristicsW(L"Pro Audio", &n);
      run();
      if (t) AvRevertMmThreadCharacteristics(t);
    });
  }
  void end() {
    stop_ = true;
    SetEvent(ready_);
    if (thread_.joinable()) thread_.join();
  }
  const HANDLE ready_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  std::atomic<bool> stop_{false}, dead_{false};

private:
  std::thread thread_;
};

class Playing final : public Stream {
public:
  Playing(std::string id, SoundSystem::Pull pull, std::function<void()> changed) : id_(wide(id)), pull_(std::move(pull)), changed_(std::move(changed)) {
    begin([this] {
      while (!stop_) {
        once();
        if (stop_) return;
        if (!id_.empty()) return dead_ = true, changed_(); // that speaker went
        for (int k = 0; k < 5 && !stop_ && !again_; k++) Sleep(100); // the default one: is there another?
      }
    });
  }
  ~Playing() override { end(); }
  void defaultChanged() {
    if (id_.empty()) again_ = true, SetEvent(ready_);
  }

private:
  // Windows 10's shorter periods, some 5 ms instead of 10, where the speaker's driver has them and it plays what we have as it is.
  // How many frames in one; 0: not here, and `c` is none.
  static UINT32 quick(IMMDevice *d, ComPtr<IAudioClient> &c) {
    ComPtr<IAudioClient3> x;
    if (FAILED(d->Activate(__uuidof(IAudioClient3), CLSCTX_ALL, nullptr, &x))) return 0;
    WAVEFORMATEX *mix = nullptr;
    if (FAILED(x->GetMixFormat(&mix)) || !mix) return 0;
    UINT32 usual = 0, step = 0, least = 0, longest = 0, n = 0;
    const bool same = mix->nSamplesPerSec == DWORD(kSoundRate) && mix->nChannels == 2 && mix->wBitsPerSample == 32; // Windows mixes in floats
    if (same && SUCCEEDED(x->GetSharedModeEnginePeriod(mix, &usual, &step, &least, &longest)) && step) {
      n = std::max(least, (UINT32(kSoundRate / 200) + step - 1) / step * step);
      if (n >= usual || n > longest || FAILED(x->InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, n, mix, nullptr))) n = 0;
    }
    CoTaskMemFree(mix);
    if (n) c = x;
    return n;
  }
  void once() {
    again_ = false;
    const auto e = enumerator();
    ComPtr<IMMDevice> d;
    ComPtr<IAudioClient> c;
    ComPtr<IAudioRenderClient> r;
    const WAVEFORMATEX f = format(true);
    UINT32 size = 0;
    if (!e || FAILED(id_.empty() ? e->GetDefaultAudioEndpoint(eRender, eConsole, &d) : e->GetDevice(id_.c_str(), &d))) return;
    const UINT32 period = quick(d.Get(), c);
    if ((!period && (FAILED(d->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, c.ReleaseAndGetAddressOf())) ||
        FAILED(c->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | kConvert, kBuffer, 0, &f, nullptr)))) || FAILED(c->SetEventHandle(ready_)) || FAILED(c->GetBufferSize(&size)) ||
        FAILED(c->GetService(IID_PPV_ARGS(&r))))
      return;
    REFERENCE_TIME late = 0;
    c->GetStreamLatency(&late);
    bool begun = false;
    UINT32 most = period ? std::min(size, period * 2) : size; // kept ready: more once it has run dry twice in ten seconds
    int64_t since = 0, dryAt = -1000000000;
    while (!stop_ && !again_) {
      UINT32 has = 0;
      if (FAILED(c->GetCurrentPadding(&has))) break;
      if (const int64_t now = soundClock(); begun && !has && most < size && now - since > 1000000) {
        if (now - dryAt < 10000000) most = std::min(size, most * 2), dryAt = -1000000000;
        else dryAt = now;
      }
      BYTE *b = nullptr;
      if (most > has) {
        if (FAILED(r->GetBuffer(most - has, &b))) break;
        pull_(reinterpret_cast<float *>(b), most - has, int64_t(has) * 1000000 / kSoundRate + late / 10);
        if (FAILED(r->ReleaseBuffer(most - has, 0))) break;
      }
      if (!begun && FAILED(c->Start())) break;
      if (!begun) begun = true, since = soundClock();
      WaitForSingleObject(ready_, 200);
    }
    c->Stop();
  }
  const std::wstring id_;
  const SoundSystem::Pull pull_;
  const std::function<void()> changed_;
  std::atomic<bool> again_{false};
};

class Activated final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, FtmBase, IActivateAudioInterfaceCompletionHandler> {
public:
  STDMETHOD(ActivateCompleted)(IActivateAudioInterfaceAsyncOperation *) override { return SetEvent(done), S_OK; }
  ~Activated() override { CloseHandle(done); }
  const HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
};

DWORD build() {
  using Get = LONG(WINAPI *)(OSVERSIONINFOW *);
  OSVERSIONINFOW v{};
  v.dwOSVersionInfoSize = sizeof v;
  const auto get = reinterpret_cast<Get>(reinterpret_cast<void *>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion")));
  return get && get(&v) == 0 ? v.dwBuildNumber : 0;
}
DWORD parent() {
  DWORD out = 0;
  const HANDLE s = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  PROCESSENTRY32W p{};
  p.dwSize = sizeof p;
  if (s != INVALID_HANDLE_VALUE) for (BOOL on = Process32FirstW(s, &p); on; on = Process32NextW(s, &p)) if (p.th32ProcessID == GetCurrentProcessId()) out = p.th32ParentProcessID;
  if (s != INVALID_HANDLE_VALUE) CloseHandle(s);
  return out;
}

class Capturing final : public Stream {
public:
  Capturing(DWORD without, SoundSystem::Got got, std::function<void(const std::string &)> failed) : got_(std::move(got)) {
    begin([this, without, failed] {
      const std::string e = once(without);
      if (!stop_) dead_ = true, failed(e);
    });
  }
  ~Capturing() override { end(); }

private:
  std::string once(DWORD without) {
    ComPtr<IAudioClient> c;
    HRESULT hr;
    const bool process = without && build() >= 20348;
    if (process) {
      AUDIOCLIENT_ACTIVATION_PARAMS a{};
      a.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
      a.ProcessLoopbackParams.TargetProcessId = without, a.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE;
      PROPVARIANT v{};
      v.vt = VT_BLOB, v.blob.cbSize = sizeof a, v.blob.pBlobData = reinterpret_cast<BYTE *>(&a);
      const auto h = Make<Activated>();
      ComPtr<IActivateAudioInterfaceAsyncOperation> op;
      if (FAILED(hr = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &v, h.Get(), &op))) return why("ActivateAudioInterfaceAsync", hr);
      if (WaitForSingleObject(h->done, 5000) != WAIT_OBJECT_0) return "Windows didn't open the sound capture";
      ComPtr<IUnknown> u;
      HRESULT got = E_FAIL;
      if (FAILED(hr = op->GetActivateResult(&got, &u)) || FAILED(hr = got) || FAILED(hr = u.As(&c))) return why("Activate", hr);
    } else {
      const auto e = enumerator();
      ComPtr<IMMDevice> d;
      if (!e || FAILED(hr = e->GetDefaultAudioEndpoint(eRender, eConsole, &d))) return "Windows gave no system sound";
      if (FAILED(hr = d->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, &c))) return why("Activate", hr);
    }
    const WAVEFORMATEX f = format(!process); // 16 bits are what the process loopback takes
    if (FAILED(hr = c->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | kConvert, kBuffer, 0, &f, nullptr))) return why("Initialize", hr);
    if (FAILED(hr = c->SetEventHandle(ready_))) return why("SetEventHandle", hr);
    ComPtr<IAudioCaptureClient> r;
    if (FAILED(hr = c->GetService(IID_PPV_ARGS(&r)))) return why("GetService", hr);
    if (FAILED(hr = c->Start())) return why("Start", hr);
    std::vector<float> b;
    while (!stop_) {
      WaitForSingleObject(ready_, 200);
      UINT32 n = 0;
      while (!stop_ && SUCCEEDED(hr = r->GetNextPacketSize(&n)) && n) {
        BYTE *p = nullptr;
        DWORD flags = 0;
        if (FAILED(hr = r->GetBuffer(&p, &n, &flags, nullptr, nullptr))) break;
        b.assign(size_t(n) * 2, 0.f);
        if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) {
          if (process) for (size_t k = 0; k < b.size(); k++) b[k] = float(reinterpret_cast<const int16_t *>(p)[k]) / 32768.f;
          else memcpy(b.data(), p, b.size() * 4);
        }
        r->ReleaseBuffer(n);
        if (n) got_(b.data(), n);
      }
      if (FAILED(hr)) return why("The capture", hr);
    }
    c->Stop();
    return "";
  }
  const SoundSystem::Got got_;
};

class Told final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IMMNotificationClient> {
public:
  explicit Told(std::function<void(bool def)> f) : f_(std::move(f)) {}
  STDMETHOD(OnDeviceStateChanged)(LPCWSTR, DWORD) override { return f_(false), S_OK; }
  STDMETHOD(OnDeviceAdded)(LPCWSTR) override { return f_(false), S_OK; }
  STDMETHOD(OnDeviceRemoved)(LPCWSTR) override { return f_(false), S_OK; }
  STDMETHOD(OnDefaultDeviceChanged)(EDataFlow flow, ERole role, LPCWSTR) override { return flow == eRender && role == eConsole ? f_(true) : void(), S_OK; }
  STDMETHOD(OnPropertyValueChanged)(LPCWSTR, const PROPERTYKEY) override { return S_OK; }

private:
  const std::function<void(bool)> f_;
};

class Wasapi final : public SoundSystem {
public:
  explicit Wasapi(std::function<void()> changed) : changed_(std::move(changed)), e_(enumerator()) {
    told_ = Make<Told>([this](bool def) {
      if (def) {
        std::lock_guard<std::mutex> l(lock_);
        for (const auto &w : playing_) if (const auto p = w.lock()) p->defaultChanged();
      }
      changed_();
    });
    if (e_) e_->RegisterEndpointNotificationCallback(told_.Get());
  }
  ~Wasapi() override {
    if (e_) e_->UnregisterEndpointNotificationCallback(told_.Get());
  }

  std::vector<Speaker> speakers() override {
    std::vector<Speaker> l;
    ComPtr<IMMDeviceCollection> c;
    ComPtr<IMMDevice> def;
    UINT n = 0;
    if (!e_ || FAILED(e_->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &c)) || FAILED(c->GetCount(&n))) return l;
    e_->GetDefaultAudioEndpoint(eRender, eConsole, &def);
    const std::string first = idOf(def.Get());
    for (UINT k = 0; k < n; k++) {
      ComPtr<IMMDevice> d;
      ComPtr<IPropertyStore> p;
      if (FAILED(c->Item(k, &d))) continue;
      PROPVARIANT v{};
      std::string name;
      if (SUCCEEDED(d->OpenPropertyStore(STGM_READ, &p)) && SUCCEEDED(p->GetValue(PKEY_Device_FriendlyName, &v)) && v.vt == VT_LPWSTR) name = utf8(v.pwszVal);
      PropVariantClear(&v);
      const std::string id = idOf(d.Get());
      if (!id.empty()) l.push_back({id, name + suffix(d.Get()), id == first});
    }
    return l;
  }

  std::unique_ptr<SoundStream> play(const std::string &id, Pull pull) override {
    struct Held final : SoundStream {
      std::shared_ptr<Playing> p;
      bool dead() const override { return p->dead(); }
    };
    auto h = std::make_unique<Held>();
    h->p = std::make_shared<Playing>(id, std::move(pull), changed_);
    std::lock_guard<std::mutex> l(lock_);
    playing_.erase(std::remove_if(playing_.begin(), playing_.end(), [](const auto &w) { return w.expired(); }), playing_.end());
    playing_.push_back(h->p);
    return h;
  }

  // Without TwinDesk's: what the engine started, this program too, is of its tree. what: another's number.
  std::unique_ptr<SoundStream> capture(const std::string &what, Got got, std::function<void(const std::string &)> failed) override {
    const DWORD other = strtoul(what.c_str(), nullptr, 10);
    return std::make_unique<Capturing>(other ? other : parent(), std::move(got), std::move(failed));
  }

private:
  const Com com_;
  const std::function<void()> changed_;
  const ComPtr<IMMDeviceEnumerator> e_;
  ComPtr<Told> told_;
  std::mutex lock_;
  std::vector<std::weak_ptr<Playing>> playing_;
};

} // namespace

void SoundSystem::known() {}
std::unique_ptr<SoundSystem> SoundSystem::make(std::function<void()> changed) { return std::make_unique<Wasapi>(std::move(changed)); }

} // namespace td
