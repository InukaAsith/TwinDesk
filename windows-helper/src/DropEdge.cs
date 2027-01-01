// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drag files across the edge, PC → Mac: while the left button is
// held at home, an invisible top-most strip covers the outer edge facing the Mac. A file drag that
// enters it is accepted as a copy and ended right there (a marked left-up on the strip; dropping
// does nothing), so Explorer's drag simply ends at the edge: no slide-back, no Esc to whatever app
// is in front. Capture starts first, so the real button-up later goes to the Mac, and main gets
// `edge {offset, drag:{paths}}` while the Mac's own drag carries on.
// While the Mac drives this PC the strip covers the way back instead, for the Mac's button held in
// an Explorer drag here: caught the same way, the input goes home with it (`return {offset,
// drag:{paths}}`, Capture.ReturnWithDrag) and the Mac carries the drag on.
// FlickSides: sides whose device the mouse isn't shared with (docs/flick.md). Files pulled away from one of them and
// thrown onto the very border (Thrown) find the strip there; any other drag never does. The strip lets the drag stay
// Explorer's: main hears where it is held (`flick {do, side, offset, paths}`), and dropped there the files are sent.
// Thrown at a side the mouse does go over, they cross as any drag does, and main hears `flick {do: 'thrown'}` just before.
// What it knows of the capture comes through IDragEdge: this helper's own (LocalEdge), or with Full
// KVM the service's, which can't have the strip (DragRelay.cs).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace MacShare
{
    // What the strip needs of a capture.
    interface IDragEdge
    {
        bool Capturing { get; }
        bool DragFiles { get; }
        List<string> HomeSides(); // the sides a drag crosses at home (none: edge crossing off)
        List<string> ReturnStops(); // the way back while driven (none: not driven)
        DateTime LastCross { get; }
        void Hold(bool on); // a drag caught on the way back: the return waits for its drop
        void Cross(Point at, string side, bool back, string[] paths); // Explorer's drag ended on the strip
    }

    // This helper's own capture: the drag crosses here.
    class LocalEdge : IDragEdge
    {
        readonly Capture capture;
        readonly Action<Dictionary<string, object>> emit;

        public LocalEdge(Capture capture, Action<Dictionary<string, object>> emit)
        {
            this.capture = capture;
            this.emit = emit;
        }

        public bool Capturing { get { return capture.Capturing; } }
        public bool DragFiles { get { return capture.DragFiles; } }
        public DateTime LastCross { get { return capture.LastCross; } }
        public List<string> ReturnStops() { return capture.ReturnStops(); }
        public void Hold(bool on) { capture.HoldReturn = on; }

        public List<string> HomeSides()
        {
            List<string> l = new List<string>();
            if (!capture.DriveOther) return l;
#if MULTI
            l.AddRange(capture.Sides); // every watched side, each to its device
#else
            if (capture.Side != null) l.Add(capture.Side);
#endif
            if (capture.DragSides != null) l.RemoveAll(delegate (string s) { return !capture.DragSides.Contains(s); }); // those whose device takes drags
            return l;
        }

        // Capture starts (the user's real button-up is swallowed from here and goes to the Mac) and
        // main gets the paths with the crossing; on the way back the input goes home with them.
        public void Cross(Point at, string side, bool back, string[] paths)
        {
            if (back) { capture.ReturnWithDrag(at, side, paths); return; }
            capture.HoldReturn = false;
            if (capture.Capturing) return;
            bool thrown = capture.LeftUp;
            capture.Begin(true, capture.EdgeKeyboard);
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["event"] = "edge";
            d["offset"] = Math.Round(Screens.Offset(at.X, at.Y, side), 4);
            d["side"] = side;
            Dictionary<string, object> drag = new Dictionary<string, object>();
            drag["paths"] = paths;
            d["drag"] = drag;
            emit(d);
            if (thrown) capture.DropAfter();
        }
    }

    class DropEdge : Form
    {
        [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Native.POINT p);
        [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

        readonly IDragEdge edge;
        bool looked; // what's under the pointer on the strip was logged, for this showing
        string told = ""; // why there's no strip, as last logged (again only when it changes)
        readonly Timer timer = new Timer();
        const int STRIP = 3; // px
        public List<string> FlickSides = new List<string>();
        public Action<Dictionary<string, object>> Emit;
        readonly Dictionary<string, int[]> throws = new Dictionary<string, int[]>(); // side: {nearest, when pulled away}, this drag
        bool stripFlick, over; // the strip is one of those; a drag is held over it
        const int IDLE = 50, HELD = 15; // ms between two looks: the button held, a quick drag is at the edge in a few
        Native.POINT pressed; // where the button went down
        bool wasHeld;
        int letGo; // when it came up with the pointer on the strip
        int late; // ticks since the button came up over it
        double told01; // where it was, as last told
        bool taken; // a drag entered and is being handed to the Mac
        string[] pending; // its paths, until Explorer's drop on the strip
        Point pendingAt;
        string stripSide; // the side the strip covers now
        bool stripBack;   // …as the way back, while driven
        bool stripThrown, pendingThrown; // the drag on it was pulled away and thrown at it, not carried there
        bool pendingBack; // the drag was caught on the way back
        DateTime seenCross; // the last crossing seen; after one the pointer is at the edge…
        bool away = true;   // …and the strip waits until it has moved off it (a drag that came home starts there)

        // Never Move: the source would delete the files after a "move" drop.
        static DragDropEffects Copy(DragEventArgs e)
        {
            return (e.AllowedEffect & DragDropEffects.Copy) != 0 ? DragDropEffects.Copy
                : (e.AllowedEffect & DragDropEffects.Link) != 0 ? DragDropEffects.Link : DragDropEffects.None;
        }

        public DropEdge(IDragEdge edge)
        {
            this.edge = edge;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.Black;
            Opacity = 0.01; // layered and practically invisible, but still a drop target
            AllowDrop = true;
            Size = new Size(1, 1);
            DragEnter += OnDragEnter;
            DragOver += delegate (object o, DragEventArgs e) { e.Effect = taken || over ? Copy(e) : DragDropEffects.None; if (over) Tell("at", null); };
            DragLeave += delegate { if (over) { over = false; Tell("off", null); } };
            DragDrop += delegate { OnDrop(); }; // the files go to the Mac; nothing is copied here
            timer.Interval = IDLE;
            timer.Tick += delegate { Follow(); };
            timer.Start();
        }

        void Tell(string what, string[] paths)
        {
            Native.POINT p;
            Native.GetCursorPos(out p);
            double at = Math.Round(Screens.Offset(p.x, p.y, stripSide), 4);
            if (what == "at" && at == told01) return;
            told01 = at;
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["event"] = "flick"; d["do"] = what; d["side"] = stripSide; d["offset"] = at;
            if (paths != null) d["paths"] = paths;
            Emit(d);
        }

        // Pulled 80 px away from the side, and not over 1.5 s ago: now going back to it.
        bool Thrown(string side, Native.POINT p)
        {
            int d = side == "left" ? p.x : side == "right" ? -p.x : side == "top" ? p.y : -p.y;
            int[] w;
            if (!throws.TryGetValue(side, out w)) throws[side] = w = new int[] { d, Environment.TickCount - 5000 };
            if (d < w[0]) w[0] = d;
            else if (d > w[0] + 80) { w[0] = d; w[1] = Environment.TickCount; }
            return Environment.TickCount - w[1] < 1500;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x80 | 0x08000000 | 0x8; // TOOLWINDOW | NOACTIVATE | TOPMOST
                return cp;
            }
        }

        // Shown only while the left button is held with file drags across the edge on, along the
        // outer edge of the monitor under the pointer: at home the crossing edge (edge crossing on),
        // while driven the way back (the button is the Mac's then).
        void Follow()
        {
            List<string> back = edge.Capturing ? new List<string>() : edge.ReturnStops();
            bool held = (Native.GetAsyncKeyState(0x01) & 0x8000) != 0;
            if (timer.Interval != (held ? HELD : IDLE)) timer.Interval = held ? HELD : IDLE;
            if (taken) return; // stays while Explorer's drag ends on it
            if (over) // until it's dropped or taken away; the drop comes a moment after the button
            {
                if (held) late = 0; else if (++late > 12) { over = false; Tell("off", null); Hide(); } // 12 looks, IDLE apart
                return;
            }
            if (DragSession.Running) { if (Visible) Hide(); return; } // a drag of ours: its press, not the strip's
            List<string> sides = back.Count > 0 ? back : edge.HomeSides();
            if (held && !edge.Capturing)
            {
                string why = !edge.DragFiles ? "file drags are off here (Send files or Drag across the edge, or no device takes them)"
                    : sides.Count == 0 ? "no side leads to a device that takes drags" : "";
                if (why != told) { told = why; if (why != "") Console.Error.WriteLine("[drag] no strip: " + why); }
            }
            if (!edge.DragFiles) sides = new List<string>();
            List<string> all = sides;
            Native.POINT p;
            Native.GetCursorPos(out p);
            if (!held) throws.Clear();
            if (held && !wasHeld) pressed = p;
            // Thrown at the edge and let go at once: Explorer may see the button only now, and its drop has to find the strip.
            // Not for a click there (a window's close button in the corner).
            if (!held && wasHeld) letGo = Visible && Bounds.Contains(p.x, p.y) && Math.Abs(p.x - pressed.x) + Math.Abs(p.y - pressed.y) > 40 ? Environment.TickCount : 0;
            wasHeld = held;
            if (!held && Visible && letGo != 0 && !edge.Capturing && Environment.TickCount - letGo < 250) return;
            if (held && back.Count == 0 && FlickSides.Count > 0)
            {
                all = new List<string>(sides);
                foreach (string s in FlickSides) if (Thrown(s, p) && !all.Contains(s)) all.Add(s);
            }
            if (held && !edge.Capturing) foreach (string s in sides) Thrown(s, p); // two numbers a side, only while the button is held
            if (!held || edge.Capturing || all.Count == 0) { if (Visible) Hide(); return; }
            Rectangle m = Screen.FromPoint(new Point(p.x, p.y)).Bounds;
            // The nearest of them to the pointer: on a monitor with two (Ryzen9's right one: the Mac to the
            // right, AMXLPDL above) the first in the list took the strip, and a drag to the other never got one.
            string side = null;
            int nearest = int.MaxValue;
            foreach (string s in all)
            {
                Point probe = s == "left" ? new Point(m.Left, p.y) : s == "right" ? new Point(m.Right - 1, p.y)
                    : s == "top" ? new Point(p.x, m.Top) : new Point(p.x, m.Bottom - 1);
                if (!Screens.OnOuterEdge(probe.X, probe.Y, s)) continue;
                int d = s == "left" ? p.x - m.Left : s == "right" ? m.Right - 1 - p.x : s == "top" ? p.y - m.Top : m.Bottom - 1 - p.y;
                if (d < nearest) { nearest = d; side = s; }
            }
            if (side == null) { if (Visible) Hide(); return; }
            if (edge.LastCross != seenCross) { seenCross = edge.LastCross; away = false; }
            int dist = side == "left" ? p.x - m.Left : side == "right" ? m.Right - 1 - p.x : side == "top" ? p.y - m.Top : m.Bottom - 1 - p.y;
            if (dist > 16) away = true;
            if (!away) { if (Visible) Hide(); return; }
            stripSide = side;
            stripThrown = Thrown(side, p);
            stripBack = back.Count > 0;
            stripFlick = !sides.Contains(side);
            int wide = stripFlick ? 1 : STRIP; // a flick: the border itself
            Rectangle r = side == "left" ? new Rectangle(m.Left, m.Top, wide, m.Height)
                : side == "right" ? new Rectangle(m.Right - wide, m.Top, wide, m.Height)
                : side == "top" ? new Rectangle(m.Left, m.Top, m.Width, wide)
                : new Rectangle(m.Left, m.Bottom - wide, m.Width, wide);
            if (Bounds != r) Bounds = r;
            // On top again, every tick: the taskbar, top-most too, came up over the strip at the bottom edge
            // (AMXLPDL: 'under the pointer is Shell_TrayWnd') and Explorer's drag went onto it.
            if (Visible) SetWindowPos(Handle, new IntPtr(-1) /* HWND_TOPMOST */, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 /* NOSIZE, NOMOVE, NOACTIVATE */);
            bool isNew = !Visible;
            if (isNew) { Show(); looked = false; Console.Error.WriteLine("[drag] strip on the " + side + " edge (" + (stripBack ? "the way back" : "out") + "), " + r.X + "," + r.Y + " " + r.Width + "x" + r.Height); }
            // The pointer got there before the strip, or before the drag began: pressed against the edge it no longer moves,
            // and a drag asks what is under it only when it does.
            if (r.Contains(p.x, p.y)) Nudge(p, side, m);
            if (!isNew && !looked && r.Contains(p.x, p.y)) Look(p);
        }

        // One pixel along the edge and back, for a moment after the pointer came to rest on the strip. Not when the press began at that
        // edge: that's a scroll bar or a window's border, and it would tremble.
        Point rest, beside;
        int restAt, steppedAt;
        void Nudge(Native.POINT p, string side, Rectangle m)
        {
            bool upright = side == "left" || side == "right";
            int from = side == "left" ? pressed.x - m.Left : side == "right" ? m.Right - 1 - pressed.x : side == "top" ? pressed.y - m.Top : m.Bottom - 1 - pressed.y;
            if (from >= 0 && from <= 40) return;
            int now = Environment.TickCount;
            Point at = new Point(p.x, p.y);
            if (at != rest && at != beside)
            {
                rest = at;
                beside = upright ? new Point(p.x, p.y + (p.y + 1 < m.Bottom ? 1 : -1)) : new Point(p.x + (p.x + 1 < m.Right ? 1 : -1), p.y);
                restAt = now;
            }
            else if (now - steppedAt < 40) return;
            if (now - restAt > 1500 && at == rest) return;
            steppedAt = now;
            Native2.Step(at, at == rest ? beside : rest);
        }

        // The pointer is on the strip and no drag came: what Windows has there (another window on top of
        // it, the agent's or a top-most app's), once per showing.
        void Look(Native.POINT p)
        {
            looked = true;
            IntPtr w = GetAncestor(WindowFromPoint(p), 2); // GA_ROOT
            if (w == Handle) { Console.Error.WriteLine("[drag] strip: the pointer is on it (" + p.x + "," + p.y + ")"); return; }
            StringBuilder cls = new StringBuilder(128);
            GetClassName(w, cls, cls.Capacity);
            uint pid;
            GetWindowThreadProcessId(w, out pid);
            string proc = "?";
            try { proc = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { /* gone, or not ours to open */ }
            Console.Error.WriteLine("[drag] strip: under the pointer (" + p.x + "," + p.y + ") is " + cls + " of " + proc + " (" + pid + "), not the strip");
        }

        void OnDragEnter(object sender, DragEventArgs e)
        {
            e.Effect = DragDropEffects.None;
            if (!e.Data.GetDataPresent(DataFormats.FileDrop) || edge.Capturing) { Console.Error.WriteLine("[drag] strip: a drag came that isn't files"); return; }
            string[] paths = e.Data.GetData(DataFormats.FileDrop) as string[];
            if (paths == null || paths.Length == 0) return;
            e.Effect = Copy(e);
            if (stripFlick && e.Effect != DragDropEffects.None) { over = true; late = 0; Tell("hold", paths); return; }
            if (e.Effect == DragDropEffects.None) { Console.Error.WriteLine("[drag] strip: the drag can't be copied"); return; }
            Console.Error.WriteLine("[drag] strip: " + paths.Length + " item(s) caught, ending Explorer's drag here");
            taken = true;
            pending = paths;
            pendingBack = stripBack;
            pendingThrown = stripThrown;
            // Hold crossing (both outgoing and returning) until OnDrop or the 600 ms fallback clears it,
            // so the injected left-up below doesn't open OnRawMove's crossing gate before OnDrop runs.
            edge.Hold(true);
            Native.POINT p;
            Native.GetCursorPos(out p);
            pendingAt = new Point(p.x, p.y);
            // Leave the drag loop's callback, then a marked left-up while the pointer is still on
            // the strip: Explorer's drag ends with a (copy) drop here, which does nothing.
            BeginInvoke((MethodInvoker)delegate { if ((Native.GetAsyncKeyState(0x01) & 0x8000) != 0) Native2.Release(); });
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = 600;
            t.Tick += delegate { t.Stop(); t.Dispose(); if (taken) { taken = false; pending = null; edge.Hold(false); Hide(); Console.Error.WriteLine("[drag] strip: Explorer didn't drop in 600 ms"); } }; // no drop came
            t.Start();
        }

        // Explorer's drag ended on the strip: now cross, through the side the strip covers.
        void OnDrop()
        {
            if (over) { over = false; Tell("drop", null); Hide(); return; }
            string[] paths = pending;
            pending = null;
            taken = false;
            Hide();
            if (paths == null || edge.Capturing) { edge.Hold(false); return; }
            Point at = pendingAt;
            string side = stripSide;
            bool back = pendingBack;
            Console.Error.WriteLine("[drag] strip: dropped, crossing through the " + side + " edge");
            if (pendingThrown && Emit != null) Tell("thrown", null);
            BeginInvoke((MethodInvoker)delegate { edge.Cross(at, side, back, paths); });
        }
    }
}
