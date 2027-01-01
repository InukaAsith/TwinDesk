// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's page (shared/plugin-windows.js): only files of its own folder load, nothing from the network but what its plugin streams to it
// (engine/plugstream.h). Every other request is refused by WebKit itself, before it's made.
#include "window.h"
#include <gio/gio.h>

namespace td {

namespace {

std::string escaped(const std::string &s) { // for a url-filter, a regular expression
  std::string o;
  for (const char c : s) {
    if (strchr("\\^$.|?*+()[]{}", c)) o += '\\';
    o += c;
  }
  return o;
}

// What its plugin streams, for an <img> (WebKit plays no song from an address of its own kind: page/bridge.js gives those the real one).
struct Ask {
  Ref<WebKitURISchemeRequest> request;
  std::string from, range; // http://127.0.0.1:…/<its own>/
  Ref<GInputStream> body;
  gint64 length = -1;
  int status = 0;
  std::string type;
  std::vector<std::pair<std::string, std::string>> lines;
};

void fetch(GTask *t, gpointer, gpointer p, GCancellable *) {
  auto &a = *static_cast<Ask *>(p);
  const std::string rest = a.from.substr(strlen("http://"));
  const size_t slash = rest.find('/');
  const Ref<GSocketClient> c(g_socket_client_new());
  const Ref<GProxyResolver> direct(g_simple_proxy_resolver_new(nullptr, nullptr));
  g_socket_client_set_proxy_resolver(c.get(), direct.get());
  GSocketConnection *on = g_socket_client_connect_to_host(c.get(), rest.substr(0, slash).c_str(), 80, nullptr, nullptr);
  if (!on) return g_task_return_boolean(t, FALSE);
  const Ref<GSocketConnection> own(on);
  const std::string ask = "GET " + rest.substr(slash) + " HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n" + (a.range.empty() ? "" : "Range: " + a.range + "\r\n") + "\r\n";
  GInputStream *in = g_io_stream_get_input_stream(G_IO_STREAM(on));
  if (!g_output_stream_write_all(g_io_stream_get_output_stream(G_IO_STREAM(on)), ask.data(), ask.size(), nullptr, nullptr, nullptr)) return g_task_return_boolean(t, FALSE);
  std::string head;
  for (char b; head.size() < 8192 && (head.size() < 4 || head.compare(head.size() - 4, 4, "\r\n\r\n"));) {
    if (g_input_stream_read(in, &b, 1, nullptr, nullptr) != 1) return g_task_return_boolean(t, FALSE);
    head += b;
  }
  a.status = head.size() > 12 ? atoi(head.c_str() + 9) : 0;
  for (size_t at = head.find("\r\n") + 2; at < head.size();) {
    const size_t e = head.find("\r\n", at), k = head.find(": ", at);
    if (e == std::string::npos || e == at) break;
    if (k < e) {
      const Str name(g_ascii_strdown(head.c_str() + at, gssize(k - at)));
      const std::string v = head.substr(k + 2, e - k - 2);
      if (!strcmp(name.get(), "content-length")) a.length = g_ascii_strtoll(v.c_str(), nullptr, 10);
      else if (!strcmp(name.get(), "content-type")) a.type = v;
      a.lines.push_back({name.get(), v});
    }
    at = e + 2;
  }
  a.body.reset(G_INPUT_STREAM(g_object_ref(in)));
  g_object_set_data_full(G_OBJECT(in), "connection", g_object_ref(on), g_object_unref); // open for as long as it's read
  g_task_return_boolean(t, TRUE);
}

void fetched(GObject *, GAsyncResult *r, gpointer) {
  auto &a = *static_cast<Ask *>(g_task_get_task_data(G_TASK(r)));
  if (!g_task_propagate_boolean(G_TASK(r), nullptr)) {
    GError *e = g_error_new_literal(G_IO_ERROR, G_IO_ERROR_FAILED, "gone");
    webkit_uri_scheme_request_finish_error(a.request.get(), e);
    return g_error_free(e);
  }
  const Ref<WebKitURISchemeResponse> x(webkit_uri_scheme_response_new(a.body.get(), a.length));
  if (!a.type.empty()) webkit_uri_scheme_response_set_content_type(x.get(), a.type.c_str());
  webkit_uri_scheme_response_set_status(x.get(), guint(a.status), nullptr);
  SoupMessageHeaders *h = soup_message_headers_new(SOUP_MESSAGE_HEADERS_RESPONSE);
  for (const auto &[k, v] : a.lines) soup_message_headers_append(h, k.c_str(), v.c_str());
  webkit_uri_scheme_response_set_http_headers(x.get(), h); // takes them
  webkit_uri_scheme_request_finish_with_response(a.request.get(), x.get());
}

} // namespace

Plugin::Plugin(WebKitWebContext *on, const std::string &cache, const Json &o) : id_(o["partition"].s().substr(7)), root_(o["root"].s()), stream_(o["stream"].s()) {
  static std::map<WebKitWebContext *, std::shared_ptr<std::string>> served; // where each one's come from
  auto &from = served[on];
  if (!from) {
    from = std::make_shared<std::string>();
    webkit_security_manager_register_uri_scheme_as_secure(webkit_web_context_get_security_manager(on), "td-stream");
    webkit_web_context_register_uri_scheme(on, "td-stream", [](WebKitURISchemeRequest *r, gpointer p) {
      const std::string &at = *static_cast<std::string *>(p), uri = webkit_uri_scheme_request_get_uri(r);
      const size_t path = uri.find('/', strlen("td-stream://"));
      if (at.empty() || path == std::string::npos) {
        GError *e = g_error_new_literal(G_IO_ERROR, G_IO_ERROR_FAILED, "nothing there");
        webkit_uri_scheme_request_finish_error(r, e);
        return g_error_free(e);
      }
      auto *a = new Ask{Ref<WebKitURISchemeRequest>(WEBKIT_URI_SCHEME_REQUEST(g_object_ref(r))), at + uri.substr(path + 1), "", {}, -1, 0, "", {}};
      SoupMessageHeaders *h = webkit_uri_scheme_request_get_http_headers(r);
      if (const char *x = h ? soup_message_headers_get_one(h, "Range") : nullptr; x && !strpbrk(x, "\r\n")) a->range = x;
      GTask *t = g_task_new(r, nullptr, fetched, nullptr);
      g_task_set_task_data(t, a, [](gpointer p) { delete static_cast<Ask *>(p); });
      g_task_run_in_thread(t, fetch);
      g_object_unref(t);
    }, from.get(), nullptr);
  }
  *from = stream_;
  const auto rule = [](const std::string &what, const char *then) { return Json{{"trigger", Json{{"url-filter", what}, {"url-filter-is-case-sensitive", true}}}, {"action", Json{{"type", then}}}}; };
  Json l = Json::List{rule(".*", "block")};
  for (const std::string &x : {"^" + escaped(root_), std::string("^data:"), std::string("^blob:"), "^td-stream://" + escaped(id_) + "/", "^" + escaped(stream_)}) if (x.size() > 1) l.push(rule(x, "ignore-previous-rules"));
  const std::string s = l.text();
  const Ref<WebKitUserContentFilterStore> store(webkit_user_content_filter_store_new((cache + "/filters").c_str()));
  const Bytes b(g_bytes_new(s.data(), s.size()));
  webkit_user_content_filter_store_save(store.get(), id_.c_str(), b.get(), nullptr, [](GObject *o, GAsyncResult *r, gpointer p) {
    const std::unique_ptr<std::weak_ptr<Plugin *>> me(static_cast<std::weak_ptr<Plugin *> *>(p));
    Fail e;
    WebKitUserContentFilter *f = webkit_user_content_filter_store_save_finish(WEBKIT_USER_CONTENT_FILTER_STORE(o), r, &e.e);
    const auto a = me->lock();
    if (f && a) {
      (*a)->filter_ = f;
      if ((*a)->then_) std::exchange((*a)->then_, nullptr)();
    } else if (f) webkit_user_content_filter_unref(f);
    else g_printerr("[shell] a plugin's page stays shut: %s\n", e.why().c_str()); // never open to all
  }, new std::weak_ptr<Plugin *>(me_));
}
Plugin::~Plugin() {
  if (filter_) webkit_user_content_filter_unref(filter_);
}

void Plugin::ready(std::function<void()> fn) { filter_ ? fn() : void(then_ = std::move(fn)); }

void Plugin::load(WebKitWebView *v, const std::string &url) {
  WebKitUserContentManager *m = webkit_web_view_get_user_content_manager(v);
  webkit_user_content_manager_remove_all_filters(m), webkit_user_content_manager_add_filter(m, filter_);
  // A page with a policy of its own says td-stream: in it: where a song really comes from is that too.
  if (const Str f{g_filename_from_uri(url.substr(0, url.find('?')).c_str(), nullptr, nullptr)}; f && !stream_.empty()) {
    char *b = nullptr;
    gsize n = 0;
    if (g_file_get_contents(f.get(), &b, &n, nullptr)) {
      std::string s(b, n);
      g_free(b);
      const std::string there = stream_.substr(0, stream_.find('/', strlen("http://")));
      if (s.find("Content-Security-Policy") != s.npos && s.find("td-stream:") != s.npos) {
        for (size_t at = 0; (at = s.find("td-stream:", at)) != s.npos;) {
          at += strlen("td-stream:");
          if (at < s.size() && s[at] != '/') s.insert(at, " " + there), at += there.size() + 1;
        }
        const Bytes all(g_bytes_new(s.data(), s.size()));
        return webkit_web_view_load_bytes(v, all.get(), "text/html", "utf-8", url.c_str());
      }
    }
  }
  webkit_web_view_load_uri(v, url.c_str());
}

} // namespace td
