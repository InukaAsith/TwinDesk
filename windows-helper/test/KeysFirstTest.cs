// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A program that keeps every key and was started after us, as RustDesk (KeysFirst.cs). Built with all of the helper's
// sources (-define:MULTI -main:KeysFirstTest). Run on Windows twice: as itself, where the other program wins (what
// happened) unless a real one of them shows a window; and copied to hoptodesk.exe, a name that counts as one of them,
// where the key reaches us. It presses F24, which nothing uses, and takes the keyboard for less than a second.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using MacShare;

static class KeysFirstTest
{
    delegate IntPtr Proc(int n, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Proc fn, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int n, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string n);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);

    static int bad;
    static void Check(bool ok, string what) { Console.WriteLine((ok ? "ok   " : "FAIL ") + what); if (!ok) bad++; }

    static void Names()
    {
        foreach (string s in new string[] { @"C:\Program Files\RustDesk\rustdesk.exe", @"C:\x\RustDesk.EXE", "mstsc.exe", @"D:\vm\VirtualBoxVM.exe", "nxplayer.bin" }) Check(KeyGrabbers.Is(s), "one of them: " + s);
        foreach (string s in new string[] { null, "", @"C:\Program Files\RustDesk\", @"C:\rustdesk.exe\notepad.exe", "AutoHotkey64.exe", "PowerToys.KeyboardManagerEngine.exe", "rustdesk-notes.exe", "exe" }) Check(!KeyGrabbers.Is(s), "not one: " + s);
    }

    static void Spin(int ms) { Stopwatch t = Stopwatch.StartNew(); while (t.ElapsedMilliseconds < ms) { Application.DoEvents(); Thread.Sleep(5); } }

    [STAThread]
    static int Main()
    {
        Names();
        Form f = new Form(); // a window that shows
        f.FormBorderStyle = FormBorderStyle.FixedToolWindow; f.ShowInTaskbar = false; f.StartPosition = FormStartPosition.Manual; f.Location = new Point(0, 0); f.Size = new Size(140, 60); f.Text = "Test";
        f.Show();
        string who = KeyGrabbers.Showing(); // this one under such a name, or a real one that is open here
        bool known = who != null;
        Check(known || !KeyGrabbers.Is(Process.GetCurrentProcess().MainModule.FileName), "its window is found: " + (who ?? "none"));

        int ours = 0, theirs = 0;
        Capture c = new Capture(delegate(Dictionary<string, object> e) { object code; if (e.TryGetValue("code", out code) && (string)code == "F24" || Json.Write(e).Contains("F24")) ours++; });
        c.Start();
        Proc steal = delegate(int n, IntPtr w, IntPtr l) { if (n >= 0 && Marshal.ReadInt32(l) == 0x87) { theirs++; if (w.ToInt32() == 0x100) return (IntPtr)1; } return CallNextHookEx(IntPtr.Zero, n, w, l); };
        IntPtr hook = SetWindowsHookEx(13, steal, GetModuleHandle(null), 0); // started after us
        Action press = delegate { keybd_event(0x87, 0x76, 0, IntPtr.Zero); keybd_event(0x87, 0x76, 2, IntPtr.Zero); Spin(120); };

        press();
        Check(theirs == 2 && ours == 0, "at home the other program has the key: " + theirs + ", ours " + ours);
        theirs = 0; c.Begin(false, true); press(); c.Stop(null, 0);
        if (known) Check(ours == 2 && theirs == 0, "driving, press and release come to us: " + ours + ", the other program " + theirs);
        else Check(ours < 2 && theirs > 0, "(as it was) driving, the other program keeps the press: ours " + ours + ", its " + theirs);
        ours = theirs = 0; press();
        Check(theirs == 2 && ours == 0, "back home it has the key again: " + theirs + ", ours " + ours);

        UnhookWindowsHookEx(hook); c.Shutdown(); f.Close(); GC.KeepAlive(steal);
        Console.WriteLine(bad == 0 ? "KeysFirst: passed" + (known ? "" : " (an unknown program)") : "KeysFirst: " + bad + " failed");
        return bad;
    }
}
