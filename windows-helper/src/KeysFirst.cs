// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows asks the low-level keyboard hooks one after another, the one installed last first, and a hook may keep a key
// for itself. Remote desktops do: with one of their windows in front, RustDesk (src/keyboard.rs, try_handle_keyboard)
// keeps every press. Started after us, it's asked before us: with the pointer on another computer, what was typed went
// to RustDesk's instead. So when a capture begins, and when another window comes to the front during one, our hook goes
// first again if such a program shows a window. Only then: ahead of a key remapper (AutoHotkey, PowerToys) the keys it
// makes others of would reach the other computer unchanged.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace MacShare
{
    // Programs that keep the keyboard while a window of theirs is in front.
    static class KeyGrabbers
    {
        static readonly HashSet<string> Names = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "rustdesk", "hoptodesk", "anydesk", "teamviewer", "parsecd", "moonlight", "nxplayer.bin",
            "mstsc", "msrdc", "msrdcw", "wfica32", "vmware-view", "horizon-client",
            "vmconnect", "vmware", "vmplayer", "vmware-remotemks", "virtualboxvm"
        };

        // C:\Program Files\RustDesk\rustdesk.exe → is it one of them?
        public static bool Is(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string n = path.Substring(path.LastIndexOfAny(new char[] { '\\', '/' }) + 1);
            if (n.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) n = n.Substring(0, n.Length - 4);
            return Names.Contains(n);
        }

        delegate bool EnumProc(IntPtr h, IntPtr l);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn, IntPtr l);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);

        static string ExeOf(uint pid)
        {
            IntPtr h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if (h == IntPtr.Zero) return "";
            try
            {
                StringBuilder s = new StringBuilder(1024);
                int n = s.Capacity;
                return QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString() : "";
            }
            finally { CloseHandle(h); }
        }

        // The first of them with a window that shows, null: none.
        public static string Showing()
        {
            string found = null;
            Dictionary<uint, bool> seen = new Dictionary<uint, bool>();
            EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                if (!IsWindowVisible(h) || IsIconic(h)) return true;
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                if (pid == 0 || seen.ContainsKey(pid)) return true;
                seen[pid] = true;
                string exe = ExeOf(pid);
                if (!Is(exe)) return true;
                found = exe.Substring(exe.LastIndexOf('\\') + 1);
                return false;
            }, IntPtr.Zero);
            return found;
        }
    }

    partial class Capture
    {
        string keysPast; // the last one said in the log
        IntPtr keysFront; // the window in front when that was last looked at

        // On the hooks' own thread. The new hook before the old one goes: no key in between is missed.
        void KeysFirst()
        {
            keysFront = Native.GetForegroundWindow();
            if (!capKeys) return;
            string who = KeyGrabbers.Showing();
            if (who == null) return;
            IntPtr h = Native.SetWindowsHookEx(Native.WH_KEYBOARD_LL, keyProc, Native.GetModuleHandle(null), 0);
            if (h == IntPtr.Zero) return; // the one there is goes on
            if (keyHook != IntPtr.Zero) Native.UnhookWindowsHookEx(keyHook);
            keyHook = h;
            if (who == keysPast) return;
            keysPast = who;
            Console.Error.WriteLine("[keys] " + who + " may keep the keyboard for itself: asked before it");
        }

        // Every 100 ms: another window in front may be one of theirs, just opened.
        void KeysFirstTick()
        {
            if (capturing && capKeys && Native.GetForegroundWindow() != keysFront) KeysFirst();
        }
    }
}
