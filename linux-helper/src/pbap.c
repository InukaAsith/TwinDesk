// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's contacts and call history over classic Bluetooth, as a car reads them (Phone Book Access), through
// BlueZ's obexd on the session bus; the same command and events as windows-helper's Pbap.cs:
//   pbapPull {addr, what: "pb" | "cch"} -> events pbap.data {what, n, text (vCard 3.0, in parts)}, then
//   pbap.done {what, parts} or pbap.failed {what, why: away|refused|none|<message>}
// And its text messages, answered from the Messages page (Message Access; shared/ancstext.js), as windows-helper's Map.cs:
//   mapList {n, addr}      -> map.list {n, items: [{who, from, text, at}]}
//   mapSend {n, addr, msg} -> map.sent {n}; either map.failed {n, why, maybe}. msg: the bMessage, base64.
// The steps with obexd for messages are Tether's (MIT, THIRD_PARTY_NOTICES), tried on iPhones.
// Read once when asked, on a thread of its own. obexd writes the answer to a file: in the user's runtime folder
// (memory, theirs only), gone as soon as it's read.
#include "helper.h"
#include <stdio.h>
#include <string.h>
#ifdef HAVE_BLE
#include <gio/gio.h>
#include <glib/gstdio.h>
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

// ---- messages ----

#define MAP_S 60 // all of one ask, so an answer the app gave up on is never sent later
#define MAP_LIST 60

typedef struct { char *addr, *msg; double n; } MapAsk;

static int left_ms(gint64 until, int most) { gint64 l = (until - g_get_monotonic_time()) / 1000; return l < 1 ? 1 : l < most ? (int)l : most; }

static GVariant *obex(GDBusConnection *bus, const char *path, const char *iface, const char *m, GVariant *args, const char *type, gint64 until, int most, GError **e) {
  return g_dbus_connection_call_sync(bus, OBEX, path, iface, m, args, type ? G_VARIANT_TYPE(type) : NULL, G_DBUS_CALL_FLAGS_NONE, left_ms(until, most), NULL, e);
}

static gboolean map_folder(GDBusConnection *bus, const char *session, const char *to, gint64 until, GError **e) {
  GVariant *r = obex(bus, session, OBEX ".MessageAccess1", "SetFolder", g_variant_new("(s)", to), NULL, until, 15000, e);
  if (r) g_variant_unref(r);
  return r != NULL;
}

static GVariant *map_inbox(GDBusConnection *bus, const char *session, const char *folder, gint64 until, GError **e) {
  GVariantBuilder o;
  g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
  g_variant_builder_add(&o, "{sv}", "MaxCount", g_variant_new_uint16(MAP_LIST));
  return obex(bus, session, OBEX ".MessageAccess1", "ListMessages", g_variant_new("(sa{sv})", folder, &o), "(a{oa{sv}})", until, 45000, e);
}

static void map_items(GVariant *r, GString *out) {
  GVariantIter *all = NULL;
  GVariant *p = NULL;
  g_variant_get(r, "(a{oa{sv}})", &all);
  static const char *const F[][2] = { { "who", "Sender" }, { "from", "SenderAddress" }, { "text", "Subject" }, { "at", "Timestamp" } };
  int n = 0;
  while (g_variant_iter_next(all, "{&o@a{sv}}", NULL, &p)) {
    g_string_append(out, n++ ? ",{" : "{");
    for (int i = 0; i < 4; i++) {
      const char *v = "";
      g_variant_lookup(p, F[i][1], "&s", &v);
      g_string_append_printf(out, "%s\"%s\":", i ? "," : "", F[i][0]);
      jesc(out, v, strlen(v));
    }
    g_string_append_c(out, '}');
    g_variant_unref(p);
  }
  g_variant_iter_free(all);
}

// -> NULL when it's done, or why not (g_free it); *maybe: it went to the iPhone and no word came back.
static char *map_do(const char *addr, const guchar *msg, gsize len, GString *items, gboolean *maybe) {
  unsigned b[6];
  char mac[18];
  if (sscanf(addr, "%2x%2x%2x%2x%2x%2x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) return g_strdup("none");
  snprintf(mac, sizeof mac, "%02X:%02X:%02X:%02X:%02X:%02X", b[0] & 255, b[1] & 255, b[2] & 255, b[3] & 255, b[4] & 255, b[5] & 255);
  GError *e = NULL;
  char *why = NULL, *dir = NULL, *file = NULL, *session = NULL, *transfer = NULL;
  gint64 until = g_get_monotonic_time() + (gint64)MAP_S * G_USEC_PER_SEC;
  GMainContext *ctx = g_main_context_get_thread_default();
  GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &e);
  if (!bus) { why = g_strdup(e->message); g_error_free(e); return why; }
  Wait w = { g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free) };
  guint sub = g_dbus_connection_signal_subscribe(bus, OBEX, "org.freedesktop.DBus.Properties", "PropertiesChanged", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_props, &w, NULL);
  GVariantBuilder o;
  g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
  g_variant_builder_add(&o, "{sv}", "Target", g_variant_new_string("map"));
  GVariant *r = obex(bus, "/org/bluez/obex", OBEX ".Client1", "CreateSession", g_variant_new("(sa{sv})", mac, &o), "(o)", until, 45000, &e);
  if (!r) goto done;
  g_variant_get(r, "(o)", &session);
  g_variant_unref(r);
  // obexd walks from the root: "msg" or "inbox" alone isn't a step there.
  if (!map_folder(bus, session, "telecom/msg", until, &e)) { fprintf(stderr, "[map] folder: %s\n", e->message); g_clear_error(&e); }
  if (!msg) {
    r = map_inbox(bus, session, "inbox", until, &e);
    if (!r) { // some answer only for the folder they stand in
      GError *e2 = NULL;
      if (map_folder(bus, session, "inbox", until, &e2)) { g_clear_error(&e); r = map_inbox(bus, session, "", until, &e); }
      g_clear_error(&e2);
    }
    if (!r) goto done;
    map_items(r, items);
    g_variant_unref(r);
    goto done;
  }
  dir = g_build_filename(g_get_user_runtime_dir(), "twindesk-map-XXXXXX", NULL);
  if (!g_mkdtemp_full(dir, 0700)) { why = g_strdup("no runtime folder"); g_free(dir); dir = NULL; goto done; }
  file = g_build_filename(dir, "text.bmsg", NULL);
  if (!g_file_set_contents(file, (const char *)msg, (gssize)len, &e)) goto done;
  if (left_ms(until, 20000) < 20000) { why = g_strdup("away"); goto done; } // no time left to hear whether it went
  g_variant_builder_init(&o, G_VARIANT_TYPE("a{sv}"));
  g_variant_builder_add(&o, "{sv}", "Charset", g_variant_new_string("utf8"));
  r = obex(bus, session, OBEX ".MessageAccess1", "PushMessage", g_variant_new("(ssa{sv})", file, "telecom/msg/outbox", &o), "(oa{sv})", until, 15000, &e);
  if (!r) { *maybe = g_error_matches(e, G_IO_ERROR, G_IO_ERROR_TIMED_OUT) || g_error_matches(e, G_DBUS_ERROR, G_DBUS_ERROR_NO_REPLY); goto done; }
  g_variant_get(r, "(oa{sv})", &transfer, NULL);
  g_variant_unref(r);
  GSource *beat = g_timeout_source_new(500);
  g_source_set_callback(beat, tick, NULL, NULL);
  g_source_attach(beat, ctx);
  const char *st = NULL;
  while (!(st = g_hash_table_lookup(w.ended, transfer)) && g_get_monotonic_time() < until) g_main_context_iteration(ctx, TRUE);
  g_source_destroy(beat);
  g_source_unref(beat);
  if (!st) { why = g_strdup("timeout"); *maybe = TRUE; }
  else if (strcmp(st, "complete")) {
    // Said no by the iPhone, or the link broke: obexd takes the session away when it did.
    r = obex(bus, session, "org.freedesktop.DBus.Properties", "GetAll", g_variant_new("(s)", OBEX ".Session1"), NULL, until, 5000, NULL);
    why = g_strdup(r ? "refused" : "away");
    *maybe = !r;
    if (r) g_variant_unref(r);
  }
done:
  if (e) { why = reason(e); g_error_free(e); }
  if (session) {
    r = g_dbus_connection_call_sync(bus, OBEX, "/org/bluez/obex", OBEX ".Client1", "RemoveSession", g_variant_new("(o)", session), NULL, G_DBUS_CALL_FLAGS_NONE, 5000, NULL, NULL);
    if (r) g_variant_unref(r);
    g_free(session);
  }
  g_free(transfer);
  if (file) { g_unlink(file); g_free(file); }
  if (dir) { g_rmdir(dir); g_free(dir); }
  g_dbus_connection_signal_unsubscribe(bus, sub);
  while (g_main_context_iteration(ctx, FALSE)) { }
  g_hash_table_destroy(w.ended);
  g_object_unref(bus);
  return why;
}

static gpointer map_run(gpointer data) {
  MapAsk *a = data;
  GMainContext *ctx = g_main_context_new();
  g_main_context_push_thread_default(ctx);
  gsize len = 0;
  guchar *msg = a->msg ? g_base64_decode(a->msg, &len) : NULL;
  GString *items = g_string_new(NULL), *s = g_string_new(NULL);
  gboolean maybe = FALSE;
  char *why = a->msg && !len ? g_strdup("empty") : map_do(a->addr, msg, len, items, &maybe);
  if (why) {
    fprintf(stderr, "[map] %s: %s\n", msg ? "send" : "list", why);
    g_string_printf(s, "{\"event\":\"map.failed\",\"n\":%.0f,\"maybe\":%s,\"why\":", a->n, maybe ? "true" : "false");
    jesc(s, why, strlen(why));
    g_string_append_c(s, '}');
  } else if (msg) g_string_printf(s, "{\"event\":\"map.sent\",\"n\":%.0f}", a->n);
  else {
    g_string_printf(s, "{\"event\":\"map.list\",\"n\":%.0f,\"items\":[", a->n);
    g_string_append_len(s, items->str, (gssize)items->len);
    g_string_append(s, "]}");
  }
  emit(s->str);
  g_string_free(s, TRUE);
  g_string_free(items, TRUE);
  g_free(why);
  g_free(msg);
  g_main_context_pop_thread_default(ctx);
  g_main_context_unref(ctx);
  g_free(a->addr);
  g_free(a->msg);
  g_free(a);
  return NULL;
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

static int map_handle(const char *line) {
  int send = strstr(line, "\"cmd\":\"mapSend\"") != NULL;
  if (!send && !strstr(line, "\"cmd\":\"mapList\"")) return 0;
  JObj *c = json_parse(line);
#ifdef HAVE_BLE
  MapAsk *a = g_new0(MapAsk, 1);
  a->addr = g_strdup(jstr(c, "addr", ""));
  a->msg = send ? g_strdup(jstr(c, "msg", "")) : NULL;
  a->n = jnum(c, "n", 0);
  g_thread_unref(g_thread_new("map", map_run, a));
#else
  char s[120];
  snprintf(s, sizeof s, "{\"event\":\"map.failed\",\"n\":%.0f,\"maybe\":false,\"why\":\"no Bluetooth in this helper\"}", jnum(c, "n", 0));
  emit(s);
#endif
  json_free(c);
  return 1;
}

int pbap_handle(const char *line) {
  if (map_handle(line)) return 1;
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
