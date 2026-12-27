// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pbap.c alone, for dev/map-test.py: lines in, events out.
#include "helper.h"
#include <glib.h>
#include <stdio.h>
#include <string.h>

void emit(const char *line) {
  static GMutex m;
  g_mutex_lock(&m);
  puts(line);
  fflush(stdout);
  g_mutex_unlock(&m);
}

int main(void) {
  static char line[1 << 16];
  while (fgets(line, sizeof line, stdin)) { line[strcspn(line, "\n")] = 0; pbap_handle(line); }
  return 0;
}
