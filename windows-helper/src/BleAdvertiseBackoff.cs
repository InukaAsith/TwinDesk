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
using System;

namespace MacShare
{
    class BleAdvertiseBackoff
    {
        public const int GiveUpAfter = 5;
        const int MinUpMs = 3000;

        readonly Func<DateTime> now;
        int aborts;
        DateTime startedAt = DateTime.MinValue;

        public BleAdvertiseBackoff(Func<DateTime> now = null)
        {
            this.now = now ?? (() => DateTime.UtcNow);
        }

        public int Aborts { get { return aborts; } }

        public void Started()
        {
            startedAt = now();
        }

        // Call when Windows reports Aborted. Returns the wait in ms before trying again, or -1
        // once this adapter has aborted GiveUpAfter times in a row without a sustained recovery.
        public int Aborted()
        {
            bool recovered = startedAt != DateTime.MinValue && (now() - startedAt).TotalMilliseconds >= MinUpMs;
            if (recovered) aborts = 0;
            startedAt = DateTime.MinValue;
            if (aborts >= GiveUpAfter)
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
