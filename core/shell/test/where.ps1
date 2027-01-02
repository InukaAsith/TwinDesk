Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class S {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int x, y; }
  [DllImport("user32.dll", SetLastError = true)] static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint f, bool i, uint a);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr h, int i, StringBuilder b, int n, out int need);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  delegate bool E(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(E e, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, E e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, StringBuilder b, uint f, uint t, out IntPtr r);
  static string T(IntPtr h) { var b = new StringBuilder(3000); IntPtr r; SendMessageTimeoutW(h, 13, (IntPtr)2999, b, 2, 300, out r); return b.ToString(); }
  public static void Say() {
    P p; bool got = GetCursorPos(out p); Console.WriteLine("pointer " + got + " " + (got ? 0 : Marshal.GetLastWin32Error()) + " " + p.x + "," + p.y);
    bool set = SetCursorPos(300, 300); int e = set ? 0 : Marshal.GetLastWin32Error(); GetCursorPos(out p); Console.WriteLine("put at 300,300: " + set + " " + e + " now " + p.x + "," + p.y);
    IntPtr d = OpenInputDesktop(0, false, 1); e = Marshal.GetLastWin32Error(); var b = new StringBuilder(200); int n; if (d != IntPtr.Zero) GetUserObjectInformationW(d, 2, b, 400, out n); Console.WriteLine("desktop " + d + " " + e + " " + b);
    IntPtr front = GetForegroundWindow();
    EnumWindows((h, l) => { if (!IsWindowVisible(h)) return true; uint q; GetWindowThreadProcessId(h, out q); var c = new StringBuilder(200); GetClassNameW(h, c, 200); string t = T(h); if (t == "" && h != front) return true;
      Console.WriteLine((h == front ? "* " : "  ") + q + " " + c + " | " + t); if (c.ToString() == "#32770" || t.Contains(".NET")) EnumChildWindows(h, (k, m) => { Console.WriteLine("      " + T(k).Replace("\r\n", "\n      ")); return true; }, IntPtr.Zero); return true; }, IntPtr.Zero);
  }
}
'@
[S]::Say()
Get-Process | ?{ $_.Name -match 'twindesk|winhelper|LogonUI|Consent|LockApp' } | %{ "  $($_.Id) $($_.Name) $($_.StartTime.ToString('HH:mm:ss')) session $($_.SessionId)" }
if (Test-Path $env:TEMP\tdex.txt) { Get-Content $env:TEMP\tdex.txt | select -first 60; Remove-Item $env:TEMP\tdex.txt }
exit 0
