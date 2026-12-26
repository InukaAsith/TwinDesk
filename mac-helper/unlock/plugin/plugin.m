// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDeskUnlock.bundle: the lock screen add-on (docs/mac-unlock.md), a macOS authorization plug-in. macOS runs it
// as root when someone tries to unlock, while TwinDesk's entry is in the lock screen's rule. It asks the unlock
// service (service/main.swift) whether there is a yes right now, and says no to anything but a clear yes: no
// service, a service that isn't root's, an answer it doesn't know, or none within WAIT_MS.
// Its own answer doesn't open the lock (service/Rule.swift). It never reads or keeps a password.
#import <Foundation/Foundation.h>
#include <Security/AuthorizationPlugin.h>
#include <fcntl.h>
#include <os/log.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#define WAIT_MS 2500
#ifdef TD_TEST /* test/unit.js: never in the real add-on (build.sh) */
#define RUN_DIR getenv("TD_RUN")
#define OWNER getuid()
#else
#define RUN_DIR "/var/run/twindesk-unlock"
#define OWNER 0
#endif

static const AuthorizationCallbacks *cb;
typedef struct { AuthorizationEngineRef engine; } Mechanism;

static long now_ms(void) { return (long)(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1000000); }

static BOOL root_only(const char *path, mode_t type, mode_t others) {
  struct stat st;
  return lstat(path, &st) == 0 && (st.st_mode & S_IFMT) == type && st.st_uid == OWNER && !(st.st_mode & others);
}

// Waits until fd is ready, and says whether it is before `until`.
static BOOL ready(int fd, short what, long until) {
  for (;;) {
    long left = until - now_ms();
    if (left <= 0) return NO;
    struct pollfd p = { fd, what, 0 };
    int r = poll(&p, 1, (int)left);
    if (r < 0 && errno == EINTR) continue;
    return r > 0;
  }
}

static BOOL ask(void) {
  static const char q[] = "{\"cmd\":\"take\"}\n", yes[] = "{\"ok\":true}\n";
  long until = now_ms() + WAIT_MS;
  const char *dir = RUN_DIR;
  struct sockaddr_un a = { .sun_family = AF_UNIX };
  if (!dir || snprintf(a.sun_path, sizeof a.sun_path, "%s/ask.sock", dir) >= (int)sizeof a.sun_path) return NO;
  if (!root_only(dir, S_IFDIR, 022) || !root_only(a.sun_path, S_IFSOCK, 077)) return NO;

  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return NO;
  BOOL ok = NO;
  int one = 1, err = 0;
  socklen_t len = sizeof err;
  uid_t uid = (uid_t)-1;
  gid_t gid;
  char buf[64];
  size_t have = 0;
  fcntl(fd, F_SETFD, FD_CLOEXEC);
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
  if (fcntl(fd, F_SETFL, O_NONBLOCK) != 0) goto out;
  if (connect(fd, (struct sockaddr *)&a, sizeof a) != 0) {
    if (errno != EINPROGRESS || !ready(fd, POLLOUT, until)) goto out;
    if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &len) != 0 || err) goto out;
  }
  if (getpeereid(fd, &uid, &gid) != 0 || uid != OWNER) goto out; // who answers: root's service, nobody else
  if (write(fd, q, sizeof q - 1) != (ssize_t)(sizeof q - 1)) goto out;
  while (have < sizeof yes - 1) {
    if (!ready(fd, POLLIN, until)) goto out;
    ssize_t n = read(fd, buf + have, sizeof yes - 1 - have);
    if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
    if (n <= 0) goto out;
    have += (size_t)n;
  }
  ok = memcmp(buf, yes, sizeof yes - 1) == 0;
out:
  close(fd);
  return ok;
}

static OSStatus PluginDestroy(AuthorizationPluginRef p) { return errAuthorizationSuccess; }
static OSStatus Create(AuthorizationPluginRef p, AuthorizationEngineRef e, AuthorizationMechanismId id, AuthorizationMechanismRef *out) {
  Mechanism *m = calloc(1, sizeof *m);
  if (!m) return errAuthorizationInternal;
  m->engine = e;
  *out = m;
  return errAuthorizationSuccess;
}
static OSStatus Invoke(AuthorizationMechanismRef ref) {
  BOOL ok = ask();
  os_log(os_log_create("org.twindesk.unlock", "add-on"), "asked: %{public}s", ok ? "yes" : "no");
  return cb->SetResult(((Mechanism *)ref)->engine, ok ? kAuthorizationResultAllow : kAuthorizationResultDeny);
}
static OSStatus Deactivate(AuthorizationMechanismRef ref) { return cb->DidDeactivate(((Mechanism *)ref)->engine); }
static OSStatus Destroy(AuthorizationMechanismRef ref) { free(ref); return errAuthorizationSuccess; }

static const AuthorizationPluginInterface interface = { kAuthorizationPluginInterfaceVersion, PluginDestroy, Create, Invoke, Deactivate, Destroy };

__attribute__((visibility("default")))
OSStatus AuthorizationPluginCreate(const AuthorizationCallbacks *callbacks, AuthorizationPluginRef *out, const AuthorizationPluginInterface **outInterface) {
  cb = callbacks;
  *out = (AuthorizationPluginRef)&interface;
  *outInterface = &interface;
  return errAuthorizationSuccess;
}
