// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plays macOS's plug-in host for test/unit.js: loads the add-on's file and runs its mechanism once, as macOS does.
// host <TwinDeskUnlock.bundle>: prints "allow <ms>" or "deny <ms>".
#include <Security/AuthorizationPlugin.h>
#include <dlfcn.h>
#include <stdio.h>
#include <time.h>
static int result = -1;
static OSStatus SetResult(AuthorizationEngineRef e, AuthorizationResult r) { result = (int)r; return 0; }
static OSStatus Nothing(AuthorizationEngineRef e) { return 0; }
int main(int n, char **a) {
  char p[1024];
  snprintf(p, sizeof p, "%s/Contents/MacOS/TwinDeskUnlock", n > 1 ? a[1] : "");
  void *h = dlopen(p, RTLD_NOW);
  OSStatus (*make)(const AuthorizationCallbacks *, AuthorizationPluginRef *, const AuthorizationPluginInterface **) = h ? dlsym(h, "AuthorizationPluginCreate") : NULL;
  if (!make) { puts("not-loaded 0"); return 1; }
  AuthorizationCallbacks cb = { .version = kAuthorizationCallbacksVersion, .SetResult = SetResult, .DidDeactivate = Nothing };
  AuthorizationPluginRef plugin; const AuthorizationPluginInterface *i; AuthorizationMechanismRef m;
  if (make(&cb, &plugin, &i) || i->MechanismCreate(plugin, NULL, "ask", &m)) return 1;
  unsigned long long t = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW);
  i->MechanismInvoke(m);
  printf("%s %llu\n", result == kAuthorizationResultAllow ? "allow" : "deny", (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) - t) / 1000000);
  i->MechanismDeactivate(m); i->MechanismDestroy(m); i->PluginDestroy(plugin);
  return 0;
}
