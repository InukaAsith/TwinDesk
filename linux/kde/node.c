// SPDX-License-Identifier: GPL-3.0-only
// Screencast v5 only supplies a recyclable node id. Resolve it while the
// KWin stream is alive, then pin GStreamer to the object's serial as on v6.
#include <pipewire/pipewire.h>
#include <time.h>

struct lookup {
    uint32_t id;
    uint64_t serial;
    int seq;
    bool done;
};

static void global(void *data, uint32_t id, uint32_t perms, const char *type,
                   uint32_t version, const struct spa_dict *props) {
    (void)perms;
    (void)version;
    struct lookup *query = data;
    if (id != query->id || strcmp(type, PW_TYPE_INTERFACE_Node) || !props) return;
    const char *value = spa_dict_lookup(props, PW_KEY_OBJECT_SERIAL);
    if (value) query->serial = strtoull(value, NULL, 10);
}

static void synced(void *data, uint32_t id, int seq) {
    struct lookup *query = data;
    if (id == PW_ID_CORE && query->seq == seq) query->done = true;
}

static const struct pw_registry_events registry_events = {
    .version = PW_VERSION_REGISTRY_EVENTS, .global = global
};
static const struct pw_core_events core_events = {
    .version = PW_VERSION_CORE_EVENTS, .done = synced
};

uint64_t node_serial(uint32_t node) {
    struct lookup query = { .id = node };
    struct spa_hook globals, sync;
    pw_init(NULL, NULL);
    struct pw_loop *loop = pw_loop_new(NULL);
    if (!loop) return 0;
    pw_loop_enter(loop);
    struct pw_context *context = pw_context_new(loop, NULL, 0);
    struct pw_core *core = context ? pw_context_connect(context, NULL, 0) : NULL;
    if (core) {
        pw_core_add_listener(core, &sync, &core_events, &query);
        struct pw_registry *registry = pw_core_get_registry(core, PW_VERSION_REGISTRY, 0);
        if (registry) {
            pw_registry_add_listener(registry, &globals, &registry_events, &query);
            query.seq = pw_core_sync(core, PW_ID_CORE, 0);
            struct timespec start, now;
            clock_gettime(CLOCK_MONOTONIC, &start);
            while (query.seq >= 0 && !query.done) {
                if (pw_loop_iterate(loop, 100) < 0) break;
                clock_gettime(CLOCK_MONOTONIC, &now);
                if (now.tv_sec - start.tv_sec >= 2) break;
            }
            spa_hook_remove(&globals);
            pw_proxy_destroy((struct pw_proxy *)registry);
        }
        spa_hook_remove(&sync);
        pw_core_disconnect(core);
    }
    if (context) pw_context_destroy(context);
    pw_loop_leave(loop);
    pw_loop_destroy(loop);
    return query.done ? query.serial : 0;
}
