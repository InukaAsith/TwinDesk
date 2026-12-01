// TwinDesk — Copyright (C) 2026 inukaasith, pengusto. GPL-3.0, see LICENSE.
// Cursor portals (shared/cursor-portals.js), as the Mac helper has them (Capture.swift, PortalEdge.swift):
// a stretch of one monitor's edge that leads to a chosen stretch of another computer's monitor.
// Both helpers (one-to-one and MULTI).
//
// Main names a monitor by where its middle is on the desktop, cx/cy: 0–1 of the bounding box of all
// monitors as Electron sees them. The monitor here whose middle is nearest is the one (main's monitor
// ids aren't Windows', and its points are DIPs, ours physical pixels).
//
//   kvmConfig portals: [{ id, source: { side, from, to, cx, cy }, modifiers: [Command|Control|Alt|Shift], key }]
//   → event portal { id, offset }   (capture already started, as for edge)
//   placePortal { side, offset, cx, cy, deadlineMs }: the pointer on the portal's far side (driven)
//   armReturn portal { side, from, to, cx, cy }: the way back is that stretch only
//
// A stretch on an outer edge is pushed through like any edge (resistance, dwell). One on an edge that
// another monitor here continues needs its key held: the pointer passing onto that monitor goes through,
// and comes back where it left.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;

namespace MacShare
{
    partial class Capture
    {
        public const int PortalVersion = 3;

        class PortalRule
        {
            public string Id, Side, Key;
            public double Cx, Cy, From, To;
            public int Bits; // crossing bits (Crossing.cs): 1 Windows key, 2 Ctrl, 4 Alt, 8 Shift
            public double Push; public DateTime Last, Since;
        }

        class PortalEnd { public string Side; public double Cx, Cy, From, To; }

        List<PortalRule> portals = new List<PortalRule>();
        PortalEnd portalReturn; // driven, come in through a portal: the way back is its stretch only
        double portalRetPush; DateTime portalRetLast, portalRetSince;
        Point portalLast; DateTime portalLastAt = DateTime.MinValue; bool portalHasLast;
        readonly HashSet<string> portalKeys = new HashSet<string>(); // DOM codes held now (the hook)

        static bool IsSide(string s) { return s == "left" || s == "right" || s == "top" || s == "bottom"; }
        static bool Vertical(string side) { return side == "left" || side == "right"; }

        static int ModBits(Dictionary<string, object> d, out bool ok)
        {
            ok = true;
            int bits = 0;
            List<string> mods = Json.Strs(d, "modifiers");
            if (mods == null) { ok = false; return 0; }
            foreach (string m in mods)
            {
                switch (m)
                {
                    case "Command": bits |= 1; break;
                    case "Control": bits |= 2; break;
                    case "Alt": bits |= 4; break;
                    case "Shift": bits |= 8; break;
                    default: ok = false; return 0;
                }
            }
            return bits;
        }

        static PortalEnd ReadEnd(Dictionary<string, object> e)
        {
            if (e == null) return null;
            string side = Json.Str(e, "side", null);
            double from = Json.Num(e, "from", double.NaN), to = Json.Num(e, "to", double.NaN);
            double cx = Json.Num(e, "cx", double.NaN), cy = Json.Num(e, "cy", double.NaN);
            if (!IsSide(side) || double.IsNaN(from) || double.IsNaN(to) || from < 0 || to > 1 || from >= to ||
                double.IsNaN(cx) || double.IsNaN(cy)) return null;
            PortalEnd p = new PortalEnd();
            p.Side = side; p.From = from; p.To = to; p.Cx = cx; p.Cy = cy;
            return p;
        }

        // kvmConfig portals (absent or empty: none).
        public void SetPortals(Dictionary<string, object> c)
        {
            List<PortalRule> list = new List<PortalRule>();
            object v;
            IEnumerable arr = c != null && c.TryGetValue("portals", out v) ? v as IEnumerable : null;
            if (arr != null && !(arr is string))
            {
                foreach (object o in arr)
                {
                    Dictionary<string, object> r = o as Dictionary<string, object>;
                    if (r == null) continue;
                    string id = Json.Str(r, "id", null);
                    PortalEnd src = ReadEnd(Json.Obj(r, "source"));
                    bool ok;
                    int bits = ModBits(r, out ok);
                    string key = Json.Str(r, "key", "");
                    if (id == null || src == null || !ok || (key.Length > 0 && Keys.Scan(key) < 0)) continue;
                    PortalRule p = new PortalRule();
                    p.Id = id; p.Side = src.Side; p.From = src.From; p.To = src.To; p.Cx = src.Cx; p.Cy = src.Cy;
                    p.Bits = bits; p.Key = key.Length > 0 ? key : null;
                    list.Add(p);
                }
            }
            portals = list;
            portalHasLast = false;
        }

        // armReturn's portal (null: none, the ordinary way back).
        public void SetPortalReturn(Dictionary<string, object> e)
        {
            portalReturn = ReadEnd(e);
            portalRetPush = 0;
        }

        // The hook's keys: the portal key held or not.
        void NotePortalKey(string code, bool down)
        {
            if (code == null) return;
            if (down) portalKeys.Add(code); else portalKeys.Remove(code);
        }

        // The monitor whose middle is nearest cx/cy (0–1 of the desktop).
        static bool PortalMonitor(double cx, double cy, out Rectangle mon)
        {
            mon = Rectangle.Empty;
            Rectangle b = Screens.Box();
            if (b.Width <= 0 || b.Height <= 0) return false;
            double best = double.MaxValue;
            foreach (Rectangle r in Screens.All())
            {
                double mx = (r.Left + r.Width / 2.0 - b.Left) / b.Width, my = (r.Top + r.Height / 2.0 - b.Top) / b.Height;
                double d = (mx - cx) * (mx - cx) + (my - cy) * (my - cy);
                if (d < best) { best = d; mon = r; }
            }
            return !mon.IsEmpty && mon.Width >= 4 && mon.Height >= 4;
        }

        static double AlongMonitor(Rectangle m, string side, double x, double y)
        {
            return Vertical(side) ? (y - m.Top) / (double)Math.Max(1, m.Height) : (x - m.Left) / (double)Math.Max(1, m.Width);
        }

        static bool InRange(double offset, double from, double to)
        {
            return offset >= from && (offset < to || (to == 1 && offset >= 1));
        }

        // On the monitor's edge for `side` (within 1–2 px, as Screens.OnOuterEdge), whatever lies beyond.
        static bool OnMonitorEdge(Rectangle m, int x, int y, string side)
        {
            if (!m.Contains(x, y)) return false;
            switch (side)
            {
                case "left": return x <= m.Left + 1;
                case "right": return x >= m.Right - 2;
                case "top": return y <= m.Top + 1;
                case "bottom": return y >= m.Bottom - 2;
            }
            return false;
        }

        // Whether another monitor here continues past that side at (x, y).
        static bool Continues(Rectangle m, int x, int y, string side)
        {
            switch (side)
            {
                case "left": return Screens.Contains(m.Left - 1, y);
                case "right": return Screens.Contains(m.Right, y);
                case "top": return Screens.Contains(x, m.Top - 1);
                default: return Screens.Contains(x, m.Bottom);
            }
        }

        bool PortalHeld(PortalRule p)
        {
            return (LocalCrossingBits() & p.Bits) == p.Bits && (p.Key == null || portalKeys.Contains(p.Key));
        }

        // A portal owns its stretch: the ordinary edge doesn't cross there.
        bool PortalCovers(int x, int y, string side)
        {
            foreach (PortalRule p in portals)
            {
                if (p.Side != side) continue;
                Rectangle m;
                if (!PortalMonitor(p.Cx, p.Cy, out m) || !m.Contains(x, y)) continue;
                if (InRange(AlongMonitor(m, side, x, y), p.From, p.To)) return true;
            }
            return false;
        }

        // Every move at home, before the ordinary edges: true when it went through a portal (capture started,
        // main told). `p` is where the pointer is now, dx/dy the raw motion.
        bool PortalStep(Point p, int dx, int dy)
        {
            DateTime now = DateTime.UtcNow;
            Point prev = portalLast;
            bool hasPrev = portalHasLast && (now - portalLastAt).TotalMilliseconds <= 250;
            portalLast = p; portalLastAt = now; portalHasLast = true;
            if (portals.Count == 0) return false;
            foreach (PortalRule r in portals)
            {
                Rectangle m;
                if (!PortalMonitor(r.Cx, r.Cy, out m)) { r.Push = 0; continue; }
                double outward = Screens.Outward(r.Side, dx, dy);
                if (!PortalHeld(r) || !MayCross(r.Side, outward)) { r.Push = 0; continue; }
                // Through an edge another monitor continues: the pointer was on this one and is now past
                // that side, at a point of the stretch. It comes back where it left (pinned).
                if (hasPrev && (r.Bits != 0 || r.Key != null) && m.Contains(prev.X, prev.Y) && !m.Contains(p.X, p.Y))
                {
                    double hit;
                    Point pin;
                    if (SharedEdgeHit(m, r, prev, p, out hit, out pin))
                    {
                        r.Push = 0;
                        PortalGo(r, pin, hit);
                        return true;
                    }
                }
                if (outward <= 0 || !OnMonitorEdge(m, p.X, p.Y, r.Side) || Continues(m, p.X, p.Y, r.Side)) { r.Push = 0; continue; }
                double offset = AlongMonitor(m, r.Side, p.X, p.Y);
                if (!InRange(offset, r.From, r.To)) { r.Push = 0; continue; }
                if ((now - r.Last).TotalMilliseconds > 300) r.Push = 0;
                r.Last = now;
                if (r.Push == 0) r.Since = now;
                r.Push += outward;
                if (r.Push < ResistancePx || !Dwelt(ResistancePx, r.Since, now)) continue;
                r.Push = 0;
                PortalGo(r, p, Math.Min(1, Math.Max(0, offset)));
                return true;
            }
            return false;
        }

        // The segment prev → p leaves monitor m through r.Side inside the stretch, onto another monitor.
        static bool SharedEdgeHit(Rectangle m, PortalRule r, Point prev, Point p, out double offset, out Point pin)
        {
            offset = 0; pin = Point.Empty;
            double dx = p.X - prev.X, dy = p.Y - prev.Y, t;
            switch (r.Side)
            {
                case "left": if (dx >= 0 || p.X >= m.Left) return false; t = (m.Left - prev.X) / dx; break;
                case "right": if (dx <= 0 || p.X < m.Right) return false; t = (m.Right - prev.X) / dx; break;
                case "top": if (dy >= 0 || p.Y >= m.Top) return false; t = (m.Top - prev.Y) / dy; break;
                default: if (dy <= 0 || p.Y < m.Bottom) return false; t = (m.Bottom - prev.Y) / dy; break;
            }
            if (t < 0 || t > 1) return false;
            double hx = prev.X + dx * t, hy = prev.Y + dy * t;
            offset = Vertical(r.Side) ? (hy - m.Top) / m.Height : (hx - m.Left) / m.Width;
            if (!InRange(offset, r.From, r.To)) return false;
            int px = (int)Math.Round(Math.Min(Math.Max(hx, m.Left + 2), m.Right - 3));
            int py = (int)Math.Round(Math.Min(Math.Max(hy, m.Top + 2), m.Bottom - 3));
            if (!Continues(m, px, py, r.Side)) return false;
            pin = new Point(px, py);
            offset = Math.Min(1, Math.Max(0, offset));
            return true;
        }

        void PortalGo(PortalRule r, Point at, double offset)
        {
#if MULTI
            Begin(true, EdgeKeyboard, r.Side);
#else
            Begin(true, EdgeKeyboard);
#endif
            saved = at; // home again: where it left
            Dictionary<string, object> d = Ev("portal");
            d["id"] = r.Id;
            d["offset"] = Math.Round(offset, 6);
            emit(d);
        }

        // placePortal: the pointer 2 px inside the far stretch's edge. False: no such monitor.
        public bool PlacePortal(Dictionary<string, object> c)
        {
            string side = Json.Str(c, "side", null);
            double offset = Json.Num(c, "offset", double.NaN), cx = Json.Num(c, "cx", double.NaN), cy = Json.Num(c, "cy", double.NaN);
            double deadline = Json.Num(c, "deadlineMs", double.NaN);
            double nowMs = (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            // A queued placement must not move the pointer after main gave up on it.
            if (!IsSide(side) || double.IsNaN(offset) || offset < 0 || offset > 1 || double.IsNaN(cx) || double.IsNaN(cy) ||
                double.IsNaN(deadline) || deadline <= nowMs || deadline - nowMs > 1000) return false;
            Rectangle m;
            if (!PortalMonitor(cx, cy, out m)) return false;
            int x = (int)Math.Round(Math.Min(Math.Max(m.Left + offset * m.Width, m.Left + 2), m.Right - 3));
            int y = (int)Math.Round(Math.Min(Math.Max(m.Top + offset * m.Height, m.Top + 2), m.Bottom - 3));
            Point to;
            switch (side)
            {
                case "top": to = new Point(x, m.Top + 2); break;
                case "bottom": to = new Point(x, m.Bottom - 3); break;
                case "left": to = new Point(m.Left + 2, y); break;
                default: to = new Point(m.Right - 3, y); break;
            }
            Native.SetCursorPos(to.X, to.Y);
            Arrived(side);
            if (Flash != null) Flash.Play(to, side, false);
            return true;
        }

        // Driven through a portal: an injected move stops on the portal's edge (then pushes through it),
        // whether or not another monitor continues there. Null: no portal way back.
        public bool PortalStop(out Rectangle mon, out string side, out double from, out double to)
        {
            mon = Rectangle.Empty; side = null; from = 0; to = 1;
            PortalEnd e = portalReturn;
            if (e == null || !retArmed || !PortalMonitor(e.Cx, e.Cy, out mon)) return false;
            side = e.Side; from = e.From; to = e.To;
            return true;
        }

        // The way back through the portal (driven): true when it handled this move (always, while one is set).
        bool PortalReturnStep(int x, int y, double dx, double dy)
        {
            PortalEnd e = portalReturn;
            if (e == null) return false;
            Rectangle m;
            double outward = Screens.Outward(e.Side, dx, dy);
            if (!PortalMonitor(e.Cx, e.Cy, out m) || !MayCross(e.Side, outward) || outward <= 0 || !OnMonitorEdge(m, x, y, e.Side) ||
                !InRange(AlongMonitor(m, e.Side, x, y), e.From, e.To)) { portalRetPush = 0; return true; }
            DateTime now = DateTime.UtcNow;
            if ((now - portalRetLast).TotalMilliseconds > 300) portalRetPush = 0;
            portalRetLast = now;
            if (portalRetPush == 0) portalRetSince = now;
            portalRetPush += outward;
            if (portalRetPush < retResistance || !Dwelt(retResistance, portalRetSince, now)) return true;
            portalRetPush = 0;
            retArmed = false;
            portalReturn = null;
            lastCross = now;
            if (Flash != null) Flash.Play(new Point(x, y), e.Side, true);
            Dictionary<string, object> d = Ev("return");
            AppWindows.AddMoving(d, false);
            d["offset"] = Math.Round(Math.Min(1, Math.Max(0, AlongMonitor(m, e.Side, x, y))), 4);
            d["side"] = e.Side;
            d["portal"] = true;
            emit(d);
            return true;
        }
    }
}
