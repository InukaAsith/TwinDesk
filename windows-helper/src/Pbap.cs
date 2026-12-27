// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's contacts and call history over classic Bluetooth, as a car reads them: Phone Book Access
// (PBAP 1.2, the phone is its server), OBEX over RFCOMM. Read once when asked, never written. The person allows
// it on the iPhone: when it's asked there, or Settings › Bluetooth › (i) › Sync Contacts.
//   pbapPull {name, what: "pb" | "cch"} -> events pbap.data {what, n, text (vCard 3.0, in parts)}, then
//   pbap.done {what, parts} or pbap.failed {what, why: away|refused|none|<message>}
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Rfcomm;
using Windows.Devices.Enumeration;
using Windows.Networking.Sockets;
using Windows.Storage.Streams;

namespace MacShare
{
    static class Pbap
    {
        static readonly Guid Pse = new Guid("0000112f-0000-1000-8000-00805f9b34fb");
        static readonly byte[] Target = { 0x79, 0x61, 0x35, 0xf0, 0xf0, 0xc5, 0x11, 0xd8, 0x09, 0x66, 0x08, 0x00, 0x20, 0x0c, 0x9a, 0x66 };
        const int MAX = 24 * 1024 * 1024;
        const int PART = 48 * 1024; // characters an event
        static readonly System.Threading.SemaphoreSlim one = new System.Threading.SemaphoreSlim(1);

        public static async void Pull(string name, string what)
        {
            await one.WaitAsync();
            try
            {
                Task<string> t = Read(name, what == "cch" ? "telecom/cch.vcf" : "telecom/pb.vcf");
                if (await Task.WhenAny(t, Task.Delay(90000)) != t) throw new Exception("timeout");
                string all = t.Result;
                int n = 0;
                for (int i = 0; i < all.Length; i += PART)
                {
                    Dictionary<string, object> d = new Dictionary<string, object>();
                    d["what"] = what;
                    d["n"] = n++;
                    d["text"] = all.Substring(i, Math.Min(PART, all.Length - i));
                    Ancs.Emit("pbap.data", d);
                }
                Dictionary<string, object> done = new Dictionary<string, object>();
                done["what"] = what;
                done["parts"] = n;
                Ancs.Emit("pbap.done", done);
            }
            catch (Exception e)
            {
                while (e is AggregateException && e.InnerException != null) e = e.InnerException;
                Net.Log("pbap: " + what + ": " + e.Message);
                Dictionary<string, object> f = new Dictionary<string, object>();
                f["what"] = what;
                f["why"] = e.Message;
                Ancs.Emit("pbap.failed", f);
            }
            finally { one.Release(); }
        }

        // only: with more than one iPhone and none of that name, none (a message never goes out from another's).
        internal static async Task<RfcommDeviceService> Find(string name, Guid what, bool only)
        {
            BluetoothDevice any = null;
            int others = 0;
            bool named = false;
            foreach (DeviceInformation di in await DeviceInformation.FindAllAsync(BluetoothDevice.GetDeviceSelectorFromPairingState(true)))
            {
                bool same = string.Equals((di.Name ?? "").Trim(), (name ?? "").Trim(), StringComparison.OrdinalIgnoreCase);
                if (!same && !(di.Name ?? "").ToLowerInvariant().Contains("iphone")) continue;
                BluetoothDevice d = await BluetoothDevice.FromIdAsync(di.Id);
                if (d == null) continue;
                if (same) named = true; else others++;
                if (any == null || same) any = d;
            }
            if (any == null || (only && !named && others > 1)) throw new Exception("away");
            RfcommDeviceServicesResult r = await any.GetRfcommServicesForIdAsync(RfcommServiceId.FromUuid(what), BluetoothCacheMode.Uncached);
            if (r.Error != BluetoothError.Success) throw new Exception("away");
            if (r.Services.Count == 0) throw new Exception("none");
            return r.Services[0];
        }

        static async Task<string> Read(string name, string file)
        {
            using (RfcommDeviceService svc = await Find(name, Pse, false))
            using (StreamSocket s = new StreamSocket())
            {
                try { await s.ConnectAsync(svc.ConnectionHostName, svc.ConnectionServiceName, SocketProtectionLevel.BluetoothEncryptionAllowNullAuthentication); }
                catch (Exception e) { Net.Log("pbap: connect: " + e.Message); throw new Exception("refused"); }
                DataReader rd = new DataReader(s.InputStream);
                DataWriter wr = new DataWriter(s.OutputStream);

                MemoryStream hello = new MemoryStream();
                hello.Write(new byte[] { 0x10, 0x00, 0x40, 0x00 }, 0, 4); // OBEX 1.0, no flags, packets up to 16 KB
                Header(hello, 0x46, Target);
                byte[] a = await Ask(rd, wr, 0x80, hello.ToArray());
                if (a[0] != 0xA0) { Net.Log("pbap: connect answered " + a[0].ToString("x2")); throw new Exception("refused"); }
                byte[] conn = null;
                Walk(a, 7, (id, at, len) => { if (id == 0xCB) { conn = new byte[4]; Array.Copy(a, at, conn, 0, 4); } });

                MemoryStream get = new MemoryStream();
                if (conn != null) { get.WriteByte(0xCB); get.Write(conn, 0, 4); }
                Header(get, 0x01, Encoding.BigEndianUnicode.GetBytes(file + "\0"));
                Header(get, 0x42, Encoding.ASCII.GetBytes("x-bt/phonebook\0"));
                // Version, full name, name, numbers, a call's time; vCard 3.0; all of them, from the first
                Header(get, 0x4C, new byte[] { 0x06, 8, 0, 0, 0, 0, 0x10, 0, 0, 0x87, 0x07, 1, 1, 0x04, 2, 0xFF, 0xFF, 0x05, 2, 0, 0 });
                MemoryStream body = new MemoryStream();
                byte[] ask = get.ToArray();
                while (true)
                {
                    byte[] p = await Ask(rd, wr, 0x83, ask);
                    if (p[0] != 0x90 && p[0] != 0xA0) { Net.Log("pbap: " + file + " answered " + p[0].ToString("x2")); throw new Exception(p[0] == 0xC4 ? "none" : "refused"); }
                    Walk(p, 3, (id, at, len) => { if (id == 0x48 || id == 0x49) body.Write(p, at, len); });
                    if (body.Length > MAX) throw new Exception("too much");
                    if (p[0] == 0xA0) break;
                    ask = new byte[0];
                }
                try { await Ask(rd, wr, 0x81, new byte[0]); } catch (Exception) { }
                return Encoding.UTF8.GetString(body.ToArray());
            }
        }

        internal static void Header(Stream s, byte id, byte[] v)
        {
            int n = v.Length + 3;
            s.WriteByte(id);
            s.WriteByte((byte)(n >> 8));
            s.WriteByte((byte)n);
            s.Write(v, 0, v.Length);
        }

        // Each header of a packet: its id, where its value starts, how long it is.
        internal static void Walk(byte[] p, int at, Action<byte, int, int> f)
        {
            while (at < p.Length)
            {
                byte id = p[at];
                int kind = id >> 6;
                if (kind == 2) { f(id, at + 1, 1); at += 2; continue; }
                if (kind == 3) { if (at + 5 > p.Length) return; f(id, at + 1, 4); at += 5; continue; }
                if (at + 3 > p.Length) return;
                int n = (p[at + 1] << 8) | p[at + 2];
                if (n < 3 || at + n > p.Length) return;
                f(id, at + 3, n - 3);
                at += n;
            }
        }

        internal static async Task<byte[]> Ask(DataReader rd, DataWriter wr, byte op, byte[] rest)
        {
            int n = rest.Length + 3;
            wr.WriteByte(op);
            wr.WriteByte((byte)(n >> 8));
            wr.WriteByte((byte)n);
            wr.WriteBytes(rest);
            await wr.StoreAsync();
            byte[] head = new byte[3];
            if (await rd.LoadAsync(3) < 3) throw new Exception("closed");
            rd.ReadBytes(head);
            int len = (head[1] << 8) | head[2];
            byte[] p = new byte[Math.Max(3, len)];
            Array.Copy(head, p, 3);
            if (len > 3)
            {
                if (await rd.LoadAsync((uint)(len - 3)) < len - 3) throw new Exception("closed");
                byte[] more = new byte[len - 3];
                rd.ReadBytes(more);
                Array.Copy(more, 0, p, 3, more.Length);
            }
            return p;
        }
    }
}
