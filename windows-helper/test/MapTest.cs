// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Map.cs against a pretend iPhone (OBEX on a local TCP port, no Bluetooth). Built with all of the helper's sources
// (-define:MULTI -main:MapTest). It shows what goes over the link, not that a real iPhone agrees.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Networking;
using Windows.Networking.Sockets;
using MacShare;

static class MapTest
{
    static List<string> log;
    static MemoryStream got;
    static int most;

    static byte[] Read(Stream s, int n) { byte[] b = new byte[n]; int at = 0; while (at < n) { int k = s.Read(b, at, n - at); if (k <= 0) throw new EndOfStreamException(); at += k; } return b; }
    static void Say(Stream s, byte code, byte[] rest) { int n = rest.Length + 3; List<byte> b = new List<byte> { code, (byte)(n >> 8), (byte)n }; b.AddRange(rest); s.Write(b.ToArray(), 0, n); }

    // how: what it answers the message's end with (0: it hangs up)
    static int Phone(byte how, string xml)
    {
        log = new List<string>(); got = new MemoryStream();
        TcpListener l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        Thread t = new Thread(() =>
        {
            try
            {
                using (TcpClient c = l.AcceptTcpClient())
                {
                    Stream s = c.GetStream();
                    int sent = 0;
                    byte[] list = Encoding.UTF8.GetBytes(xml);
                    while (true)
                    {
                        byte[] h = Read(s, 3);
                        int len = (h[1] << 8) | h[2];
                        byte[] p = new byte[len];
                        h.CopyTo(p, 0); Read(s, len - 3).CopyTo(p, 3);
                        string line = h[0].ToString("x2");
                        if (h[0] != 0x80 && len > most) line += " TOO BIG";
                        Pbap.Walk(p, h[0] == 0x80 ? 7 : h[0] == 0x85 ? 5 : 3, (id, at, n) =>
                        {
                            if (id == 0x01) line += " name=" + Encoding.BigEndianUnicode.GetString(p, at, n).TrimEnd('\0');
                            else if (id == 0x42) line += " type=" + Encoding.ASCII.GetString(p, at, n).TrimEnd('\0');
                            else if (id == 0x48 || id == 0x49) { got.Write(p, at, n); if (id == 0x49) line += " end"; }
                            else line += " " + id.ToString("x2") + "=" + BitConverter.ToString(p, at, n).Replace("-", "").ToLowerInvariant();
                        });
                        lock (log) log.Add(line);
                        if (h[0] == 0x80) Say(s, 0xA0, new byte[] { 0x10, 0, (byte)(most >> 8), (byte)most, 0xCB, 0, 0, 0, 7 });
                        else if (h[0] == 0x85) Say(s, 0xA0, new byte[0]);
                        else if (h[0] == 0x83)
                        {
                            int n = Math.Min(200, list.Length - sent);
                            MemoryStream b = new MemoryStream(); byte[] part = new byte[n]; Array.Copy(list, sent, part, 0, n); sent += n;
                            bool end = sent == list.Length;
                            Pbap.Header(b, end ? (byte)0x49 : (byte)0x48, part);
                            Say(s, end ? (byte)0xA0 : (byte)0x90, b.ToArray());
                        }
                        else if (h[0] == 0x02) Say(s, 0x90, new byte[0]);
                        else if (h[0] == 0x82) { if (how == 0) return; Say(s, how, new byte[0]); }
                        else if (h[0] == 0x81) return; // it never says goodbye back
                    }
                }
            }
            catch (Exception) { }
            finally { l.Stop(); }
        });
        t.IsBackground = true; t.Start();
        return ((IPEndPoint)l.LocalEndpoint).Port;
    }

    static string Run(Map.Ask a, int port)
    {
        try
        {
            using (StreamSocket s = new StreamSocket())
            {
                s.ConnectAsync(new HostName("127.0.0.1"), port.ToString()).AsTask().Wait();
                Map.Talk(a, s, true).Wait();
                return "ok";
            }
        }
        catch (Exception e) { while (e is AggregateException) e = e.InnerException; return e.Message; }
    }

    static void Is(object a, object b, string what) { if (!Equals(a, b)) { Console.WriteLine("FAILED: " + what + ": " + a + " / " + b); Environment.Exit(1); } }

    static void Main()
    {
        most = 1000;
        Map.Ask a = new Map.Ask();
        Is(Run(a, Phone(0xA0, "<?xml version=\"1.0\"?>\n<!DOCTYPE x SYSTEM \"http://nowhere.invalid/x\">\n<MAP-msg-listing version=\"1.0\"><msg handle=\"1\" subject=\"On my &amp; way &#128077;\" datetime=\"20261227T100000\" sender_name=\"Amma\" sender_addressing=\"+94771234567\"/><msg handle=\"2\" subject=\"x\"/></MAP-msg-listing>")), "ok", "list");
        lock (log) Is(string.Join("|", log), "80 46=bb582b40420c11dbb0de0800200c9a66 4c=29040000027f|85 cb=00000007 name=telecom|85 cb=00000007 name=msg|"
            + "83 cb=00000007 name=inbox type=x-bt/MAP-msg-listing 4c=0102003c02020000|83|" + (log.Count > 7 ? "83|" : "") + "81 cb=00000007", "what the list asks");
        Is(a.Items.Count, 2, "items");
        Dictionary<string, object> m = (Dictionary<string, object>)a.Items[0];
        Is(m["who"] + "|" + m["from"] + "|" + m["text"] + "|" + m["at"], "Amma|+94771234567|On my & way 👍|20261227T100000", "an item");

        foreach (int size in new[] { 300, 5000 })
        {
            a = new Map.Ask(); a.Msg = new byte[size];
            for (int i = 0; i < size; i++) a.Msg[i] = (byte)(i * 7);
            Is(Run(a, Phone(0xA0, "")), "ok", "send");
            Is(Convert.ToBase64String(got.ToArray()), Convert.ToBase64String(a.Msg), "all of the message");
            lock (log)
            {
                Is(log[3], "02 cb=00000007 name=telecom/msg/outbox type=x-bt/message 4c=140101", "how it's sent");
                Is(log[log.Count - 2], "82 end", "its end");
                Is(string.Join("", log).Contains("TOO BIG"), false, "no more than the phone takes at once");
            }
            Is(a.Out, false, "answered");
        }
        a = new Map.Ask(); a.Msg = new byte[10];
        Is(Run(a, Phone(0xC3, "")) + a.Out, "refusedFalse", "refused");
        a = new Map.Ask(); a.Msg = new byte[10];
        Is(Run(a, Phone(0, "")) + a.Out, "awayTrue", "lost at the end: maybe sent");
        a = new Map.Ask(); a.Msg = new byte[10]; a.Over = true;
        Is(Run(a, Phone(0xA0, "")), "away", "given up on"); Is(got.Length, 0L, "nothing goes out after");
        Console.WriteLine("map: ok");
        Environment.Exit(0);
    }
}
