// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For plugins (shared/plugin-trackpad.js): one finger sliding along an edge of this PC's precision touchpad. `padEdges {edges,
// size}` watches those edges ("left,top"). The fingers are Touchpad.cs's, which reads them anyway; with no edge asked for this
// costs one comparison a frame.
//
// A finger counts when it came down in the edge's strip, alone, and then goes along the edge. From there to its end the
// pointer is held where it was. Any other touch is left alone, and all of them while this PC drives another computer.
// Event: padEdge {at: start | move | end, edge, by, pos}. by: how far it went along the edge, of the pad's side, up and right
// being more; pos: where it is along it, from the bottom or the left.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MacShare
{
    static class PadEdges
    {
        const int LEFT = 1, RIGHT = 2, TOP = 4, BOTTOM = 8;
        const double GO = 0.03, LEAVE = 0.04;
        enum Phase { None, Landed, On, Not }

        [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
        [StructLayout(LayoutKind.Sequential)] struct RIDEV { public IntPtr h; public uint type; }
        [DllImport("user32.dll", EntryPoint = "ClipCursor")] static extern bool Clip(ref RECT r);
        [DllImport("user32.dll", EntryPoint = "ClipCursor")] static extern bool Unclip(IntPtr none);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
        [DllImport("user32.dll")] static extern uint GetRawInputDeviceList([Out] RIDEV[] l, ref uint n, uint size);
        [DllImport("user32.dll")] static extern uint GetRawInputDeviceInfo(IntPtr h, uint cmd, [Out] byte[] data, ref uint size);

        static volatile int edges;
        static double size = 0.06;
        // Below: the input thread's alone (Touchpad.Frame, and the timer made there).
        static Phase phase;
        static int who, zone, edge, heard, said;
        static double x0, y0, by, pos;
        static POINT held;
        static Timer watchdog;

        public static bool Watching { get { return edges != 0 || phase != Phase.None; } }

        public static void Set(string list, double s, Dictionary<string, object> r)
        {
            int e = 0;
            foreach (string n in list.Split(',')) e |= n == "left" ? LEFT : n == "right" ? RIGHT : n == "top" ? TOP : n == "bottom" ? BOTTOM : 0;
            size = Math.Min(0.2, Math.Max(0.02, s));
            edges = e;
            r["pads"] = Count(); r["denied"] = false;
        }

        // Precision touchpads: HID page 0x0D, usage 5.
        static int Count()
        {
            uint n = 0, one = (uint)Marshal.SizeOf(typeof(RIDEV));
            GetRawInputDeviceList(null, ref n, one);
            RIDEV[] l = new RIDEV[n];
            if (n == 0 || GetRawInputDeviceList(l, ref n, one) == uint.MaxValue) return 0;
            int pads = 0;
            for (int i = 0; i < Math.Min((int)n, l.Length); i++)
            {
                if (l[i].type != 2) continue;
                byte[] info = new byte[32]; // RID_DEVICE_INFO: size, type, then vendor, product, version, page, usage
                uint len = 32;
                info[0] = 32;
                if (GetRawInputDeviceInfo(l[i].h, 0x2000000b, info, ref len) == uint.MaxValue) continue;
                if (BitConverter.ToUInt16(info, 20) == 0x0D && BitConverter.ToUInt16(info, 22) == 5) pads++;
            }
            return pads;
        }

        // A frame of the touchpad: how many fingers, and the first one's number and place, 0 to 1 from the top left.
        public static void Frame(int n, int id, double x, double y, bool capturing)
        {
            heard = Environment.TickCount;
            if (n == 0) { Done(Phase.None); return; }
            if (phase == Phase.Not) return;
            if (n > 1 || capturing || (phase != Phase.None && id != who) || GetAsyncKeyState(1) < 0) { Done(Phase.Not); return; }
            if (phase == Phase.None)
            {
                double s = size, t = s * 1.5; // a pad is wider than high: about as much of it above and below
                zone = edges & ((x < s ? LEFT : 0) | (x > 1 - s ? RIGHT : 0) | (y < t ? TOP : 0) | (y > 1 - t ? BOTTOM : 0));
                phase = zone != 0 ? Phase.Landed : Phase.Not;
                who = id; x0 = x; y0 = y;
                GetCursorPos(out held);
                return;
            }
            double dx = x - x0, dy = y - y0;
            if (phase == Phase.Landed)
            {
                int up = zone & (LEFT | RIGHT), along = zone & (TOP | BOTTOM); // in a corner: whichever way it goes
                if (up != 0 && Math.Abs(dy) >= GO && Math.Abs(dy) > Math.Abs(dx)) edge = up;
                else if (along != 0 && Math.Abs(dx) >= GO && Math.Abs(dx) > Math.Abs(dy)) edge = along;
                else { if (Math.Abs(dx) > LEAVE || Math.Abs(dy) > LEAVE) phase = Phase.Not; return; }
                x0 = x; y0 = y; by = 0;
                pos = (edge & (LEFT | RIGHT)) != 0 ? 1 - y : x;
                phase = Phase.On;
                SetCursorPos(held.x, held.y); // where it was before the finger moved it a little
                Hold();
                if (watchdog == null) { watchdog = new Timer(); watchdog.Interval = 1000; watchdog.Tick += delegate { if (Environment.TickCount - heard > 1500) Done(Phase.Not); }; }
                watchdog.Start(); // a touchpad gone meanwhile never says the finger lifted
                Say("start");
                return;
            }
            Hold(); // a window that comes to the front takes the clip away
            double now = (edge & (LEFT | RIGHT)) != 0 ? -dy : dx;
            if (Math.Abs(now - by) < 0.0005) return;
            by = now;
            pos = (edge & (LEFT | RIGHT)) != 0 ? 1 - y : x;
            if (Environment.TickCount - said >= 12) Say("move");
        }

        static void Hold()
        {
            RECT r = new RECT();
            r.l = held.x; r.t = held.y; r.r = held.x + 1; r.b = held.y + 1;
            Clip(ref r);
        }

        static void Done(Phase next)
        {
            if (phase == Phase.On) { Say("end"); watchdog.Stop(); Unclip(IntPtr.Zero); }
            phase = next;
        }

        static void Say(string at)
        {
            said = Environment.TickCount;
            Dictionary<string, object> e = new Dictionary<string, object>();
            e["event"] = "padEdge"; e["at"] = at; e["by"] = Math.Round(by, 4); e["pos"] = Math.Round(pos, 4);
            e["edge"] = edge == LEFT ? "left" : edge == RIGHT ? "right" : edge == TOP ? "top" : "bottom";
            Program.Emit(e);
        }
    }
}
