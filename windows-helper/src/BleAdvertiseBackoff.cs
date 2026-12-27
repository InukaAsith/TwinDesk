// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How many times in a row Windows has aborted BLE advertising right after it (Ble.cs BleHost),
// and how long to wait before trying again: 5 s, 10, 20, 40, 60 s, capped, then give up (some
// adapters, this PC's Realtek among them, never hold it; phones advertise instead, BlePhones).
//
// A Started event only counts as a genuine recovery, resetting the backoff, once advertising has
// actually stayed up for a while (MinUpMs). Some adapters report Started and Aborted back to back
// within milliseconds of each other on every retry; counting that Started as a recovery reset the
// backoff to zero every time, so it never escalated past 5 s and the give-up threshold was never
// reached — TwinDesk kept retrying every 5 s for the life of the process instead.
//
// A Started after an Aborted cancels the new service that Aborted asked for (Ticket, Still): the
// service is up after all. On an Intel adapter a new service for our UUID is aborted at once while
// the one it replaces is still letting go, then starts ~60 ms later; the retry that abort scheduled
// tore the working service down 5 s on, and the next one was aborted the same way: a new service
// every 8.6 s for days (370 an hour), each one up long enough to count as a recovery.
using System;
using System.Threading;

namespace MacShare
{
    class BleAdvertiseBackoff
    {
        public const int GiveUpAfter = 5;
        const int MinUpMs = 3000;

        // Forced "PC hosts" (ble.host from the app, shared/blepipe.js keepTrying): never give up, keep
        // retrying at the capped wait, so a user who picks it isn't dropped onto the phone-advertises path.
        public bool Persist { get; set; }

        readonly Func<DateTime> now;
        int aborts;
        int ticket; // bumped by every Aborted and Started: a retry runs only if nothing came since its Aborted
        DateTime startedAt = DateTime.MinValue;

        public BleAdvertiseBackoff(Func<DateTime> now = null)
        {
            this.now = now ?? (() => DateTime.UtcNow);
        }

        public int Aborts { get { return aborts; } }

        // Still(the ticket that Aborted gave) at the retry's time: nothing (a Started) came since.
        public bool Still(int t)
        {
            return Volatile.Read(ref ticket) == t;
        }

        public void Started()
        {
            startedAt = now();
            Interlocked.Increment(ref ticket); // up after all: the retry waiting since the Aborted isn't wanted
        }

        // Call when Windows reports Aborted. Returns the wait in ms before trying again, or -1
        // once this adapter has aborted GiveUpAfter times in a row without a sustained recovery.
        public int Aborted()
        {
            int t;
            return Aborted(out t);
        }

        // … and the ticket of the retry it asks for (Still).
        public int Aborted(out int retry)
        {
            retry = Interlocked.Increment(ref ticket);
            bool recovered = startedAt != DateTime.MinValue && (now() - startedAt).TotalMilliseconds >= MinUpMs;
            if (recovered) aborts = 0;
            startedAt = DateTime.MinValue;
            if (!Persist && aborts >= GiveUpAfter)
            {
                aborts++;
                return -1;
            }
            int wait = Math.Min(60000, 5000 << Math.Min(4, aborts));
            aborts++;
            return wait;
        }
    }
}
