// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ancs.c and ble.c without the rest of the helper, for ancs-test.py. The iPhone's INFO, read over a Bluetooth
// socket, comes from a file instead ($ANCS_INFO; built with --wrap=ble_phone_info).
#include "helper.h"
#include <glib.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>

static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
void emit(const char *line) {
  pthread_mutex_lock(&mu);
  puts(line);
  fflush(stdout);
  pthread_mutex_unlock(&mu);
}

char *__wrap_ble_phone_info(const char *dev, int secure) {
  (void)dev; (void)secure;
  gchar *text = NULL;
  const char *file = g_getenv("ANCS_INFO");
  g_file_get_contents(file ? file : "/tmp/ancs-info", &text, NULL, NULL);
  return text;
}

int main(void) {
  static char line[65536];
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\n")] = 0;
    if (!ancs_handle(line)) ble_handle(line);
  }
  ancs_shutdown();
  return 0;
}
