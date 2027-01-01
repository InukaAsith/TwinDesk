// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "window.h"

namespace td {
namespace {

template <class F> void connect(gpointer o, const char *signal, F fn, gpointer d) { g_signal_connect(o, signal, G_CALLBACK(+fn), d); }

GdkRGBA colour(const std::string &s) {
  GdkRGBA c{1, 1, 1, 1};
  // Electron's #aarrggbb; GTK's is #rrggbbaa.
  if (s.size() == 9 && s[0] == '#') gdk_rgba_parse(&c, ("#" + s.substr(3) + s.substr(1, 2)).c_str());
  else gdk_rgba_parse(&c, s.c_str());
  return c;
}

std::string folder(const Shell &shell) { return (shell.dataDir.empty() ? text(g_build_filename(g_get_user_config_dir(), shell.name.c_str(), nullptr)) : shell.dataDir) + "/WebView"; }

// The pages' web contexts, by partition: Electron's sessions. Kept for as long as we run.
WebKitWebContext *context(const std::string &partition, const Shell &shell) {
  static std::map<std::string, Ref<WebKitWebContext>> all;
  auto &c = all[partition];
  if (!c) {
    // The app's own pages keep what they remember, and so does a persist: one; others forget it all.
    std::string at = folder(shell);
    if (!partition.empty()) at += "/" + text(g_uri_escape_string(partition.c_str(), nullptr, FALSE));
    const Ref<WebKitWebsiteDataManager> d(partition.empty() || partition.rfind("persist:", 0) == 0 ? webkit_website_data_manager_new("base-data-directory", at.c_str(), "base-cache-directory", (at + "/Cache").c_str(), nullptr) : webkit_website_data_manager_new_ephemeral());
    c.reset(webkit_web_context_new_with_website_data_manager(d.get()));
    webkit_web_context_set_cache_model(c.get(), WEBKIT_CACHE_MODEL_DOCUMENT_VIEWER);
  }
  return c.get();
}

std::string path(const char *uri) { return text(g_filename_from_uri(uri, nullptr, nullptr)); }

struct Asked { // an executeJavaScript under way; the window may be gone when it answers
  Engine *engine;
  Json id;
  std::string code, world;
  bool plain;
};

void evaluated(GObject *o, GAsyncResult *r, gpointer p) {
  std::unique_ptr<Asked> a(static_cast<Asked *>(p));
  Fail e;
  JSCValue *v = a->plain ? webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(o), r, &e.e) : webkit_web_view_call_async_javascript_function_finish(WEBKIT_WEB_VIEW(o), r, &e.e);
  const Ref<JSCValue> own(v);
  if (v) return a->engine->result(a->id, jsc_value_is_string(v) ? Json(text(jsc_value_to_string(v))) : a->plain ? Json(text(jsc_value_to_json(v, 0))) : Json());
  // Not one expression: some statements then.
  if (!a->plain && e.why().find("SyntaxError") != std::string::npos) {
    a->plain = true;
    Asked *b = a.release();
    return webkit_web_view_evaluate_javascript(WEBKIT_WEB_VIEW(o), b->code.c_str(), gssize(b->code.size()), b->world.empty() ? nullptr : b->world.c_str(), nullptr, nullptr, evaluated, b);
  }
  a->engine->failed(a->id, e.why());
}

} // namespace

bool Window::graphics() {
  const std::unique_ptr<GDir, decltype(&g_dir_close)> d(g_dir_open("/dev/dri", 0, nullptr), g_dir_close);
  while (const char *n = d ? g_dir_read_name(d.get()) : nullptr) if (g_str_has_prefix(n, "renderD")) return true;
  return false;
}

Window::Window(Pages &s, const Json &o) : Frame(s, o), shell_(s), token_(o["token"].s()) {
  Window *in = o["within"].i() ? shell_.window(o["within"]) : nullptr;
  within_ = in ? in->id_ : 0;
  plugin_ = o["partition"].s().rfind("plugin-", 0) == 0;

  const Ref<WebKitUserContentManager> content(webkit_user_content_manager_new());
  webkit_user_content_manager_register_script_message_handler(content.get(), "td");
  WebKitUserScript *script = webkit_user_script_new(o["script"].c(), WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, nullptr, nullptr);
  webkit_user_content_manager_add_script(content.get(), script);
  webkit_user_script_unref(script);
  const Ref<WebKitSettings> how(webkit_settings_new());
  webkit_settings_set_allow_file_access_from_file_urls(how.get(), TRUE); // Electron's file: pages read their folder
  webkit_settings_set_enable_developer_extras(how.get(), g_getenv("TWINDESK_SHELL_LOG") != nullptr);
  webkit_settings_set_enable_back_forward_navigation_gestures(how.get(), FALSE);
  webkit_settings_set_enable_smooth_scrolling(how.get(), TRUE);
  webkit_settings_set_javascript_can_open_windows_automatically(how.get(), TRUE); // asked of the engine, never opened here
  webkit_settings_set_enable_page_cache(how.get(), FALSE);
  // No graphics chip: layers would be drawn by the processor, each kept in memory (twice what Electron takes).
  static const bool gpu = Window::graphics();
  webkit_settings_set_hardware_acceleration_policy(how.get(), gpu ? WEBKIT_HARDWARE_ACCELERATION_POLICY_ALWAYS : WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER);
  webkit_settings_set_media_playback_requires_user_gesture(how.get(), !o["autoplay"]);
  WebKitWebsitePolicies *play = webkit_website_policies_new_with_policies("autoplay", o["autoplay"] ? WEBKIT_AUTOPLAY_ALLOW : WEBKIT_AUTOPLAY_ALLOW_WITHOUT_SOUND, nullptr);
  web_ = WEBKIT_WEB_VIEW(g_object_new(WEBKIT_TYPE_WEB_VIEW, "web-context", context(o["partition"].s(), shell_), "user-content-manager", content.get(), "settings", how.get(), "website-policies", play, nullptr));
  g_object_unref(play);
  const GdkRGBA back = transparent_ ? GdkRGBA{0, 0, 0, 0} : colour(o["background"].s());
  webkit_web_view_set_background_color(web_, &back);
  over_ = gtk_overlay_new();
  gtk_container_add(GTK_CONTAINER(win_), over_);
  gtk_widget_show(over_);
  // Where the pages that lie in it are: WebKit would have them as large as what they show.
  connect(over_, "get-child-position", [](GtkOverlay *, GtkWidget *w, GdkRectangle *at, gpointer p) -> gboolean {
    auto *self = static_cast<Window *>(p);
    for (const int n : self->inside)
      if (const Window *x = self->shell_.window(n); x && GTK_WIDGET(x->web_) == w) return *at = {std::max(0, x->x_), std::max(0, x->y_), x->w_, x->h_}, TRUE;
    return FALSE;
  }, this);
  if (in) {
    in->inside.push_back(id_);
    gtk_overlay_add_overlay(GTK_OVERLAY(in->over_), GTK_WIDGET(web_));
  } else {
    gtk_container_add(GTK_CONTAINER(over_), GTK_WIDGET(web_));
    gtk_widget_show(GTK_WIDGET(web_));
  }
  full_ = !plugin_ || o["full"].yes();
  if (!o["root"].s().empty()) shut_ = std::make_unique<Plugin>(webkit_web_view_get_context(web_), folder(shell_), o);
  connect(web_, "enter-fullscreen", [](WebKitWebView *, gpointer p) -> gboolean { return !static_cast<Window *>(p)->full_; }, this);

  connect(content.get(), "script-message-received::td", [](WebKitUserContentManager *, WebKitJavascriptResult *r, gpointer p) {
    const Str s(jsc_value_to_string(webkit_javascript_result_get_js_value(r)));
    if (s) static_cast<Window *>(p)->message(s.get(), strlen(s.get()));
  }, this);
  connect(web_, "load-changed", [](WebKitWebView *, WebKitLoadEvent e, gpointer p) {
    auto *w = static_cast<Window *>(p);
    if (e == WEBKIT_LOAD_STARTED) w->load("start");
    else if (e == WEBKIT_LOAD_COMMITTED) w->load("commit");
    else if (e == WEBKIT_LOAD_FINISHED) w->load("done");
  }, this);
  connect(web_, "load-failed", [](WebKitWebView *, WebKitLoadEvent, char *, GError *e, gpointer p) -> gboolean {
    if (!g_error_matches(e, WEBKIT_POLICY_ERROR, WEBKIT_POLICY_ERROR_FRAME_LOAD_INTERRUPTED_BY_POLICY_CHANGE)) static_cast<Window *>(p)->load("fail", e->message);
    return TRUE;
  }, this);
  connect(web_, "decide-policy", [](WebKitWebView *, WebKitPolicyDecision *d, WebKitPolicyDecisionType t, gpointer p) { return static_cast<Window *>(p)->decide(d, t); }, this);
  connect(web_, "create", [](WebKitWebView *, WebKitNavigationAction *a, gpointer p) -> GtkWidget * {
    auto *w = static_cast<Window *>(p);
    w->shell_.event({{"e", "popup"}, {"id", w->id_}, {"url", webkit_uri_request_get_uri(webkit_navigation_action_get_request(a))}});
    return nullptr;
  }, this);
  connect(web_, "context-menu", [](WebKitWebView *, WebKitContextMenu *, GdkEvent *, WebKitHitTestResult *, gpointer) -> gboolean { return TRUE; }, this); // Electron shows none
  connect(web_, "permission-request", [](WebKitWebView *, WebKitPermissionRequest *r, gpointer p) -> gboolean {
    // Our own pages, as in Electron; a plugin's (a session of its own) gets none.
    static_cast<Window *>(p)->plugin_ ? webkit_permission_request_deny(r) : webkit_permission_request_allow(r);
    return TRUE;
  }, this);
  connect(web_, "web-process-terminated", [](WebKitWebView *, WebKitWebProcessTerminationReason r, gpointer p) {
    auto *w = static_cast<Window *>(p);
    w->shell_.event({{"e", "crashed"}, {"id", w->id_}, {"why", r == WEBKIT_WEB_PROCESS_EXCEEDED_MEMORY_LIMIT ? "oom" : r == WEBKIT_WEB_PROCESS_TERMINATED_BY_API ? "killed" : "crashed"}});
  }, this);
  connect(web_, "notify::title", [](GObject *o, GParamSpec *, gpointer p) {
    const char *t = webkit_web_view_get_title(WEBKIT_WEB_VIEW(o));
    auto *w = static_cast<Window *>(p);
    if (t && *t) w->shell_.event({{"e", "title"}, {"id", w->id_}, {"title", t}});
  }, this);
  connect(web_, "notify::is-web-process-responsive", [](GObject *o, GParamSpec *, gpointer p) {
    auto *w = static_cast<Window *>(p);
    w->shell_.event({{"e", "stuck"}, {"id", w->id_}, {"on", !webkit_web_view_get_is_web_process_responsive(WEBKIT_WEB_VIEW(o))}});
  }, this);
  // Dropped files: their paths, before the page has them (page/bridge.js, webUtils).
  connect(web_, "drag-data-received", [](GtkWidget *, GdkDragContext *, int, int, GtkSelectionData *d, guint, guint, gpointer p) {
    char **uris = gtk_selection_data_get_uris(d);
    if (!uris) return;
    Json list = Json::List{};
    for (char **u = uris; *u; u++) if (const std::string f = path(*u); !f.empty()) list.push(f);
    g_strfreev(uris);
    auto *w = static_cast<Window *>(p);
    w->dragging_.clear();
    const std::string js = "window.__td&&__td(" + Json(w->token_).text() + "," + Json{{"p", list}}.text() + ")";
    webkit_web_view_evaluate_javascript(w->web_, js.c_str(), gssize(js.size()), nullptr, nullptr, nullptr, nullptr, nullptr);
  }, this);
  // Files dragged out of a page (webContents.startDrag).
  connect(web_, "drag-data-get", [](GtkWidget *w, GdkDragContext *, GtkSelectionData *d, guint, guint, gpointer p) {
    auto *self = static_cast<Window *>(p);
    if (self->dragging_.empty()) return;
    std::vector<Str> uris;
    std::vector<char *> list;
    for (const auto &f : self->dragging_) if (char *u = g_filename_to_uri(f.c_str(), nullptr, nullptr)) uris.emplace_back(u), list.push_back(u);
    list.push_back(nullptr);
    gtk_selection_data_set_uris(d, list.data());
    g_signal_stop_emission_by_name(w, "drag-data-get"); // not WebKit's
  }, this);
  connect(web_, "button-press-event", [](GtkWidget *, GdkEvent *e, gpointer p) -> gboolean {
    static_cast<Window *>(p)->press_.reset(gdk_event_copy(e));
    return FALSE;
  }, this);
}

Window::~Window() {
  g_signal_handlers_disconnect_by_data(win_, this); // first: destroying sends some, and the engine is done with this window
  g_signal_handlers_disconnect_by_data(over_, this);
  g_signal_handlers_disconnect_by_data(web_, this);
  g_signal_handlers_disconnect_by_data(webkit_web_view_get_user_content_manager(web_), this);
  for (auto &x : styles_) webkit_user_style_sheet_unref(x.second);
  for (const int n : std::exchange(inside, {})) shell_.windows.erase(n); // they go with it
  if (within_) {
    if (Window *w = shell_.window(within_)) w->inside.erase(std::remove(w->inside.begin(), w->inside.end(), id_), w->inside.end());
    gtk_widget_destroy(GTK_WIDGET(web_));
  }
  gtk_widget_destroy(win_); // while what its page is made of is still here
}

// ---- the page ----

void Window::message(const char *s, size_t n) {
  if (n < token_.size() || std::string_view(s, token_.size()) != token_) return; // not from bridge.js
  const std::string_view m(s + token_.size(), n - token_.size());
  // The window's own: at once, while the button is down.
  if (press_ && (m == "[\"move\"]" || m.substr(0, 8) == "[\"size\",")) {
    const GdkEventButton &b = press_->button;
    if (m[2] == 'm') return gtk_window_begin_move_drag(gtk(), int(b.button), int(b.x_root), int(b.y_root), b.time);
    Json j;
    if (!Json::parse(m, j)) return;
    const std::string &at = j.at(1).s();
    static const std::map<std::string, GdkWindowEdge> edges{{"n", GDK_WINDOW_EDGE_NORTH}, {"s", GDK_WINDOW_EDGE_SOUTH}, {"w", GDK_WINDOW_EDGE_WEST}, {"e", GDK_WINDOW_EDGE_EAST}, {"nw", GDK_WINDOW_EDGE_NORTH_WEST}, {"ne", GDK_WINDOW_EDGE_NORTH_EAST}, {"sw", GDK_WINDOW_EDGE_SOUTH_WEST}, {"se", GDK_WINDOW_EDGE_SOUTH_EAST}};
    const auto e = edges.find(at);
    if (e != edges.end()) gtk_window_begin_resize_drag(gtk(), e->second, int(b.button), int(b.x_root), int(b.y_root), b.time);
    return;
  }
  shell_.event({{"e", "page"}, {"id", id_}, {"m", std::string(m)}});
}

void Window::load(const std::string &at, const std::string &why) {
  const char *u = webkit_web_view_get_uri(web_);
  Json m{{"e", "load"}, {"id", id_}, {"at", at}, {"url", u ? u : ""}};
  if (!why.empty()) m.set("why", why);
  shell_.event(m);
}

gboolean Window::decide(WebKitPolicyDecision *d, WebKitPolicyDecisionType t) {
  if (t == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
  WebKitNavigationAction *a = webkit_navigation_policy_decision_get_navigation_action(WEBKIT_NAVIGATION_POLICY_DECISION(d));
  const char *uri = webkit_uri_request_get_uri(webkit_navigation_action_get_request(a));
  if (t == WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) shell_.event({{"e", "popup"}, {"id", id_}, {"url", uri}});
  else {
    // The engine's own load, what it leads to, a reload, a place in the same page: go on.
    const char *now = webkit_web_view_get_uri(web_);
    const std::string_view here(now ? now : ""), there(uri);
    if (own_ || webkit_navigation_action_is_redirect(a) || webkit_navigation_action_get_navigation_type(a) == WEBKIT_NAVIGATION_TYPE_RELOAD || here.substr(0, here.find('#')) == there.substr(0, there.find('#'))) return own_ = false, FALSE;
    if (plugin_) return frames(d, uri), TRUE;
    shell_.event({{"e", "leave"}, {"id", id_}, {"url", uri}});
  }
  webkit_policy_decision_ignore(d);
  return TRUE;
}

// WebKit asks about a page in the page (<iframe>) in the same words as about the page itself. Only a plugin's may have one.
void Window::frames(WebKitPolicyDecision *d, const std::string &to) {
  struct Ask {
    Engine *engine;
    int id;
    std::string to;
    Ref<WebKitPolicyDecision> d;
  };
  const std::string js = "[...document.querySelectorAll('iframe,frame,object,embed')].some((x) => (x.src || x.data) === " + Json(to).text() + ")";
  webkit_web_view_evaluate_javascript(web_, js.c_str(), gssize(js.size()), "td-frames", nullptr, nullptr, [](GObject *o, GAsyncResult *r, gpointer p) {
    const std::unique_ptr<Ask> a(static_cast<Ask *>(p));
    const Ref<JSCValue> v(webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(o), r, nullptr));
    if (v && jsc_value_to_boolean(v.get())) return webkit_policy_decision_use(a->d.get());
    webkit_policy_decision_ignore(a->d.get());
    a->engine->event({{"e", "leave"}, {"id", a->id}, {"url", a->to}});
  }, new Ask{shell_.engine, id_, to, Ref<WebKitPolicyDecision>(WEBKIT_POLICY_DECISION(g_object_ref(d)))});
}

void Window::eval(const Json &m) {
  auto *a = new Asked{shell_.engine, m["i"], m["code"].s(), m["world"].s(), false};
  const std::string body = "const r = await (" + a->code + "\n); return r === undefined ? '' : JSON.stringify(r);";
  webkit_web_view_call_async_javascript_function(web_, body.c_str(), gssize(body.size()), nullptr, a->world.empty() ? nullptr : a->world.c_str(), nullptr, nullptr, evaluated, a);
}

void Window::css(const std::string &key, const Json &css) {
  WebKitUserContentManager *c = webkit_web_view_get_user_content_manager(web_);
  if (const auto x = styles_.find(key); x != styles_.end()) webkit_user_content_manager_remove_style_sheet(c, x->second), webkit_user_style_sheet_unref(x->second), styles_.erase(x);
  if (!css) return;
  WebKitUserStyleSheet *s = webkit_user_style_sheet_new(css.c(), WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_STYLE_LEVEL_AUTHOR, nullptr, nullptr);
  webkit_user_content_manager_add_style_sheet(c, s);
  styles_[key] = s;
}

// ---- the window ----

void Window::on(const std::string &op, const Json &m, Json &out) {
  if (op == "win.js") webkit_web_view_evaluate_javascript(web_, m["code"].c(), gssize(m["code"].s().size()), nullptr, nullptr, nullptr, nullptr, nullptr);
  else if (op == "win.load") {
    if (shut_) shut_->ready([this, url = m["url"].s()] { own_ = true, shut_->load(web_, url); });
    else own_ = true, webkit_web_view_load_uri(web_, m["url"].c());
  }
  else if (op == "win.reload") webkit_web_view_reload_bypass_cache(web_);
  else if (op == "win.eval") eval(m);
  else if (op == "win.css") css(m["key"].s(), m["css"]);
  else if (op == "win.zoom") webkit_web_view_set_zoom_level(web_, m["z"].num(1));
  else if (op == "win.mute") webkit_web_view_set_is_muted(web_, bool(m["on"]));
  else if (op == "win.tools") webkit_web_inspector_show(webkit_web_view_get_inspector(web_));
  else if (op == "win.show" && within_) gtk_widget_set_visible(GTK_WIDGET(web_), bool(m["on"]));
  else if (op == "win.edit") {
    static const std::map<std::string, const char *> all{{"copy", WEBKIT_EDITING_COMMAND_COPY}, {"cut", WEBKIT_EDITING_COMMAND_CUT}, {"paste", WEBKIT_EDITING_COMMAND_PASTE}, {"pasteAndMatchStyle", WEBKIT_EDITING_COMMAND_PASTE_AS_PLAIN_TEXT}, {"selectAll", WEBKIT_EDITING_COMMAND_SELECT_ALL}, {"undo", WEBKIT_EDITING_COMMAND_UNDO}, {"redo", WEBKIT_EDITING_COMMAND_REDO}, {"delete", "Delete"}};
    if (const auto x = all.find(m["what"].s()); x != all.end()) webkit_web_view_execute_editing_command(web_, x->second);
  } else if (op == "win.drag") {
    dragging_.clear();
    for (const Json &f : m["files"].list()) dragging_.push_back(f.s());
    if (!press_ || dragging_.empty()) return;
    GtkTargetList *t = gtk_target_list_new(nullptr, 0);
    gtk_target_list_add_uri_targets(t, 0);
    GdkDragContext *c = gtk_drag_begin_with_coordinates(GTK_WIDGET(web_), t, GDK_ACTION_COPY, 1, press_.get(), -1, -1);
    gtk_target_list_unref(t);
    const Ref<GdkPixbuf> icon = picture(un64(m["icon"].s()));
    if (c && icon) gtk_drag_set_icon_pixbuf(c, icon.get(), 0, 0);
  } else Frame::on(op, m, out);
}

void Window::set(const std::string &k, const Json &v) {
  if (k == "background" && !transparent_) {
    const GdkRGBA c = colour(v.s());
    webkit_web_view_set_background_color(web_, &c);
  } else if (k == "bounds" && within_) { // over the page of another
    x_ = v["x"].i(), y_ = v["y"].i(), w_ = std::max(1, v["width"].i()), h_ = std::max(1, v["height"].i());
    if (Window *in = shell_.window(within_)) gtk_widget_queue_resize(in->over_);
  } else Frame::set(k, v);
}

} // namespace td
