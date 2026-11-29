/* TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
 * Biometric unlock (docs/full-kvm.md), the Full KVM build only: pam_twindesk.so, first in the login
 * screen's PAM service (gdm-password, lightdm, sddm: install.sh unlock-add puts it there as
 *   auth sufficient pam_twindesk.so
 * and takes it out again). It asks the Full KVM service (linux/fullkvm/service.js, root) over
 * /run/twindesk/unlock.sock, which only root may open, whether the person's phone confirms with its
 * fingerprint or Face ID:
 *   → {"user":"<name>","service":"<pam service>"}\n
 *   ← {"wait":"<phone names>"}\n   (asking: we show it)   ← {"ok":true}\n or {"ok":false}\n
 * Yes: PAM_SUCCESS. Anything else (no service, no phone set up or in reach, declined, 30 s, an error):
 * PAM_IGNORE, and the password is asked as before. It never reads or keeps a password.
 *   gcc -O2 -Wall -fPIC -shared pam_twindesk.c -o pam_twindesk.so -lpam
 */
#define _GNU_SOURCE
#include <errno.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#define PAM_SM_AUTH
#include <security/pam_appl.h>
#include <security/pam_modules.h>

#define SOCK_PATH "/run/twindesk/unlock.sock"
#define WAIT_MS 30000

static long now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000L + t.tv_nsec / 1000000L;
}

static void info(pam_handle_t *pamh, const char *text) {
  const struct pam_conv *conv = NULL;
  if (pam_get_item(pamh, PAM_CONV, (const void **)&conv) != PAM_SUCCESS || !conv || !conv->conv) return;
  struct pam_message m = { PAM_TEXT_INFO, text };
  const struct pam_message *mp = &m;
  struct pam_response *r = NULL;
  conv->conv(1, &mp, &r, conv->appdata_ptr);
  if (r) { free(r->resp); free(r); }
}

/* A JSON string value, written plainly (the service escapes nothing we accept). */
static int user_ok(const char *u) {
  if (!u || !*u || strlen(u) > 64) return 0;
  for (const char *p = u; *p; p++)
    if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || *p == '.' || *p == '_' || *p == '-' || *p == '@')) return 0;
  return 1;
}

/* Where the value of "key" starts in one JSON line (past the colon and any spaces), or NULL. */
static const char *value_of(const char *line, const char *key) {
  char k[32];
  snprintf(k, sizeof k, "\"%s\"", key);
  const char *p = strstr(line, k);
  if (!p) return NULL;
  p += strlen(k);
  while (*p == ' ') p++;
  if (*p++ != ':') return NULL;
  while (*p == ' ') p++;
  return p;
}

/* The phone names out of {"wait":"…"}, made printable, into out. */
static void wait_names(const char *line, char *out, size_t n) {
  const char *p = value_of(line, "wait");
  size_t j = 0;
  if (p && *p == '"') for (p++; *p && *p != '"' && j + 1 < n; p++) if ((unsigned char)*p >= 0x20 && *p != '\\') out[j++] = *p;
  out[j] = 0;
}

PAM_EXTERN int pam_sm_authenticate(pam_handle_t *pamh, int flags, int argc, const char **argv) {
  (void)flags; (void)argc; (void)argv;
  const char *user = NULL;
  if (pam_get_user(pamh, &user, NULL) != PAM_SUCCESS || !user_ok(user)) return PAM_IGNORE;
  struct stat st;
  if (stat(SOCK_PATH, &st) != 0 || st.st_uid != 0) return PAM_IGNORE; /* no service, or not root's */

  int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (fd < 0) return PAM_IGNORE;
  struct sockaddr_un a;
  memset(&a, 0, sizeof a);
  a.sun_family = AF_UNIX;
  strncpy(a.sun_path, SOCK_PATH, sizeof a.sun_path - 1);
  if (connect(fd, (struct sockaddr *)&a, sizeof a) != 0) { close(fd); return PAM_IGNORE; }

  const char *service = NULL;
  pam_get_item(pamh, PAM_SERVICE, (const void **)&service);
  char q[256];
  int len = snprintf(q, sizeof q, "{\"user\":\"%s\",\"service\":\"%s\"}\n", user, (service && user_ok(service)) ? service : "");
  if (len <= 0 || write(fd, q, (size_t)len) != len) { close(fd); return PAM_IGNORE; }

  char buf[1024];
  size_t have = 0;
  int result = PAM_IGNORE;
  long until = now_ms() + WAIT_MS;
  for (;;) {
    long left = until - now_ms();
    if (left <= 0) break;
    struct pollfd p = { fd, POLLIN, 0 };
    int r = poll(&p, 1, (int)left);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) break;
    ssize_t got = read(fd, buf + have, sizeof buf - 1 - have);
    if (got <= 0) break;
    have += (size_t)got;
    buf[have] = 0;
    char *nl;
    int over = 0;
    while ((nl = strchr(buf, '\n')) != NULL) {
      *nl = 0;
      const char *ok = value_of(buf, "ok");
      if (ok && strncmp(ok, "true", 4) == 0) { result = PAM_SUCCESS; over = 1; }
      else if (ok) { over = 1; }
      else if (value_of(buf, "wait")) {
        char names[200], text[300];
        wait_names(buf, names, sizeof names);
        snprintf(text, sizeof text, "Confirm on %s with your fingerprint or Face ID", names[0] ? names : "your phone");
        info(pamh, text);
      }
      size_t used = (size_t)(nl - buf) + 1;
      memmove(buf, nl + 1, have - used + 1);
      have -= used;
      if (over) break;
    }
    if (over) break;
    if (have >= sizeof buf - 1) break;
  }
  close(fd);
  return result;
}

PAM_EXTERN int pam_sm_setcred(pam_handle_t *pamh, int flags, int argc, const char **argv) {
  (void)pamh; (void)flags; (void)argc; (void)argv;
  return PAM_SUCCESS; /* as pam_fprintd: nothing to set, and an all-ignored stack would fail the login */
}
