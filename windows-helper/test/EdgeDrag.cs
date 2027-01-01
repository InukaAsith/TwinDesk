// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A file manager's drag for edge-drag.js: a window of ours, pressed, that starts a real drag and drop of two files, and the
// hand that holds it, which goes to the screen's edge. EdgeDrag.exe SIDE START_MS STEPS HOLD_MS
// START_MS: the drag begins so long after the press; STEPS: moves to the edge, 8 ms apart; HOLD_MS: held there.
using System;
using System.Collections.Specialized;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

class EdgeDrag : Form
{
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static void To(int x, int y)
    {
        Rectangle s = Screen.PrimaryScreen.Bounds;
        mouse_event(0x8001, (int)Math.Ceiling(x * 65536.0 / s.Width), (int)Math.Ceiling(y * 65536.0 / s.Height), 0, UIntPtr.Zero);
    }

    [STAThread]
    static void Main(string[] a)
    {
        SetProcessDPIAware();
        string side = a[0];
        int start = int.Parse(a[1]), steps = int.Parse(a[2]), hold = int.Parse(a[3]);
        Rectangle s = Screen.PrimaryScreen.Bounds;
        Point at = new Point(s.Width / 2, s.Height / 2);
        string dir = Path.Combine(Path.GetTempPath(), "twindesk-edge");
        Directory.CreateDirectory(dir);
        StringCollection files = new StringCollection();
        foreach (string n in new[] { "a b.txt", "c.txt" }) { string f = Path.Combine(dir, n); File.WriteAllText(f, n); files.Add(f); }
        EdgeDrag w = new EdgeDrag();
        w.FormBorderStyle = FormBorderStyle.None; w.StartPosition = FormStartPosition.Manual; w.TopMost = true; w.ShowInTaskbar = false;
        w.Bounds = new Rectangle(at.X - 40, at.Y - 40, 80, 80);
        w.MouseDown += delegate
        {
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = Math.Max(1, start);
            t.Tick += delegate
            {
                t.Stop();
                DataObject d = new DataObject();
                d.SetFileDropList(files);
                Console.WriteLine("the drag ended: " + w.DoDragDrop(d, DragDropEffects.Copy | DragDropEffects.Move | DragDropEffects.Link));
            };
            t.Start();
        };
        w.Shown += delegate
        {
            Thread hand = new Thread(delegate ()
            {
                Thread.Sleep(300);
                To(at.X, at.Y); Thread.Sleep(80);
                mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
                int end = side == "left" ? 0 : s.Width - 1;
                for (int k = 1; k <= steps; k++) { Thread.Sleep(8); To(at.X + (end - at.X) * k / steps, at.Y); }
                Console.WriteLine("there: " + Cursor.Position);
                Thread.Sleep(hold);
                int up = Environment.TickCount;
                mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
                Console.WriteLine("let go, " + (Environment.TickCount - up) + " ms"); // long: somebody's mouse hook didn't answer
                Thread.Sleep(900);
                w.BeginInvoke((MethodInvoker)delegate { w.Close(); });
            });
            hand.IsBackground = true;
            hand.Start();
        };
        Application.Run(w);
    }
}
