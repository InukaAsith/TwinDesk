// SPDX-License-Identifier: GPL-3.0-only
// KDE Plasma 6 only. One process owns one KWin window stream. No output/desktop fallback.
#include <gst/app/gstappsink.h>
#include <gst/video/video.h>
#include <stdio.h>
#include <stdint.h>
#include <unistd.h>
#include <poll.h>
#include <string.h>
#include "zkde-screencast-unstable-v1.h"
#include "keystate.h"

static struct zkde_screencast_unstable_v1 *cast;
static struct org_kde_kwin_keystate *keys;
uint64_t node_serial(uint32_t node);
static uint64_t serial;
static uint32_t node_id;
static int ready;
static int done, control;

static void key(void *p, struct org_kde_kwin_keystate *k, uint32_t which, uint32_t state) {
    (void)p; (void)k;
    if (which == ORG_KDE_KWIN_KEYSTATE_KEY_CONTROL)
        control = state == ORG_KDE_KWIN_KEYSTATE_STATE_PRESSED;
}
static const struct org_kde_kwin_keystate_listener key_events = {key};

static void added(void *p, struct wl_registry *reg, uint32_t id, const char *iface, uint32_t v) {
    (void)p;
    if (!strcmp(iface, zkde_screencast_unstable_v1_interface.name) && v >= 5)
        cast = wl_registry_bind(reg, id, &zkde_screencast_unstable_v1_interface,
                                MIN(v, (uint32_t)zkde_screencast_unstable_v1_interface.version));
    if (!strcmp(iface, org_kde_kwin_keystate_interface.name) && v >= 5) {
        keys = wl_registry_bind(reg, id, &org_kde_kwin_keystate_interface, 5);
        org_kde_kwin_keystate_add_listener(keys, &key_events, NULL);
        org_kde_kwin_keystate_fetchStates(keys);
    }
}
static void removed(void *p, struct wl_registry *r, uint32_t id) { (void)p; (void)r; (void)id; }
static const struct wl_registry_listener registry_events = {added, removed};

typedef struct zkde_screencast_stream_unstable_v1 Stream;
static void closed(void *p, Stream *s) { (void)p; (void)s; done = 1; }
static void failed(void *p, Stream *s, const char *msg) { fprintf(stderr, "KWin: %s\n", msg); closed(p,s); }
static void created(void *p, Stream *s, uint32_t node) {
    (void)p; (void)s;
    node_id = node;
    ready = 1;
}
#ifdef ZKDE_SCREENCAST_STREAM_UNSTABLE_V1_SERIAL_SINCE_VERSION
static void on_serial(void *p, Stream *s, uint32_t hi, uint32_t lo) {
    (void)p; (void)s;
    serial = ((uint64_t)hi << 32) | lo;
    ready = 1;
}
static const struct zkde_screencast_stream_unstable_v1_listener events = {closed,created,failed,on_serial};
#else
static const struct zkde_screencast_stream_unstable_v1_listener events = {closed,created,failed};
#endif

// Tightly packed I420 with a little-endian (width,height) header. Gst may pad each row.
static int frame(GstSample *sample) {
    GstVideoInfo info;
    GstVideoFrame f;
    if (!gst_video_info_from_caps(&info, gst_sample_get_caps(sample)) ||
        !gst_video_frame_map(&f, &info, gst_sample_get_buffer(sample), GST_MAP_READ)) return 0;
    uint32_t hdr[] = {GUINT32_TO_LE(info.width), GUINT32_TO_LE(info.height)};
    int ok = fwrite(hdr, sizeof hdr, 1, stdout) == 1;
    for (int i = 0; ok && i < 3; i++) {
        const uint8_t *ptr = GST_VIDEO_FRAME_COMP_DATA(&f, i);
        size_t n = GST_VIDEO_FRAME_COMP_WIDTH(&f, i);
        for (int y = 0; ok && y < GST_VIDEO_FRAME_COMP_HEIGHT(&f, i); y++) {
            ok = fwrite(ptr, 1, n, stdout) == n;
            ptr += GST_VIDEO_FRAME_COMP_STRIDE(&f, i);
        }
    }
    gst_video_frame_unmap(&f);
    return ok && !fflush(stdout);
}

static int pump(struct wl_display *d, int fps) {
    gst_init(NULL, NULL);
    GError *err = NULL;
    gchar *spec = g_strdup_printf("pipewiresrc target-object=%" G_GUINT64_FORMAT
        " do-timestamp=true ! queue max-size-buffers=1 leaky=downstream ! "
        "videoconvert ! video/x-raw,format=I420,width=[1,8192],height=[1,8192] ! "
        "appsink name=out sync=false max-buffers=1 drop=true", serial);
    GstElement *pipeline = gst_parse_launch(spec, &err);
    g_free(spec);
    if (!pipeline || err) { fprintf(stderr, "%s\n", err ? err->message : "No capture pipeline"); return 1; }
    GstAppSink *out = GST_APP_SINK(gst_bin_get_by_name(GST_BIN(pipeline), "out"));
    GstBus *bus = gst_element_get_bus(pipeline);
    gst_element_set_state(pipeline, GST_STATE_PLAYING);
    struct pollfd fd = {wl_display_get_fd(d), POLLIN, 0};
    int result = 0;
    gint64 next = 0;
    while (!done) {
        if (poll(&fd, 1, 0) > 0 && (wl_display_dispatch(d) < 0 || done)) break;
        GstMessage *msg = gst_bus_pop_filtered(bus, GST_MESSAGE_ERROR | GST_MESSAGE_EOS);
        if (msg) {
            if (GST_MESSAGE_TYPE(msg) == GST_MESSAGE_ERROR) {
                gst_message_parse_error(msg, &err, NULL);
                fprintf(stderr, "Capture: %s\n", err->message);
                result = 1;
            }
            gst_message_unref(msg);
            break;
        }
        GstSample *sample = gst_app_sink_try_pull_sample(out, 100 * GST_MSECOND);
        if (!sample) continue;
        if (poll(&fd, 1, 0) > 0 && (wl_display_dispatch(d) < 0 || done)) {
            gst_sample_unref(sample);
            break;
        }
        int ok = frame(sample);
        gst_sample_unref(sample);
        if (!ok) { result = 1; break; }
        next = MAX(next + 1000000 / fps, g_get_monotonic_time());
        gint64 wait = next - g_get_monotonic_time();
        if (wait > 0) g_usleep(wait);
    }
    gst_element_set_state(pipeline, GST_STATE_NULL);
    gst_object_unref(bus);
    gst_object_unref(out);
    gst_object_unref(pipeline);
    return result;
}

int main(int argc, char **argv) {
    struct wl_display *d = wl_display_connect(NULL);
    if (!d) return 1;
    struct wl_registry *reg = wl_display_get_registry(d);
    wl_registry_add_listener(reg, &registry_events, NULL);
    if (wl_display_roundtrip(d) < 0 || wl_display_roundtrip(d) < 0 || !cast || !keys) {
        fprintf(stderr, "Requires KDE window capture permission, screencast v5+ and key state v5\n");
        return 1;
    }
    if (argc == 2 && !strcmp(argv[1], "--check")) { puts(control ? "held" : "up"); return 0; }
    if (argc != 3) return 2;
    int fps = atoi(argv[2]);
    if (fps < 1 || fps > 120) return 2;
    Stream *s = zkde_screencast_unstable_v1_stream_window(cast, argv[1], ZKDE_SCREENCAST_UNSTABLE_V1_POINTER_HIDDEN);
    zkde_screencast_stream_unstable_v1_add_listener(s, &events, NULL);
    while (!ready && !done && wl_display_dispatch(d) >= 0) {}
    if (ready && !done && !serial && wl_proxy_get_version((struct wl_proxy *)cast) == 5) {
        serial = node_serial(node_id);
        // Flush any close during discovery before attaching to the node.
        if (wl_display_roundtrip(d) < 0) done = 1;
        if (!serial) fprintf(stderr, "KWin PipeWire node %u unavailable\n", node_id);
    }
    int rc = serial && !done ? pump(d, fps) : 1;
    zkde_screencast_stream_unstable_v1_close(s);
    wl_display_flush(d);
    wl_display_disconnect(d);
    return rc;
}
