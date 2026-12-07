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
        AStartedAfterTheAbortCancelsTheRetry();
        AnAbortThatStaysAbortedIsRetried();
        OnlyTheLastAbortsRetryRuns();
        Console.WriteLine("BLE advertise backoff: flapping escalates and gives up, a sustained Started resets it, a Started after an Aborted cancels its retry. All passed.");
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

    // The Intel adapter's loop (8.6 s, for days): a new service is aborted while the old one lets
    // go, then starts 60 ms later. Its retry, 5 s on, must not run: it would take the working
    // service down, and the next new one would be aborted the same way.
    static void AStartedAfterTheAbortCancelsTheRetry()
    {
        double t = 0;
        BleAdvertiseBackoff b = new BleAdvertiseBackoff(() => DateTimeFrom(t));
        b.Started(); t += 8.5;
        int retry;
        int wait = b.Aborted(out retry);
        Check(wait == 5000, "a retry is asked for, got " + wait);
        Check(b.Still(retry), "nothing since the abort: the retry is still wanted");
        t += 0.06; b.Started(); // up after all
        t += 5;
        Check(!b.Still(retry), "a Started after the abort cancels its retry");
    }

    // Aborted and nothing after: 5 s on, the new service is wanted.
    static void AnAbortThatStaysAbortedIsRetried()
    {
        double t = 0;
        BleAdvertiseBackoff b = new BleAdvertiseBackoff(() => DateTimeFrom(t));
        b.Started(); t += 10;
        int retry;
        b.Aborted(out retry);
        t += 5;
        Check(b.Still(retry), "still aborted at the retry's time: it runs");
    }

    // Two aborts in a row (the second before the first's retry ran): only the newest one's retry
    // runs, so the two never start two new services.
    static void OnlyTheLastAbortsRetryRuns()
    {
        BleAdvertiseBackoff b = new BleAdvertiseBackoff(() => DateTimeFrom(0));
        int first, second;
        b.Aborted(out first);
        b.Aborted(out second);
        Check(!b.Still(first), "the first abort's retry is stale");
        Check(b.Still(second), "the second abort's retry runs");
    }

    static DateTime DateTimeFrom(double seconds)
    {
        return new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(seconds);
    }
}
