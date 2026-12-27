// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's contacts and call history over classic Bluetooth, as a car reads them (Phone Book Access), through
// BlueZ's obexd on the session bus; the same command and events as windows-helper's Pbap.cs:
//   pbapPull {addr, what: "pb" | "cch"} -> events pbap.data {what, n, text (vCard 3.0, in parts)}, then
//   pbap.done {what, parts} or pbap.failed {what, why: away|refused|none|<message>}
// Read once when asked, on a thread of its own. obexd writes the answer to a file: in the user's runtime folder
// (memory, theirs only), gone as soon as it's read.
#include "helper.h"
#include <string.h>
#ifdef HAVE_BLE
#include <gio/gio.h>
#include <glib/gstdio.h>
#include <stdio.h>
#include <stdlib.h>

#define OBEX "org.bluez.obex"
#define PART 24000 // bytes an event
#define MAX_BYTES (24 * 1024 * 1024)
#define SESSION_MS 60000 // the iPhone may ask its person first
#define PULL_S 90

typedef struct { char *addr, *what; } Ask;
typedef struct { GHashTable *ended; } Wait; // transfer path -> "complete" | "error"

static void jesc(GString *s, const char *v, gsize n) {
  g_string_append_c(s, '"');
  for (gsize i = 0; i < n; i++) {
    unsigned char c = (unsigned char)v[i];
    if (c == '"' || c == '\\') { g_string_append_c(s, '\\'); g_string_append_c(s, (char)c); }
    else if (c < 0x20) g_string_append_printf(s, "\\u%04x", c);
    else g_string_append_c(s, (char)c);
  }
  g_string_append_c(s, '"');
}

static void failed(const char *what, const char *why) {
  fprintf(stderr, "[pbap] %s: %s\n", what, why);
  GString *s = g_string_new("{\"event\":\"pbap.failed\",\"what\":");
  jesc(s, what, strlen(what));
  g_string_append(s, ",\"why\":");
  jesc(s, why, strlen(why));
  g_string_append_c(s, '}');
  emit(s->str);
  g_string_free(s, TRUE);
}

// obexd's error in the words the app knows.
static char *reason(GError *e) {
  char *m = g_ascii_strdown(e->message, -1);
  const char *w = NULL;
  if (g_error_matches(e, G_DBUS_ERROR, G_DBUS_ERROR_SERVICE_UNKNOWN) || g_error_matches(e, G_DBUS_ERROR, G_DBUS_ERROR_NAME_HAS_NO_OWNER) || strstr(m, "serviceunknown") || strstr(m, "not provided by any")) w = "obexd is missing (the bluez-obexd package)";
  else if (strstr(m, "forbidden") || strstr(m, "unauthorized") || strstr(m, "not authorized") || strstr(m, "0x41") || strstr(m, "0x43") || strstr(m, "not acceptable") || strstr(m, "service unavailable") || strstr(m, "permission")) w = "refused";
  else if (strstr(m, "host is down") || strstr(m, "unreachable") || strstr(m, "timed out") || strstr(m, "timeout")) w = "away";
  else if (strstr(m, "unable to find service")) w = "none";
  char *out = w ? g_strdup(w) : g_strndup(g_dbus_error_strip_remote_error(e) ? e->message : e->message, 200);
  g_free(m);
  return out;
}

static void on_props(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *sig, GVariant *args, gpointer data) {
  (void)c; (void)sender; (void)iface; (void)sig;
  const char *of = NULL, *st = NULL;
  GVariant *changed = NULL;
  g_variant_get(args, "(&s@a{sv}@as)", &of, &changed, NULL);
  if (!strcmp(of, OBEX ".Transfer1") && g_variant_lookup(changed, "Status", "&s", &st) && (!strcmp(st, "complete") || !strcmp(st, "error")))
    g_hash_table_insert(((Wait *)data)->ended, g_strdup(path), g_strdup(st));
  g_variant_unref(changed);
}

static gboolean tick(gpointer data) { (void)data; return G_SOURCE_CONTINUE; }

// -> NULL and *text, or why not (g_free it)
static char *read_book(const char *addr, const char *what, char **text, gsize *len) {
  unsigned b[6];
  char mac[18];
  if (sscanf(addr, "%2x%2x%2x%2x%2x%2x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) return g_strdup("none");
  snprintf(mac, sizeof mac, "%02X:%02X:%02X:%02X:%02X:%02X", b[0] & 255, b[1] & 255, b[2] & 255, b[3] & 255, b[4] & 255, b[5] & 255);
  GError *e = NULL;
  char *why = NULL, *dir = NULL, *file = NULL, *session = NULL;
  GMainContext *ctx = g_main_context_get_thread_default();
  GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &e);
  if (!bus) { why = g_strdup(e->message); g_error_free(e); return why; }
  Wait w = { g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free) };
  guint sub = g_dbus_connection_signal_subscribe(bus, OBEX, "org.freedesktop.DBus.Properties", "PropertiesChanged", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_props, &w, NULL);
  GVariantBuilder o;
  g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
  g_variant_builder_add(&o, "{sv}", "Target", g_variant_new_string("pbap"));
  GVariant *r = g_dbus_connection_call_sync(bus, OBEX, "/org/bluez/obex", OBEX ".Client1", "CreateSession", g_variant_new("(sa{sv})", mac, &o), G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE, SESSION_MS, NULL, &e);
  if (!r) goto done;
  g_variant_get(r, "(o)", &session);
  g_variant_unref(r);
  r = g_dbus_connection_call_sync(bus, OBEX, session, OBEX ".PhonebookAccess1", "Select", g_variant_new("(ss)", "int", what), NULL, G_DBUS_CALL_FLAGS_NONE, 30000, NULL, &e);
  if (!r) goto done;
  g_variant_unref(r);
  dir = g_build_filename(g_get_user_runtime_dir(), "twindesk-pbap-XXXXXX", NULL);
  if (!g_mkdtemp_full(dir, 0700)) { why = g_strdup("no runtime folder"); g_free(dir); dir = NULL; goto done; }
  file = g_build_filename(dir, "book.vcf", NULL);
  g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
  g_variant_builder_add(&o, "{sv}", "Format", g_variant_new_string("vcard30"));
  r = g_dbus_connection_call_sync(bus, OBEX, session, OBEX ".PhonebookAccess1", "PullAll", g_variant_new("(sa{sv})", file, &o), G_VARIANT_TYPE("(oa{sv})"), G_DBUS_CALL_FLAGS_NONE, 30000, NULL, &e);
  if (!r) goto done;
  char *transfer = NULL;
  g_variant_get(r, "(oa{sv})", &transfer, NULL);
  g_variant_unref(r);
  GSource *beat = g_timeout_source_new(500); // so the wait below ends in time
  g_source_set_callback(beat, tick, NULL, NULL);
  g_source_attach(beat, ctx);
  gint64 until = g_get_monotonic_time() + (gint64)PULL_S * G_USEC_PER_SEC;
  const char *st = NULL;
  while (!(st = g_hash_table_lookup(w.ended, transfer)) && g_get_monotonic_time() < until) g_main_context_iteration(ctx, TRUE);
  g_source_destroy(beat);
  g_source_unref(beat);
  if (!st) why = g_strdup("timeout");
  else if (strcmp(st, "complete")) why = g_strdup("refused"); // the session was let in, the phone book wasn't
  else {
    GStatBuf sb;
    if (g_stat(file, &sb) == 0 && sb.st_size > MAX_BYTES) why = g_strdup("too large");
    else if (!g_file_get_contents(file, text, len, &e)) { why = g_strdup(e->message); g_clear_error(&e); }
  }
  g_free(transfer);
done:
  if (e) { why = reason(e); g_error_free(e); }
  if (session) {
    r = g_dbus_connection_call_sync(bus, OBEX, "/org/bluez/obex", OBEX ".Client1", "RemoveSession", g_variant_new("(o)", session), NULL, G_DBUS_CALL_FLAGS_NONE, 5000, NULL, NULL);
    if (r) g_variant_unref(r);
    g_free(session);
  }
  if (file) { g_unlink(file); g_free(file); }
  if (dir) { g_rmdir(dir); g_free(dir); }
  g_dbus_connection_signal_unsubscribe(bus, sub);
  while (g_main_context_iteration(ctx, FALSE)) { }
  g_hash_table_destroy(w.ended);
  g_object_unref(bus);
  return why;
}

static gpointer pull(gpointer data) {
  static GMutex one; // a phone takes one reader at a time
  Ask *a = data;
  g_mutex_lock(&one);
  GMainContext *ctx = g_main_context_new();
  g_main_context_push_thread_default(ctx);
  char *raw = NULL;
  gsize rawn = 0;
  char *why = read_book(a->addr, a->what, &raw, &rawn);
  g_main_context_pop_thread_default(ctx);
  g_main_context_unref(ctx);
  if (why) failed(a->what, why);
  else {
    char *text = g_utf8_make_valid(raw, (gssize)rawn);
    gsize n = strlen(text), at = 0;
    int part = 0;
    while (at < n) {
      gsize take = MIN((gsize)PART, n - at);
      while (at + take < n && ((unsigned char)text[at + take] & 0xc0) == 0x80) take--; // whole characters
      GString *s = g_string_new("{\"event\":\"pbap.data\",\"what\":");
      jesc(s, a->what, strlen(a->what));
      g_string_append_printf(s, ",\"n\":%d,\"text\":", part++);
      jesc(s, text + at, take);
      g_string_append_c(s, '}');
      emit(s->str);
      g_string_free(s, TRUE);
      at += take;
    }
    char end[96];
    snprintf(end, sizeof end, "{\"event\":\"pbap.done\",\"what\":\"%s\",\"parts\":%d}", a->what, part);
    emit(end);
    g_free(text);
  }
  g_free(raw);
  g_free(why);
  g_mutex_unlock(&one);
  g_free(a->addr);
  g_free(a->what);
  g_free(a);
  return NULL;
}
#endif

int pbap_handle(const char *line) {
  if (!strstr(line, "\"cmd\":\"pbapPull\"")) return 0;
  JObj *c = json_parse(line);
  const char *what = strcmp(jstr(c, "what", "pb"), "cch") ? "pb" : "cch";
#ifdef HAVE_BLE
  Ask *a = g_new0(Ask, 1);
  a->addr = g_strdup(jstr(c, "addr", ""));
  a->what = g_strdup(what);
  g_thread_unref(g_thread_new("pbap", pull, a));
#else
  emit(!strcmp(what, "pb") ? "{\"event\":\"pbap.failed\",\"what\":\"pb\",\"why\":\"no Bluetooth in this helper\"}" : "{\"event\":\"pbap.failed\",\"what\":\"cch\",\"why\":\"no Bluetooth in this helper\"}");
#endif
  json_free(c);
  return 1;
}
