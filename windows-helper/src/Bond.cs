// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Makes the Bluetooth LE pairing an iPhone's notifications need (Ancs.cs), with no other app. Two ways:
//   Start(key)   the TwinDesk app on the iPhone advertises (BleServe.swift) with the key from this PC's QR
//                code or session in its INFO: this PC finds that one, connects and asks Windows to pair.
//                iOS then shows its own Pair question. Needs no advertising here, which many adapters can't do.
//   Watch()      nothing on the iPhone: this PC advertises as an accessory (a watch does the same), and the
//                iPhone pairs from Settings › Bluetooth. Only with extended advertising: both advertisements
//                have to be up at once.
// Only while the pairing popup asks for it, two minutes at most. Nothing already paired is ever removed.
//   events: ancs.bond {state: looking|pairing|done|failed, pin, addr, name, why}
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Enumeration;

namespace MacShare
{
    static class Bond
    {
        // Readable only over an encrypted link: the iPhone reading it makes it pair (Watch).
        static readonly Guid Proof = new Guid("b7f30007-2c4e-4d1a-9a57-3e8c2f6d0a91");
        const int Seconds = 120;
        static Run run;

        public static void Start(string key) { Begin(key, false); }
        public static void Watch() { Begin("", true); }

        static void Begin(string key, bool watch)
        {
            Stop();
            Run r = new Run(key);
            run = r;
            Task.Run(() => watch ? r.Watch() : r.Phone());
        }

        public static void Stop()
        {
            Run r = run;
            run = null;
            if (r != null) r.End();
        }

        class Run
        {
            readonly string key;
            readonly CancellationTokenSource over = new CancellationTokenSource();
            readonly Dictionary<ulong, DateTime> tried = new Dictionary<ulong, DateTime>();
            int busy; // one iPhone at a time

            public Run(string key) { this.key = key; }

            public void End() { over.Cancel(); }

            void Say(string state, string addr = "", string name = "", string why = "", string pin = "")
            {
                if (over.IsCancellationRequested) return;
                Dictionary<string, object> e = new Dictionary<string, object>();
                e["event"] = "ancs.bond";
                e["state"] = state;
                e["addr"] = addr;
                e["name"] = name;
                e["why"] = why;
                e["pin"] = pin;
                Program.Emit(e);
            }

            void Finish(string state, string addr, string name, string why)
            {
                Say(state, addr, name, why);
                over.Cancel();
            }

            async Task Wait()
            {
                try { await Task.Delay(Seconds * 1000, over.Token); } catch (OperationCanceledException) { return; }
                while (Volatile.Read(ref busy) != 0 && !over.IsCancellationRequested) await Task.Delay(500); // Windows is asking: let it end
                Finish("failed", "", "", "timeout");
            }

            // ---- the TwinDesk app on the iPhone ----

            public async Task Phone()
            {
                BluetoothLEAdvertisementWatcher w = new BluetoothLEAdvertisementWatcher();
                w.ScanningMode = BluetoothLEScanningMode.Active;
                w.AdvertisementFilter.Advertisement.ServiceUuids.Add(BleIds.PhoneService);
                w.Received += (s, a) =>
                {
                    if (over.IsCancellationRequested) return;
                    lock (tried)
                    {
                        DateTime last;
                        if (tried.TryGetValue(a.BluetoothAddress, out last) && (DateTime.UtcNow - last).TotalSeconds < 4) return;
                        if (Interlocked.CompareExchange(ref busy, 1, 0) != 0) return;
                        tried[a.BluetoothAddress] = DateTime.UtcNow;
                    }
                    Task.Run(async () =>
                    {
                        try { await Try(a.BluetoothAddress); }
                        catch (Exception e) { Net.Log("bond: " + e.Message); }
                        finally { Interlocked.Exchange(ref busy, 0); }
                    });
                };
                try
                {
                    w.Start();
                    Say("looking");
                    await Wait();
                }
                catch (Exception e) { Net.Log("bond: scan: " + e.Message); Finish("failed", "", "", "radio"); }
                finally { try { w.Stop(); } catch (Exception) { } }
            }

            async Task Try(ulong addr)
            {
                using (BluetoothLEDevice d = await BluetoothLEDevice.FromBluetoothAddressAsync(addr))
                {
                    if (d == null) return;
                    GattDeviceServicesResult sr = await d.GetGattServicesForUuidAsync(BleIds.PhoneService, BluetoothCacheMode.Uncached);
                    if (sr.Status != GattCommunicationStatus.Success || sr.Services.Count == 0) return;
                    using (GattDeviceService svc = sr.Services[0])
                    {
                        GattCharacteristicsResult ir = await svc.GetCharacteristicsForUuidAsync(BleIds.Info, BluetoothCacheMode.Uncached);
                        if (ir.Status != GattCommunicationStatus.Success || ir.Characteristics.Count == 0) return;
                        GattReadResult info = await ir.Characteristics[0].ReadValueAsync(BluetoothCacheMode.Uncached);
                        if (info.Status != GattCommunicationStatus.Success) return;
                        Dictionary<string, object> o = null;
                        try { o = Json.Parse(BleIds.Text(info.Value.ToArray())); } catch (Exception) { }
                        if (o == null || key.Length == 0 || Json.Str(o, "bond", "") != key) return; // somebody else's
                        string name = Json.Str(o, "name", "");
                        if (name.Length == 0) name = "iPhone";
                        if (over.IsCancellationRequested) return;
                        Say("pairing", "", name);

                        HashSet<ulong> before = await Paired();
                        DeviceInformation di = d.DeviceInformation;
                        ulong own = d.BluetoothAddress;
                        if (di.Pairing.IsPaired)
                        {
                            // From before: does the iPhone still know it? (forgotten there, it refuses us)
                            if (!await Reads(d)) { Finish("failed", "", name, "stale"); return; }
                        }
                        else
                        {
                            string why = await Pair(di, name);
                            if (over.IsCancellationRequested) return;
                            if (why.Length > 0) { Finish("failed", "", name, why); return; }
                            // Windows says Paired: it is. The address it keeps it under may be another one.
                            for (int i = 0; i < 6; i++)
                            {
                                bool found = false;
                                foreach (ulong a in await Paired()) if (!before.Contains(a)) { own = a; found = true; break; }
                                if (found) break;
                                await Task.Delay(500);
                            }
                        }
                        Finish("done", own.ToString("x12"), name, "");
                    }
                }
                await Tell(addr);
            }

            static async Task<bool> Within<T>(Task<T> t, int ms) { return await Task.WhenAny(t, Task.Delay(ms)) == t && !t.IsFaulted && !t.IsCanceled; }

            // The app on the iPhone hears that it's done (CTRL {op: bonded, k}: its sheet says so). A link of
            // its own: the services held from before the pairing are closed by it.
            async Task Tell(ulong addr)
            {
                try
                {
                    Task<bool> t = TellNow(addr);
                    if (!await Within(t, 15000) || !t.Result) Net.Log("bond: the iPhone couldn't be told");
                }
                catch (Exception e) { Net.Log("bond: tell: " + e.Message); }
            }

            async Task<bool> TellNow(ulong addr)
            {
                for (int i = 0; i < 4; i++)
                {
                    try
                    {
                        using (BluetoothLEDevice d = await BluetoothLEDevice.FromBluetoothAddressAsync(addr))
                        {
                            GattDeviceServicesResult sr = await d.GetGattServicesForUuidAsync(BleIds.PhoneService, BluetoothCacheMode.Uncached);
                            if (sr.Status == GattCommunicationStatus.Success && sr.Services.Count > 0)
                                using (GattDeviceService svc = sr.Services[0])
                                {
                                    await svc.OpenAsync(GattSharingMode.SharedReadAndWrite);
                                    GattCharacteristicsResult cr = await svc.GetCharacteristicsForUuidAsync(BleIds.Ctrl, BluetoothCacheMode.Uncached);
                                    if (cr.Status == GattCommunicationStatus.Success && cr.Characteristics.Count > 0
                                        && await cr.Characteristics[0].WriteValueAsync(System.Text.Encoding.UTF8.GetBytes("{\"op\":\"bonded\",\"k\":\"" + key + "\"}").AsBuffer()) == GattCommunicationStatus.Success) return true;
                                }
                        }
                    }
                    catch (Exception) { }
                    await Task.Delay(1500);
                }
                return false;
            }

            // Its notifications can be subscribed to: only over a link the iPhone knows. Not offered at all
            // (Share System Notifications off) isn't a bad pairing.
            static async Task<bool> Reads(BluetoothLEDevice d)
            {
                Task<bool> t = ReadsNow(d);
                return await Within(t, 12000) && t.Result;
            }

            static async Task<bool> ReadsNow(BluetoothLEDevice d)
            {
                GattDeviceServicesResult sr = await d.GetGattServicesForUuidAsync(AncsIds.Service, BluetoothCacheMode.Uncached);
                if (sr.Status != GattCommunicationStatus.Success) return false;
                if (sr.Services.Count == 0) return true;
                using (GattDeviceService svc = sr.Services[0])
                {
                    await svc.OpenAsync(GattSharingMode.SharedReadAndWrite);
                    GattCharacteristicsResult cr = await svc.GetCharacteristicsForUuidAsync(AncsIds.NotificationSource, BluetoothCacheMode.Uncached);
                    if (cr.Status != GattCommunicationStatus.Success || cr.Characteristics.Count == 0) return false;
                    GattCommunicationStatus st = await cr.Characteristics[0].WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.Notify);
                    Net.Log("bond: the pairing from before: " + st);
                    return st == GattCommunicationStatus.Success;
                }
            }

            // Windows' pairing, answered here: iOS shows the question, with the number we show too (pin).
            async Task<string> Pair(DeviceInformation di, string name)
            {
                if (!di.Pairing.CanPair) return "cannot";
                DeviceInformationCustomPairing c = di.Pairing.Custom;
                Windows.Foundation.TypedEventHandler<DeviceInformationCustomPairing, DevicePairingRequestedEventArgs> ask = (s, a) =>
                {
                    if (over.IsCancellationRequested) return; // the popup is closed: not accepted
                    if (a.PairingKind == DevicePairingKinds.ConfirmPinMatch) Say("pairing", "", name, "", a.Pin ?? "");
                    a.Accept();
                };
                c.PairingRequested += ask;
                try
                {
                    DevicePairingResult r = await c.PairAsync(DevicePairingKinds.ConfirmOnly | DevicePairingKinds.ConfirmPinMatch, DevicePairingProtectionLevel.Encryption);
                    Net.Log("bond: " + r.Status + ", " + r.ProtectionLevelUsed);
                    switch (r.Status)
                    {
                        case DevicePairingResultStatus.Paired:
                        case DevicePairingResultStatus.AlreadyPaired: return "";
                        case DevicePairingResultStatus.PairingCanceled:
                        case DevicePairingResultStatus.ConnectionRejected:
                        case DevicePairingResultStatus.RejectedByHandler:
                        case DevicePairingResultStatus.AuthenticationFailure: return "declined";
                        case DevicePairingResultStatus.AuthenticationTimeout: return "timeout";
                        default: return r.Status.ToString();
                    }
                }
                finally { c.PairingRequested -= ask; }
            }

            static async Task<HashSet<ulong>> Paired()
            {
                HashSet<ulong> all = new HashSet<ulong>();
                try
                {
                    foreach (DeviceInformation di in await DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true)))
                        using (BluetoothLEDevice d = await BluetoothLEDevice.FromIdAsync(di.Id))
                            if (d != null) all.Add(d.BluetoothAddress);
                }
                catch (Exception e) { Net.Log("bond: paired: " + e.Message); }
                return all;
            }

            // ---- nothing on the iPhone: this PC as an accessory ----

            public async Task Watch()
            {
                GattServiceProvider p = null;
                BluetoothLEAdvertisementPublisher ask = null;
                try
                {
                    BluetoothAdapter a = await BluetoothAdapter.GetDefaultAsync();
                    if (a == null || !a.IsPeripheralRoleSupported || !a.IsExtendedAdvertisingSupported) { Finish("failed", "", "", "adapter"); return; }
                    HashSet<ulong> before = await Paired();
                    GattServiceProviderResult r = await GattServiceProvider.CreateAsync(new Guid("d9f8e7a0-1b2c-4d3e-8f5a-6c7b8d9e0f10"));
                    if (r.Error != BluetoothError.Success) { Finish("failed", "", "", "radio"); return; }
                    p = r.ServiceProvider;
                    GattLocalCharacteristicParameters cp = new GattLocalCharacteristicParameters();
                    cp.CharacteristicProperties = GattCharacteristicProperties.Read;
                    cp.ReadProtectionLevel = GattProtectionLevel.EncryptionRequired;
                    cp.StaticValue = new byte[] { 1 }.AsBuffer();
                    await p.Service.CreateCharacteristicAsync(Proof, cp);
                    GattServiceProviderAdvertisingParameters ap = new GattServiceProviderAdvertisingParameters();
                    ap.IsConnectable = true;
                    ap.IsDiscoverable = true;
                    p.StartAdvertising(ap);
                    // "Looking for a phone with ANCS": what makes iOS list an accessory (0x15, the UUID's bytes reversed).
                    BluetoothLEAdvertisement ad = new BluetoothLEAdvertisement();
                    ad.DataSections.Add(new BluetoothLEAdvertisementDataSection(0x15, new byte[] { 0xd0, 0x00, 0x2d, 0x12, 0x1e, 0x4b, 0x0f, 0xa4, 0x99, 0x4e, 0xce, 0xb5, 0x31, 0xf4, 0x05, 0x79 }.AsBuffer()));
                    ask = new BluetoothLEAdvertisementPublisher(ad);
                    ask.Start();
                    Say("looking");
                    DateTime until = DateTime.UtcNow.AddSeconds(Seconds);
                    while (!over.IsCancellationRequested && DateTime.UtcNow < until)
                    {
                        await Task.Delay(3000);
                        foreach (ulong n in await Paired())
                        {
                            if (before.Contains(n)) continue;
                            using (BluetoothLEDevice d = await BluetoothLEDevice.FromBluetoothAddressAsync(n))
                                Finish("done", n.ToString("x12"), await Ancs.NameOf(n, d == null ? "" : d.Name), "");
                            return;
                        }
                    }
                    Finish("failed", "", "", "timeout");
                }
                catch (Exception e) { Net.Log("bond: watch: " + e.Message); Finish("failed", "", "", "radio"); }
                finally
                {
                    try { if (p != null) p.StopAdvertising(); } catch (Exception) { }
                    try { if (ask != null) ask.Stop(); } catch (Exception) { }
                }
            }
        }
    }
}
