// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Built into a helper that is only looked at (look.ps1): what it's told and says while nothing happens, and what .NET has in it.
using System; using System.IO; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading; using Timer = System.Threading.Timer;
namespace MacShare {
  static class Look {
    static readonly object gate = new object(); static readonly System.Diagnostics.Stopwatch t = System.Diagnostics.Stopwatch.StartNew();
    static readonly string file = Path.Combine(Path.GetTempPath(), "look-" + System.Diagnostics.Process.GetCurrentProcess().Id + ".txt");
    static Timer[] keep = new Timer[2];
    public static void Line(string w, string l) { lock (gate) File.AppendAllText(file, (t.ElapsedMilliseconds / 1000.0).ToString("0.0") + " " + w + " " + (l.Length > 260 ? l.Substring(0, 260) : l) + "\n"); }
    public static void Start() {
      string v = Environment.GetEnvironmentVariable("LOOK") ?? "";
      if (v.Contains("gc")) keep[0] = new Timer(delegate { System.Runtime.GCSettings.LargeObjectHeapCompactionMode = System.Runtime.GCLargeObjectHeapCompactionMode.CompactOnce; GC.Collect(2, GCCollectionMode.Forced, true, true); GC.WaitForPendingFinalizers(); GC.Collect(2, GCCollectionMode.Forced, true, true); Line("gc", "done"); }, null, 9000, Timeout.Infinite);
      keep[1] = new Timer(delegate {
        var a = new List<string>(); foreach (var x in AppDomain.CurrentDomain.GetAssemblies()) a.Add(x.GetName().Name);
        Line("net", "heap " + GC.GetTotalMemory(false) / 1024 + " KB, collections " + GC.CollectionCount(0) + "/" + GC.CollectionCount(1) + "/" + GC.CollectionCount(2) + ", allocated " + AppDomain.CurrentDomain.MonitoringTotalAllocatedMemorySize / 1024 + " KB; " + string.Join(" ", a.ToArray()));
      }, null, 18000, 30000);
    }
  }
}
