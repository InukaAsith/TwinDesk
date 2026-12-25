// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep the pointer here while an app is fullscreen (kvmConfig stayFullscreen, #373): a game, a
// video or a presentation in front doesn't lose the pointer at the screen's edge. Checked only when
// the pointer is about to leave (EdgeAllowed), never in a loop. The shortcut and the hotkey still
// switch. Windows' own answer (SHQueryUserNotificationState: Direct3D fullscreen, presentation
// mode, a fullscreen app) and, for borderless fullscreen games Windows doesn't flag, a front window
// that covers its whole monitor (not the desktop or the taskbar).
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
using System.Threading;
using System.Windows.Forms;

namespace MacShare
{
    static class FullscreenGuard
    {
        [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
        [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO info);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
        [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
        [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT monitor, work; public uint flags; }

        const int QUNS_BUSY = 2, QUNS_RUNNING_D3D_FULL_SCREEN = 3, QUNS_PRESENTATION_MODE = 4;

        public static bool Active()
        {
            try
            {
                int s;
                if (SHQueryUserNotificationState(out s) == 0 && (s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE)) return true;
                IntPtr fg = GetAncestor(GetForegroundWindow(), 2); // GA_ROOT
                if (fg == IntPtr.Zero) return false;
                var cls = new StringBuilder(64);
                GetClassName(fg, cls, cls.Capacity);
                string c = cls.ToString();
                if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return false; // the desktop, the taskbar
                RECT r;
                if (!GetWindowRect(fg, out r)) return false;
                var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                if (!GetMonitorInfo(MonitorFromWindow(fg, 2 /* MONITOR_DEFAULTTONEAREST */), ref mi)) return false;
                return r.left <= mi.monitor.left && r.top <= mi.monitor.top && r.right >= mi.monitor.right && r.bottom >= mi.monitor.bottom;
            }
            catch { return false; }
        }
    }

    // The same, as it starts and ends, for a plugin that asks (sysWatch "fullscreen", SysWatch.cs): the shell says so
    // (an appbar's ABN_FULLSCREENAPP), or another window comes to the front, and then it's looked at once. No polling,
    // and nothing, no thread either, until one is asked for.
    static class FullscreenWatch
    {
        delegate void WinEventProc(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
        [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEventProc fn, uint pid, uint thread, uint flags);
        [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
        [StructLayout(LayoutKind.Sequential)] struct APPBARDATA { public int cbSize; public IntPtr hWnd; public int uCallbackMessage; public int uEdge; public int l, t, r, b; public IntPtr lParam; }
        [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(int msg, ref APPBARDATA d);
        const int ABM_NEW = 0, ABM_REMOVE = 1, ABN_FULLSCREENAPP = 2, WM_BAR = 0x8002, WM_END = 0x8001, SETTLE_MS = 350;

        static readonly object gate = new object();
        static Watch watch;

        public static void Set(bool want, Action<Dictionary<string, object>> to)
        {
            lock (gate)
            {
                if (want == (watch != null)) return;
                if (want) watch = new Watch(to); else { watch.End(); watch = null; }
            }
        }

        class Watch
        {
            readonly Action<Dictionary<string, object>> emit;
            readonly ManualResetEvent up = new ManualResetEvent(false);
            Sink sink;
            WinEventProc proc; // kept alive
            System.Windows.Forms.Timer settle; // once after a change: the window is there before it covers the screen
            bool was;

            public Watch(Action<Dictionary<string, object>> to)
            {
                emit = to;
                Thread t = new Thread(Run);
                t.IsBackground = true;
                t.SetApartmentState(ApartmentState.STA);
                t.Start();
                up.WaitOne(3000);
            }

            public void End() { Sink s = sink; if (s != null) PostMessage(s.Handle, WM_END, IntPtr.Zero, IntPtr.Zero); }

            void Soon() { settle.Stop(); settle.Start(); }

            void Run()
            {
                sink = new Sink(this);
                settle = new System.Windows.Forms.Timer();
                settle.Interval = SETTLE_MS;
                settle.Tick += delegate { settle.Stop(); Look(); };
                APPBARDATA d = new APPBARDATA();
                d.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
                d.hWnd = sink.Handle;
                d.uCallbackMessage = WM_BAR;
                SHAppBarMessage(ABM_NEW, ref d); // told only: it takes no room on any edge
                proc = delegate { Soon(); };
                IntPtr hook = SetWinEventHook(3, 3, IntPtr.Zero, proc, 0, 0, 0);
                up.Set();
                Look();
                Application.Run();
                settle.Stop();
                settle.Dispose();
                if (hook != IntPtr.Zero) UnhookWinEvent(hook);
                SHAppBarMessage(ABM_REMOVE, ref d);
                sink.DestroyHandle();
            }

            void Look()
            {
                bool now = FullscreenGuard.Active();
                if (now == was) return;
                was = now;
                Dictionary<string, object> e = new Dictionary<string, object>();
                e["event"] = "sys"; e["who"] = "fullscreen"; e["on"] = now;
                emit(e);
            }

            class Sink : NativeWindow
            {
                readonly Watch w;
                public Sink(Watch w) { this.w = w; CreateHandle(new CreateParams()); }
                protected override void WndProc(ref Message m)
                {
                    if (m.Msg == WM_END) { Application.ExitThread(); return; }
                    if (m.Msg == WM_BAR && m.WParam.ToInt32() == ABN_FULLSCREENAPP) w.Soon();
                    base.WndProc(ref m);
                }
            }
        }
    }
}
