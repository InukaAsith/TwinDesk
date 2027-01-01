// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Json.cs next to the Framework's JavaScriptSerializer: the same objects from a text, the same text from an object.
//   csc /out:JsonTest.exe /r:System.Web.Extensions.dll test\JsonTest.cs src\Json.cs && JsonTest [rounds]
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Web.Script.Serialization;

namespace MacShare
{
    static class JsonTest
    {
        static readonly JavaScriptSerializer S = new JavaScriptSerializer();
        static readonly Random R = new Random(20261);
        static readonly bool mono = Type.GetType("Mono.Runtime") != null;
        static int plain, other, bad;

        // An object as text with every value's type.
        static string Show(object o)
        {
            if (o == null) return "null";
            Dictionary<string, object> d = o as Dictionary<string, object>;
            StringBuilder b = new StringBuilder(o.GetType().Name);
            if (d != null) { foreach (KeyValuePair<string, object> e in d) b.Append("{" + e.Key + "=" + Show(e.Value) + "}"); return b.ToString(); }
            if (o is IList) { foreach (object x in (IList)o) b.Append("[" + Show(x) + "]"); return b.ToString(); }
            return b.Append(":" + (o is double ? ((double)o).ToString("r", CultureInfo.InvariantCulture) : Convert.ToString(o, CultureInfo.InvariantCulture))).ToString();
        }

        static void Wrong(string what, string a, string b)
        {
            if (++bad <= 10) Console.WriteLine("FAIL " + what + "\n  Framework: " + a + "\n  ours:      " + b);
        }

        static string Try(Func<string> f) { try { return f(); } catch (Exception e) { return e.GetType().Name + ": " + e.Message; } }

        static void Read(string text)
        {
            if (Json.ParsePlain(text) != null) plain++; else other++;
            string a = Try(delegate { return Show(S.Deserialize<Dictionary<string, object>>(text)); });
            string b = Try(delegate { return Show(Json.Parse(text)); });
            if (a != b) Wrong("read " + text, a, b);
        }

        static void Write(Dictionary<string, object> d)
        {
            if (Json.WritePlain(d) != null) plain++; else other++;
            string a = Try(delegate { return S.Serialize(d); }), b = Try(delegate { return Json.Write(d); });
            if (mono) b = b.Replace("\\u0026", "&").Replace("\\u0085", "\u0085").Replace("\\u2028", "\u2028").Replace("\\u2029", "\u2029"); // Mono's leaves these as they are
            if (a != b) Wrong("write", a, b);
        }

        static string Chars()
        {
            StringBuilder b = new StringBuilder();
            for (int n = R.Next(12); n > 0; n--)
                switch (R.Next(7))
                {
                    case 0: b.Append((char)R.Next(32)); break;
                    case 1: b.Append("\"\\'<>&/\u0085\u2028\u2029\u007f"[R.Next(11)]); break;
                    case 2: b.Append((char)R.Next(0x80, 0xD800)); break;
                    case 3: b.Append("\uD83D\uDE00"); break;
                    default: b.Append((char)R.Next(32, 127)); break;
                }
            return b.ToString();
        }

        static object Thing(int depth)
        {
            switch (R.Next(depth > 3 ? 11 : 17))
            {
                case 0: return null;
                case 1: return R.Next(2) == 0;
                case 2: return R.Next(int.MinValue, int.MaxValue);
                case 3: return (long)(R.NextDouble() * long.MaxValue);
                case 4: return (uint)R.Next();
                case 5: return Math.Round(R.NextDouble() * 4000 - 2000, R.Next(6));
                case 6: return BitConverter.Int64BitsToDouble((long)(R.NextDouble() * long.MaxValue));
                case 7: return (decimal)R.NextDouble();
                case 8: return (double)R.Next(5000);
                case 9: case 10: return Chars();
                case 11: return new double[] { R.NextDouble(), R.Next(99) };
                case 12: return new string[] { Chars(), null, Chars() };
                case 13: { List<object> l = new List<object>(); for (int n = R.Next(4); n > 0; n--) l.Add(Thing(depth + 1)); return l; }
                case 14: return new int[R.Next(3)];
                case 15: return R.Next(6) == 0 ? (object)(R.Next(2) == 0 ? (object)Guid.Empty : (object)DayOfWeek.Friday) : (float)R.NextDouble();
                default: return Map(depth + 1);
            }
        }

        static Dictionary<string, object> Map(int depth)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            for (int n = R.Next(6); n > 0; n--) d[R.Next(4) == 0 ? Chars() : "k" + R.Next(20)] = Thing(depth);
            return d;
        }

        static int Main(string[] args)
        {
            int rounds = args.Length > 0 ? int.Parse(args[0]) : 200000;
            foreach (string t in new string[] { "", " ", "null", "[]", "{}", " { } ", "{\"a\":1}x", "{\"a\":1,}", "{\"a\"}", "{a:1}", "{'a':'b'}", "{\"a\":'b'}", "{\"\":1}", "{\"a\":1,\"a\":2}",
                "{\"a\":01}", "{\"a\":-0}", "{\"a\":-0.0}", "{\"a\":+1}", "{\"a\":1.}", "{\"a\":.5}", "{\"a\":1e3}", "{\"a\":1E-3}", "{\"a\":1e999}", "{\"a\":2147483648}", "{\"a\":-2147483648}", "{\"a\":9223372036854775808}",
                "{\"a\":0.1000}", "{\"a\":123456789012345678901234567890123}", "{\"a\":1.2345678901234567890123456789012345}", "{\"a\":truex}", "{\"a\":True}", "{\"a\":undefined}", "{\"a\":NaN}", "{\"a\":[1,,2]}", "{\"a\":[1,]}", "{\"a\":[1 2]}",
                "{\"a\":\"\\/Date(0)\\/\"}", "{\"a\":\"/Date(0)/\"}", "{\"a\":\"\\x\"}", "{\"a\":\"\\u12\"}", "{\"a\":\"\\uD83D\"}", "{\"a\":\"\\'\"}", "{\"a\":\"x\ty\"}", "{\"a\":\"x", "{\"__type\":\"x\"}", "{\"a\":{\"__type\":\"x\",\"b\":1}}", "\uFEFF{\"a\":1}", "{\u00A0\"a\":1}",
                "{\"a\":" + new string('[', 59) + new string(']', 59) + "}", "{\"a\":" + new string('[', 120) + new string(']', 120) + "}", "{\"a\":\"" + new string('x', 2097100) + "\"}", "{\"a\":\"" + new string('x', 2097200) + "\"}" }) Read(t);
            Read(null);
            Write(null);
            Dictionary<string, object> round = new Dictionary<string, object>();
            round["me"] = round;
            Write(round);
            Dictionary<string, object> large = new Dictionary<string, object>();
            large["x"] = new string('<', 400000);
            Write(large);
            for (int i = 0; i < rounds; i++)
            {
                Dictionary<string, object> d = Map(0);
                Write(d);
                string t;
                try { t = S.Serialize(d); } catch (Exception) { continue; }
                Read(t);
                if (t.Length > 2 && R.Next(3) == 0) // a mistake in it
                {
                    int at = R.Next(t.Length);
                    string put = R.Next(3) == 0 ? "" : "{}[],:\"\\-+.eE0 tn'/\n"[R.Next(20)].ToString();
                    Read(t.Substring(0, at) + put + t.Substring(at + R.Next(2)));
                }
            }
            Console.WriteLine("Json: " + plain + " read and written here, " + other + " by the Framework, " + bad + " different");
            return bad == 0 ? 0 : 1;
        }
    }
}
