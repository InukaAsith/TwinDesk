// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The pointer is hidden on this PC while it drives the Mac ("Crossing between the
// computers"). The blank replacements keep each cursor's size; coming back reloads the user's scheme.
// A crash guard reloads it too, only if blank cursors were left behind. The Full KVM agent runs as
// SYSTEM (#662): there the scheme is the signed-in user's (their cursor files, or what Hide saved),
// never SYSTEM's own default scheme, which a plain reload would put in place of a custom one.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;

namespace MacShare
{
    static partial class HideCursor
    {
#if !CURSOR_TEST
        [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr instance, IntPtr name);
        [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr cursor, uint id);
        [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint winIni);
        [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(uint pid, out uint session);
        [DllImport("wtsapi32.dll", SetLastError = true)] static extern bool WTSQueryUserToken(uint session, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr info, uint length, out uint needed);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr text);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
        static string userSid = ""; // the signed-in user's, cached; "" when there is none (the login screen)

        // As SYSTEM, HKCU is SYSTEM's profile: the signed-in user's cursors are under their SID.
        static string SessionUserSid()
        {
            if (!String.IsNullOrEmpty(userSid)) return userSid; // a failure is not cached: the user may sign in later
            uint session = 0;
            IntPtr token = IntPtr.Zero;
            if (!ProcessIdToSessionId((uint)Process.GetCurrentProcess().Id, out session) || !WTSQueryUserToken(session, out token)) return userSid;
            try
            {
                uint needed;
                GetTokenInformation(token, 1 /* TokenUser */, IntPtr.Zero, 0, out needed);
                if (needed == 0) return userSid;
                IntPtr info = Marshal.AllocHGlobal((int)needed);
                try
                {
                    IntPtr text;
                    if (GetTokenInformation(token, 1, info, needed, out needed) && ConvertSidToStringSid(Marshal.ReadIntPtr(info), out text))
                    {
                        userSid = Marshal.PtrToStringUni(text) ?? "";
                        LocalFree(text);
                    }
                }
                finally { Marshal.FreeHGlobal(info); }
            }
            finally { CloseHandle(token); }
            return userSid;
        }

        static string CursorPath(uint id)
        {
            int index = Array.IndexOf(Ids, id);
            if (index < 0) return "";
            try
            {
                string sid = AsSystem ? SessionUserSid() : "";
                if (AsSystem && sid.Length == 0) return "";
                RegistryKey root = AsSystem ? Registry.Users : Registry.CurrentUser;
                using (RegistryKey key = root.OpenSubKey((AsSystem ? sid + @"\" : "") + @"Control Panel\Cursors"))
                {
                    // As SYSTEM, %USERPROFILE% and the like are the user's own, not SYSTEM's.
                    string path = key == null ? "" : key.GetValue(Names[index], "", AsSystem ? RegistryValueOptions.DoNotExpandEnvironmentNames : RegistryValueOptions.None) as string ?? "";
                    return AsSystem ? UserPath(sid, path) : path;
                }
            }
            catch (System.Security.SecurityException) { return ""; }
            catch (UnauthorizedAccessException) { return ""; }
            catch (IOException) { return ""; } // the user's hive went away (signing out)
        }

        // The size the user's pointer has: Windows' own, times the size they picked (Accessibility › Mouse pointer).
        static int UserSize()
        {
            int normal = Native.GetSystemMetrics(13 /* SM_CXCURSOR */), picked = 32;
            if (normal <= 0) normal = 32;
            try
            {
                string sid = AsSystem ? SessionUserSid() : "";
                if (AsSystem && sid.Length == 0) return normal;
                using (RegistryKey key = (AsSystem ? Registry.Users : Registry.CurrentUser).OpenSubKey((AsSystem ? sid + @"\" : "") + @"Control Panel\Cursors"))
                {
                    object value = key == null ? null : key.GetValue("CursorBaseSize");
                    if (value is int) picked = (int)value;
                }
            }
            catch (System.Security.SecurityException) { }
            catch (UnauthorizedAccessException) { }
            catch (IOException) { }
            return picked > 32 && picked <= 256 ? normal * picked / 32 : normal;
        }

        // A cursor file as the signed-in user means it. A network path isn't opened as SYSTEM: the saved copy is used.
        static string UserPath(string sid, string path)
        {
            if (path.IndexOf('%') >= 0)
                using (RegistryKey env = Registry.Users.OpenSubKey(sid + @"\Volatile Environment"))
                    foreach (string name in new string[] { "USERPROFILE", "LOCALAPPDATA", "APPDATA" })
                    {
                        string value = env == null ? null : env.GetValue(name) as string;
                        int at = String.IsNullOrEmpty(value) ? -1 : path.IndexOf("%" + name + "%", StringComparison.OrdinalIgnoreCase);
                        if (at >= 0) path = path.Substring(0, at) + value + path.Substring(at + name.Length + 2);
                    }
            path = Environment.ExpandEnvironmentVariables(path);
            return path.StartsWith(@"\\") ? "" : path;
        }
#endif

        // OCR_NORMAL, IBEAM, WAIT, CROSS, UP, SIZENWSE, SIZENESW, SIZEWE, SIZENS, SIZEALL, NO, HAND, APPSTARTING, HELP, PIN, PERSON
        static readonly uint[] Ids = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651, 32671, 32672 };
        static readonly string[] Names = { "Arrow", "IBeam", "Wait", "Crosshair", "UpArrow", "SizeNWSE", "SizeNESW", "SizeWE", "SizeNS", "SizeAll", "No", "Hand", "AppStarting", "Help", "Pin", "Person" };
        static bool hidden;
        static readonly Dictionary<uint, IntPtr> saved = new Dictionary<uint, IntPtr>();
        static readonly Dictionary<uint, string> animations = new Dictionary<uint, string>();
        static EventWaitHandle recovery, guardReady;

        internal static string RecoveryName(int pid) { return @"Local\TwinDesk.CursorRecovery." + pid; }
        internal static string ReadyName(int pid) { return RecoveryName(pid) + ".Ready"; }
        internal static void PrepareRecovery()
        {
            try
            {
                int pid = Process.GetCurrentProcess().Id;
                recovery = new EventWaitHandle(false, EventResetMode.ManualReset, RecoveryName(pid));
                guardReady = new EventWaitHandle(false, EventResetMode.ManualReset, ReadyName(pid));
            }
            catch (Exception e) { Console.Error.WriteLine("Cursor hiding disabled: " + e.Message); }
        }
        internal static void WaitForGuard() { if (guardReady != null && !Unguarded) guardReady.WaitOne(1000); }
        // The Full KVM agent (Agent.cs) starts no guard: it hides the pointer without one, as it always has.
        internal static bool Unguarded;
        // The agent runs as SYSTEM in the console session: ReloadScheme puts the user's scheme back
        // itself instead of reloading SYSTEM's default one over a custom scheme (#662).
        internal static bool AsSystem;

        static IntPtr Copy(uint id, IntPtr cursor)
        {
            string file;
            if (!animations.TryGetValue(id, out file)) return CursorImages.CopyIcon(cursor);
            // Both copy APIs flatten .ani files. Reload their frames at the captured size.
            CursorImages.Shape original, copy;
            if (!CursorImages.Read(cursor, out original)) return IntPtr.Zero;
            IntPtr image = CursorImages.LoadImage(IntPtr.Zero, file, 2 /* IMAGE_CURSOR */, original.Width, original.Height, 0x10 /* LR_LOADFROMFILE */);
            if (image == IntPtr.Zero) return IntPtr.Zero;
            if (CursorImages.Read(image, out copy) && copy.Width == original.Width && copy.Height == original.Height && copy.HotX == original.HotX && copy.HotY == original.HotY) return image;
            CursorImages.DestroyCursor(image);
            return IntPtr.Zero;
        }

        static void DiscardSaved()
        {
            foreach (IntPtr cursor in saved.Values) CursorImages.DestroyCursor(cursor);
            saved.Clear();
            animations.Clear();
        }

        public static void Hide()
        {
            if (hidden || saved.Count != 0 || (!Unguarded && (recovery == null || guardReady == null || !guardReady.WaitOne(0)))) return;
            foreach (uint id in Ids)
            {
                string path = CursorPath(id);
                // An unspecified busy cursor may be animated; keep its role if no source can be restored.
                if (String.IsNullOrEmpty(path) && (id == 32514 || id == 32650)) continue;
                IntPtr cursor = LoadCursor(IntPtr.Zero, new IntPtr(id));
                if (cursor == IntPtr.Zero) continue;
                if (String.Equals(Path.GetExtension(path), ".ani", StringComparison.OrdinalIgnoreCase))
                    animations[id] = Environment.ExpandEnvironmentVariables(path);
                CursorImages.Shape shape = new CursorImages.Shape();
                if (!CursorImages.Read(cursor, out shape) || shape.Blank) { DiscardSaved(); return; }
                // Preserve the image size and hotspot, including enlarged cursors.
                IntPtr copy = Copy(id, cursor);
                if (copy == IntPtr.Zero) { DiscardSaved(); return; }
                saved.Add(id, copy);
            }
            if (saved.Count == 0) return;
            if (recovery != null) recovery.Set(); // the guard must know before the first system-wide replacement
            foreach (uint id in saved.Keys)
            {
                CursorImages.Shape shape = new CursorImages.Shape();
                if (!CursorImages.Read(saved[id], out shape)) { Restore(); return; }
                IntPtr blank = CursorImages.Blank(shape);
                if (blank == IntPtr.Zero || !SetSystemCursor(blank, id)) { Restore(); return; }
            }
            hidden = true;
            Console.Error.WriteLine("[cursor] hidden (driving the other computer)");
        }

        // Back home: reloaded even if this process doesn't think it hid them (a helper restarted
        // meanwhile, a hide another build left), and again twice in the next 2 s (Retry): a reload that
        // reported success while Windows still drew the blank arrow left the pointer invisible (#238).
        public static void Show()
        {
            bool was = hidden;
            hidden = false;
            // Hidden here, or a restore still pending: the scheme reloaded. Not hidden by this process: only if the arrow is blank.
            if (was || restorePending || saved.Count != 0) Restore(); else Recover();
            again = 2;
            againAt = Environment.TickCount + 400;
            Console.Error.WriteLine("[cursor] " + (restorePending ? "restore failed, trying again" : "restored") + (was ? "" : " (it wasn't hidden here)"));
        }
        static int again, againAt;

        // Capture stopped where nothing was captured (#473): a blank arrow left by an agent that has gone
        // since (a desktop change) is shown again, as Show does, with its retries; else nothing at all.
        public static void ShowIfBlank()
        {
            foreach (uint id in Ids)
            {
                IntPtr cursor = LoadCursor(IntPtr.Zero, new IntPtr(id));
                CursorImages.Shape shape = new CursorImages.Shape();
                if (cursor != IntPtr.Zero && CursorImages.Read(cursor, out shape) && shape.Blank) { Show(); return; }
            }
        }

        // Keep the originals across a failed restore (secure desktop/UAC); Retry tries them again.
        static bool restorePending;
        public static bool Pending { get { return restorePending; } }

        // The user's scheme back. As the user: SPI_SETCURSORS, never our copies (on Windows 10 with an
        // enlarged accessibility pointer, putting a CopyIcon copy back with SetSystemCursor left the
        // arrow as a black 64×64 masked-color block; the reload rebuilds at the configured size).
        // As SYSTEM (#662) that reload reads SYSTEM's profile, so a custom scheme came back as the
        // default one after every crossing: each hidden role is loaded from the user's own cursor
        // file at the size it had (the saved copy only for a role with no file of its own), and with
        // nothing hidden the reload runs first for the default roles, then the user's files over it.
        internal static bool ReloadScheme()
        {
            if (!AsSystem) return SystemParametersInfo(0x0057 /* SPI_SETCURSORS */, 0, IntPtr.Zero, 0x02 /* SPIF_SENDCHANGE */);
            bool ok = saved.Count != 0 || SystemParametersInfo(0x0057 /* SPI_SETCURSORS */, 0, IntPtr.Zero, 0x02 /* SPIF_SENDCHANGE */);
            foreach (uint id in Ids)
            {
                if (saved.Count != 0 && !saved.ContainsKey(id)) continue; // only what Hide replaced
                IntPtr cursor = IntPtr.Zero, keep;
                CursorImages.Shape shape = new CursorImages.Shape();
                bool sized = saved.TryGetValue(id, out keep) && CursorImages.Read(keep, out shape);
                string path = CursorPath(id);
                // Never size 0: that is the file's first image, 128 px in Windows' own arrow, and every later
                // crossing then kept that size.
                if (!String.IsNullOrEmpty(path))
                    cursor = CursorImages.LoadImage(IntPtr.Zero, Environment.ExpandEnvironmentVariables(path), 2 /* IMAGE_CURSOR */, sized ? shape.Width : UserSize(), sized ? shape.Height : UserSize(), 0x10 /* LR_LOADFROMFILE */);
                if (cursor == IntPtr.Zero && saved.TryGetValue(id, out keep)) cursor = Copy(id, keep);
                if (cursor == IntPtr.Zero) continue; // a default role the reload above already put back
                if (!SetSystemCursor(cursor, id)) { CursorImages.DestroyCursor(cursor); ok = false; }
            }
            return ok;
        }

        public static void Restore()
        {
            hidden = false;
            if (saved.Count == 0 && !restorePending) return;
            restorePending = !ReloadScheme();
            if (!restorePending)
            {
                DiscardSaved();
                if (recovery != null) recovery.Reset();
            }
        }

        internal static void Recover()
        {
            restorePending = false;
            foreach (uint id in Ids)
            {
                IntPtr cursor = LoadCursor(IntPtr.Zero, new IntPtr(id));
                if (cursor == IntPtr.Zero) continue;
                CursorImages.Shape shape = new CursorImages.Shape();
                if (!CursorImages.Read(cursor, out shape)) { restorePending = true; continue; }
                if (shape.Blank)
                {
                    restorePending = !ReloadScheme();
                    return;
                }
            }
        }

        internal static void RecoverIfAlone()
        {
            int own = Process.GetCurrentProcess().Id;
            string[] names = { "macshare-winhelper", "macshare-winhelper-multi" };
#if !CURSOR_TEST
            // Windows' plain list: .NET's own way asks all about every process, and a megabyte of that stays.
            IntPtr list = CreateToolhelp32Snapshot(2 /* TH32CS_SNAPPROCESS */, 0);
            if (list != new IntPtr(-1))
            {
                bool other = false;
                PROCESSENTRY32 p = new PROCESSENTRY32();
                p.size = Marshal.SizeOf(typeof(PROCESSENTRY32));
                bool read = Process32FirstW(list, ref p);
                for (bool more = read; more && !other; more = Process32NextW(list, ref p))
                    foreach (string name in names)
                        if (p.pid != own && String.Equals(p.file, name + ".exe", StringComparison.OrdinalIgnoreCase)) other = true;
                CloseHandle(list);
                if (read && !other) Recover();
                if (read) return;
            }
#endif
            foreach (string name in names)
                foreach (Process process in Process.GetProcessesByName(name))
                    using (process) if (process.Id != own) return;
            Recover();
        }
#if !CURSOR_TEST
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct PROCESSENTRY32
        {
            public int size, usage, pid;
            public IntPtr heap;
            public int module, threads, parent, priority, flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string file;
        }
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint what, uint pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr list, ref PROCESSENTRY32 p);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr list, ref PROCESSENTRY32 p);
#endif

        public static void Retry()
        {
            if (hidden) return;
            if (restorePending) { if (saved.Count != 0) Restore(); else Recover(); if (!restorePending) Console.Error.WriteLine("[cursor] restored"); return; }
            // Twice more in the 2 s after coming home: still blank (a reload that said it worked), reloaded (#238).
            if (again > 0 && unchecked(Environment.TickCount - againAt) >= 0)
            {
                again--;
                againAt = Environment.TickCount + 1200;
                Recover();
            }
        }
    }
}
