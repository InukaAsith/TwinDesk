// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' virtual desktops: which there are and what's on each (deckDesks), a window onto another one (deckDeskMove),
// and, only while asked for (deckDragWatch), that a window is being dragged by its title bar. Nothing here runs by itself.
//
// Moving another app's window has no documented call. The shell's own is used where this Windows has one of the versions
// known here, in a process of its own that lives for that one move ("--desk-move"): whatever a later Windows changes, the
// helper itself is never at risk. Afterwards the documented call says whether the window is there.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;

namespace MacShare
{
    static class Desks
    {
        const string KEY = @"Software\Microsoft\Windows\CurrentVersion\Explorer";

        [ComImport, Guid("A5CD92FF-29BE-454C-8D04-D82879FB3F1B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IVirtualDesktopManager
        {
            [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr h, out int on);
            [PreserveSig] int GetWindowDesktopId(IntPtr h, out Guid id);
        }
        static IVirtualDesktopManager Manager() { return (IVirtualDesktopManager)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("AA509086-5CA9-4C25-8F95-589D3C07B48A"))); }

        // The desktops in their order, and the one shown.
        static List<Guid> All(out Guid current)
        {
            List<Guid> ids = new List<Guid>();
            current = Guid.Empty;
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(KEY + @"\VirtualDesktops"))
            {
                byte[] all = k == null ? null : k.GetValue("VirtualDesktopIDs") as byte[], on = k == null ? null : k.GetValue("CurrentVirtualDesktop") as byte[];
                if (on == null) // Windows 10 keeps it with the session
                    using (RegistryKey s = Registry.CurrentUser.OpenSubKey(KEY + @"\SessionInfo\" + Process.GetCurrentProcess().SessionId + @"\VirtualDesktops"))
                        on = s == null ? null : s.GetValue("CurrentVirtualDesktop") as byte[];
                for (int i = 0; all != null && i + 16 <= all.Length; i += 16) { byte[] b = new byte[16]; Array.Copy(all, i, b, 0, 16); ids.Add(new Guid(b)); }
                if (on != null && on.Length == 16) current = new Guid(on);
            }
            if (ids.Count > 0 && !ids.Contains(current)) current = ids[0];
            return ids;
        }

        public static void Look(Dictionary<string, object> r)
        {
            Guid current;
            List<Guid> ids = All(out current);
            List<object> desks = new List<object>(), windows = new List<object>();
            foreach (Guid id in ids)
            {
                string name = "";
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(KEY + @"\VirtualDesktops\Desktops\" + id.ToString("B"))) if (k != null) name = k.GetValue("Name") as string ?? "";
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["id"] = id.ToString(); d["name"] = name; d["on"] = id == current;
                desks.Add(d);
            }
            if (ids.Count > 1)
            {
                IVirtualDesktopManager m = Manager();
                foreach (object o in AppWindows.List(false, true))
                {
                    Dictionary<string, object> w = (Dictionary<string, object>)o;
                    Guid id;
                    if ((bool)w["popup"] || m.GetWindowDesktopId(new IntPtr((long)w["wid"]), out id) != 0 || id == current || !ids.Contains(id)) continue;
                    w["desk"] = id.ToString();
                    windows.Add(w);
                }
                Marshal.ReleaseComObject(m);
            }
            r["desks"] = desks;
            r["windows"] = windows;
        }

        public static void Move(double wid, string desk)
        {
            Guid current, to = new Guid(desk), now;
            int at = All(out current).IndexOf(to);
            if (at < 0) throw new Exception("That desktop is gone");
            ProcessStartInfo si = new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName, "--desk-move " + (long)wid + " " + at);
            si.UseShellExecute = false; si.CreateNoWindow = true;
            using (Process p = Process.Start(si)) if (!p.WaitForExit(5000)) { try { p.Kill(); } catch (Exception) { } }
            IVirtualDesktopManager m = Manager();
            bool there = m.GetWindowDesktopId(new IntPtr((long)wid), out now) == 0 && now == to;
            Marshal.ReleaseComObject(m);
            if (!there) throw new Exception("This Windows doesn’t let that window change desktops");
        }

        // ---- the process of one move ----
        [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IServices { [PreserveSig] int QueryService(ref Guid service, ref Guid iid, out IntPtr p); }
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int ViewForHwnd(IntPtr me, IntPtr h, out IntPtr view);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetDesktops(IntPtr me, out IntPtr array);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetAt(IntPtr me, uint i, ref Guid iid, out IntPtr p);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int MoveView(IntPtr me, IntPtr view, IntPtr desk);
        static T Slot<T>(IntPtr p, int n) where T : class { return Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(p), n * IntPtr.Size), typeof(T)) as T; }

        // The shell's manager and its desktop, by version: Windows 10, then 11 23H2, then 11 24H2 and later.
        static readonly string[][] Known = {
            new string[] { "53F5CA0B-158F-4124-900C-057158060B27", "3F07F4BE-B107-441A-AF0F-39D82529072C" },
            new string[] { "4970BA3D-FD4E-4647-BEA3-D89076EF4B9C", "3F07F4BE-B107-441A-AF0F-39D82529072C" },
            new string[] { "F31574D6-B682-4CDC-BD56-1827860ABEC6", "FF72FFDD-BE7E-43FC-9C03-AD81681E88E4" },
        };

        public static int MoveHere(long wid, uint at)
        {
            IServices shell = (IServices)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("C2F03A33-21F5-47FA-B4BB-156362A2F239")));
            Guid views = new Guid("1841C6D7-4F9D-42C0-AF41-8747538F10E5"), service = new Guid("C5E0CDCA-7B6E-41B2-9FC4-D93975CC467B");
            IntPtr v, view, m, list, desk;
            if (shell.QueryService(ref views, ref views, out v) != 0 || v == IntPtr.Zero) return 2;
            if (Slot<ViewForHwnd>(v, 6)(v, new IntPtr(wid), out view) != 0 || view == IntPtr.Zero) return 3;
            foreach (string[] k in Known)
            {
                Guid iid = new Guid(k[0]), d = new Guid(k[1]);
                if (shell.QueryService(ref service, ref iid, out m) != 0 || m == IntPtr.Zero) continue;
                if (Slot<GetDesktops>(m, 7)(m, out list) != 0 || list == IntPtr.Zero) return 4;
                if (Slot<GetAt>(list, 4)(list, at, ref d, out desk) != 0 || desk == IntPtr.Zero) return 5;
                return Slot<MoveView>(m, 4)(m, view, desk) == 0 ? 0 : 6;
            }
            return 7;
        }

        // ---- a window held by its title bar: said as it starts, where the pointer is while it lasts, and as it ends ----
        delegate void WinEvent(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
        [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint msg; public IntPtr w, l; public uint time; public POINT p; }
        [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint from, uint to, IntPtr mod, WinEvent fn, uint pid, uint tid, uint flags);
        [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
        [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
        [DllImport("user32.dll")] static extern bool PostThreadMessage(uint tid, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr h, IntPtr id, uint ms, IntPtr fn);
        [DllImport("user32.dll")] static extern bool KillTimer(IntPtr h, IntPtr id);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        static readonly object gate = new object();
        static Thread watching; static uint tid; static WinEvent heard; // kept: the hook calls it

        public static void Watch(bool on)
        {
            lock (gate)
            {
                if (on == (watching != null)) return;
                if (!on) { PostThreadMessage(tid, 0x0012, IntPtr.Zero, IntPtr.Zero); watching = null; return; }
                ManualResetEvent up = new ManualResetEvent(false);
                watching = new Thread(delegate () { Run(up); }, 256 * 1024);
                watching.IsBackground = true;
                watching.Start();
                up.WaitOne(3000);
            }
        }

        static void Run(ManualResetEvent up)
        {
            long wid = 0; IntPtr timer = IntPtr.Zero; POINT last = new POINT();
            tid = GetCurrentThreadId();
            heard = delegate (IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time)
            {
                if (obj != 0) return;
                POINT p; GetCursorPos(out p);
                if (ev == 0x000A) { wid = h.ToInt64(); last = p; if (timer == IntPtr.Zero) timer = SetTimer(IntPtr.Zero, IntPtr.Zero, 60, IntPtr.Zero); Say("start", wid, p); }
                else if (wid != 0) { KillTimer(IntPtr.Zero, timer); timer = IntPtr.Zero; Say("end", wid, p); wid = 0; }
            };
            IntPtr on = SetWinEventHook(0x000A, 0x000B, IntPtr.Zero, heard, 0, 0, 0); // EVENT_SYSTEM_MOVESIZESTART, END
            up.Set();
            MSG m;
            while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0)
            {
                if (m.msg != 0x0113) { DispatchMessage(ref m); continue; }
                POINT p;
                if (wid == 0 || !GetCursorPos(out p) || (p.x == last.x && p.y == last.y)) continue;
                last = p;
                Say("move", wid, p);
            }
            UnhookWinEvent(on);
            if (timer != IntPtr.Zero) KillTimer(IntPtr.Zero, timer);
        }

        static void Say(string at, long wid, POINT p)
        {
            Dictionary<string, object> e = new Dictionary<string, object>();
            e["event"] = "winDrag"; e["at"] = at; e["wid"] = wid; e["x"] = p.x; e["y"] = p.y;
            Program.Emit(e);
        }
    }
}
