// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The moves that came on stdin (`inject` of k.mm) and wait for the UI thread. Windows takes a millisecond or two for each one
// it's given, with every program's mouse hook in between, and they can come quicker than that: tdv3 (core/tdfast/src/play.rs)
// shows one each millisecond. One by one they'd queue up, and the pointer would trail the hand through all of them. So those
// that still wait are one move, as the lane's own are (LaneMoveRing.cs). A click, a key or any other command ends it (Close):
// it lands where the pointer was when it was made, and the moves after it are a new one.
using System;
using System.Collections.Generic;

namespace MacShare
{
    sealed class MovesWaiting
    {
        public sealed class Batch { public double Dx, Dy; }

        readonly object gate = new object();
        Batch open; // posted, not taken yet, and nothing came after it

        // A new one, for the caller to post. null: it went with the one that waits.
        public Batch Add(double dx, double dy)
        {
            lock (gate)
            {
                if (open != null)
                {
                    open.Dx += dx;
                    open.Dy += dy;
                    return null;
                }
                open = new Batch();
                open.Dx = dx;
                open.Dy = dy;
                return open;
            }
        }

        public void Close()
        {
            lock (gate) open = null;
        }

        // Its turn: moves from now on are a new one.
        public void Take(Batch b, out double dx, out double dy)
        {
            lock (gate)
            {
                if (open == b) open = null;
                dx = b.Dx;
                dy = b.Dy;
            }
        }

        // A plain move: nobody waits for its answer, and it isn't the Smoother's.
        public static bool Is(string line, out double dx, out double dy)
        {
            dx = dy = 0;
            if (line.IndexOf("\"k.mm\"", StringComparison.Ordinal) < 0) return false; // most commands: not parsed twice
            Dictionary<string, object> c;
            try { c = Json.Parse(line); }
            catch (Exception) { return false; } // Dispatch's to drop
            if (c == null || Json.Str(c, "cmd", "") != "inject" || Json.Has(c, "id")) return false;
            Dictionary<string, object> ev = Json.Obj(c, "ev");
            if (ev == null || Json.Str(ev, "t", "") != "k.mm" || Json.Bool(ev, "smooth", false)) return false;
            dx = Json.Num(ev, "dx", 0);
            dy = Json.Num(ev, "dy", 0);
            return true;
        }
    }
}
