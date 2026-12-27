// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apple services an iPhone exposes to a bonded computer, read over Bluetooth with no app on the
// phone: ANCS (notifications and incoming calls), AMS (now-playing) and the Battery Service. This PC
// is the GATT client (central) here — the opposite role to the TwinDesk BLE pipe — so it's a separate,
// opt-in link that only runs while General › iPhone notifications is on (it can disturb the main one,
// hence off by default). The bytes are not understood here: each notify is forwarded to main as
// ancs.data {uuid, data} and the protocol lives in shared/ancs.js + shared/ancsfeed.js, which also
// decides what to write back (ancsWrite {uuid, data}). The iPhone must be paired to Windows first.
//   Start {addr, notif, call, media, battery}, Stop, ancsWrite {uuid, data}
//   events: ancs.ready, ancs.closed {why}, ancs.data {uuid, data}
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;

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

        static void Emit(string name, Dictionary<string, object> fields)
        {
            Dictionary<string, object> e = fields ?? new Dictionary<string, object>();
            e["event"] = name;
            Program.Emit(e);
        }

        class Link
        {
            readonly ulong addr;
            readonly bool wantAncs, wantAms, wantBattery;
            BluetoothLEDevice device;
            GattSession session;
            volatile bool alive = true;
            // Writable characteristics, keyed by their lower-case uuid string, for ancsWrite.
            readonly Dictionary<string, GattCharacteristic> writable = new Dictionary<string, GattCharacteristic>();

            public Link(string dev, bool ancs, bool ams, bool battery)
            {
                addr = Convert.ToUInt64(dev, 16);
                wantAncs = ancs;
                wantAms = ams;
                wantBattery = battery;
            }

            public async void Open()
            {
                try { await Connect(); }
                catch (Exception e)
                {
                    if (!alive) return;
                    Net.Log("ancs: " + e.Message);
                    Close(e.Message);
                }
            }

            async Task Connect()
            {
                device = await BluetoothLEDevice.FromBluetoothAddressAsync(addr);
                if (device == null) throw new Exception("iPhone not found");
                if (!device.DeviceInformation.Pairing.IsPaired) throw new Exception("pair this iPhone with Windows first");
                session = await GattSession.FromDeviceIdAsync(device.BluetoothDeviceId);
                session.MaintainConnection = true;
                device.ConnectionStatusChanged += (s, e) =>
                {
                    if (s.ConnectionStatus == BluetoothConnectionStatus.Disconnected && alive) Close("disconnected");
                };
                int subscribed = 0;
                if (wantAncs) subscribed += await UseService(AncsIds.Service, new[] { AncsIds.NotificationSource, AncsIds.DataSource }, new[] { AncsIds.ControlPoint });
                if (wantAms) subscribed += await UseService(AncsIds.Ams, new[] { AncsIds.AmsEntityUpdate, AncsIds.AmsRemoteCommand }, new[] { AncsIds.AmsEntityUpdate, AncsIds.AmsRemoteCommand });
                if (wantBattery) subscribed += await UseService(AncsIds.Battery, new[] { AncsIds.BatteryLevel }, new Guid[0]);
                if (!alive) return;
                if (subscribed == 0) throw new Exception("no Apple services found (is the iPhone paired and unlocked?)");
                Ancs.Emit("ancs.ready", null);
            }

            // Subscribe to `notify` characteristics (forwarded to main) and remember `write` ones.
            // Returns how many notify subscriptions succeeded.
            async Task<int> UseService(Guid service, Guid[] notify, Guid[] write)
            {
                GattDeviceServicesResult sr = await device.GetGattServicesForUuidAsync(service, BluetoothCacheMode.Uncached);
                if (sr.Status != GattCommunicationStatus.Success || sr.Services.Count == 0) { Net.Log("ancs: service " + service + " missing (" + sr.Status + ")"); return 0; }
                GattDeviceService svc = sr.Services[0];
                int ok = 0;
                HashSet<Guid> wanted = new HashSet<Guid>(write);
                foreach (Guid id in notify) wanted.Add(id);
                foreach (Guid id in wanted)
                {
                    GattCharacteristicsResult cr = await svc.GetCharacteristicsForUuidAsync(id, BluetoothCacheMode.Uncached);
                    if (cr.Status != GattCommunicationStatus.Success || cr.Characteristics.Count == 0) { Net.Log("ancs: characteristic " + id + " missing"); continue; }
                    GattCharacteristic c = cr.Characteristics[0];
                    if (Array.IndexOf(write, id) >= 0 && (c.CharacteristicProperties & (GattCharacteristicProperties.Write | GattCharacteristicProperties.WriteWithoutResponse)) != 0)
                        writable[id.ToString().ToLowerInvariant()] = c;
                    if (Array.IndexOf(notify, id) >= 0)
                    {
                        c.ValueChanged += OnValue;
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
                session = null;
                device = null;
                Dictionary<string, object> e = new Dictionary<string, object>();
                e["why"] = why ?? "";
                Ancs.Emit("ancs.closed", e);
            }
        }
    }
}
