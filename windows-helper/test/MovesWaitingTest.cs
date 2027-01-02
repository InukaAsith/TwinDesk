// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Moves that wait are one, in order with the rest (MovesWaiting.cs), on a real message loop that takes its time over each.
//   csc /out:bin\MovesWaitingTest.exe /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll test\MovesWaitingTest.cs src\MovesWaiting.cs src\Json.cs
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;
using MacShare;

class MovesWaitingTest
{
    static void Check(bool ok, string name) { if (!ok) throw new Exception(name); }

    static bool Is(string line, double x, double y)
    {
        double dx, dy;
        return MovesWaiting.Is(line, out dx, out dy) && dx == x && dy == y;
    }

    static bool Not(string line) { double dx, dy; return !MovesWaiting.Is(line, out dx, out dy); }

    [STAThread]
    static void Main()
    {
        Check(Is("{\"cmd\":\"inject\",\"ev\":{\"t\":\"k.mm\",\"dx\":1.5,\"dy\":-2}}", 1.5, -2), "the engine's move");
        Check(Not("{\"cmd\":\"inject\",\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2,\"smooth\":true}}"), "the Remote's, for the Smoother");
        Check(Not("{\"cmd\":\"inject\",\"id\":7,\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2}}"), "one that wants an answer");
        Check(Not("{\"cmd\":\"inject\",\"ev\":{\"t\":\"k.md\",\"b\":0}}"), "a click");
        Check(Not("{\"cmd\":\"share\",\"title\":\"k.mm\"}") && Not("{\"cmd\":\"inject\",\"ev\":{\"t\":\"k.mm\"") && Not(""), "anything else");

        // A move each 1 ms, a click after every hundredth, and a UI thread that needs 2 ms for whatever it does.
        const int Moves = 1000, Every = 100;
        Control ui = new Control();
        ui.CreateControl();
        IntPtr force = ui.Handle;
        MovesWaiting moves = new MovesWaiting();
        double x = 0, y = 0, worst = 0;
        int done = 0;
        List<double> clicks = new List<double>();
        Stopwatch clock = Stopwatch.StartNew();
        Action busy = delegate { double to = clock.Elapsed.TotalMilliseconds + 2; while (clock.Elapsed.TotalMilliseconds < to) { } };
        Thread hand = new Thread(delegate ()
        {
            for (int i = 1; i <= Moves; i++)
            {
                while (clock.Elapsed.TotalMilliseconds < i) Thread.Yield();
                MovesWaiting.Batch b = moves.Add(1, -0.5);
                double made = clock.Elapsed.TotalMilliseconds;
                if (b != null) ui.BeginInvoke((MethodInvoker)delegate
                {
                    double dx, dy;
                    moves.Take(b, out dx, out dy);
                    busy();
                    x += dx;
                    y += dy;
                    done++;
                    worst = Math.Max(worst, clock.Elapsed.TotalMilliseconds - made);
                });
                if (i % Every != 0) continue;
                moves.Close();
                ui.BeginInvoke((MethodInvoker)delegate { busy(); clicks.Add(x); });
            }
            ui.BeginInvoke((MethodInvoker)Application.ExitThread);
        });
        hand.IsBackground = true;
        hand.Start();
        Application.Run(new ApplicationContext());

        Check(x == Moves && y == Moves * -0.5, "nothing lost: " + x + "," + y);
        Check(clicks.Count == Moves / Every, "every click");
        for (int i = 0; i < clicks.Count; i++) Check(clicks[i] == (i + 1) * Every, "a click where it was made: " + clicks[i] + ", not " + (i + 1) * Every);
        Check(done < Moves, "those that waited were one");
        Check(worst < 200, "none trails: " + worst + " ms"); // one by one, the last would come a second late
        Console.WriteLine("MovesWaiting: passed (" + Moves + " moves as " + done + ", the longest wait " + worst.ToString("0.0") + " ms)");
    }
}
