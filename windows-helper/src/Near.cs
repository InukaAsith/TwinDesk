// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The near beacon (shared/near.js, docs/phone-state.md): 16 bytes that change every few minutes, as
// manufacturer data, for the phone to measure. A publisher of its own: nobody can connect to it, and
// what Ble.cs advertises and its links are left alone.
//   bleNear {on, token (32 hex digits)} -> {state: on | btoff | cant}; event ble.near {state} when that changes
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;

namespace MacShare
{
    class NearBeacon
    {
        const ushort Company = 0xFFFF; // the number for no company: the phone looks for the whole token
        const int StartMs = 4000;
        readonly object gate = new object();
        BluetoothLEAdvertisementPublisher now;

        static byte[] Hex(string s)
        {
            if (s == null || s.Length != 32) throw new Exception("bad token");
            byte[] b = new byte[16];
            for (int i = 0; i < 16; i++) b[i] = Convert.ToByte(s.Substring(i * 2, 2), 16);
            return b;
        }

        static string Why(BluetoothError e) { return e == BluetoothError.RadioNotAvailable ? "btoff" : "cant"; }

        public async Task<Dictionary<string, object>> Set(bool on, string token)
        {
            BluetoothLEAdvertisementPublisher was, p = null;
            TaskCompletionSource<string> started = new TaskCompletionSource<string>();
            if (on)
            {
                BluetoothLEAdvertisement ad = new BluetoothLEAdvertisement();
                ad.ManufacturerData.Add(new BluetoothLEManufacturerData(Company, Hex(token).AsBuffer()));
                p = new BluetoothLEAdvertisementPublisher(ad);
            }
            lock (gate) { was = now; now = p; }
            if (was != null) try { was.Stop(); } catch (Exception) { }
            string state = "off";
            if (p != null)
            {
                p.StatusChanged += (s, e) =>
                {
                    string st = e.Status == BluetoothLEAdvertisementPublisherStatus.Started ? "on"
                        : e.Status == BluetoothLEAdvertisementPublisherStatus.Aborted ? Why(e.Error) : null;
                    if (st == null || started.TrySetResult(st)) return;
                    lock (gate) { if (!object.ReferenceEquals(now, p)) return; } // one that was replaced
                    Net.Event("ble.near", null, "state", st); // Bluetooth switched off, or the PC slept
                };
                try { p.Start(); }
                catch (Exception e) { Net.Log("near: " + e.Message); started.TrySetResult("cant"); }
                await Task.WhenAny(started.Task, Task.Delay(StartMs));
                started.TrySetResult("cant"); // still waiting for the radio; a later start says so
                state = started.Task.Result;
            }
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["state"] = state;
            return r;
        }
    }
}
