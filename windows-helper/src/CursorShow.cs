// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The other computer's mouse here and Windows shows no pointer (#329: a Mac's mouse on a PC). Checked
// while driven (at most every 2 s): when Windows says the cursor isn't showing, the user's scheme is
// loaded again (a blank one left by a crash while this PC drove another, #238), and the reason goes to
// the log once per drive. Windows hides the pointer when no mouse of its own is plugged in (a desktop
// with only a keyboard, #476): Mouse Keys on makes it show one. So it's on while driven there, and as it
// was when the drive ends. Never saved to the user's settings: were TwinDesk killed in between, signing
// out ends it. The keypad keeps typing: it moves the mouse only in the Num Lock state it isn't in.
using System;
using System.Runtime.InteropServices;

namespace MacShare
{
    static class CursorShow
    {
        [StructLayout(LayoutKind.Sequential)]
        struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public Native.POINT pt; }
        [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO pci);
        [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint winIni);

        const int CURSOR_SHOWING = 1, CURSOR_SUPPRESSED = 2, SM_MOUSEPRESENT = 19;
        // Mouse Keys (accessibility), while driven with no mouse plugged in.
        [StructLayout(LayoutKind.Sequential)]
        struct MOUSEKEYS { public int cbSize; public int flags; public int maxSpeed, timeToMax, ctrlSpeed, r1, r2; }
        [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool MouseKeysInfo(uint action, uint param, ref MOUSEKEYS value, uint winIni);
        [DllImport("user32.dll")] static extern short GetKeyState(int vk);
        const uint SPI_GETMOUSEKEYS = 0x36, SPI_SETMOUSEKEYS = 0x37;
        const int MKF_MOUSEKEYSON = 1, MKF_AVAILABLE = 2, MKF_REPLACENUMBERS = 0x80, VK_NUMLOCK = 0x90;
        static MOUSEKEYS was; // the user's own, cbSize 0: not changed by us
        static int ours;
        static bool exitHook;

        static void ShowWithoutMouse()
        {
            if (was.cbSize != 0) return;
            MOUSEKEYS k = new MOUSEKEYS();
            k.cbSize = Marshal.SizeOf(typeof(MOUSEKEYS));
            if (!MouseKeysInfo(SPI_GETMOUSEKEYS, (uint)k.cbSize, ref k, 0) || (k.flags & MKF_MOUSEKEYSON) != 0) return;
            MOUSEKEYS user = k;
            k.flags |= MKF_MOUSEKEYSON | MKF_AVAILABLE;
            if ((GetKeyState(VK_NUMLOCK) & 1) != 0) k.flags &= ~MKF_REPLACENUMBERS; else k.flags |= MKF_REPLACENUMBERS;
            if (!MouseKeysInfo(SPI_SETMOUSEKEYS, (uint)k.cbSize, ref k, 0)) return;
            was = user;
            ours = k.flags & 0xFF; // the rest is state (which button the keypad presses)
            if (!exitHook) { exitHook = true; AppDomain.CurrentDomain.ProcessExit += delegate { Restore(); }; }
            Console.Error.WriteLine("[cursor] Mouse Keys on while driven, so Windows shows the pointer");
        }

        static void Restore()
        {
            if (was.cbSize == 0) return;
            MOUSEKEYS now = was, user = was;
            was = new MOUSEKEYS();
            // Changed meanwhile (by the person, in Settings): theirs stays.
            if (MouseKeysInfo(SPI_GETMOUSEKEYS, (uint)now.cbSize, ref now, 0) && (now.flags & 0xFF) == ours) MouseKeysInfo(SPI_SETMOUSEKEYS, (uint)user.cbSize, ref user, 0);
        }

        static int last;
        static bool said, reloaded;

        // A new drive (home, or another computer): told again, reloaded again if it needs it.
        public static void Reset() { said = false; reloaded = false; Restore(); }

        public static void Check()
        {
            int now = Environment.TickCount;
            if (last != 0 && unchecked(now - last) < 2000) return;
            last = now;
            CURSORINFO ci = new CURSORINFO();
            ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
            if (!GetCursorInfo(ref ci) || (ci.flags & CURSOR_SHOWING) != 0) return;
            bool mouse = Native.GetSystemMetrics(SM_MOUSEPRESENT) != 0;
            if (!said)
            {
                said = true;
                Console.Error.WriteLine("[cursor] driven, and Windows shows no pointer (" + ((ci.flags & CURSOR_SUPPRESSED) != 0 ? "suppressed after touch or pen" : "hidden")
                    + ", a mouse " + (mouse ? "is" : "isn't") + " plugged in here)");
            }
            if (!mouse) ShowWithoutMouse();
            if (!reloaded) // the user's scheme again, once per drive
            {
                reloaded = true;
                SystemParametersInfo(0x0057 /* SPI_SETCURSORS */, 0, IntPtr.Zero, 0x02 /* SPIF_SENDCHANGE */);
            }
        }
    }
}
