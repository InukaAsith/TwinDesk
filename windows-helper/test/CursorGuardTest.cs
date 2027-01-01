// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The pointer's guard beside a helper that is killed, with this desktop's real pointers: hidden ones come back, and a helper
// that hid nothing leaves them alone. For both guards: the small program and the helper's own.
//   csc /out:CursorGuardTest.exe test\CursorGuardTest.cs src\CursorImages.cs && CursorGuardTest <bin folder>
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using MacShare;

static class CursorGuardTest
{
    [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr instance, IntPtr name);
    [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr cursor, uint id);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint winIni);

    static CursorImages.Shape Arrow(uint id)
    {
        CursorImages.Shape s;
        if (!CursorImages.Read(LoadCursor(IntPtr.Zero, new IntPtr(id)), out s)) throw new Exception("no cursor " + id);
        return s;
    }

    static int Main(string[] args)
    {
        if (args[0] == "helper") // stands in for the helper: hides the pointer (or not) once its guard is there, and waits to be killed
        {
            string name = @"Local\TwinDesk.CursorRecovery." + Process.GetCurrentProcess().Id;
            EventWaitHandle recovery = new EventWaitHandle(false, EventResetMode.ManualReset, name), ready = new EventWaitHandle(false, EventResetMode.ManualReset, name + ".Ready");
            Console.WriteLine("up");
            if (!ready.WaitOne(20000)) { Console.WriteLine("no guard"); return 1; }
            if (args[1] == "hidden") recovery.Set();
            foreach (uint id in new uint[] { 32512, 32513 }) if (!SetSystemCursor(CursorImages.Blank(Arrow(id)), id)) { Console.WriteLine("can't hide"); return 1; }
            Console.WriteLine("hid");
            Thread.Sleep(60000);
            GC.KeepAlive(recovery);
            return 0;
        }
        int bad = 0;
        string self = Process.GetCurrentProcess().MainModule.FileName;
        CursorImages.Shape before = Arrow(32512);
        foreach (string guard in new[] { "twindesk-cursor.exe", "macshare-winhelper.exe" })
            foreach (string what in new[] { "hidden", "nothing" })
            {
                ProcessStartInfo si = new ProcessStartInfo(self, "helper " + what);
                si.UseShellExecute = false; si.RedirectStandardOutput = true;
                using (Process helper = Process.Start(si))
                {
                    helper.StandardOutput.ReadLine();
                    Process g = Process.Start(new ProcessStartInfo(Path.Combine(args[0], guard), (guard[0] == 'm' ? "--cursor-guard " : "") + helper.Id) { UseShellExecute = false });
                    string hid = helper.StandardOutput.ReadLine();
                    Thread.Sleep(300);
                    bool gone = Arrow(32512).Blank && Arrow(32513).Blank, waits = !g.HasExited;
                    g.Refresh();
                    long its = g.PrivateMemorySize64 / 1024;
                    helper.Kill();
                    bool ended = g.WaitForExit(8000);
                    CursorImages.Shape after = Arrow(32512);
                    bool ok = hid == "hid" && gone && waits && ended && g.ExitCode == 0 && after.Blank == (what == "nothing") && Arrow(32513).Blank == after.Blank
                        && (after.Blank || after.Width == before.Width && after.HotX == before.HotX && after.HotY == before.HotY);
                    if (!ok) bad++;
                    Console.WriteLine((ok ? "ok   " : "FAIL ") + guard + ", " + what + ": " + hid + ", hidden " + gone + ", waits " + waits + " with " + its + " KB, ended " + ended + ", blank after " + after.Blank);
                }
                SystemParametersInfo(0x57, 0, IntPtr.Zero, 0);
            }
        return bad == 0 ? 0 : 1;
    }
}
