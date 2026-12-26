// SPDX-License-Identifier: GPL-3.0-only
// Run as /init in a disposable VM with devtmpfs, evdev and uinput. No host input devices.
// Boot with i8042=off and an initramfs containing /dev and /uinput.ko (if modular).
// Add /helper and its dynamic libraries to test a release binary instead of grab_all directly.
// cc -static -O2 -ffunction-sections -Wl,--gc-sections dev/wl-locks.c -o init -lm
#include "../src/wl.c"
#include <sys/mount.h>
#include <sys/reboot.h>
#include <sys/syscall.h>

double now_ms(void) { return 0; }

static void finish(int ok) {
  printf("wl-locks: %s\n", ok ? "PASS" : "FAIL");
  reboot(RB_POWER_OFF);
  _exit(!ok);
}

#define CHECK(x) do { if (!(x)) { printf("failed: %s (%s)\n", #x, strerror(errno)); finish(0); } } while (0)

static void keyboard(int id) {
  int fd = open("/dev/uinput", O_WRONLY | O_NONBLOCK);
  CHECK(fd >= 0);
  CHECK(ioctl(fd, UI_SET_EVBIT, EV_KEY) == 0);
  CHECK(ioctl(fd, UI_SET_EVBIT, EV_LED) == 0);
  const int keys[] = { KEY_A, KEY_Z, KEY_SPACE, KEY_NUMLOCK, KEY_KP2 };
  for (size_t i = 0; i < sizeof keys / sizeof *keys; ++i) CHECK(ioctl(fd, UI_SET_KEYBIT, keys[i]) == 0);
  for (int i = LED_NUML; i <= LED_SCROLLL; ++i) CHECK(ioctl(fd, UI_SET_LEDBIT, i) == 0);
  struct uinput_setup us = { .id.bustype = BUS_USB };
  snprintf(us.name, sizeof us.name, "Test keyboard %d", id);
  CHECK(ioctl(fd, UI_DEV_SETUP, &us) == 0);
  CHECK(ioctl(fd, UI_DEV_CREATE) == 0);
}

static unsigned long lights(int fd) {
  unsigned long bits = 0;
  CHECK(ioctl(fd, EVIOCGLED(sizeof bits), &bits) >= 0);
  return bits & 7;
}

// Optionally exercise a packaged helper in the same guest, via its normal command channel.
static FILE *commands, *responses;

static void response(const char *expected) {
  char line[512];
  CHECK(fgets(line, sizeof line, responses));
  CHECK(strstr(line, expected));
}

static void start_helper(void) {
  int in[2], out[2];
  CHECK(pipe(in) == 0 && pipe(out) == 0);
  pid_t pid = fork();
  CHECK(pid >= 0);
  if (pid == 0) {
    dup2(in[0], STDIN_FILENO);
    dup2(out[1], STDOUT_FILENO);
    close(in[1]);
    close(out[0]);
    setenv("MACSHARE_HELPER_BACKEND", "uinput", 1);
    execl("/helper", "helper", (char *)NULL);
    _exit(1);
  }
  close(in[0]);
  close(out[1]);
  commands = fdopen(in[1], "w");
  responses = fdopen(out[0], "r");
  CHECK(commands && responses);
  response("\"ready\"");
}

static void capture(int on) {
  if (!commands) {
    grab_all(on);
    for (int i = 0; i < nin; ++i) CHECK(ins[i].grabbed == on);
    return;
  }
  fprintf(commands, "{\"cmd\":\"capture\",\"on\":%s,\"mouse\":false,\"keyboard\":true,\"id\":1}\n", on ? "true" : "false");
  fflush(commands);
  response("\"ok\":true");
  if (on) for (int i = 0; i < nin; ++i) CHECK(ioctl(ins[i].fd, EVIOCGRAB, 1) < 0 && errno == EBUSY);
}

static void cycle(int mask) {
  unsigned long before[MAX_IN];
  for (int i = 0; i < nin; ++i) {
    int fd = open(ins[i].path, O_RDWR | O_NONBLOCK);
    CHECK(fd >= 0);
    int wanted = (mask + i) & 7;
    for (int code = LED_NUML; code <= LED_SCROLLL; ++code) uemit(fd, EV_LED, code, (wanted >> code) & 1);
    usyn(fd);
    before[i] = lights(fd);
    CHECK(before[i] == (unsigned)wanted);
    close(fd);
  }
  capture(1);
  capture(0);
  for (int i = 0; i < nin; ++i) {
    unsigned long after = lights(ins[i].fd);
    if (after != before[i]) {
      printf("%s: before=%lu after=%lu\n", ins[i].path, before[i], after);
      finish(0);
    }
    struct input_event ev;
    while (read(ins[i].fd, &ev, sizeof ev) == sizeof ev) CHECK(ev.type != EV_KEY);
  }
}

int main(void) {
  if (getpid() != 1) return 77;
  setbuf(stdout, NULL);
  CHECK(mount("devtmpfs", "/dev", "devtmpfs", 0, NULL) == 0);
  CHECK(mkdir("/proc", 0755) == 0);
  CHECK(mount("proc", "/proc", "proc", 0, NULL) == 0);
  if (access("/dev/uinput", F_OK)) {
    int fd = open("/uinput.ko", O_RDONLY);
    CHECK(fd >= 0);
    CHECK(syscall(SYS_finit_module, fd, "", 0) == 0);
    close(fd);
  }
  keyboard(1);
  keyboard(2);
  scan();
  printf("wl-locks: %d keyboards\n", nin);
  CHECK(nin == 2);
  for (int i = 0; i < nin; ++i) {
    char name[128] = "";
    CHECK(ioctl(ins[i].fd, EVIOCGNAME(sizeof name), name) >= 0);
    CHECK(!strncmp(name, "Test keyboard ", 14));
  }
  if (access("/helper", X_OK) == 0) start_helper();
  for (int i = 1; i <= 32; ++i) cycle(i);
  printf("wl-locks: 32 cycles, %s\n", commands ? "packaged helper" : "native functions");
  finish(1);
}
