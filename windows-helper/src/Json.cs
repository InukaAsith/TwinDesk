// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JSON lines: parse a command line, read typed fields, write a line.
// The Framework's JavaScriptSerializer does this too, but brings ASP.NET (System.Web) into a program that waits
// in the tray. So plain JSON is read and written here, exactly as it does (test/JsonTest.cs holds the two next to
// each other), and whatever isn't plain (an odd text, a mistake, an unusual type) still goes to it, errors included.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;

namespace MacShare
{
    static class Json
    {
        const int MaxLength = 2097152; // the serializer's own limits: past them it's the one to say no
        const int MaxDepth = 60;

        // The Framework's serializer, loaded when something first needs it. One at a time: Bluetooth events come
        // from many threads (Net.cs).
        static class Framework
        {
            static readonly System.Web.Script.Serialization.JavaScriptSerializer S = new System.Web.Script.Serialization.JavaScriptSerializer();

            [MethodImpl(MethodImplOptions.NoInlining)]
            public static Dictionary<string, object> Parse(string line)
            {
                lock (S) return S.Deserialize<Dictionary<string, object>>(line);
            }

            [MethodImpl(MethodImplOptions.NoInlining)]
            public static string Write(Dictionary<string, object> d)
            {
                lock (S) return S.Serialize(d);
            }
        }

        public static Dictionary<string, object> Parse(string line)
        {
            return ParsePlain(line) ?? Framework.Parse(line);
        }

        public static string Write(Dictionary<string, object> d)
        {
            return WritePlain(d) ?? Framework.Write(d);
        }

        // An object, or null when the text isn't plain JSON of one.
        internal static Dictionary<string, object> ParsePlain(string s)
        {
            if (s == null || s.Length > MaxLength || s.IndexOf("/Date(", StringComparison.Ordinal) >= 0 || s.IndexOf("__type", StringComparison.Ordinal) >= 0) return null;
            int i = 0;
            Space(s, ref i);
            if (i >= s.Length || s[i] != '{') return null;
            object v;
            if (!Value(s, ref i, 0, out v)) return null;
            Space(s, ref i);
            return i == s.Length ? (Dictionary<string, object>)v : null;
        }

        static void Space(string s, ref int i)
        {
            while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) i++;
        }

        static bool Word(string s, ref int i, string word)
        {
            if (string.CompareOrdinal(s, i, word, 0, word.Length) != 0) return false;
            i += word.Length;
            return true;
        }

        static bool Value(string s, ref int i, int depth, out object v)
        {
            v = null;
            if (i >= s.Length || depth > MaxDepth) return false;
            char c = s[i];
            if (c == '"')
            {
                string text;
                if (!Text(s, ref i, out text)) return false;
                v = text;
                return true;
            }
            if (c == 't') { v = true; return Word(s, ref i, "true") && Ends(s, i); }
            if (c == 'f') { v = false; return Word(s, ref i, "false") && Ends(s, i); }
            if (c == 'n') return Word(s, ref i, "null") && Ends(s, i);
            if (c == '-' || (c >= '0' && c <= '9')) return Number(s, ref i, out v) && Ends(s, i);
            if (c == '{')
            {
                Dictionary<string, object> d = new Dictionary<string, object>();
                i++;
                Space(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; v = d; return true; }
                while (true)
                {
                    string key;
                    object item;
                    Space(s, ref i);
                    if (i >= s.Length || s[i] != '"' || !Text(s, ref i, out key) || key.Length == 0 || char.IsWhiteSpace(key[0]) || char.IsWhiteSpace(key[key.Length - 1])) return false;
                    Space(s, ref i);
                    if (i >= s.Length || s[i++] != ':') return false;
                    Space(s, ref i);
                    if (!Value(s, ref i, depth + 1, out item)) return false;
                    d[key] = item;
                    Space(s, ref i);
                    if (i >= s.Length) return false;
                    c = s[i++];
                    if (c == '}') { v = d; return true; }
                    if (c != ',') return false;
                }
            }
            if (c == '[')
            {
                ArrayList l = new ArrayList();
                i++;
                Space(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; v = l; return true; }
                while (true)
                {
                    object item;
                    Space(s, ref i);
                    if (!Value(s, ref i, depth + 1, out item)) return false;
                    l.Add(item);
                    Space(s, ref i);
                    if (i >= s.Length) return false;
                    c = s[i++];
                    if (c == ']') { v = l; return true; }
                    if (c != ',') return false;
                }
            }
            return false;
        }

        static bool Ends(string s, int i)
        {
            return i >= s.Length || s[i] == ',' || s[i] == '}' || s[i] == ']' || s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n';
        }

        static bool Digits(string s, ref int i)
        {
            int from = i;
            while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++;
            return i > from;
        }

        // The smallest of int, long, decimal and double it fits in, as the serializer picks it.
        static bool Number(string s, ref int i, out object v)
        {
            v = null;
            int from = i;
            bool point = false;
            if (s[i] == '-') i++;
            int first = i;
            if (!Digits(s, ref i) || (s[first] == '0' && i > first + 1)) return false;
            if (i < s.Length && s[i] == '.') { i++; point = true; if (!Digits(s, ref i)) return false; }
            string t = s.Substring(from, i - from); // an exponent after it isn't plain (Ends)
            int n; long l; decimal m; double d;
            if (!point)
            {
                if (int.TryParse(t, NumberStyles.Integer, CultureInfo.InvariantCulture, out n)) { v = n; return true; }
                if (long.TryParse(t, NumberStyles.Integer, CultureInfo.InvariantCulture, out l)) { v = l; return true; }
            }
            if (decimal.TryParse(t, NumberStyles.Number, CultureInfo.InvariantCulture, out m)) { v = m; return true; }
            if (!double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out d)) return false;
            v = d;
            return true;
        }

        // No half of a character of two: the serializer puts another in its place.
        static bool Whole(string s)
        {
            for (int i = 0; i < s.Length; i++)
                if (char.IsSurrogate(s[i]) && !(char.IsHighSurrogate(s[i]) && i + 1 < s.Length && char.IsLowSurrogate(s[++i]))) return false;
            return true;
        }

        static bool Text(string s, ref int i, out string text)
        {
            text = null;
            int from = ++i;
            while (i < s.Length && s[i] != '"' && s[i] != '\\') { if (s[i] < ' ') return false; i++; }
            if (i >= s.Length) return false;
            if (s[i] == '"') { text = s.Substring(from, i++ - from); return Whole(text); }
            StringBuilder b = new StringBuilder(s, from, i - from, Math.Max(16, i - from + 16));
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') { text = b.ToString(); return Whole(text); }
                if (c < ' ') return false;
                if (c != '\\') { b.Append(c); continue; }
                if (i >= s.Length) return false;
                c = s[i++];
                switch (c)
                {
                    case '"': case '\\': case '/': b.Append(c); break;
                    case 'b': b.Append('\b'); break;
                    case 'f': b.Append('\f'); break;
                    case 'n': b.Append('\n'); break;
                    case 'r': b.Append('\r'); break;
                    case 't': b.Append('\t'); break;
                    case 'u':
                        int u = 0;
                        if (i + 4 > s.Length) return false;
                        for (int k = 0; k < 4; k++)
                        {
                            char h = s[i++];
                            int x = h >= '0' && h <= '9' ? h - '0' : h >= 'a' && h <= 'f' ? h - 'a' + 10 : h >= 'A' && h <= 'F' ? h - 'A' + 10 : -1;
                            if (x < 0) return false;
                            u = u * 16 + x;
                        }
                        b.Append((char)u);
                        break;
                    default: return false;
                }
            }
            return false;
        }

        // The line, or null when something in it isn't one of the plain types.
        internal static string WritePlain(Dictionary<string, object> d)
        {
            StringBuilder b = new StringBuilder();
            return d != null && Put(b, d, 0) && b.Length <= MaxLength ? b.ToString() : null;
        }

        static bool Put(StringBuilder b, object v, int depth)
        {
            if (depth > MaxDepth) return false;
            if (v == null) { b.Append("null"); return true; }
            string s = v as string;
            if (s != null) { Put(b, s); return true; }
            if (v is bool) { b.Append((bool)v ? "true" : "false"); return true; }
            if (v is int) { b.Append(((int)v).ToString(CultureInfo.InvariantCulture)); return true; }
            if (v is double) { b.Append(((double)v).ToString("r", CultureInfo.InvariantCulture)); return true; }
            if (v is long) { b.Append(((long)v).ToString(CultureInfo.InvariantCulture)); return true; }
            if (v is uint) { b.Append(((uint)v).ToString(CultureInfo.InvariantCulture)); return true; }
            if (v is decimal) { b.Append(((decimal)v).ToString(CultureInfo.InvariantCulture)); return true; }
            Dictionary<string, object> d = v as Dictionary<string, object>;
            if (d != null)
            {
                if (d.ContainsKey("__type")) return false;
                b.Append('{');
                bool first = true;
                foreach (KeyValuePair<string, object> e in d)
                {
                    if (!first) b.Append(',');
                    first = false;
                    Put(b, e.Key);
                    b.Append(':');
                    if (!Put(b, e.Value, depth + 1)) return false;
                }
                b.Append('}');
                return true;
            }
            IList l = v as IList; // arrays, lists
            if (l == null) return false;
            b.Append('[');
            bool one = true;
            foreach (object o in l)
            {
                if (!one) b.Append(',');
                one = false;
                if (!Put(b, o, depth + 1)) return false;
            }
            b.Append(']');
            return true;
        }

        static void Put(StringBuilder b, string s)
        {
            b.Append('"');
            int from = 0;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c >= ' ' && c != '"' && c != '\\' && c != '\'' && c != '<' && c != '>' && c != '&' && c != '\u0085' && c != '\u2028' && c != '\u2029') continue;
                b.Append(s, from, i - from);
                from = i + 1;
                switch (c)
                {
                    case '"': b.Append("\\\""); break;
                    case '\\': b.Append("\\\\"); break;
                    case '\b': b.Append("\\b"); break;
                    case '\f': b.Append("\\f"); break;
                    case '\n': b.Append("\\n"); break;
                    case '\r': b.Append("\\r"); break;
                    case '\t': b.Append("\\t"); break;
                    default: b.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture)); break;
                }
            }
            b.Append(s, from, s.Length - from).Append('"');
        }

        public static string Str(Dictionary<string, object> d, string k, string def)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v is string ? (string)v : def;
        }

        public static double Num(Dictionary<string, object> d, string k, double def)
        {
            object v;
            if (d == null || !d.TryGetValue(k, out v) || v == null) return def;
            try { return Convert.ToDouble(v); } catch { return def; }
        }

        public static bool Has(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v != null;
        }

        public static bool Bool(Dictionary<string, object> d, string k, bool def)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v is bool ? (bool)v : def;
        }

        // An array of strings (non-strings skipped); null when the key is absent or not an array.
        // Both helpers: Multi-device's sides, and the file paths of a drag (dragCross, DragRelay.cs).
        public static List<string> Strs(Dictionary<string, object> d, string k)
        {
            object v;
            // JavaScriptSerializer hands nested arrays over as ArrayList (object[] in some paths): take either.
            System.Collections.IEnumerable arr = d != null && d.TryGetValue(k, out v) ? v as System.Collections.IEnumerable : null;
            if (arr == null || arr is string) return null;
            List<string> r = new List<string>();
            foreach (object o in arr) if (o is string) r.Add((string)o);
            return r;
        }

        public static Dictionary<string, object> Obj(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) ? v as Dictionary<string, object> : null;
        }
    }
}
