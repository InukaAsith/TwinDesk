// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's PC performance widget (shared/perf.js): what Node can't read on Windows, in this process.
//   perfCounters -> {down, up: bytes since start, of the adapters that reach a network, gpu 0–1}
// gpu: Windows' own GPU Engine counters (what Task Manager shows), the busiest engine of all cards; left
// out on the first ask (a use needs two readings) and where Windows has no such counters. Asked only
// while a phone shows the widget; IDLE_MS after the last ask the query is closed.
// C# 5 (build.cmd).
using System;
using System.Collections.Generic;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Threading;

namespace MacShare
{
    static class Perf
    {
        [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhOpenQueryW(string source, IntPtr user, out IntPtr query);
        [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhAddEnglishCounterW(IntPtr query, string path, IntPtr user, out IntPtr counter);
        [DllImport("pdh.dll")] static extern uint PdhCollectQueryData(IntPtr query);
        [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhGetFormattedCounterArrayW(IntPtr counter, uint format, ref uint size, out uint count, IntPtr buffer);
        [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr query);
        [StructLayout(LayoutKind.Explicit, Size = 16)] struct Value { [FieldOffset(0)] public uint Status; [FieldOffset(8)] public double Double; }
        [StructLayout(LayoutKind.Sequential)] struct Item { public IntPtr Name; public Value Value; }
        const uint FMT_DOUBLE = 0x200, NOCAP100 = 0x8000, MORE_DATA = 0x800007D2;
        const int IDLE_MS = 60000;

        static readonly object gate = new object();
        static IntPtr query, counter;
        static bool none; // no such counters here: not tried again
        static Timer idle;

        static void Close()
        {
            lock (gate)
            {
                if (query != IntPtr.Zero) PdhCloseQuery(query);
                query = counter = IntPtr.Zero;
            }
        }

        static double? Gpu()
        {
            lock (gate)
            {
                if (none) return null;
                if (idle == null) idle = new Timer(delegate { Close(); }, null, IDLE_MS, Timeout.Infinite);
                else idle.Change(IDLE_MS, Timeout.Infinite);
                if (query == IntPtr.Zero)
                {
                    if (PdhOpenQueryW(null, IntPtr.Zero, out query) != 0) { query = IntPtr.Zero; none = true; return null; }
                    if (PdhAddEnglishCounterW(query, @"\GPU Engine(*)\Utilization Percentage", IntPtr.Zero, out counter) != 0) { Close(); none = true; return null; }
                    PdhCollectQueryData(query);
                    return null;
                }
                if (PdhCollectQueryData(query) != 0) return null;
                uint size = 0, count;
                if (PdhGetFormattedCounterArrayW(counter, FMT_DOUBLE | NOCAP100, ref size, out count, IntPtr.Zero) != MORE_DATA || size == 0) return null;
                IntPtr buf = Marshal.AllocHGlobal((int)size);
                try
                {
                    if (PdhGetFormattedCounterArrayW(counter, FMT_DOUBLE | NOCAP100, ref size, out count, buf) != 0) return null;
                    // One instance per process and engine (pid_12_luid_0x0_0xD1_phys_0_eng_3_engtype_Copy): an
                    // engine's use is its processes' together, and the card's its busiest engine.
                    Dictionary<string, double> engines = new Dictionary<string, double>();
                    int step = Marshal.SizeOf(typeof(Item));
                    for (int i = 0; i < count; i++)
                    {
                        Item it = (Item)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + (long)i * step), typeof(Item));
                        if (it.Value.Status > 1) continue; // valid data, or new data
                        string n = Marshal.PtrToStringUni(it.Name) ?? "";
                        int l = n.IndexOf("luid_", StringComparison.Ordinal);
                        if (l < 0) continue;
                        double had;
                        engines.TryGetValue(n.Substring(l), out had);
                        engines[n.Substring(l)] = had + it.Value.Double;
                    }
                    double max = 0;
                    foreach (double v in engines.Values) max = Math.Max(max, v);
                    return Math.Round(Math.Min(100, max) / 100, 3);
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
        }

        public static void Read(Dictionary<string, object> r)
        {
            double down = 0, up = 0;
            bool any = false;
            foreach (NetworkInterface n in NetworkInterface.GetAllNetworkInterfaces())
            {
                try
                {
                    if (n.OperationalStatus != OperationalStatus.Up || n.NetworkInterfaceType == NetworkInterfaceType.Loopback || n.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    if (n.GetIPProperties().GatewayAddresses.Count == 0) continue; // a virtual switch's inner side
                    IPv4InterfaceStatistics s = n.GetIPv4Statistics(); // the adapter's bytes, IPv6's too
                    down += s.BytesReceived;
                    up += s.BytesSent;
                    any = true;
                }
                catch { }
            }
            if (any) { r["down"] = down; r["up"] = up; }
            double? g = null;
            try { g = Gpu(); } catch { }
            if (g.HasValue) r["gpu"] = g.Value;
        }
    }
}
