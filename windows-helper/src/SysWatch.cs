// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' own word when something a plugin listens to changes (shared/plugin-watch.js), so nothing is polled:
//   sysWatch {who: "front"|"net"|"power"|"media"|"fullscreen", on} -> {}; then {"event":"sys", who, …}
//     front {wid}: another window came to the front (EVENT_SYSTEM_FOREGROUND)
//     net: an address came or went, a Wi-Fi was joined or left; at most one a second
//     power {level 0-100 or -1, charging}: the battery's level or the charger
//     media: the media session, what it plays, or play and pause
//     fullscreen {on}: an app went full screen, or left it (FullscreenGuard.cs)
// Nothing is watched, and there is no thread, until one is asked for; the last one off ends it.
// C# 5 (build.cmd).
using System;
using System.Collections.Generic;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Windows.Foundation;
using Windows.Media.Control;

namespace MacShare
{
    static class SysWatch
    {
        delegate void WinEventProc(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
        [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEventProc fn, uint pid, uint thread, uint flags);
        [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("user32.dll")] static extern IntPtr RegisterPowerSettingNotification(IntPtr h, ref Guid g, int flags);
        [DllImport("user32.dll")] static extern bool UnregisterPowerSettingNotification(IntPtr h);

        static readonly object gate = new object();
        static readonly HashSet<string> on = new HashSet<string>();
        static Action<Dictionary<string, object>> emit;
        static Loop loop; // the hook and the power messages need a message loop: a thread of their own, only meanwhile

        public static void Set(string who, bool want, Action<Dictionary<string, object>> to)
        {
            lock (gate)
            {
                if (who == "fullscreen") { FullscreenWatch.Set(want, to); return; }
                emit = to;
                if (who != "front" && who != "net" && who != "power" && who != "media") throw new Exception("unknown");
                if (want == on.Contains(who)) return;
                if (want) on.Add(who); else on.Remove(who);
                if (who == "net")
                {
                    if (want) { NetworkChange.NetworkAddressChanged += OnNet; NetworkChange.NetworkAvailabilityChanged += OnAvail; }
                    else { NetworkChange.NetworkAddressChanged -= OnNet; NetworkChange.NetworkAvailabilityChanged -= OnAvail; }
                    return;
                }
                if (who == "media") { Media.Look(); return; }
                bool need = on.Contains("front") || on.Contains("power");
                if (loop != null) { loop.End(); loop = null; }
                if (need) loop = new Loop(on.Contains("front"), on.Contains("power"));
            }
        }

        static void Say(string who, string key, object v, string key2, object v2)
        {
            Dictionary<string, object> e = new Dictionary<string, object>();
            e["event"] = "sys"; e["who"] = who;
            if (key != null) e[key] = v;
            if (key2 != null) e[key2] = v2;
            emit(e);
        }

        static int netWait;
        static void OnAvail(object s, NetworkAvailabilityEventArgs a) { OnNet(s, a); }
        static void OnNet(object s, EventArgs a) // several come at once for one change
        {
            if (Interlocked.Exchange(ref netWait, 1) == 1) return;
            ThreadPool.QueueUserWorkItem(delegate { Thread.Sleep(1000); Interlocked.Exchange(ref netWait, 0); Say("net", null, null, null, null); });
        }

        class Loop
        {
            readonly bool front, power;
            readonly ManualResetEvent up = new ManualResetEvent(false);
            ApplicationContext ctx;
            Sink sink;
            WinEventProc proc; // kept alive

            public Loop(bool front, bool power)
            {
                this.front = front; this.power = power;
                Thread t = new Thread(Run);
                t.IsBackground = true;
                t.SetApartmentState(ApartmentState.STA);
                t.Start();
                up.WaitOne(3000);
            }

            void Run()
            {
                IntPtr hook = IntPtr.Zero, reg = IntPtr.Zero;
                ctx = new ApplicationContext();
                sink = new Sink();
                if (front)
                {
                    proc = delegate (IntPtr k, uint ev, IntPtr h, int obj, int child, uint thread, uint time) { if (h != IntPtr.Zero) Say("front", "wid", (double)h.ToInt64(), null, null); };
                    hook = SetWinEventHook(3, 3, IntPtr.Zero, proc, 0, 0, 0);
                }
                if (power)
                {
                    Guid g = new Guid("A7AD8041-B45A-4CAE-87A3-EECBB468A9E1"); // GUID_BATTERY_PERCENTAGE_REMAINING
                    reg = RegisterPowerSettingNotification(sink.Handle, ref g, 0);
                }
                up.Set();
                if (power) Power(); // as it is now
                Application.Run(ctx);
                if (hook != IntPtr.Zero) UnhookWinEvent(hook);
                if (reg != IntPtr.Zero) UnregisterPowerSettingNotification(reg);
                sink.DestroyHandle();
            }

            public void End() { Sink s = sink; if (s != null) PostMessage(s.Handle, WM_APP_END, IntPtr.Zero, IntPtr.Zero); }

            [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
            const int WM_APP_END = 0x8001, WM_POWERBROADCAST = 0x218;

            class Sink : NativeWindow // a window nobody sees; not message-only, those get no broadcasts (the charger)
            {
                public Sink() { CreateHandle(new CreateParams()); }
                protected override void WndProc(ref Message m)
                {
                    if (m.Msg == WM_APP_END) { Application.ExitThread(); return; }
                    if (m.Msg == WM_POWERBROADCAST && (m.WParam.ToInt32() == 0xA || m.WParam.ToInt32() == 0x8013)) Power();
                    base.WndProc(ref m);
                }
            }
        }

        static void Power()
        {
            if (!on.Contains("power")) return;
            PowerStatus p = SystemInformation.PowerStatus;
            bool none = (p.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) != 0 || p.BatteryLifePercent > 1;
            Say("power", "level", none ? -1.0 : Math.Round(p.BatteryLifePercent * 100.0), "charging", p.PowerLineStatus == PowerLineStatus.Online);
        }

        static class Media
        {
            static GlobalSystemMediaTransportControlsSessionManager mgr;
            static readonly List<GlobalSystemMediaTransportControlsSession> all = new List<GlobalSystemMediaTransportControlsSession>(); // every app's: the current one may not be the one that plays (#915)
            static System.Threading.Timer again;

            // Windows' media service tells of a change while it waits for us: asked something back right there, or kept waiting
            // for a lock, both can wait for good, and Explorer with them. So the asking is done on a thread of its own, one at a
            // time and at most one more waiting, and never in the gate.
            static readonly object asking = new object();
            static int waiting;

            public static void Look()
            {
                if (Interlocked.Exchange(ref waiting, 1) != 0) return; // the one that waits sees this change too
                ThreadPool.QueueUserWorkItem(delegate
                {
                    try
                    {
                        bool want;
                        lock (asking)
                        {
                            Interlocked.Exchange(ref waiting, 0);
                            lock (gate) want = on.Contains("media");
                            Leave();
                            if (want)
                            {
                                if (mgr == null)
                                {
                                    GlobalSystemMediaTransportControlsSessionManager n = GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask().Result;
                                    n.CurrentSessionChanged += OnSession;
                                    n.SessionsChanged += OnSessions;
                                    mgr = n;
                                }
                                Follow();
                            }
                            else if (mgr != null)
                            {
                                GlobalSystemMediaTransportControlsSessionManager m = mgr;
                                mgr = null;
                                m.CurrentSessionChanged -= OnSession;
                                m.SessionsChanged -= OnSessions;
                            }
                        }
                        if (want) Say("media", null, null, null, null);
                    }
                    catch (Exception) { Retry(); } // right after a start, Windows may not answer yet
                });
            }

            static void Retry()
            {
                lock (gate)
                {
                    if (again != null) again.Dispose();
                    again = on.Contains("media") ? new System.Threading.Timer(delegate { Look(); }, null, 5000, Timeout.Infinite) : null;
                }
            }

            static void Leave()
            {
                foreach (GlobalSystemMediaTransportControlsSession s in all) { try { s.MediaPropertiesChanged -= OnProps; s.PlaybackInfoChanged -= OnPlay; } catch (Exception) { } }
                all.Clear();
            }
            static void Follow()
            {
                foreach (GlobalSystemMediaTransportControlsSession s in mgr.GetSessions())
                {
                    try { s.MediaPropertiesChanged += OnProps; s.PlaybackInfoChanged += OnPlay; all.Add(s); } catch (Exception) { } // an app that just went
                }
            }
            static void OnSessions(GlobalSystemMediaTransportControlsSessionManager s, SessionsChangedEventArgs a) { Look(); }
            static void OnSession(GlobalSystemMediaTransportControlsSessionManager s, CurrentSessionChangedEventArgs a) { Look(); }
            static void OnProps(GlobalSystemMediaTransportControlsSession s, MediaPropertiesChangedEventArgs a) { Say("media", null, null, null, null); }
            static void OnPlay(GlobalSystemMediaTransportControlsSession s, PlaybackInfoChangedEventArgs a) { Say("media", null, null, null, null); }
        }
    }
}
