// Test the advertising backoff/give-up counter in isolation: no WinRT Bluetooth involved.
// Bug (#see PR): aborts was reset to 0 on every Started event, even a momentary one that aborted
// again almost at once (this PC's Realtek adapter does this repeatedly), so the exponential
// backoff never escalated past 5 s and the "give up after 5 in a row" never fired: TwinDesk kept
// retrying every 5 s for the life of the process instead of backing off and eventually giving up.
// Compile with: csc /nologo /out:bin\BleAdvertiseBackoffTest.exe src\BleAdvertiseBackoff.cs test\BleAdvertiseBackoffTest.cs
using System;
using MacShare;

class BleAdvertiseBackoffTest
{
    static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }

    static void Main()
    {
        try { Run(); }
        catch (Exception e) { Console.Error.WriteLine(e.GetType().Name + ": " + e.Message); Environment.Exit(1); }
    }

    static void Run()
    {
        FlapsForeverWithoutEscalatingOrGivingUp();
        EscalatesWhenAdvertisingNeverStaysUp();
        AGenuineRecoveryResetsTheBackoff();
        Console.WriteLine("BLE advertise backoff: flapping escalates and gives up, a sustained Started resets it. All passed.");
    }

    // The exact bug: Started fires right before each Aborted, every time. Old code reset aborts to
    // 0 on every Started, so wait stayed 5 s forever and GiveUpAfter was never reached.
    static void FlapsForeverWithoutEscalatingOrGivingUp()
    {
        double t = 0;
        BleAdvertiseBackoff b = new BleAdvertiseBackoff(() => DateTimeFrom(t));
        int[] waits = new int[8];
        for (int i = 0; i < waits.Length; i++)
        {
            b.Started();
            t += 0.05; // up for 50 ms: not a real recovery
            waits[i] = b.Aborted();
            t += 0.01;
        }
        for (int i = 0; i < 5; i++) Check(waits[i] == Math.Min(60000, 5000 << Math.Min(4, i)), "wait should escalate on attempt " + i + ", got " + waits[i]);
        for (int i = 5; i < waits.Length; i++) Check(waits[i] == -1, "should give up from attempt 5 on, got " + waits[i] + " at " + i);
    }

    static void EscalatesWhenAdvertisingNeverStaysUp()
    {
        double t = 0;
        BleAdvertiseBackoff b = new BleAdvertiseBackoff(() => DateTimeFrom(t));
        b.Started();
        int w1 = b.Aborted();
        b.Started();
        int w2 = b.Aborted();
        Check(w1 == 5000, "first wait is 5 s, got " + w1);
        Check(w2 == 10000, "second wait doubles to 10 s without a sustained recovery, got " + w2);
    }

    // Advertising genuinely stays up a while this time: the next Aborted should start the backoff
    // over from 5 s, not keep climbing or stay given-up.
    static void AGenuineRecoveryResetsTheBackoff()
    {
        double t = 0;
        BleAdvertiseBackoff b = new BleAdvertiseBackoff(() => DateTimeFrom(t));
        b.Started(); t += 0.05; b.Aborted(); // 5 s
        b.Started(); t += 0.05; b.Aborted(); // 10 s, aborts=2
        b.Started();
        t += 5; // up for 5 real seconds: a genuine recovery
        int wait = b.Aborted();
        Check(wait == 5000, "a sustained Started should reset the backoff to 5 s, got " + wait);
        Check(b.Aborts == 1, "aborts count should reset too, got " + b.Aborts);
    }

    static DateTime DateTimeFrom(double seconds)
    {
        return new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(seconds);
    }
}
