// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's text messages over classic Bluetooth, to answer one from the Messages page (shared/ancstext.js):
// Message Access (MAP, the phone is its server), OBEX over RFCOMM like Pbap.cs. The person allows it on the iPhone:
// Settings › Bluetooth › (i) › Show Message Notifications.
//   mapList {n, name}      -> map.list {n, items: [{who, from, text, at}]}: the inbox, newest first
//   mapSend {n, name, msg} -> map.sent {n}: the iPhone took it. msg: the bMessage, base64
//   either                 -> map.failed {n, why: away|refused|none|<message>, maybe}
// maybe: all of it went out and no answer came. What goes over the link is what BlueZ's obexd sends for Tether.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Threading.Tasks;
using System.Xml;
using Windows.Devices.Bluetooth.Rfcomm;
using Windows.Networking.Sockets;
using Windows.Storage.Streams;

namespace MacShare
{
    static class Map
    {
        static readonly Guid Mas = new Guid("00001132-0000-1000-8000-00805f9b34fb");
        static readonly byte[] Target = { 0xbb, 0x58, 0x2b, 0x40, 0x42, 0x0c, 0x11, 0xdb, 0xb0, 0xde, 0x08, 0x00, 0x20, 0x0c, 0x9a, 0x66 };
        const int MAX = 2 * 1024 * 1024;
        const int LIMIT = 60000; // all of one ask

        internal class Ask
        {
            public string Name;
            public byte[] Msg; // null: list
            public volatile bool Out; // its last packet went, no answer yet
            public volatile bool Over; // given up on: nothing more goes out
            public readonly object Gate = new object();
            public StreamSocket Socket;
            public List<object> Items = new List<object>();
        }

        public static async void Run(Dictionary<string, object> m, bool send)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["n"] = Json.Num(m, "n", 0);
            Ask a = new Ask();
            a.Name = Json.Str(m, "name", "");
            try
            {
                if (send) a.Msg = Convert.FromBase64String(Json.Str(m, "msg", ""));
                Task t = Do(a);
                if (await Task.WhenAny(t, Task.Delay(LIMIT)) != t)
                {
                    lock (a.Gate) { a.Over = true; }
                    try { if (a.Socket != null) a.Socket.Dispose(); } catch (Exception) { }
                    Task seen = t.ContinueWith(x => { Exception ignored = x.Exception; });
                    throw new Exception("away");
                }
                await t;
                if (!send) d["items"] = a.Items;
                Ancs.Emit(send ? "map.sent" : "map.list", d);
            }
            catch (Exception e)
            {
                Net.Log("map: " + (send ? "send" : "list") + ": " + e.Message);
                d["why"] = e.Message;
                d["maybe"] = a.Out;
                Ancs.Emit("map.failed", d);
            }
        }

        static async Task Do(Ask a)
        {
            using (RfcommDeviceService svc = await Pbap.Find(a.Name, Mas, true))
            using (StreamSocket s = new StreamSocket())
            {
                a.Socket = s;
                try { await s.ConnectAsync(svc.ConnectionHostName, svc.ConnectionServiceName, SocketProtectionLevel.BluetoothEncryptionAllowNullAuthentication); }
                catch (Exception e) { Net.Log("map: connect: " + e.Message); throw new Exception("refused"); }
                await Talk(a, s, await WantsFeatures(svc));
            }
        }

        internal static async Task Talk(Ask a, StreamSocket s, bool features)
        {
            DataReader rd = new DataReader(s.InputStream);
            DataWriter wr = new DataWriter(s.OutputStream);

            MemoryStream hello = new MemoryStream();
            hello.Write(new byte[] { 0x10, 0x00, 0x40, 0x00 }, 0, 4); // OBEX 1.0, no flags, packets up to 16 KB
            Pbap.Header(hello, 0x46, Target);
            if (features) Pbap.Header(hello, 0x4C, new byte[] { 0x29, 4, 0x00, 0x00, 0x02, 0x7F }); // as BlueZ says
            byte[] r = await Pbap.Ask(rd, wr, 0x80, hello.ToArray());
            if (r[0] != 0xA0 || r.Length < 7) { Net.Log("map: connect answered " + r[0].ToString("x2")); throw new Exception("refused"); }
            int most = Math.Max(255, Math.Min(0x4000, (r[5] << 8) | r[6])); // the largest packet it takes
            byte[] conn = null;
            Pbap.Walk(r, 7, (id, at, len) => { if (id == 0xCB) { conn = new byte[4]; Array.Copy(r, at, conn, 0, 4); } });

            foreach (string f in new[] { "telecom", "msg" })
            {
                MemoryStream p = new MemoryStream();
                p.Write(new byte[] { 0x02, 0x00 }, 0, 2); // into it, never making it
                Conn(p, conn);
                Pbap.Header(p, 0x01, Encoding.BigEndianUnicode.GetBytes(f + "\0"));
                byte[] q = await Pbap.Ask(rd, wr, 0x85, p.ToArray());
                if (q[0] != 0xA0) { Net.Log("map: folder " + f + " answered " + q[0].ToString("x2")); throw Said(q[0]); }
            }
            if (a.Msg == null) await List(a, rd, wr, conn); else await Send(a, rd, wr, conn, most);
            // Goodbye, never waited for long: it's done by now.
            MemoryStream bye = new MemoryStream();
            Conn(bye, conn);
            Task gone = Pbap.Ask(rd, wr, 0x81, bye.ToArray()).ContinueWith(x => { Exception ignored = x.Exception; });
            await Task.WhenAny(gone, Task.Delay(1000));
        }

        static async Task List(Ask a, DataReader rd, DataWriter wr, byte[] conn)
        {
            MemoryStream get = new MemoryStream();
            Conn(get, conn);
            Pbap.Header(get, 0x01, Encoding.BigEndianUnicode.GetBytes("inbox\0"));
            Pbap.Header(get, 0x42, Encoding.ASCII.GetBytes("x-bt/MAP-msg-listing\0"));
            Pbap.Header(get, 0x4C, new byte[] { 0x01, 2, 0, 60, 0x02, 2, 0, 0 }); // sixty, from the newest
            MemoryStream body = new MemoryStream();
            byte[] ask = get.ToArray();
            while (true)
            {
                byte[] p = await Pbap.Ask(rd, wr, 0x83, ask);
                if (p[0] != 0x90 && p[0] != 0xA0) { Net.Log("map: inbox answered " + p[0].ToString("x2")); throw Said(p[0]); }
                Pbap.Walk(p, 3, (id, at, len) => { if (id == 0x48 || id == 0x49) body.Write(p, at, len); });
                if (body.Length > MAX) throw new Exception("too much");
                if (p[0] == 0xA0) break;
                ask = new byte[0];
            }
            a.Items = Parse(body.ToArray());
        }

        internal static List<object> Parse(byte[] xml)
        {
            List<object> l = new List<object>();
            XmlReaderSettings o = new XmlReaderSettings();
            o.DtdProcessing = DtdProcessing.Ignore;
            o.XmlResolver = null;
            o.CheckCharacters = false;
            using (XmlReader x = XmlReader.Create(new StringReader(Encoding.UTF8.GetString(xml).Trim('\0', '\uFEFF', ' ', '\r', '\n')), o))
                while (x.Read())
                {
                    if (x.NodeType != XmlNodeType.Element || x.Name != "msg") continue;
                    Dictionary<string, object> d = new Dictionary<string, object>();
                    d["who"] = x.GetAttribute("sender_name") ?? "";
                    d["from"] = x.GetAttribute("sender_addressing") ?? "";
                    d["text"] = x.GetAttribute("subject") ?? "";
                    d["at"] = x.GetAttribute("datetime") ?? "";
                    l.Add(d);
                }
            return l;
        }

        static async Task Send(Ask a, DataReader rd, DataWriter wr, byte[] conn, int most)
        {
            MemoryStream h = new MemoryStream();
            Conn(h, conn);
            Pbap.Header(h, 0x01, Encoding.BigEndianUnicode.GetBytes("telecom/msg/outbox\0"));
            Pbap.Header(h, 0x42, Encoding.ASCII.GetBytes("x-bt/message\0"));
            Pbap.Header(h, 0x4C, new byte[] { 0x14, 1, 1 }); // its text is UTF-8
            int at = 0;
            while (true)
            {
                int room = most - 3 - (int)h.Length - 3;
                int n = Math.Min(room, a.Msg.Length - at);
                bool last = n <= 0; // the end goes by itself, empty, as BlueZ sends it
                byte[] part = new byte[last ? 0 : n];
                Array.Copy(a.Msg, at, part, 0, part.Length);
                Pbap.Header(h, last ? (byte)0x49 : (byte)0x48, part);
                at += part.Length;
                lock (a.Gate)
                {
                    if (a.Over) throw new Exception("away");
                    if (last) a.Out = true;
                }
                byte[] p;
                try { p = await Pbap.Ask(rd, wr, last ? (byte)0x82 : (byte)0x02, h.ToArray()); }
                catch (Exception e) { Net.Log("map: send: " + e.Message); throw new Exception("away"); }
                a.Out = false;
                if (p[0] != (last ? 0xA0 : 0x90)) { Net.Log("map: send answered " + p[0].ToString("x2")); throw Said(p[0]); }
                if (last) return;
                h = new MemoryStream();
            }
        }

        static Exception Said(byte code) { return new Exception(code == 0xC1 || code == 0xC3 || code == 0xC6 || code == 0xD3 ? "refused" : "answered " + code.ToString("x2")); }

        static void Conn(Stream s, byte[] conn)
        {
            if (conn == null) return;
            s.WriteByte(0xCB);
            s.Write(conn, 0, 4);
        }

        // MapSupportedFeatures (0x0317), a 32-bit number: whether it wants to be told ours when connecting.
        static async Task<bool> WantsFeatures(RfcommDeviceService svc)
        {
            try
            {
                IReadOnlyDictionary<uint, IBuffer> all = await svc.GetSdpRawAttributesAsync();
                IBuffer b;
                if (!all.TryGetValue(0x0317, out b)) return false;
                byte[] v = b.ToArray();
                return v.Length == 5 && v[0] == 0x0A && (v[2] & 0x08) != 0;
            }
            catch (Exception) { return false; }
        }
    }
}
