// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A window files can be dragged from, for app-drag.js: dragsource <file>…  It says "up", then how each drag ended, and what's dropped on it.
//   gcc -o dragsource dragsource.c $(pkg-config --cflags --libs gtk+-3.0)
#include <gtk/gtk.h>

static void give(GtkWidget *w, GdkDragContext *c, GtkSelectionData *d, guint info, guint at, gpointer files) {
  (void)w, (void)c, (void)info, (void)at;
  char **l = files;
  const int n = (int)g_strv_length(l);
  char **uris = g_new0(char *, n + 1);
  for (int k = 0; k < n; k++) uris[k] = g_filename_to_uri(l[k], NULL, NULL);
  gtk_selection_data_set_uris(d, uris);
  g_strfreev(uris);
}
static void over(GtkWidget *w, GdkDragContext *c, gpointer u) { (void)w, (void)c, (void)u, puts("ended"); }
static void got(GtkWidget *w, GdkDragContext *c, int x, int y, GtkSelectionData *d, guint info, guint at, gpointer u) {
  (void)w, (void)c, (void)x, (void)y, (void)info, (void)at, (void)u;
  char **l = gtk_selection_data_get_uris(d);
  for (int k = 0; l && l[k]; k++) printf("dropped %s\n", l[k]);
  puts("that's all"), g_strfreev(l);
}
static gboolean up(gpointer u) { return (void)u, puts("up"), G_SOURCE_REMOVE; }

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  gtk_init(&argc, &argv);
  GtkWidget *w = gtk_window_new(GTK_WINDOW_POPUP), *b = gtk_event_box_new();
  gtk_container_add(GTK_CONTAINER(w), b);
  gtk_window_move(GTK_WINDOW(w), 100, 100), gtk_window_set_default_size(GTK_WINDOW(w), 300, 200);
  gtk_drag_source_set(b, GDK_BUTTON1_MASK, NULL, 0, GDK_ACTION_COPY);
  gtk_drag_source_add_uri_targets(b);
  g_signal_connect(b, "drag-data-get", G_CALLBACK(give), argv + 1);
  gtk_drag_dest_set(b, GTK_DEST_DEFAULT_ALL, NULL, 0, GDK_ACTION_COPY), gtk_drag_dest_add_uri_targets(b);
  g_signal_connect(b, "drag-data-received", G_CALLBACK(got), NULL);
  g_signal_connect(b, "drag-end", G_CALLBACK(over), NULL);
  gtk_widget_show_all(w);
  g_timeout_add(300, up, NULL);
  gtk_main();
}
