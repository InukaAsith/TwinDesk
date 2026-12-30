// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apple services an iPhone exposes to a bonded computer, read over Bluetooth with no app on the
// phone: ANCS (notifications and incoming calls), AMS (now-playing) and the Battery Service. This PC
// is the GATT client (central) here — the opposite role to the TwinDesk BLE pipe — so it's a separate,
// opt-in link that only runs while General › iPhone notifications is on (it can disturb the main one,
// hence off by default). The bytes are not understood here: each notify is forwarded to main as
// ancs.data {uuid, data} and the protocol lives in shared/ancs.js + shared/ancsfeed.js, which also
// decides what to write back (ancsWrite {uuid, data}). The iPhone must be paired to Windows first.
//   Start {addr, notif, call, media, battery}, Stop, ancsWrite {uuid, data}, ancsCaps, ancsFind
//   events: ancs.caps, ancs.found, ancs.ready {addr, name}, ancs.closed {why}, ancs.data {uuid, data}
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Enumeration;

namespace MacShare
{
    static class AncsIds
    {
        public static readonly Guid Service = new Guid("7905f431-b5ce-4e99-a40f-4b1e122d00d0");
        public static readonly Guid NotificationSource = new Guid("9fbf120d-6301-42d9-8c58-25e699a21dbd");
        public static readonly Guid ControlPoint = new Guid("69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9");
        public static readonly Guid DataSource = new Guid("22eac6e9-24d6-4bb5-be44-b36ace7c7bfb");
        public static readonly Guid Ams = new Guid("89d3502b-0f36-433a-8ef4-c502ad55f8dc");
        public static readonly Guid AmsRemoteCommand = new Guid("9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2");
        public static readonly Guid AmsEntityUpdate = new Guid("2f7cabce-808d-411f-9a0c-bb92ba96c102");
        public static readonly Guid Battery = new Guid("0000180f-0000-1000-8000-00805f9b34fb");
        public static readonly Guid BatteryLevel = new Guid("00002a19-0000-1000-8000-00805f9b34fb");
    }

    static class Ancs
    {
        static Link link; // the one connection at a time

        public static void Start(string addr, bool notif, bool call, bool media, bool battery)
        {
            Stop();
            Link l = new Link(addr, notif || call, media, battery);
            link = l;
            l.Open();
        }

        public static void Stop()
        {
            Link l = link;
            link = null;
            if (l != null) l.Close("stopped");
        }

        // A write the protocol asked for (control point, AMS entity update, AMS remote command).
        public static void Write(string uuid, byte[] data)
        {
            Link l = link;
            if (l != null) l.Write(uuid, data);
        }

        // The adapter's Bluetooth-LE capabilities, so the app can route the iPhone bonding flow: a PC whose
        // radio supports extended advertising can self-bond (connectable + ANCS solicitation at once); a
        // legacy one (single advertising slot) must be guided through a one-time pairing instead.
        public static async void Caps()
        {
            Dictionary<string, object> c = new Dictionary<string, object>();
            try
            {
                BluetoothAdapter a = await BluetoothAdapter.GetDefaultAsync();
                if (a == null) { c["radio"] = false; Emit("ancs.caps", c); return; }
                c["radio"] = true;
                c["le"] = a.IsLowEnergySupported;
                c["central"] = a.IsCentralRoleSupported;
                c["peripheral"] = a.IsPeripheralRoleSupported;
                c["extendedAdv"] = a.IsExtendedAdvertisingSupported;
                c["maxAdvLen"] = a.MaxAdvertisementDataLength;
                // selfBond: the PC can create the LE bond app-free (needs peripheral role + extended advertising).
                c["selfBond"] = a.IsPeripheralRoleSupported && a.IsExtendedAdvertisingSupported;
            }
            catch (Exception e) { c["error"] = e.Message; }
            Emit("ancs.caps", c);
        }

        // The iPhones and iPads this PC knows over Bluetooth, for the app's list: ancs.found {devices: [{addr,
        // name, bond (paired over Bluetooth LE, what ANCS needs), on (connected now)}]}. Only what Windows has
        // kept is read: nothing is scanned for, connected to or changed.
        public static async void Find()
        {
            Dictionary<ulong, Dictionary<string, object>> all = new Dictionary<ulong, Dictionary<string, object>>();
            try
            {
                foreach (DeviceInformation di in await DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true)))
                {
                    try
                    {
                        using (BluetoothLEDevice d = await BluetoothLEDevice.FromIdAsync(di.Id))
                        {
                            if (d == null) continue;
                            bool apple = Link.LooksApple(di.Name);
                            if (!apple) // an iPhone with a name of its own: its services as Windows remembers them
                            {
                                GattDeviceServicesResult sr = await d.GetGattServicesForUuidAsync(AncsIds.Service, BluetoothCacheMode.Cached);
                                apple = sr.Status == GattCommunicationStatus.Success && sr.Services.Count > 0;
                            }
                            if (apple) Known(all, d.BluetoothAddress, await NameOf(d.BluetoothAddress, di.Name), true, d.ConnectionStatus == BluetoothConnectionStatus.Connected);
                        }
                    }
                    catch (Exception) { }
                }
                foreach (DeviceInformation di in await DeviceInformation.FindAllAsync(BluetoothDevice.GetDeviceSelectorFromPairingState(true)))
                {
                    if (!Link.LooksApple(di.Name)) continue;
                    try
                    {
                        using (BluetoothDevice d = await BluetoothDevice.FromIdAsync(di.Id))
                            if (d != null) Known(all, d.BluetoothAddress, di.Name, false, d.ConnectionStatus == BluetoothConnectionStatus.Connected);
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception e) { Net.Log("ancs: find: " + e.Message); }
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["devices"] = new List<object>(all.Values);
            Emit("ancs.found", r);
        }

        // The iPhone's name. Windows can keep another one for its Bluetooth LE side ("4" for one named iPhone);
        // the same address's classic pairing has the one the iPhone itself shows.
        internal static async Task<string> NameOf(ulong addr, string le)
        {
            try
            {
                using (BluetoothDevice d = await BluetoothDevice.FromBluetoothAddressAsync(addr))
                    if (d != null && !string.IsNullOrEmpty(d.Name) && !d.Name.StartsWith("Bluetooth ", StringComparison.Ordinal)) return d.Name;
            }
            catch (Exception) { }
            return string.IsNullOrEmpty(le) ? "iPhone" : le;
        }

        static void Known(Dictionary<ulong, Dictionary<string, object>> all, ulong addr, string name, bool bond, bool on)
        {
            Dictionary<string, object> d;
            if (!all.TryGetValue(addr, out d))
            {
                d = new Dictionary<string, object>();
                d["addr"] = addr.ToString("x12");
                d["name"] = string.IsNullOrEmpty(name) ? "iPhone" : name;
                d["bond"] = false;
                d["on"] = false;
                all[addr] = d;
            }
            if (bond) d["bond"] = true;
            if (on) d["on"] = true;
        }

        internal static void Emit(string name, Dictionary<string, object> fields)
        {
            Dictionary<string, object> e = fields ?? new Dictionary<string, object>();
            e["event"] = name;
            Program.Emit(e);
        }

        class Link
        {
            readonly string wantAddr; // the iPhone's address as hex, or empty/zero to find a paired one
            readonly bool wantAncs, wantAms, wantBattery;
            BluetoothLEDevice device;
            GattSession session;
            volatile bool alive = true;
            readonly List<GattDeviceService> services = new List<GattDeviceService>(); // opened here: let go in Close
            // Writable characteristics, keyed by their lower-case uuid string, for ancsWrite.
            readonly Dictionary<string, GattCharacteristic> writable = new Dictionary<string, GattCharacteristic>();

            public Link(string dev, bool ancs, bool ams, bool battery)
            {
                wantAddr = dev ?? "";
                wantAncs = ancs;
                wantAms = ams;
                wantBattery = battery;
            }

            // iPhone/iPad by name, to probe those first (others may be headphones, a mouse, …).
            public static bool LooksApple(string name)
            {
                if (string.IsNullOrEmpty(name)) return false;
                string n = name.ToLowerInvariant();
                return n.Contains("iphone") || n.Contains("ipad") || n.Contains("ipod");
            }

            // Add a candidate device (de-duplicated by address), Apple-looking names first.
            static void AddCand(List<KeyValuePair<string, BluetoothLEDevice>> cands, HashSet<ulong> seen, string name, BluetoothLEDevice d)
            {
                if (d == null || !seen.Add(d.BluetoothAddress)) { if (d != null) { try { d.Dispose(); } catch (Exception) { } } return; }
                if (LooksApple(name)) cands.Insert(0, new KeyValuePair<string, BluetoothLEDevice>(name, d));
                else cands.Add(new KeyValuePair<string, BluetoothLEDevice>(name, d));
            }

            // The device to bridge: the given address when one was passed, otherwise a paired
            // Bluetooth-LE device that exposes Apple's Notification service — an iPhone/iPad that is
            // paired to Windows, with no TwinDesk app on it (the point of this feature). main passes a
            // zero address to ask for this (the iPhone's address isn't known without the app running).
            async Task<BluetoothLEDevice> Resolve()
            {
                string hex = wantAddr.Replace("-", "").Trim();
                ulong a;
                if (hex.Length > 0 && ulong.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out a) && a != 0)
                    return await BluetoothLEDevice.FromBluetoothAddressAsync(a);
                return await FindApple();
            }

            async Task<BluetoothLEDevice> FindApple()
            {
                // A normally-paired iPhone on Windows bonds over CLASSIC Bluetooth; its ANCS lives on the
                // LE transport at the same address. So gather both BLE-paired and classic-paired devices,
                // reach the classic ones over LE by their address, probe Apple-looking names first, and use
                // the one that exposes the ANCS service. (The iPhone must have "Share System Notifications"
                // turned on for this PC — Settings › Bluetooth › ⓘ — or iOS won't authorize ANCS.)
                List<KeyValuePair<string, BluetoothLEDevice>> cands = new List<KeyValuePair<string, BluetoothLEDevice>>();
                HashSet<ulong> seen = new HashSet<ulong>();
                try
                {
                    DeviceInformationCollection le = await DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true));
                    Net.Log("ancs: LE-paired selector -> " + le.Count + " device(s)");
                    foreach (DeviceInformation di in le)
                    {
                        if (!alive) break;
                        Net.Log("ancs:   LE '" + di.Name + "'");
                        try { AddCand(cands, seen, di.Name, await BluetoothLEDevice.FromIdAsync(di.Id)); } catch (Exception) { }
                    }
                }
                catch (Exception e) { Net.Log("ancs: LE enumerate: " + e.Message); }
                try
                {
                    // Also catch the iPhone whenever it is CONNECTED over LE — e.g. while another app (Phone Link)
                    // holds the bond. ANCS opens SharedReadAndWrite, so we can read it alongside that app.
                    DeviceInformationCollection con = await DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected));
                    Net.Log("ancs: LE-connected selector -> " + con.Count + " device(s)");
                    foreach (DeviceInformation di in con)
                    {
                        if (!alive) break;
                        Net.Log("ancs:   connected '" + di.Name + "'");
                        try { AddCand(cands, seen, di.Name, await BluetoothLEDevice.FromIdAsync(di.Id)); } catch (Exception) { }
                    }
                }
                catch (Exception e) { Net.Log("ancs: connected enumerate: " + e.Message); }
                try
                {
                    DeviceInformationCollection cl = await DeviceInformation.FindAllAsync(BluetoothDevice.GetDeviceSelectorFromPairingState(true));
                    Net.Log("ancs: classic-paired selector -> " + cl.Count + " device(s)");
                    foreach (DeviceInformation di in cl)
                    {
                        if (!alive) break;
                        try
                        {
                            BluetoothDevice bd = await BluetoothDevice.FromIdAsync(di.Id);
                            BluetoothLEDevice led = (bd != null) ? await BluetoothLEDevice.FromBluetoothAddressAsync(bd.BluetoothAddress) : null;
                            Net.Log("ancs:   classic '" + di.Name + "' addr=" + (bd != null ? bd.BluetoothAddress.ToString("X") : "?") + " le=" + (led != null ? "yes" : "no"));
                            if (led != null) AddCand(cands, seen, di.Name, led);
                        }
                        catch (Exception ex) { Net.Log("ancs:   classic '" + di.Name + "' err " + ex.Message); }
                    }
                }
                catch (Exception e) { Net.Log("ancs: classic enumerate: " + e.Message); }
                Net.Log("ancs: probing " + cands.Count + " paired device(s) for Apple's notification service");
                foreach (KeyValuePair<string, BluetoothLEDevice> c in cands)
                {
                    if (!alive) return null;
                    bool has = false;
                    try
                    {
                        GattDeviceServicesResult sr = await c.Value.GetGattServicesForUuidAsync(AncsIds.Service, BluetoothCacheMode.Cached);
                        if (sr.Status != GattCommunicationStatus.Success || sr.Services.Count == 0)
                            sr = await c.Value.GetGattServicesForUuidAsync(AncsIds.Service, BluetoothCacheMode.Uncached);
                        has = sr.Status == GattCommunicationStatus.Success && sr.Services.Count > 0;
                        foreach (GattDeviceService x in sr.Services) try { x.Dispose(); } catch (Exception) { } // only asked whether it has it: held, it would keep the link up
                    }
                    catch (Exception) { }
                    if (has) { Net.Log("ancs: found " + (string.IsNullOrEmpty(c.Key) ? c.Value.BluetoothAddress.ToString("X") : c.Key)); return c.Value; }
                    try { c.Value.Dispose(); } catch (Exception) { }
                }
                return null;
            }

            public async void Open()
            {
                try
                {
                    // The iPhone may take a few seconds to appear: a few tries, then ancs.closed, and main tries
                    // again less and less often (shared/ancsmanager.js), so a phone that's away costs next to nothing.
                    for (int i = 0; alive; i++)
                    {
                        BluetoothLEDevice d = await Resolve();
                        if (d != null) { device = d; await Connect(); return; }
                        if (i >= 3) throw new Exception("no iPhone sharing notifications found — on the iPhone open Settings › Bluetooth, tap ⓘ next to this PC and turn on Share System Notifications (pair over Bluetooth first if needed)");
                        await Task.Delay(4000);
                    }
                }
                catch (Exception e)
                {
                    if (!alive) return;
                    Net.Log("ancs: " + e.Message);
                    Close(e.Message);
                }
            }

            async Task Connect()
            {
                if (!device.DeviceInformation.Pairing.IsPaired) throw new Exception("pair this iPhone with Windows first");
                session = await GattSession.FromDeviceIdAsync(device.BluetoothDeviceId);
                session.MaintainConnection = true;
                device.ConnectionStatusChanged += (s, e) =>
                {
                    if (s.ConnectionStatus == BluetoothConnectionStatus.Disconnected && alive) Close("disconnected");
                };
                await Task.Delay(600); // let iOS finish bringing up the encrypted link before we subscribe
                if (!alive) return;
                int subscribed = 0;
                // Data Source before Notification Source (iOS replays existing notifications on the NS CCCD write).
                if (wantAncs) subscribed += await UseService(AncsIds.Service, new[] { AncsIds.DataSource, AncsIds.NotificationSource }, new[] { AncsIds.ControlPoint }, true);
                if (wantAms) subscribed += await UseService(AncsIds.Ams, new[] { AncsIds.AmsEntityUpdate, AncsIds.AmsRemoteCommand }, new[] { AncsIds.AmsEntityUpdate, AncsIds.AmsRemoteCommand }, true);
                if (wantBattery) subscribed += await UseService(AncsIds.Battery, new[] { AncsIds.BatteryLevel }, new Guid[0], false);
                if (!alive) return;
                if (subscribed == 0) throw new Exception("no Apple services found (is the iPhone paired and unlocked?)");
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["addr"] = device.BluetoothAddress.ToString("x12");
                r["name"] = await NameOf(device.BluetoothAddress, device.Name);
                if (!alive) return;
                Ancs.Emit("ancs.ready", r);
                Net.Log("ancs: linked, " + subscribed + " subscribed");
            }

            // Subscribe to `notify` characteristics (forwarded to main) and remember `write` ones.
            // Cached-first (Uncached hangs on an iPhone that just reconnected); `encrypt` sets the Apple
            // characteristics to EncryptionRequired, which triggers the bond/authorization iOS wants.
            // `notify` is honored in order (Data Source before Notification Source). Returns subscriptions made.
            async Task<int> UseService(Guid service, Guid[] notify, Guid[] write, bool encrypt)
            {
                GattDeviceServicesResult sr = await device.GetGattServicesForUuidAsync(service, BluetoothCacheMode.Cached);
                if (sr.Status != GattCommunicationStatus.Success || sr.Services.Count == 0)
                    sr = await device.GetGattServicesForUuidAsync(service, BluetoothCacheMode.Uncached);
                if (sr.Status != GattCommunicationStatus.Success || sr.Services.Count == 0) { Net.Log("ancs: service " + service + " missing (" + sr.Status + ")"); return 0; }
                GattDeviceService svc = sr.Services[0];
                lock (services) { if (alive) services.AddRange(sr.Services); else { foreach (GattDeviceService x in sr.Services) try { x.Dispose(); } catch (Exception) { } return 0; } }
                try { await svc.OpenAsync(GattSharingMode.SharedReadAndWrite); } catch (Exception) { } // don't lock other apps out
                int ok = 0;
                // Ordered: notify characteristics in the given order (Data Source before Notification
                // Source), then any write-only ones. A HashSet would lose that order.
                List<Guid> order = new List<Guid>();
                foreach (Guid id in notify) order.Add(id);
                foreach (Guid id in write) if (Array.IndexOf(notify, id) < 0) order.Add(id);
                foreach (Guid id in order)
                {
                    GattCharacteristicsResult cr = await svc.GetCharacteristicsForUuidAsync(id, BluetoothCacheMode.Cached);
                    if (cr.Status != GattCommunicationStatus.Success || cr.Characteristics.Count == 0)
                        cr = await svc.GetCharacteristicsForUuidAsync(id, BluetoothCacheMode.Uncached);
                    if (cr.Status != GattCommunicationStatus.Success || cr.Characteristics.Count == 0) { Net.Log("ancs: characteristic " + id + " missing (" + cr.Status + ")"); continue; }
                    GattCharacteristic c = cr.Characteristics[0];
                    if (encrypt) { try { c.ProtectionLevel = GattProtectionLevel.EncryptionRequired; } catch (Exception) { } }
                    if (Array.IndexOf(write, id) >= 0 && (c.CharacteristicProperties & (GattCharacteristicProperties.Write | GattCharacteristicProperties.WriteWithoutResponse)) != 0)
                        writable[id.ToString().ToLowerInvariant()] = c;
                    if (Array.IndexOf(notify, id) >= 0)
                    {
                        c.ValueChanged += OnValue;
                        // Off, then on: with an iPhone it knows, Windows takes the subscription for one that's there
                        // already and sends the iPhone nothing (paired again, or back in range): then nothing ever came.
                        if (encrypt) { try { await c.WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.None); } catch (Exception) { } }
                        GattCommunicationStatus st = await c.WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.Notify);
                        if (st == GattCommunicationStatus.Success) ok++;
                        else Net.Log("ancs: subscribe " + id + " -> " + st);
                    }
                }
                return ok;
            }

            void OnValue(GattCharacteristic c, GattValueChangedEventArgs args)
            {
                if (!alive) return;
                Dictionary<string, object> e = new Dictionary<string, object>();
                e["uuid"] = c.Uuid.ToString().ToLowerInvariant();
                e["data"] = Convert.ToBase64String(args.CharacteristicValue.ToArray());
                Ancs.Emit("ancs.data", e);
            }

            public async void Write(string uuid, byte[] data)
            {
                GattCharacteristic c;
                if (!writable.TryGetValue((uuid ?? "").ToLowerInvariant(), out c) || c == null) { Net.Log("ancs: no writable characteristic " + uuid); return; }
                try
                {
                    GattWriteOption opt = (c.CharacteristicProperties & GattCharacteristicProperties.Write) != 0 ? GattWriteOption.WriteWithResponse : GattWriteOption.WriteWithoutResponse;
                    GattWriteResult r = await c.WriteValueWithResultAsync(data.AsBuffer(), opt);
                    if (r.Status != GattCommunicationStatus.Success) Net.Log("ancs: write " + uuid + " -> " + r.Status);
                }
                catch (Exception ex) { Net.Log("ancs: write " + uuid + ": " + ex.Message); }
            }

            public void Close(string why)
            {
                if (!alive) return;
                alive = false;
                try { if (session != null) { session.MaintainConnection = false; session.Dispose(); } } catch (Exception) { }
                try { if (device != null) device.Dispose(); } catch (Exception) { }
                // Windows keeps the iPhone linked while any of its services is held (TwinDesk only, Disconnect: it stayed connected).
                lock (services) { foreach (GattDeviceService x in services) try { x.Dispose(); } catch (Exception) { } services.Clear(); }
                session = null;
                device = null;
                Dictionary<string, object> e = new Dictionary<string, object>();
                e["why"] = why ?? "";
                Ancs.Emit("ancs.closed", e);
            }
        }
    }
}
