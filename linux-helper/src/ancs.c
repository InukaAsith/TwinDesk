// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone paired with this computer over Bluetooth, through BlueZ: what the adapter can do, the iPhones
// paired, pairing one from TwinDesk, and its notifications, calls, media and battery (shared/ancsmanager.js,
// shared/ancsfeed.js; windows-helper's Ancs.cs and Bond.cs are the same for Windows).
//   ancsCaps                       -> ancs.caps {radio, le, central, selfBond}
//   ancsFind                       -> ancs.found {devices: [{addr, name, bond, on}]}
//   ancsBond {key} | {watch}       -> ancs.bond {state: looking|pairing|done|failed, pin, addr, name, why}
//   ancsBondStop
//   ancsStart {addr, notif, call, media, battery}, ancsStop, ancsWrite {uuid, data}
//                                  -> ancs.ready {addr, name}, ancs.data {uuid, data}, ancs.closed {why}
//
// How the pairing and the link are done follows two projects that worked it out on real iPhones, step by step
// (both MIT, THIRD_PARTY_NOTICES has their notices):
//   ancs4linux (Paweł Zmarzły)  nothing on the iPhone: an advertisement, the adapter pairable and discoverable, an
//                               agent that shows the number, and the iPhone pairs from Settings › Bluetooth.
//   Tether (Zack Bartel)        the iPhone opens the link, not us: it does within seconds of seeing "looking for a
//                               phone with ANCS" advertised, and hardly ever answers a connection of ours. Classic
//                               settles before BlueZ is told to prefer LE. A cached service isn't a live link.
//
// A thread, a main loop and a bus connection of its own: its agent, advertisement and discovery filter are per
// connection in BlueZ, and go by themselves when it does. Nothing here runs or advertises unless asked for.
#include "helper.h"
#include <stdio.h>
#include <string.h>
#ifdef HAVE_BLE
#include <gio/gio.h>
#include <stdlib.h>

#define BLUEZ "org.bluez"
#define DEVICE "org.bluez.Device1"
#define ADAPTER "org.bluez.Adapter1"
#define GATT "org.bluez.GattCharacteristic1"
#define BATTERY "org.bluez.Battery1"
#define PROPS "org.freedesktop.DBus.Properties"
#define OBJECTS "org.freedesktop.DBus.ObjectManager"
#define ADVERTS "org.bluez.LEAdvertisingManager1"
#define AGENTS "org.bluez.AgentManager1"
#define AGENT_PATH "/com/twindesk/ancs/agent"
#define AD_PATH "/com/twindesk/ancs/advert"

#define U_ANCS "7905f431-b5ce-4e99-a40f-4b1e122d00d0"
#define U_PHONE "b7f30006-2c4e-4d1a-9a57-3e8c2f6d0a91" // the TwinDesk app's own service (ble.c)
#define U_CTRL "b7f30003-2c4e-4d1a-9a57-3e8c2f6d0a91"
#define U_LEVEL "00002a19-0000-1000-8000-00805f9b34fb"
#define U_GAPNAME "00002a00-0000-1000-8000-00805f9b34fb"

#define BOND_S 120
#define PAIR_MS 90000   // the iPhone waits for a person
#define SETTLE_MS 3000  // classic first, then LE
#define AD_FAST_MS 20   // Apple's intervals (QA1931): this for 30 s, then a slow one
#define HOLD_S 180
#define AD_FAST_S 30
#define AD_SLOW_MS 760
#define TRY_S 3

static GMainContext *actx;
static GDBusConnection *abus;
static char hci[64]; // the adapter's object path

// ---- events ----

static void jesc(GString *s, const char *v) {
  g_string_append_c(s, '"');
  for (const unsigned char *p = (const unsigned char *)v; *p; p++) {
    if (*p == '"' || *p == '\\') { g_string_append_c(s, '\\'); g_string_append_c(s, (char)*p); }
    else if (*p < 0x20) g_string_append_printf(s, "\\u%04x", *p);
    else g_string_append_c(s, (char)*p);
  }
  g_string_append_c(s, '"');
}

// Pairs of name, text; NULL ends them.
static void say(const char *event, ...) {
  GString *s = g_string_new("{\"event\":");
  jesc(s, event);
  va_list ap;
  va_start(ap, event);
  for (const char *k; (k = va_arg(ap, const char *));) {
    const char *v = va_arg(ap, const char *);
    g_string_append_printf(s, ",\"%s\":", k);
    jesc(s, v ? v : "");
  }
  va_end(ap);
  g_string_append_c(s, '}');
  emit(s->str);
  g_string_free(s, TRUE);
}

// ---- BlueZ ----

static GVariant *call(const char *path, const char *iface, const char *method, GVariant *args, int ms, GError **e) {
  return g_dbus_connection_call_sync(abus, BLUEZ, path, iface, method, args, NULL, G_DBUS_CALL_FLAGS_NONE, ms, NULL, e);
}

static int call_ok(const char *path, const char *iface, const char *method, GVariant *args, int ms) {
  GError *e = NULL;
  GVariant *r = call(path, iface, method, args, ms, &e);
  if (r) { g_variant_unref(r); return 1; }
  fprintf(stderr, "[ancs] %s: %s\n", method, e->message);
  g_error_free(e);
  return 0;
}

static void call_later(const char *path, const char *iface, const char *method, GVariant *args) { // no answer wanted
  g_dbus_connection_call(abus, BLUEZ, path, iface, method, args, NULL, G_DBUS_CALL_FLAGS_NONE, 20000, NULL, NULL, NULL);
}

static GVariant *get(const char *path, const char *iface, const char *name) {
  GVariant *r = call(path, PROPS, "Get", g_variant_new("(ss)", iface, name), 5000, NULL), *v = NULL;
  if (!r) return NULL;
  g_variant_get(r, "(v)", &v);
  g_variant_unref(r);
  return v;
}

static int get_bool(const char *path, const char *iface, const char *name) {
  GVariant *v = get(path, iface, name);
  int on = v && g_variant_is_of_type(v, G_VARIANT_TYPE_BOOLEAN) && g_variant_get_boolean(v);
  if (v) g_variant_unref(v);
  return on;
}

static char *get_str(const char *path, const char *iface, const char *name) { // g_free it; "" when there's none
  GVariant *v = get(path, iface, name);
  char *s = g_strdup(v && g_variant_is_of_type(v, G_VARIANT_TYPE_STRING) ? g_variant_get_string(v, NULL) : "");
  if (v) g_variant_unref(v);
  return s;
}

static int set(const char *path, const char *iface, const char *name, GVariant *v) {
  return call_ok(path, PROPS, "Set", g_variant_new("(ssv)", iface, name, v), 5000);
}

// Pairable and Discoverable: BlueZ answers Busy while a pairing or a connection settles, which is just when it
// ends; left there, the adapter would stay open to anybody (ancs4linux).
static void set_mode(const char *name, int on) {
  for (int i = 0; i < 10; i++) {
    GError *e = NULL;
    GVariant *r = call(hci, PROPS, "Set", g_variant_new("(ssv)", ADAPTER, name, g_variant_new_boolean(on)), 5000, &e);
    if (r) { g_variant_unref(r); return; }
    int busy = strstr(e->message, "Busy") != NULL;
    if (!busy || i == 9) fprintf(stderr, "[ancs] %s: %s\n", name, e->message);
    g_error_free(e);
    if (!busy) return;
    g_usleep(300000);
  }
}

typedef int (*Each)(const char *path, GVariant *ifaces, void *data); // 1: enough

static void each(Each f, void *data) {
  GVariant *r = call("/", OBJECTS, "GetManagedObjects", NULL, 10000, NULL);
  if (!r) return;
  GVariantIter *it;
  const char *path;
  GVariant *ifaces;
  g_variant_get(r, "(a{oa{sa{sv}}})", &it);
  int over = 0;
  while (!over && g_variant_iter_next(it, "{&o@a{sa{sv}}}", &path, &ifaces)) {
    over = f(path, ifaces, data);
    g_variant_unref(ifaces);
  }
  g_variant_iter_free(it);
  g_variant_unref(r);
}

static int has_iface(GVariant *ifaces, const char *name) {
  GVariant *v = g_variant_lookup_value(ifaces, name, NULL);
  if (v) g_variant_unref(v);
  return v != NULL;
}

static int is_adapter(const char *path, GVariant *ifaces, void *data) {
  int *adverts = data;
  if (!has_iface(ifaces, ADAPTER)) return 0;
  g_strlcpy(hci, path, sizeof hci);
  if (adverts) *adverts = has_iface(ifaces, ADVERTS);
  return 1;
}

// The adapter, and whether it's on. adverts: whether it can advertise over LE.
static int radio(int *adverts) {
  hci[0] = 0;
  if (adverts) *adverts = 0;
  each(is_adapter, adverts);
  return hci[0] && get_bool(hci, ADAPTER, "Powered");
}

static int prop_bool(GVariant *d, const char *k) { gboolean b = FALSE; return g_variant_lookup(d, k, "b", &b) && b; }
static const char *prop_str(GVariant *d, const char *k) { const char *s = ""; g_variant_lookup(d, k, "&s", &s); return s; }

static int has_uuid(GVariant *d, const char *want) {
  GVariant *l = g_variant_lookup_value(d, "UUIDs", G_VARIANT_TYPE("as"));
  if (!l) return 0;
  GVariantIter it;
  const char *u;
  int yes = 0;
  g_variant_iter_init(&it, l);
  while (!yes && g_variant_iter_next(&it, "&s", &u)) yes = !g_ascii_strcasecmp(u, want);
  g_variant_unref(l);
  return yes;
}

// A phone of Apple's (not its headphones or watch): BlueZ has seen its ANCS, or it's a phone with an Apple mark.
static int is_iphone(GVariant *d) {
  if (has_uuid(d, U_ANCS)) return 1;
  if (strcmp(prop_str(d, "Icon"), "phone")) return 0;
  return g_str_has_prefix(prop_str(d, "Modalias"), "bluetooth:v004C") || has_uuid(d, "00000000-deca-fade-deca-deafdecacafe")
    || has_uuid(d, "d0611e78-bbb4-4591-a5f8-487910ae4366") || strcasestr(prop_str(d, "Alias"), "iphone") != NULL;
}

// "AA:BB:CC:DD:EE:FF" -> "aabbccddeeff"
static void plain(const char *mac, char out[13]) {
  int n = 0;
  for (; *mac && n < 12; mac++) if (g_ascii_isxdigit(*mac)) out[n++] = g_ascii_tolower(*mac);
  out[n] = 0;
}

// The address in the object's path ("…/dev_AA_BB_…"), as ble.c names devices. BlueZ keeps the path a device was
// first seen under, so it can differ from its Address.
static void path_dev(const char *path, char out[13]) {
  const char *d = strstr(path, "/dev_");
  int n = 0;
  if (d) for (d += 5; *d && *d != '/' && n < 12; d++) if (*d != '_') out[n++] = *d;
  out[n] = 0;
}

typedef struct { const char *addr; char path[96]; int paired; } Look;
static int is_addr(const char *path, GVariant *ifaces, void *data) {
  Look *l = data;
  GVariant *d = g_variant_lookup_value(ifaces, DEVICE, NULL);
  if (!d) return 0;
  char a[13];
  plain(prop_str(d, "Address"), a);
  int yes = !g_ascii_strcasecmp(a, l->addr);
  if (yes) { g_strlcpy(l->path, path, sizeof l->path); l->paired = prop_bool(d, "Paired"); }
  g_variant_unref(d);
  return yes;
}

// ---- the advertisement ----
// Two kinds. PAIR is ancs4linux's, byte for byte. ASK is Tether's: it asks for ANCS, and a paired iPhone that sees
// it connects. The 0xffff and 9999 data mean nothing: they're in the advertisements iOS was seen to answer.

enum { AD_OFF, AD_PAIR, AD_ASK };
static const char AD_XML[] =
  "<node><interface name='org.bluez.LEAdvertisement1'><method name='Release'/>"
  "<property name='Type' type='s' access='read'/><property name='ManufacturerData' type='a{qv}' access='read'/>"
  "<property name='ServiceData' type='a{sv}' access='read'/></interface></node>";
static const char AD_ASK_XML[] =
  "<node><interface name='org.bluez.LEAdvertisement1'><method name='Release'/>"
  "<property name='Type' type='s' access='read'/><property name='SolicitUUIDs' type='as' access='read'/>"
  "<property name='ManufacturerData' type='a{qv}' access='read'/><property name='ServiceData' type='a{sv}' access='read'/>"
  "<property name='Discoverable' type='b' access='read'/><property name='LocalName' type='s' access='read'/>"
  "<property name='MinInterval' type='u' access='read'/><property name='MaxInterval' type='u' access='read'/></interface></node>";

static struct { int kind; guint obj; guint32 ms; int gen; guint slow, hold; } ad; // hold: on the air until its time is over
static int link_waits(void);
static void bond_ad(int ok);

static void ad_method(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *name, GVariant *args,
                      GDBusMethodInvocation *inv, gpointer data) {
  (void)c; (void)sender; (void)path; (void)iface; (void)name; (void)args; (void)data;
  g_dbus_method_invocation_return_value(inv, NULL); // Release: BlueZ let go of it (Bluetooth went off)
}

static GVariant *ad_prop(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *name, GError **e, gpointer data) {
  (void)c; (void)sender; (void)path; (void)iface; (void)e; (void)data;
  static const guint8 M[] = { 0x50, 0xB0, 0x13, 0xF0 }, S[] = { 0x9E, 0x85, 0x39, 0x96 }, Z[] = { 0 };
  int ask = ad.kind == AD_ASK;
  GVariantBuilder b;
  if (!strcmp(name, "Type")) return g_variant_new_string("peripheral");
  if (!strcmp(name, "Discoverable")) return g_variant_new_boolean(TRUE);
  if (!strcmp(name, "LocalName")) return g_variant_new_string("TwinDesk");
  if (!strcmp(name, "MinInterval") || !strcmp(name, "MaxInterval")) return g_variant_new_uint32(ad.ms);
  if (!strcmp(name, "SolicitUUIDs")) {
    const char *u[] = { U_ANCS };
    return g_variant_new_strv(u, 1);
  }
  if (!strcmp(name, "ManufacturerData")) {
    g_variant_builder_init(&b, G_VARIANT_TYPE("a{qv}"));
    g_variant_builder_add(&b, "{qv}", 0xffff, g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, ask ? Z : M, ask ? 1 : 4, 1));
    return g_variant_builder_end(&b);
  }
  g_variant_builder_init(&b, G_VARIANT_TYPE("a{sv}")); // ServiceData
  g_variant_builder_add(&b, "{sv}", ask ? "00009999-0000-1000-8000-00805f9b34fb" : "9999", g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, ask ? Z : S, ask ? 1 : 4, 1));
  return g_variant_builder_end(&b);
}

static const GDBusInterfaceVTable AD_TABLE = { ad_method, ad_prop, NULL, { 0 } };

static guint after(int ms, GSourceFunc f, gpointer data) {
  GSource *s = g_timeout_source_new((guint)ms);
  g_source_set_callback(s, f, data, NULL);
  guint id = g_source_attach(s, actx);
  g_source_unref(s);
  return id;
}

static void stop_timer(guint *id) {
  GSource *s = *id ? g_main_context_find_source_by_id(actx, *id) : NULL;
  if (s) g_source_destroy(s);
  *id = 0;
}

static void ad_off(void) {
  ad.gen++;
  stop_timer(&ad.slow);
  if (ad.obj) {
    call_later(hci, ADVERTS, "UnregisterAdvertisement", g_variant_new("(o)", AD_PATH));
    g_dbus_connection_unregister_object(abus, ad.obj);
  }
  ad.obj = 0;
  ad.kind = AD_OFF;
}

static void ad_on(int kind, guint32 ms);
static void ad_idle(void) { if (ad.kind == AD_ASK && !ad.hold) ad_off(); }
static void ad_unhold(void) { stop_timer(&ad.hold); }
static gboolean ad_over(gpointer d) { (void)d; ad.hold = 0; if (!link_waits()) ad_idle(); return G_SOURCE_REMOVE; }
static gboolean ad_slow(gpointer d) { (void)d; ad.slow = 0; ad_on(AD_ASK, AD_SLOW_MS); return G_SOURCE_REMOVE; }

static void ad_done(GObject *src, GAsyncResult *res, gpointer gen) {
  GError *e = NULL;
  GVariant *r = g_dbus_connection_call_finish(G_DBUS_CONNECTION(src), res, &e);
  if (r) g_variant_unref(r);
  if (e) fprintf(stderr, "[ancs] advertise: %s\n", e->message);
  int ok = !e;
  if (e) g_error_free(e);
  if (GPOINTER_TO_INT(gen) != ad.gen) return;
  int kind = ad.kind;
  if (!ok) ad_off();
  else if (kind == AD_ASK && ad.ms == AD_FAST_MS) ad.slow = after(AD_FAST_S * 1000, ad_slow, NULL);
  if (kind == AD_PAIR) bond_ad(ok);
}

// Asked for asynchronously: BlueZ reads the object from this thread before it answers.
static void ad_on(int kind, guint32 ms) {
  static GDBusNodeInfo *info[2];
  ad_off();
  int i = kind == AD_ASK;
  if (!info[i]) info[i] = g_dbus_node_info_new_for_xml(i ? AD_ASK_XML : AD_XML, NULL);
  ad.kind = kind;
  ad.ms = ms;
  ad.obj = g_dbus_connection_register_object(abus, AD_PATH, info[i]->interfaces[0], &AD_TABLE, NULL, NULL, NULL);
  g_dbus_connection_call(abus, BLUEZ, hci, ADVERTS, "RegisterAdvertisement", g_variant_new("(oa{sv})", AD_PATH, NULL), NULL,
                         G_DBUS_CALL_FLAGS_NONE, 20000, NULL, ad_done, GINT_TO_POINTER(ad.gen));
}

// iOS shows "Show Message Notifications" and "Sync Contacts" only while a paired device asks for ANCS, connected or
// not: after a pairing and when the person looks for them, for as long as Tether does.
static void ad_ask(void) {
  if (!radio(NULL)) return;
  ad_unhold();
  ad.hold = after(HOLD_S * 1000, ad_over, NULL);
  ad_on(AD_ASK, AD_FAST_MS);
}

// ---- the link: its notifications and the rest ----

enum { R_NS, R_CP, R_DS, R_CMD, R_ENT, R_N };
static const char *const R_UUID[R_N] = {
  "9fbf120d-6301-42d9-8c58-25e699a21dbd", "69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9", "22eac6e9-24d6-4bb5-be44-b36ace7c7bfb",
  "9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2", "2f7cabce-808d-411f-9a0c-bb92ba96c102",
};
static struct {
  int on, ready, tries;
  int ancs, media, battery;
  char addr[13], dev[13], path[96];
  char chr[R_N][160], probe[160];
  guint sig[2], tick, soon;
  int level;
} link_;

static int find_chars(const char *path, GVariant *ifaces, void *data) {
  (void)data;
  size_t n = strlen(link_.path);
  if (strncmp(path, link_.path, n) || path[n] != '/') return 0;
  GVariant *g = g_variant_lookup_value(ifaces, GATT, NULL);
  if (!g) return 0;
  const char *u = prop_str(g, "UUID");
  for (int i = 0; i < R_N; i++) if (!g_ascii_strcasecmp(u, R_UUID[i])) g_strlcpy(link_.chr[i], path, sizeof link_.chr[i]);
  if (!g_ascii_strcasecmp(u, U_GAPNAME)) g_strlcpy(link_.probe, path, sizeof link_.probe);
  g_variant_unref(g);
  return 0;
}

static void link_data(const char *uuid, const guint8 *d, gsize n) {
  gchar *b = g_base64_encode(d, n);
  say("ancs.data", "uuid", uuid, "data", b, NULL);
  g_free(b);
}

static void link_level(int percent) {
  guint8 b = (guint8)CLAMP(percent, 0, 100);
  if (!link_.battery || link_.level == percent) return;
  link_.level = percent;
  if (link_.ready) link_data(U_LEVEL, &b, 1);
}

static void link_off(void) {
  if (!link_.on) return;
  for (int i = 0; i < 2; i++) if (link_.sig[i]) g_dbus_connection_signal_unsubscribe(abus, link_.sig[i]);
  if (link_.ready) for (int i = 0; i < R_N; i++) if (link_.chr[i][0] && i != R_CP && i != R_CMD) call_later(link_.chr[i], GATT, "StopNotify", NULL);
  stop_timer(&link_.tick);
  stop_timer(&link_.soon);
  ad_idle();
  ble_phone_yield("");
  memset(&link_, 0, sizeof link_);
}

static void link_lost(const char *why) {
  if (!link_.on) return;
  link_off();
  say("ancs.closed", "why", why, NULL); // ancsmanager.js asks again
}

static int notify_on(int i, const char **why) {
  GError *e = NULL;
  GVariant *r = call(link_.chr[i], GATT, "StartNotify", NULL, 10000, &e);
  if (r) { g_variant_unref(r); return 1; }
  int ok = strstr(e->message, "InProgress") || strstr(e->message, "Already notifying");
  if (!ok) { fprintf(stderr, "[ancs] StartNotify: %s\n", e->message); *why = "StartNotify"; }
  g_error_free(e);
  return ok;
}

// BlueZ keeps a paired device's services after the link went, and takes StartNotify on them: only a read tells.
static int link_live(void) {
  if (!link_.probe[0]) return get_bool(link_.path, DEVICE, "ServicesResolved");
  GError *e = NULL;
  GVariant *r = call(link_.probe, GATT, "ReadValue", g_variant_new("(a{sv})", NULL), 2000, &e);
  if (r) { g_variant_unref(r); return 1; }
  int live = !strstr(e->message, "Not connected");
  g_error_free(e);
  return live;
}

static void link_try(void) {
  if (!link_.on || link_.ready || !get_bool(link_.path, DEVICE, "Connected")) return;
  if (ble_phone_yield(link_.dev)) return; // the TwinDesk app has a session on it: after that
  memset(link_.chr, 0, sizeof link_.chr);
  link_.probe[0] = 0;
  each(find_chars, NULL);
  int ancs = link_.chr[R_NS][0] && link_.chr[R_CP][0] && link_.chr[R_DS][0]; // some of them: still being read
  int media = link_.chr[R_CMD][0] && link_.chr[R_ENT][0];
  GVariant *lv = link_.battery ? get(link_.path, BATTERY, "Percentage") : NULL;
  int level = lv && g_variant_is_of_type(lv, G_VARIANT_TYPE_BYTE) ? g_variant_get_byte(lv) : -1;
  if (lv) g_variant_unref(lv);
  if (link_.ancs ? !ancs : link_.media ? !media : level < 0) return;
  if ((link_.ancs || link_.media) && !link_live()) return;
  const char *why = NULL;
  if (link_.ancs && !(notify_on(R_DS, &why) && notify_on(R_NS, &why))) return;
  if (link_.media && media && !notify_on(R_ENT, &why) && !link_.ancs) return;
  if (!link_.on) return;
  link_.ready = 1;
  stop_timer(&link_.tick);
  ad_idle();
  char *name = get_str(link_.path, DEVICE, "Alias");
  say("ancs.ready", "addr", link_.addr, "name", name, NULL);
  g_free(name);
  link_.level = -1;
  if (level >= 0) link_level(level);
}

static int link_waits(void) { return link_.on && !link_.ready; }
static gboolean link_soon(gpointer d) { (void)d; link_.soon = 0; link_try(); return G_SOURCE_REMOVE; }
static void link_poke(void) { if (link_.on && !link_.ready && !link_.soon) link_.soon = after(400, link_soon, NULL); }
static gboolean link_tick(gpointer d) { // asks nothing of the radio; slower once it has been connected for a while
  (void)d;
  if (link_.tries++ < 40 || link_.tries % 10 == 0) link_try();
  return G_SOURCE_CONTINUE;
}

static void link_props(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *sig, GVariant *args, gpointer data) {
  (void)c; (void)sender; (void)iface; (void)sig; (void)data;
  size_t n = strlen(link_.path);
  if (!link_.on || strncmp(path, link_.path, n) || (path[n] && path[n] != '/')) return;
  const char *of;
  GVariant *ch;
  g_variant_get(args, "(&s@a{sv}@as)", &of, &ch, NULL);
  gboolean b;
  guint8 level;
  if (!strcmp(of, GATT) && link_.ready) {
    GVariant *v = g_variant_lookup_value(ch, "Value", G_VARIANT_TYPE("ay"));
    for (int i = 0; v && i < R_N; i++) if (!strcmp(link_.chr[i], path)) {
      gsize len;
      const guint8 *d = g_variant_get_fixed_array(v, &len, 1);
      if (len) link_data(R_UUID[i], d, len);
    }
    if (v) g_variant_unref(v);
  } else if (!strcmp(of, BATTERY) && g_variant_lookup(ch, "Percentage", "y", &level)) {
    if (link_.ready) link_level(level); else link_poke();
  } else if (!strcmp(of, DEVICE)) {
    int down = (g_variant_lookup(ch, "Connected", "b", &b) && !b) || (g_variant_lookup(ch, "ServicesResolved", "b", &b) && !b);
    if (down && link_.ready) link_lost("the link went");
    else if (!down && (has_iface(ch, "Connected") || has_iface(ch, "ServicesResolved"))) { link_.tries = 0; link_poke(); }
  }
  g_variant_unref(ch);
}

static void link_objects(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *sig, GVariant *args, gpointer data) {
  (void)c; (void)sender; (void)path; (void)iface; (void)data;
  const char *obj;
  g_variant_get_child(args, 0, "&o", &obj);
  if (!link_.on || strncmp(obj, link_.path, strlen(link_.path))) return;
  if (!strcmp(sig, "InterfacesAdded")) return link_poke();
  if (!link_.ready) return;
  if (!strcmp(obj, link_.path) || !strcmp(obj, link_.chr[R_NS]) || !strcmp(obj, link_.chr[R_ENT])) link_lost("the iPhone took it back");
}

// 0: not paired through BlueZ, so ble.c's own link is the only way.
static int link_on(JObj *c) {
  link_off();
  Look l = { jstr(c, "addr", ""), "", 0 };
  if (strlen(l.addr) != 12 || !radio(NULL)) return 0;
  each(is_addr, &l);
  if (!l.path[0] || !l.paired) return 0;
  link_.on = 1;
  link_.ancs = jbool(c, "notif", 0) || jbool(c, "call", 0);
  link_.media = jbool(c, "media", 0);
  link_.battery = jbool(c, "battery", 0);
  link_.level = -1;
  plain(l.addr, link_.addr);
  g_strlcpy(link_.path, l.path, sizeof link_.path);
  path_dev(l.path, link_.dev);
  link_.sig[0] = g_dbus_connection_signal_subscribe(abus, BLUEZ, PROPS, "PropertiesChanged", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, link_props, NULL, NULL);
  link_.sig[1] = g_dbus_connection_signal_subscribe(abus, BLUEZ, OBJECTS, NULL, NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, link_objects, NULL, NULL);
  ble_phone_yield(link_.dev);
  link_try();
  if (!link_.on || link_.ready) return 1;
  ad_on(AD_ASK, AD_FAST_MS);
  link_.tick = after(TRY_S * 1000, link_tick, NULL);
  return 1;
}

static void link_write(JObj *c) {
  const char *uuid = jstr(c, "uuid", "");
  gsize n;
  guchar *d = g_base64_decode(jstr(c, "data", ""), &n);
  for (int i = 0; link_.ready && i < R_N; i++) if (link_.chr[i][0] && !g_ascii_strcasecmp(uuid, R_UUID[i]))
    call_later(link_.chr[i], GATT, "WriteValue", g_variant_new("(@aya{sv})", g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, d, n, 1), NULL));
  g_free(d);
}

// ---- pairing ----

static struct {
  int on, watch, gen;
  char key[65], path[96], name[128];
  int reading, pairing, tried, asked; // an INFO being read, Pair() out, how often, the number shown
  int agent, was_pairable, was_discoverable, scanning;
  guint obj, sig[2], limit, settle, nudge;
  GHashTable *before; // paired already (paths)
  GHashTable *seen;   // path -> when its INFO was last asked (seconds)
} bond;

static void bond_say(const char *state, const char *addr, const char *why, const char *pin) {
  say("ancs.bond", "state", state, "addr", addr, "name", bond.name, "why", why, "pin", pin, NULL);
}

static void bond_off(void) {
  if (!bond.on) return;
  bond.on = 0;
  bond.gen++;
  stop_timer(&bond.limit);
  stop_timer(&bond.settle);
  stop_timer(&bond.nudge);
  for (int i = 0; i < 2; i++) { if (bond.sig[i]) g_dbus_connection_signal_unsubscribe(abus, bond.sig[i]); bond.sig[i] = 0; }
  if (bond.scanning) call_later(hci, ADAPTER, "StopDiscovery", NULL);
  if (bond.pairing) call_later(bond.path, DEVICE, "CancelPairing", NULL);
  if (ad.kind == AD_PAIR) ad_off();
  if (bond.agent) call_ok("/org/bluez", AGENTS, "UnregisterAgent", g_variant_new("(o)", AGENT_PATH), 5000);
  if (bond.obj) g_dbus_connection_unregister_object(abus, bond.obj);
  if (bond.watch) { // as they were
    if (!bond.was_pairable) set_mode("Pairable", 0);
    if (!bond.was_discoverable) set_mode("Discoverable", 0);
  }
  g_hash_table_destroy(bond.before);
  g_hash_table_destroy(bond.seen);
  int gen = bond.gen;
  memset(&bond, 0, sizeof bond);
  bond.gen = gen;
  ble_phone_yield("");
}

static void bond_fail(const char *why) {
  if (!bond.on) return;
  bond_say("failed", "", why, "");
  bond_off();
}

static gboolean bond_limit(gpointer d) {
  (void)d;
  bond.limit = 0;
  if (bond.pairing || bond.settle || bond.asked) { // the iPhone is asking: let it end
    bond.asked = 0;
    bond.limit = after(30000, bond_limit, NULL);
  } else bond_fail("timeout");
  return G_SOURCE_REMOVE;
}

// The app on the iPhone hears that it's done (CTRL {op: bonded, k}: its sheet says so). Best effort, for 20 s.
typedef struct { char path[96], key[65], chr[160]; int left; } Tell;
static int find_ctrl(const char *path, GVariant *ifaces, void *data) {
  Tell *t = data;
  size_t n = strlen(t->path);
  if (strncmp(path, t->path, n) || path[n] != '/') return 0;
  GVariant *g = g_variant_lookup_value(ifaces, GATT, NULL);
  if (!g) return 0;
  int yes = !g_ascii_strcasecmp(prop_str(g, "UUID"), U_CTRL);
  if (yes) g_strlcpy(t->chr, path, sizeof t->chr);
  g_variant_unref(g);
  return yes;
}
static gboolean tell(gpointer data) {
  Tell *t = data;
  each(find_ctrl, t);
  if (t->chr[0]) {
    char m[128];
    int n = snprintf(m, sizeof m, "{\"op\":\"bonded\",\"k\":\"%s\"}", t->key);
    call_later(t->chr, GATT, "WriteValue", g_variant_new("(@aya{sv})", g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, m, (gsize)n, 1), NULL));
  } else if (--t->left > 0) return G_SOURCE_CONTINUE;
  g_free(t);
  return G_SOURCE_REMOVE;
}

// It's paired, and has settled. The address is the iPhone's own by now, whichever it was seen with.
static gboolean bond_done(gpointer d) {
  (void)d;
  bond.settle = 0;
  if (!get_bool(bond.path, DEVICE, "Paired")) { bond_fail("declined"); return G_SOURCE_REMOVE; }
  set(bond.path, DEVICE, "Trusted", g_variant_new_boolean(TRUE));
  // Pinned to classic, a pairing never takes the LE link the iPhone opens (Tether). Not there before BlueZ 5.86.
  GVariant *pref = get(bond.path, DEVICE, "PreferredBearer");
  if (pref) { g_variant_unref(pref); set(bond.path, DEVICE, "PreferredBearer", g_variant_new_string("le")); }
  char *mac = get_str(bond.path, DEVICE, "Address"), *name = get_str(bond.path, DEVICE, "Alias"), addr[13];
  plain(mac, addr);
  if (!bond.name[0]) g_strlcpy(bond.name, name, sizeof bond.name);
  bond_say("done", addr, "", "");
  if (bond.key[0]) {
    Tell *t = g_new0(Tell, 1);
    g_strlcpy(t->path, bond.path, sizeof t->path);
    g_strlcpy(t->key, bond.key, sizeof t->key);
    t->left = 10;
    after(2000, tell, t);
  }
  g_free(mac);
  g_free(name);
  bond_off();
  ad_ask(); // only now: never while it pairs
  return G_SOURCE_REMOVE;
}

static void bond_paired(void) {
  bond.pairing = 0;
  if (!bond.settle) bond.settle = after(SETTLE_MS, bond_done, NULL);
}

static gboolean bond_pair(gpointer d);
static void bond_pair_done(GObject *src, GAsyncResult *res, gpointer gen) {
  GError *e = NULL;
  GVariant *r = g_dbus_connection_call_finish(G_DBUS_CONNECTION(src), res, &e);
  if (r) g_variant_unref(r);
  if (!bond.on || GPOINTER_TO_INT(gen) != bond.gen) { if (e) g_error_free(e); return; }
  bond.pairing = 0;
  if (!e || get_bool(bond.path, DEVICE, "Paired")) { if (e) g_error_free(e); return bond_paired(); }
  fprintf(stderr, "[ancs] pair: %s\n", e->message);
  int timeout = strstr(e->message, "AuthenticationTimeout") || g_error_matches(e, G_IO_ERROR, G_IO_ERROR_TIMED_OUT);
  int no = strstr(e->message, "AuthenticationCanceled") || strstr(e->message, "AuthenticationRejected") || strstr(e->message, "AuthenticationFailed");
  g_error_free(e);
  if (bond.watch) { bond.path[0] = 0; bond.asked = 0; if (no) bond_fail("declined"); else bond_say("looking", "", "", ""); return; }
  if (no) bond_fail("declined");
  else if (timeout) bond_fail("timeout");
  else if (bond.tried < 2) bond.nudge = after(1500, bond_pair, NULL); // the link didn't come up: once more
  else bond_fail("failed");
}

static gboolean bond_pair(gpointer d) {
  (void)d;
  bond.nudge = 0;
  if (bond.pairing || bond.settle || !bond.path[0] || get_bool(bond.path, DEVICE, "Paired")) return G_SOURCE_REMOVE;
  bond.tried++;
  bond.pairing = 1;
  g_dbus_connection_call(abus, BLUEZ, bond.path, DEVICE, "Pair", NULL, NULL, G_DBUS_CALL_FLAGS_NONE, PAIR_MS, NULL, bond_pair_done, GINT_TO_POINTER(bond.gen));
  return G_SOURCE_REMOVE;
}

// ---- the agent: what BlueZ asks while pairing ----

static const char AGENT_XML[] =
  "<node><interface name='org.bluez.Agent1'><method name='Release'/><method name='Cancel'/>"
  "<method name='RequestPinCode'><arg type='o' direction='in'/><arg type='s' direction='out'/></method>"
  "<method name='DisplayPinCode'><arg type='o' direction='in'/><arg type='s' direction='in'/></method>"
  "<method name='RequestPasskey'><arg type='o' direction='in'/><arg type='u' direction='out'/></method>"
  "<method name='DisplayPasskey'><arg type='o' direction='in'/><arg type='u' direction='in'/><arg type='q' direction='in'/></method>"
  "<method name='RequestConfirmation'><arg type='o' direction='in'/><arg type='u' direction='in'/></method>"
  "<method name='RequestAuthorization'><arg type='o' direction='in'/></method>"
  "<method name='AuthorizeService'><arg type='o' direction='in'/><arg type='s' direction='in'/></method>"
  "</interface></node>";

// The one being paired. Without the app that's the first new phone that asks; a keyboard or headset never.
static int bond_ours(const char *path) {
  if (!bond.on) return 0;
  if (bond.path[0]) return !strcmp(bond.path, path);
  if (!bond.watch || g_hash_table_contains(bond.before, path)) return 0;
  char *icon = get_str(path, DEVICE, "Icon");
  int ok = !icon[0] || !strcmp(icon, "phone");
  g_free(icon);
  if (ok) g_strlcpy(bond.path, path, sizeof bond.path);
  return ok;
}

static void agent_method(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *name, GVariant *args,
                         GDBusMethodInvocation *inv, gpointer data) {
  (void)c; (void)sender; (void)path; (void)iface; (void)data;
  if (!strcmp(name, "Release") || !strcmp(name, "Cancel")) { bond.asked = 0; return g_dbus_method_invocation_return_value(inv, NULL); }
  const char *dev;
  g_variant_get_child(args, 0, "&o", &dev);
  int ok = 0;
  if (!strcmp(name, "AuthorizeService")) { // contacts and messages; not the iPhone's sound, which stays where it is
    const char *u;
    g_variant_get_child(args, 1, "&s", &u);
    static const char *const FINE[] = { "0000112e", "0000112f", "00001132", "00001133", "00001134" };
    for (int i = 0; i < 5; i++) if (!g_ascii_strncasecmp(u, FINE[i], 8)) ok = bond_ours(dev);
  } else if (!strcmp(name, "RequestConfirmation") && bond_ours(dev)) {
    guint32 n;
    char pin[12];
    g_variant_get_child(args, 1, "u", &n);
    snprintf(pin, sizeof pin, "%06u", n % 1000000u);
    if (!bond.name[0]) { char *a = get_str(dev, DEVICE, "Alias"); g_strlcpy(bond.name, a, sizeof bond.name); g_free(a); }
    bond.asked = 1;
    stop_timer(&bond.nudge);
    bond_say("pairing", "", "", pin);
    ok = 1; // the person compares it on the iPhone, which asks: Pair?
  } else if (!strcmp(name, "RequestAuthorization")) ok = !bond.watch && bond_ours(dev); // no number: only the one whose key we read
  if (ok) g_dbus_method_invocation_return_value(inv, NULL);
  else g_dbus_method_invocation_return_dbus_error(inv, "org.bluez.Error.Rejected", "not what TwinDesk is pairing");
}

static const GDBusInterfaceVTable AGENT_TABLE = { agent_method, NULL, NULL, { 0 } };

static int agent_on(int def) {
  static GDBusNodeInfo *info;
  if (!info) info = g_dbus_node_info_new_for_xml(AGENT_XML, NULL);
  bond.obj = g_dbus_connection_register_object(abus, AGENT_PATH, info->interfaces[0], &AGENT_TABLE, NULL, NULL, NULL);
  bond.agent = bond.obj && call_ok("/org/bluez", AGENTS, "RegisterAgent", g_variant_new("(os)", AGENT_PATH, "DisplayYesNo"), 5000);
  if (bond.agent && def) call_ok("/org/bluez", AGENTS, "RequestDefaultAgent", g_variant_new("(o)", AGENT_PATH), 5000);
  return bond.agent;
}

// ---- with the TwinDesk app: the iPhone that advertises with our key ----

typedef struct { int gen, secure; char path[96], dev[13]; gchar *info; } Read;

static gboolean read_done(gpointer data) {
  Read *r = data;
  if (bond.on && r->gen == bond.gen) {
    bond.reading = 0;
    JObj *o = r->info ? json_parse(r->info) : NULL;
    if (r->secure) { // paired before: does the iPhone still know it?
      if (r->info) bond_paired(); else bond_fail("stale");
    } else if (o && !strcmp(jstr(o, "bond", ""), bond.key)) {
      const char *n = jstr(o, "name", "");
      g_strlcpy(bond.name, n[0] ? n : "iPhone", sizeof bond.name);
      g_strlcpy(bond.path, r->path, sizeof bond.path);
      if (bond.scanning) call_ok(hci, ADAPTER, "StopDiscovery", NULL, 5000); // before pairing, always
      bond.scanning = 0;
      bond_say("pairing", "", "", "");
      if (get_bool(bond.path, DEVICE, "Paired")) {
        bond.reading = 1;
        Read *again = g_new0(Read, 1);
        *again = *r;
        again->info = NULL;
        again->secure = 1;
        extern gpointer ancs_read(gpointer);
        g_thread_unref(g_thread_new("ancs-info", ancs_read, again));
      } else bond.nudge = after(500, bond_pair, NULL); // our reading link has gone by then
    }
    if (o) json_free(o);
  }
  g_free(r->info);
  g_free(r);
  return G_SOURCE_REMOVE;
}

gpointer ancs_read(gpointer data) {
  Read *r = data;
  r->info = ble_phone_info(r->dev, r->secure);
  g_main_context_invoke(actx, read_done, r);
  return NULL;
}

static void bond_seen(const char *path) {
  if (!bond.on || bond.watch || bond.reading || bond.path[0]) return;
  gint64 now = g_get_monotonic_time() / G_USEC_PER_SEC + 1;
  gint64 last = (gint64)GPOINTER_TO_SIZE(g_hash_table_lookup(bond.seen, path));
  if (last && now - last < 4) return;
  g_hash_table_replace(bond.seen, g_strdup(path), GSIZE_TO_POINTER((gsize)now));
  bond.reading = 1;
  Read *r = g_new0(Read, 1);
  r->gen = bond.gen;
  g_strlcpy(r->path, path, sizeof r->path);
  path_dev(path, r->dev);
  g_thread_unref(g_thread_new("ancs-info", ancs_read, r));
}

// ---- both: what BlueZ says about devices ----

// Without the app. Paired: that's it. Connected over LE and nothing asked in 8 s: we ask (a classic link never:
// the iPhone starts that one itself, and if we did it would lose its LE half).
static void bond_watch(const char *path, GVariant *d) {
  gboolean b;
  if (g_variant_lookup(d, "Paired", "b", &b) && b && !bond.settle && bond_ours(path)) return bond_paired();
  if (g_variant_lookup(d, "Connected", "b", &b) && b && !bond.path[0] && !bond.nudge && !get_bool(path, DEVICE, "Paired")) {
    char *type = get_str(path, DEVICE, "AddressType");
    if (!strcmp(type, "random") && bond_ours(path)) bond.nudge = after(8000, bond_pair, NULL);
    g_free(type);
  } else if (g_variant_lookup(d, "Connected", "b", &b) && !b && !bond.pairing && !bond.settle && !strcmp(path, bond.path)) {
    stop_timer(&bond.nudge); // it left without pairing: the next one may
    bond.path[0] = bond.name[0] = 0;
    if (bond.asked) bond_say("looking", "", "", "");
    bond.asked = 0;
  }
}

static void bond_device(const char *path, GVariant *d) {
  if (bond.watch) return bond_watch(path, d);
  int near = has_iface(d, "RSSI") || has_iface(d, "ServiceData") || has_iface(d, "ManufacturerData");
  if (!near || bond.reading || bond.path[0]) return;
  int ours = has_uuid(d, U_PHONE);
  if (!ours && !has_iface(d, "UUIDs")) { // a later advertisement: only what changed is said
    GVariant *u = get(path, DEVICE, "UUIDs");
    if (u && g_variant_is_of_type(u, G_VARIANT_TYPE("as"))) {
      gsize n;
      const char **l = g_variant_get_strv(u, &n);
      for (gsize i = 0; i < n; i++) if (!g_ascii_strcasecmp(l[i], U_PHONE)) ours = 1;
      g_free(l);
    }
    if (u) g_variant_unref(u);
  }
  if (ours) bond_seen(path);
}

static void bond_props(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *sig, GVariant *args, gpointer data) {
  (void)c; (void)sender; (void)iface; (void)sig; (void)data;
  if (!bond.on) return;
  const char *of;
  GVariant *ch;
  g_variant_get(args, "(&s@a{sv}@as)", &of, &ch, NULL);
  if (!strcmp(of, DEVICE)) bond_device(path, ch);
  g_variant_unref(ch);
}

static int bond_object(const char *path, GVariant *ifaces, void *first) {
  GVariant *d = g_variant_lookup_value(ifaces, DEVICE, NULL);
  if (!d) return 0;
  if (first && prop_bool(d, "Paired")) g_hash_table_add(bond.before, g_strdup(path));
  if (!first || !bond.watch) bond_device(path, d);
  g_variant_unref(d);
  return 0;
}

static void bond_added(GDBusConnection *c, const char *sender, const char *path, const char *iface, const char *sig, GVariant *args, gpointer data) {
  (void)c; (void)sender; (void)path; (void)iface; (void)sig; (void)data;
  if (!bond.on) return;
  const char *obj;
  GVariant *ifaces;
  g_variant_get(args, "(&o@a{sa{sv}})", &obj, &ifaces);
  bond_object(obj, ifaces, NULL);
  g_variant_unref(ifaces);
}

static void bond_ad(int ok) {
  if (!bond.on || !bond.watch) return;
  if (ok) bond_say("looking", "", "", ""); else bond_fail("adapter");
}

static void bond_on(const char *key, int watch) {
  bond_off();
  link_off();
  ad_unhold();
  ad_idle();
  bond.on = 1;
  bond.watch = watch;
  bond.before = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
  bond.seen = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
  int adverts;
  bond.was_pairable = bond.was_discoverable = 1; // nothing to put back yet
  if (!radio(&adverts)) return bond_fail("radio");
  if (watch && !adverts) return bond_fail("adapter");
  if (!watch && (strlen(key) < 8 || strlen(key) >= sizeof bond.key || strspn(key, "0123456789abcdef") != strlen(key))) return bond_fail("bad key");
  g_strlcpy(bond.key, key, sizeof bond.key);
  ble_phone_yield("*"); // no link and no scan of ours beside it
  bond.sig[0] = g_dbus_connection_signal_subscribe(abus, BLUEZ, PROPS, "PropertiesChanged", NULL, DEVICE, G_DBUS_SIGNAL_FLAGS_NONE, bond_props, NULL, NULL);
  bond.sig[1] = g_dbus_connection_signal_subscribe(abus, BLUEZ, OBJECTS, "InterfacesAdded", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, bond_added, NULL, NULL);
  bond.limit = after(BOND_S * 1000, bond_limit, NULL);
  if (!agent_on(watch)) return bond_fail("radio");
  if (watch) {
    each(bond_object, "first");
    bond.was_pairable = get_bool(hci, ADAPTER, "Pairable");
    bond.was_discoverable = get_bool(hci, ADAPTER, "Discoverable");
    set_mode("Pairable", 1);
    set_mode("Discoverable", 1);
    ad_on(AD_PAIR, 0); // bond_ad says how it went
    return;
  }
  GVariantBuilder f;
  const char *u[] = { U_PHONE };
  g_variant_builder_init(&f, G_VARIANT_TYPE("a{sv}"));
  g_variant_builder_add(&f, "{sv}", "UUIDs", g_variant_new_strv(u, 1));
  g_variant_builder_add(&f, "{sv}", "Transport", g_variant_new_string("le"));
  g_variant_builder_add(&f, "{sv}", "DuplicateData", g_variant_new_boolean(TRUE));
  call_ok(hci, ADAPTER, "SetDiscoveryFilter", g_variant_new("(a{sv})", &f), 5000);
  bond.scanning = call_ok(hci, ADAPTER, "StartDiscovery", NULL, 10000);
  if (!bond.scanning) return bond_fail("radio");
  bond_say("looking", "", "", "");
  each(bond_object, "first");
}

// ---- what there is ----

static void caps(void) {
  int adverts, on = radio(&adverts);
  char s[160];
  snprintf(s, sizeof s, "{\"event\":\"ancs.caps\",\"radio\":%s,\"le\":%s,\"central\":%s,\"selfBond\":%s}", on ? "true" : "false",
           adverts || !on ? "true" : "false", hci[0] ? "true" : "false", on && adverts ? "true" : "false");
  emit(s);
}

static int find_phone(const char *path, GVariant *ifaces, void *data) {
  (void)path;
  GString *s = data;
  GVariant *d = g_variant_lookup_value(ifaces, DEVICE, NULL);
  if (!d) return 0;
  if (prop_bool(d, "Paired") && is_iphone(d)) {
    char a[13];
    plain(prop_str(d, "Address"), a);
    if (s->str[s->len - 1] == '}') g_string_append_c(s, ',');
    g_string_append_printf(s, "{\"addr\":\"%s\",\"name\":", a);
    jesc(s, prop_str(d, "Alias"));
    // Paired over classic alone counts too: iOS gives its notifications over that link as well.
    g_string_append_printf(s, ",\"bond\":true,\"on\":%s}", prop_bool(d, "Connected") ? "true" : "false");
  }
  g_variant_unref(d);
  return 0;
}

static void find(void) {
  GString *s = g_string_new("{\"event\":\"ancs.found\",\"devices\":[");
  each(find_phone, s);
  g_string_append(s, "]}");
  emit(s->str);
  g_string_free(s, TRUE);
}

// ---- commands ----

static void reply(double id, const char *error) {
  if (id <= 0) return;
  JOut o;
  jo_begin(&o);
  jo_num(&o, "id", id);
  jo_bool(&o, "ok", !error);
  if (error) jo_str(&o, "error", error);
  emit(jo_end(&o));
}

static gboolean command(gpointer data) {
  char *line = data;
  JObj *c = json_parse(line);
  const char *cmd = c ? jstr(c, "cmd", "") : "";
  const char *error = NULL;
  int theirs = 0; // ble.c's: an iPhone that isn't paired through BlueZ
  if (!abus) {
    error = "no system bus";
    if (!strcmp(cmd, "ancsCaps")) emit("{\"event\":\"ancs.caps\",\"radio\":false,\"le\":true,\"central\":false,\"selfBond\":false}");
    else if (!strcmp(cmd, "ancsFind")) emit("{\"event\":\"ancs.found\",\"devices\":[]}");
    else if (!strcmp(cmd, "ancsBond")) say("ancs.bond", "state", "failed", "why", "radio", NULL);
    else if (!strcmp(cmd, "ancsStart")) say("ancs.closed", "why", error, NULL);
  } else if (!strcmp(cmd, "ancsCaps")) caps();
  else if (!strcmp(cmd, "ancsFind")) find();
  else if (!strcmp(cmd, "ancsBond")) bond_on(jstr(c, "key", ""), jbool(c, "watch", 0));
  else if (!strcmp(cmd, "ancsBondStop")) bond_off();
  else if (!strcmp(cmd, "ancsAsk")) { if (!bond.on) ad_ask(); }
  else if (!strcmp(cmd, "ancsStart")) { bond_off(); theirs = !link_on(c); }
  else if (!strcmp(cmd, "ancsStop")) { theirs = !link_.on; link_off(); }
  else if (!strcmp(cmd, "ancsWrite")) { theirs = !link_.on; link_write(c); }
  else error = "unknown command";
  if (theirs) ble_handle(line); else if (c) reply(jnum(c, "id", 0), error);
  if (c) json_free(c);
  g_free(line);
  return G_SOURCE_REMOVE;
}

static void bluez_gone(GDBusConnection *c, const char *name, gpointer data) { // bluetoothd restarted or stopped
  (void)c; (void)name; (void)data;
  if (bond.on) bond_fail("radio");
  link_lost("Bluetooth is off");
  ad_unhold();
  ad_off();
}

static gpointer run(gpointer data) {
  (void)data;
  g_main_context_push_thread_default(actx);
  GError *e = NULL;
  gchar *at = g_dbus_address_get_for_bus_sync(G_BUS_TYPE_SYSTEM, NULL, &e);
  if (at) abus = g_dbus_connection_new_for_address_sync(at, G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION, NULL, NULL, &e);
  g_free(at);
  if (e) { fprintf(stderr, "[ancs] system bus: %s\n", e->message); g_error_free(e); }
  if (abus) g_bus_watch_name_on_connection(abus, BLUEZ, G_BUS_NAME_WATCHER_FLAGS_NONE, NULL, bluez_gone, NULL, NULL);
  g_main_loop_run(g_main_loop_new(actx, FALSE));
  return NULL;
}

int ancs_handle(const char *line) {
  if (!strstr(line, "\"cmd\":\"ancs")) return 0;
  if (!actx) {
    actx = g_main_context_new();
    ble_begin();
    g_thread_unref(g_thread_new("ancs", run, NULL));
  }
  g_main_context_invoke(actx, command, g_strdup(line));
  return 1;
}

static gboolean over(gpointer done) {
  if (abus) { bond_off(); g_dbus_connection_flush_sync(abus, NULL, NULL); }
  g_async_queue_push(done, done);
  return G_SOURCE_REMOVE;
}

// Exiting in the middle of a pairing: the adapter goes back as it was (BlueZ would keep it pairable).
void ancs_shutdown(void) {
  if (!actx) return;
  GAsyncQueue *done = g_async_queue_new();
  g_main_context_invoke(actx, over, done);
  g_async_queue_timeout_pop(done, 2 * G_USEC_PER_SEC);
}

#else // built without GLib: no Bluetooth

int ancs_handle(const char *line) {
  if (!strstr(line, "\"cmd\":\"ancs")) return 0;
  JObj *c = json_parse(line);
  const char *cmd = c ? jstr(c, "cmd", "") : "";
  if (!strcmp(cmd, "ancsCaps")) emit("{\"event\":\"ancs.caps\",\"radio\":false,\"le\":false,\"central\":false,\"selfBond\":false}");
  else if (!strcmp(cmd, "ancsFind")) emit("{\"event\":\"ancs.found\",\"devices\":[]}");
  else if (!strcmp(cmd, "ancsBond")) emit("{\"event\":\"ancs.bond\",\"state\":\"failed\",\"why\":\"radio\"}");
  else { if (c) json_free(c); return 0; }
  json_free(c);
  return 1;
}

void ancs_shutdown(void) {}

#endif
