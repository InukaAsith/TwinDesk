// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Monitors (physical pixels; the process is per-monitor DPI aware), outer edges, offsets along a
// side, landing points, clamping and the DPI scale under a point.
using System;
using System.Drawing;
using System.Windows.Forms;

namespace MacShare
{
    static class Screens
    {
        // Move windows' parking screen (windows/vpark.js: a virtual monitor the moved windows wait on): left out of
        // everything here, so the edges, their offsets and where the pointer may go stay those of the real screens.
        public static Rectangle Hidden = Rectangle.Empty;

        public static Rectangle[] All()
        {
            Screen[] s = Screen.AllScreens;
            System.Collections.Generic.List<Rectangle> r = new System.Collections.Generic.List<Rectangle>(s.Length);
            foreach (Screen m in s) if (Hidden.IsEmpty || !m.Bounds.IntersectsWith(Hidden) || s.Length == 1) r.Add(m.Bounds);
            return r.ToArray();
        }

        // {x, y, w, h} in physical px, or nothing (no parking screen).
        public static void SetHidden(System.Collections.Generic.Dictionary<string, object> h)
        {
            int w = h == null ? 0 : (int)Json.Num(h, "w", 0), ht = h == null ? 0 : (int)Json.Num(h, "h", 0);
            Hidden = w > 0 && ht > 0 ? new Rectangle((int)Json.Num(h, "x", 0), (int)Json.Num(h, "y", 0), w, ht) : Rectangle.Empty;
        }

        public static Rectangle Box()
        {
            Rectangle b = Rectangle.Empty;
            foreach (Rectangle r in All()) b = b.IsEmpty ? r : Rectangle.Union(b, r);
            return b;
        }

        public static bool Contains(int x, int y)
        {
            foreach (Rectangle r in All()) if (r.Contains(x, y)) return true;
            return false;
        }

        static bool MonitorAt(int x, int y, out Rectangle mon)
        {
            foreach (Rectangle r in All()) if (r.Contains(x, y)) { mon = r; return true; }
            mon = Rectangle.Empty;
            return false;
        }

        // On the outer edge of `side` (within 1 px) with no other monitor continuing beyond it.
        public static bool OnOuterEdge(int x, int y, string side)
        {
            Rectangle m;
            if (!MonitorAt(x, y, out m)) return false;
            switch (side)
            {
                case "left": return x <= m.Left + 1 && !Contains(m.Left - 1, y);
                case "right": return x >= m.Right - 2 && !Contains(m.Right, y);
                case "top": return y <= m.Top + 1 && !Contains(x, m.Top - 1);
                case "bottom": return y >= m.Bottom - 2 && !Contains(x, m.Bottom);
            }
            return false;
        }

        // Outward component of a motion for `side` (positive = pushing through it).
        public static double Outward(string side, double dx, double dy)
        {
            switch (side)
            {
                case "left": return -dx;
                case "right": return dx;
                case "top": return -dy;
                case "bottom": return dy;
            }
            return 0;
        }

        // 0–1 along the side, on the bounding box of all monitors.
        public static double Offset(int x, int y, string side)
        {
            Rectangle b = Box();
            double v = side == "left" || side == "right"
                ? (y - b.Top) / (double)Math.Max(1, b.Height - 1)
                : (x - b.Left) / (double)Math.Max(1, b.Width - 1);
            return Math.Min(1, Math.Max(0, v));
        }

        // A point 2 px inside the outer edge of `side` at `offset`.
        public static Point EdgePoint(string side, double offset)
        {
            Rectangle b = Box();
            bool vertical = side == "left" || side == "right";
            int along = vertical ? b.Top + (int)Math.Round(offset * (b.Height - 1)) : b.Left + (int)Math.Round(offset * (b.Width - 1));
            Rectangle best = Rectangle.Empty;
            int bestDist = int.MaxValue;
            foreach (Rectangle r in All())
            {
                int lo = vertical ? r.Top : r.Left, hi = (vertical ? r.Bottom : r.Right) - 1;
                int dist = along < lo ? lo - along : along > hi ? along - hi : 0;
                // Prefer the monitor whose span contains the point, then the outermost one.
                bool better = dist < bestDist || (dist == bestDist && !best.IsEmpty && Outer(r, side) > Outer(best, side));
                if (better) { best = r; bestDist = dist; }
            }
            if (best.IsEmpty) return new Point(0, 0);
            int a = Math.Min(Math.Max(along, vertical ? best.Top : best.Left), (vertical ? best.Bottom : best.Right) - 1);
            switch (side)
            {
                case "left": return new Point(best.Left + 2, a);
                case "right": return new Point(best.Right - 3, a);
                case "top": return new Point(a, best.Top + 2);
                default: return new Point(a, best.Bottom - 3);
            }
        }

        static int Outer(Rectangle r, string side)
        {
            switch (side)
            {
                case "left": return -r.Left;
                case "right": return r.Right;
                case "top": return -r.Top;
                default: return r.Bottom;
            }
        }

        public static Point Center()
        {
            Rectangle p = Screen.PrimaryScreen.Bounds;
            return new Point(p.Left + p.Width / 2, p.Top + p.Height / 2);
        }

        // Where a relative move from (fromX, fromY) to (x, y) ends: like Clamp, but it follows the path
        // monitor by monitor and stops on the edge of a `stops` side where it is an outer edge, so a
        // large jump can't land on a monitor past the return edge (the rest counts toward the resistance).
        public static Point Walk(int x, int y, int fromX, int fromY, System.Collections.Generic.IList<string> stops)
        {
            return Walk(x, y, fromX, fromY, stops, Rectangle.Empty, null, 0, 1);
        }

        // A cursor portal's way back (Portals.cs): its side of monitor `pm`, between pFrom and pTo of it, is
        // a stop too, whether or not another monitor continues there.
        public delegate bool PortalStopFn(out Rectangle mon, out string side, out double from, out double to);

        public static Point Walk(int x, int y, int fromX, int fromY, System.Collections.Generic.IList<string> stops, Rectangle pm, string pSide, double pFrom, double pTo)
        {
            if ((stops == null || stops.Count == 0) && pSide == null) return Clamp(x, y, fromX, fromY);
            double px = fromX, py = fromY;
            for (int i = 0; i < 8; i++)
            {
                Rectangle d, target;
                if (!MonitorAt((int)px, (int)py, out d)) break;
                if (MonitorAt(x, y, out target) && target == d) return new Point(x, y);
                double vx = x - px, vy = y - py, t = 1;
                string side = null;
                if (vx > 0 && x >= d.Right) { double k = (d.Right - px) / vx; if (k < t) { t = k; side = "right"; } }
                if (vx < 0 && x < d.Left) { double k = (d.Left - px) / vx; if (k < t) { t = k; side = "left"; } }
                if (vy > 0 && y >= d.Bottom) { double k = (d.Bottom - py) / vy; if (k < t) { t = k; side = "bottom"; } }
                if (vy < 0 && y < d.Top) { double k = (d.Top - py) / vy; if (k < t) { t = k; side = "top"; } }
                if (side == null) break;
                int ex = Math.Min(Math.Max((int)Math.Round(px + vx * t), d.Left), d.Right - 1);
                int ey = Math.Min(Math.Max((int)Math.Round(py + vy * t), d.Top), d.Bottom - 1);
                if (stops != null && stops.Contains(side) && OnOuterEdge(ex, ey, side)) return new Point(ex, ey);
                if (pSide != null && side == pSide && d == pm)
                {
                    double o = side == "left" || side == "right" ? (ey - d.Top) / (double)Math.Max(1, d.Height) : (ex - d.Left) / (double)Math.Max(1, d.Width);
                    if (o >= pFrom && o <= pTo) return new Point(ex, ey);
                }
                // Step just over the edge, onto the next monitor (or off the desktop: clamp below).
                int nx = side == "right" ? d.Right : side == "left" ? d.Left - 1 : ex;
                int ny = side == "bottom" ? d.Bottom : side == "top" ? d.Top - 1 : ey;
                if (!Contains(nx, ny)) break;
                px = nx; py = ny;
            }
            return Clamp(x, y, fromX, fromY);
        }

        // Keep a target on the desktop: if it falls outside every monitor, clamp it to the monitor
        // the pointer is on now (avoids the dead zones between monitors of different sizes).
        public static Point Clamp(int x, int y, int fromX, int fromY)
        {
            if (Contains(x, y)) return new Point(x, y);
            Rectangle m;
            if (!MonitorAt(fromX, fromY, out m)) m = Screen.PrimaryScreen.Bounds;
            return new Point(Math.Min(Math.Max(x, m.Left), m.Right - 1), Math.Min(Math.Max(y, m.Top), m.Bottom - 1));
        }

        // Monitor DPI / 96 under a point.
        public static double Scale(int x, int y)
        {
            try
            {
                IntPtr mon = Native.MonitorFromPoint(new Native.POINT(x, y), Native.MONITOR_DEFAULTTONEAREST);
                uint dx, dy;
                if (Native.GetDpiForMonitor(mon, 0, out dx, out dy) == 0 && dx > 0) return dx / 96.0;
            }
            catch (Exception) { }
            return 1.0;
        }
    }
}
