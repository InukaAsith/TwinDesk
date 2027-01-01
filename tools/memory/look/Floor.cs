// The least a .NET program takes: nothing | forms | hook
using System; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
static class Floor {
  delegate IntPtr Hook(int c, IntPtr w, IntPtr l); static Hook h = delegate(int c, IntPtr w, IntPtr l) { return CallNextHookEx(IntPtr.Zero, c, w, l); };
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookExW(int i, Hook p, IntPtr m, int t); [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr k, int c, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandleW(IntPtr n);
  [STAThread] static void Main(string[] a) {
    if (a[0] == "nothing") Thread.Sleep(-1);
    Forms(a[0] == "hook");
  }
  static void Forms(bool hook) { var c = new Control(); c.CreateControl(); var f = c.Handle; if (hook) { SetWindowsHookExW(14, h, GetModuleHandleW(IntPtr.Zero), 0); SetWindowsHookExW(13, h, GetModuleHandleW(IntPtr.Zero), 0); } Application.Run(new ApplicationContext()); }
}
