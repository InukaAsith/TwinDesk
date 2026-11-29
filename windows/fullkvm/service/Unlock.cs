// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock on Windows (docs/full-kvm.md), in the TwinDeskFullKvm service (LocalSystem). The same
// rules as Linux's (linux/fullkvm/service.js, shared/fullkvm/unlock.js), plus the password Windows needs:
//
//   - Each phone's public key (P-256) and a vault: the person's password under a key K (AES-256-CBC and
//     HMAC-SHA-256, keys derived from K, bound to their SID and the phone's key id). K isn't kept here: the
//     phone holds it, wrapped by a key of its own that needs the fingerprint or Face ID (we keep only the
//     wrapped copy, to send back). So this disk alone opens nothing.
//   - To unlock, a one-time nonce; the phone signs it (the fingerprint or Face ID, now) and returns K. The
//     signature is checked first, then K opens the vault. K seen once is no use again without a signature.
//   - The password goes only to the TwinDesk credential provider (windows/fullkvm/unlock/TwinDeskUnlock.cpp,
//     in LogonUI, SYSTEM) over \\.\pipe\TwinDesk.unlock, which only SYSTEM may open; never to the app.
//   - 5 failures in 15 minutes stop it for 15 minutes; Windows refusing the password (it was changed)
//     forgets that person's phones, so an old password isn't tried again under a lockout policy.
//
// %ProgramData%\TwinDesk\unlock.json (administrators and SYSTEM only), written by --apply unlock-add:
//   { users: { "<sid>": { user, domain, keys: [{ id, name, kind, pub, added, wrapped, vault }] } } }
//
// The provider's pipe, one JSON line each way:
//   → {"op":"watch","sid"}   ← {"tile":bool,"ask":bool,"name"} then {"ready":true} when the phone said yes
//   → {"op":"take","sid","why"}  ← {"wait":"<phones>"}… {"ok":true,"user","domain","password"} | {"ok":false,"why"}
//   → {"op":"bad","sid"}     Windows refused the password: forget it
// C# 5.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;

namespace TwinDesk.FullKvm
{
    class UnlockKey
    {
        public string id = "", name = "", kind = "fingerprint", pub = "", wrapped = "", vault = "";
        public long added = 0;
    }

    class UnlockUser
    {
        public string user = "", domain = "";
        public List<UnlockKey> keys = new List<UnlockKey>();
    }

    class UnlockStore
    {
        public Dictionary<string, UnlockUser> users = new Dictionary<string, UnlockUser>();

        public static string File_ { get { return Path.Combine(Paths.Data, "unlock.json"); } }

        public static UnlockStore Read()
        {
            try { return Win.Json.Deserialize<UnlockStore>(File.ReadAllText(File_)) ?? new UnlockStore(); }
            catch (Exception) { return new UnlockStore(); }
        }

        public void Write()
        {
            Directory.CreateDirectory(Paths.Data);
            string tmp = File_ + ".tmp";
            File.WriteAllText(tmp, Win.Json.Serialize(this));
            if (File.Exists(File_)) File.Delete(File_);
            File.Move(tmp, File_);
        }

        public bool Any()
        {
            foreach (UnlockUser u in users.Values) if (u.keys.Count > 0) return true;
            return false;
        }
    }

    static class UnlockCrypto
    {
        public const string Prefix = "twindesk-unlock-v1";

        public static byte[] Message(string user, string nonce)
        {
            return Encoding.UTF8.GetBytes(Prefix + "\n" + user + "\n" + nonce);
        }

        // SPKI DER (91 bytes for P-256) or a raw point (65): X and Y.
        static bool Point(string b64, out byte[] x, out byte[] y)
        {
            x = y = null;
            byte[] b;
            try { b = Convert.FromBase64String(b64 ?? ""); } catch (Exception) { return false; }
            int at;
            if (b.Length == 65 && b[0] == 4) at = 1;
            else if (b.Length == 91 && b[26] == 4) at = 27; // 3059301306072a8648ce3d020106082a8648ce3d030107034200 04 X Y
            else return false;
            x = new byte[32]; y = new byte[32];
            Buffer.BlockCopy(b, at, x, 0, 32);
            Buffer.BlockCopy(b, at + 32, y, 0, 32);
            return true;
        }

        // DER ECDSA (SEQUENCE { INTEGER r, INTEGER s }) → r|s, 32 bytes each.
        static byte[] P1363(byte[] der)
        {
            int i = 0;
            if (der.Length < 8 || der[i++] != 0x30) return null;
            int len = der[i++];
            if (len > 0x80) { int n = len & 0x7f; len = 0; while (n-- > 0) len = (len << 8) | der[i++]; }
            byte[] o = new byte[64];
            for (int part = 0; part < 2; part++)
            {
                if (i >= der.Length || der[i++] != 0x02) return null;
                int l = der[i++];
                if (l > 33 || i + l > der.Length) return null;
                int skip = 0;
                while (l - skip > 32 && der[i + skip] == 0) skip++;
                if (l - skip > 32) return null;
                Buffer.BlockCopy(der, i + skip, o, part * 32 + (32 - (l - skip)), l - skip);
                i += l;
            }
            return o;
        }

        // DER: the tag at i, its length and where its content starts (or false).
        static bool Tlv(byte[] b, ref int i, byte tag, out int len)
        {
            len = 0;
            if (i + 2 > b.Length || b[i] != tag) return false;
            i++;
            int l = b[i++];
            if (l > 0x80) { int n = l & 0x7f; if (n > 3) return false; l = 0; while (n-- > 0) { if (i >= b.Length) return false; l = (l << 8) | b[i++]; } }
            if (l < 0 || i + l > b.Length) return false;
            len = l;
            return true;
        }

        static byte[] Unsigned(byte[] b, int at, int len)
        {
            while (len > 1 && b[at] == 0) { at++; len--; }
            byte[] o = new byte[len];
            Buffer.BlockCopy(b, at, o, 0, len);
            return o;
        }

        // An RSA SPKI (Windows Hello's keys): modulus and exponent, 2048 to 4096 bits.
        static bool Rsa(string b64, out RSAParameters rp)
        {
            rp = new RSAParameters();
            byte[] b;
            try { b = Convert.FromBase64String(b64 ?? ""); } catch (Exception) { return false; }
            byte[] oid = { 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01 }; // rsaEncryption
            int i = 0, l;
            if (!Tlv(b, ref i, 0x30, out l)) return false;
            if (!Tlv(b, ref i, 0x30, out l)) return false;
            int algEnd = i + l;
            if (l < oid.Length) return false;
            for (int j = 0; j < oid.Length; j++) if (b[i + j] != oid[j]) return false;
            i = algEnd;
            if (!Tlv(b, ref i, 0x03, out l) || l < 1 || b[i] != 0) return false;
            i++;
            if (!Tlv(b, ref i, 0x30, out l)) return false;
            if (!Tlv(b, ref i, 0x02, out l)) return false;
            rp.Modulus = Unsigned(b, i, l);
            i += l;
            if (!Tlv(b, ref i, 0x02, out l) || l > 8) return false;
            rp.Exponent = Unsigned(b, i, l);
            int bits = rp.Modulus.Length * 8;
            return bits >= 2048 && bits <= 4096;
        }

        public static bool Verify(string pub, string user, string nonce, string sigB64)
        {
            byte[] x, y, sig;
            RSAParameters rp;
            if (Rsa(pub, out rp))
            {
                try
                {
                    using (RSACryptoServiceProvider r = new RSACryptoServiceProvider())
                    {
                        r.ImportParameters(rp);
                        return r.VerifyData(Message(user, nonce), "SHA256", Convert.FromBase64String(sigB64 ?? ""));
                    }
                }
                catch (Exception) { return false; }
            }
            if (!Point(pub, out x, out y)) return false;
            try { sig = P1363(Convert.FromBase64String(sigB64 ?? "")); } catch (Exception) { return false; }
            if (sig == null) return false;
            byte[] blob = new byte[8 + 64];
            BitConverter.GetBytes(0x31534345).CopyTo(blob, 0); // BCRYPT_ECDSA_PUBLIC_P256_MAGIC "ECS1"
            BitConverter.GetBytes(32).CopyTo(blob, 4);
            Buffer.BlockCopy(x, 0, blob, 8, 32);
            Buffer.BlockCopy(y, 0, blob, 40, 32);
            try
            {
                using (CngKey k = CngKey.Import(blob, CngKeyBlobFormat.EccPublicBlob))
                using (ECDsaCng e = new ECDsaCng(k))
                {
                    e.HashAlgorithm = CngAlgorithm.Sha256;
                    return e.VerifyData(Message(user, nonce), sig);
                }
            }
            catch (Exception) { return false; }
        }

        static byte[] Sub(byte[] k, string label)
        {
            using (HMACSHA256 h = new HMACSHA256(k)) return h.ComputeHash(Encoding.UTF8.GetBytes("twindesk-unlock-vault/" + label));
        }

        static byte[] Aad(string sid, string keyId) { return Encoding.UTF8.GetBytes(sid + "\n" + keyId); }

        // iv(16) | ciphertext | mac(32) over aad|iv|ciphertext
        public static string Seal(byte[] k, string sid, string keyId, string password)
        {
            byte[] plain = Encoding.UTF8.GetBytes(password);
            try
            {
                using (Aes a = Aes.Create())
                {
                    a.Key = Sub(k, "enc"); a.Mode = CipherMode.CBC; a.Padding = PaddingMode.PKCS7; a.GenerateIV();
                    byte[] ct;
                    using (ICryptoTransform t = a.CreateEncryptor()) ct = t.TransformFinalBlock(plain, 0, plain.Length);
                    byte[] body = new byte[16 + ct.Length];
                    Buffer.BlockCopy(a.IV, 0, body, 0, 16);
                    Buffer.BlockCopy(ct, 0, body, 16, ct.Length);
                    byte[] mac = Mac(k, sid, keyId, body);
                    byte[] all = new byte[body.Length + 32];
                    Buffer.BlockCopy(body, 0, all, 0, body.Length);
                    Buffer.BlockCopy(mac, 0, all, body.Length, 32);
                    return Convert.ToBase64String(all);
                }
            }
            finally { Array.Clear(plain, 0, plain.Length); }
        }

        static byte[] Mac(byte[] k, string sid, string keyId, byte[] body)
        {
            byte[] aad = Aad(sid, keyId);
            byte[] m = new byte[aad.Length + body.Length];
            Buffer.BlockCopy(aad, 0, m, 0, aad.Length);
            Buffer.BlockCopy(body, 0, m, aad.Length, body.Length);
            using (HMACSHA256 h = new HMACSHA256(Sub(k, "mac"))) return h.ComputeHash(m);
        }

        // The password, or null when K isn't this vault's.
        public static string Open(byte[] k, string sid, string keyId, string vault)
        {
            byte[] all;
            try { all = Convert.FromBase64String(vault ?? ""); } catch (Exception) { return null; }
            if (all.Length < 16 + 16 + 32) return null;
            byte[] body = new byte[all.Length - 32];
            Buffer.BlockCopy(all, 0, body, 0, body.Length);
            byte[] mac = Mac(k, sid, keyId, body);
            int diff = 0;
            for (int i = 0; i < 32; i++) diff |= mac[i] ^ all[body.Length + i];
            if (diff != 0) return null;
            using (Aes a = Aes.Create())
            {
                a.Key = Sub(k, "enc"); a.Mode = CipherMode.CBC; a.Padding = PaddingMode.PKCS7;
                byte[] iv = new byte[16];
                Buffer.BlockCopy(body, 0, iv, 0, 16);
                a.IV = iv;
                using (ICryptoTransform t = a.CreateDecryptor())
                {
                    byte[] plain = t.TransformFinalBlock(body, 16, body.Length - 16);
                    string s = Encoding.UTF8.GetString(plain);
                    Array.Clear(plain, 0, plain.Length);
                    return s;
                }
            }
        }

        public static string Fingerprint(string pub)
        {
            byte[] x, y;
            RSAParameters rp;
            byte[] spki;
            if (Rsa(pub, out rp)) spki = Convert.FromBase64String(pub);
            else if (!Point(pub, out x, out y)) return "";
            else
            {
            spki = new byte[91];
            byte[] head = { 0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04 };
            Buffer.BlockCopy(head, 0, spki, 0, 27);
            Buffer.BlockCopy(x, 0, spki, 27, 32);
            Buffer.BlockCopy(y, 0, spki, 59, 32);
            }
            byte[] h;
            using (SHA256 s = SHA256.Create()) h = s.ComputeHash(spki);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 8; i++) { if (i > 0 && i % 2 == 0) sb.Append(' '); sb.Append(h[i].ToString("X2")); }
            return sb.ToString();
        }
    }

    // The service's part: the client's commands (the app or the machine node, over the kvm pipe) and the
    // provider's pipe.
    class Unlock
    {
        const string PipeName = "TwinDesk.unlock";
        const int ChallengeMs = 60000, WaitMs = 30000, ApprovedMs = 15000, FailMax = 5;
        static readonly TimeSpan FailWindow = TimeSpan.FromMinutes(15);

        readonly KvmService svc;
        readonly object gate = new object();
        readonly Dictionary<string, Challenge> open = new Dictionary<string, Challenge>(); // nonce →
        readonly Dictionary<string, Approved> approved = new Dictionary<string, Approved>(); // sid → the password the phone released
        readonly Dictionary<string, List<DateTime>> fails = new Dictionary<string, List<DateTime>>();
        readonly Dictionary<string, DateTime> lockedUntil = new Dictionary<string, DateTime>();
        readonly Dictionary<string, DateTime> cool = new Dictionary<string, DateTime>(); // sid → no automatic asking until
        HashSet<string> reach = new HashSet<string>();
        bool ask = true;
        volatile bool stopping;

        class Challenge { public string sid, user, why; public DateTime until; public Waiter waiter; }
        class Approved { public string password; public DateTime until; }
        class Waiter { public readonly ManualResetEvent done = new ManualResetEvent(false); public bool ok; public string password, why; }

        public Unlock(KvmService svc) { this.svc = svc; }

        public void Start()
        {
            for (int i = 0; i < 4; i++)
            {
                Thread t = new Thread(Serve);
                t.IsBackground = true;
                t.Start();
            }
        }

        public void Stop() { stopping = true; }

        // The client went: no phone is in reach, and whoever waits hears no.
        public void ClientGone()
        {
            lock (gate)
            {
                reach = new HashSet<string>();
                foreach (Challenge c in open.Values) if (c.waiter != null) Finish(c.waiter, false, null, "TwinDesk isn’t running");
                open.Clear();
            }
        }

        // ---- the client (kvm pipe) ----

        static readonly HashSet<string> Cmds = new HashSet<string>(new string[] { "unlockInfo", "unlockReach", "unlockChallenge", "unlockSign", "unlockNo" });
        public static bool Is(string cmd) { return cmd != null && Cmds.Contains(cmd); }

        // The keys the client may know of: the console's person's, or (the machine node) everyone's.
        List<KeyValuePair<string, UnlockKey>> Visible(UnlockStore st)
        {
            List<KeyValuePair<string, UnlockKey>> list = new List<KeyValuePair<string, UnlockKey>>();
            string owner = svc.Owner;
            if (owner == null) return list;
            foreach (KeyValuePair<string, UnlockUser> u in st.users)
            {
                if (owner != Win.LocalServiceSid && u.Key != owner) continue;
                foreach (UnlockKey k in u.Value.keys) list.Add(new KeyValuePair<string, UnlockKey>(u.Key, k));
            }
            return list;
        }

        bool Locked()
        {
            string owner = svc.Owner;
            if (owner == Win.LocalServiceSid) return true; // the login screen
            return owner != null && Win.SessionLocked(Win.WTSGetActiveConsoleSessionId());
        }

        bool Blocked(string sid)
        {
            DateTime u;
            return lockedUntil.TryGetValue(sid, out u) && u > DateTime.UtcNow;
        }

        void Fail(string sid)
        {
            List<DateTime> l;
            if (!fails.TryGetValue(sid, out l)) { l = new List<DateTime>(); fails[sid] = l; }
            DateTime now = DateTime.UtcNow;
            l.RemoveAll(delegate (DateTime t) { return t < now - FailWindow; });
            l.Add(now);
            if (l.Count >= FailMax) { lockedUntil[sid] = now + FailWindow; fails.Remove(sid); Log.Line("unlock: 5 failures, stopped for 15 minutes"); }
        }

        void Sweep()
        {
            DateTime now = DateTime.UtcNow;
            List<string> gone = new List<string>();
            foreach (KeyValuePair<string, Challenge> c in open) if (c.Value.until <= now) gone.Add(c.Key);
            foreach (string n in gone) { Challenge c = open[n]; open.Remove(n); if (c.waiter != null) Finish(c.waiter, false, null, "The phone didn’t answer"); }
            gone.Clear();
            foreach (KeyValuePair<string, Approved> a in approved) if (a.Value.until <= now) gone.Add(a.Key);
            foreach (string s in gone) approved.Remove(s);
        }

        static string NewNonce()
        {
            byte[] b = new byte[32];
            using (RandomNumberGenerator r = RandomNumberGenerator.Create()) r.GetBytes(b);
            return Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        static string S(Dictionary<string, object> c, string k)
        {
            object v;
            return c.TryGetValue(k, out v) ? v as string : null;
        }

        // A line for the client, or null (no answer).
        public string FromClient(Dictionary<string, object> c)
        {
            string cmd = S(c, "cmd");
            object idObj;
            bool answer = c.TryGetValue("id", out idObj);
            Dictionary<string, object> r = new Dictionary<string, object>();
            if (answer) r["id"] = idObj;
            lock (gate)
            {
                Sweep();
                UnlockStore st = UnlockStore.Read();
                switch (cmd)
                {
                    case "unlockInfo":
                        {
                            List<object> keys = new List<object>();
                            foreach (KeyValuePair<string, UnlockKey> v in Visible(st))
                            {
                                Dictionary<string, object> k = new Dictionary<string, object>();
                                k["id"] = v.Value.id; k["name"] = v.Value.name; k["kind"] = v.Value.kind; k["added"] = v.Value.added; k["fp"] = UnlockCrypto.Fingerprint(v.Value.pub);
                                keys.Add(k);
                            }
                            r["ok"] = true; r["keys"] = keys; r["locked"] = Locked(); r["seat"] = svc.Owner == Win.LocalServiceSid ? "greeter" : svc.Owner != null ? "user" : "none";
                            r["pam"] = true;
                            break;
                        }
                    case "unlockReach":
                        {
                            HashSet<string> ids = new HashSet<string>();
                            object ko;
                            System.Collections.IEnumerable list = c.TryGetValue("keys", out ko) ? ko as System.Collections.IEnumerable : null; // object[] from DeserializeObject
                            if (list != null && !(ko is string))
                                foreach (object o in list) { string s = o as string; if (s != null && s.Length <= 64 && ids.Count < 64) ids.Add(s); }
                            reach = ids;
                            object a;
                            ask = !(c.TryGetValue("ask", out a) && a is bool && !(bool)a);
                            return null;
                        }
                    case "unlockChallenge":
                        {
                            string key = S(c, "key");
                            KeyValuePair<string, UnlockKey> v = Find(st, key);
                            if (v.Value == null) { r["ok"] = false; r["error"] = "this phone isn’t set up to unlock this computer"; break; }
                            if (Blocked(v.Key)) { r["ok"] = false; r["error"] = "Too many tries: wait 15 minutes"; break; }
                            if (!Locked()) { r["ok"] = false; r["error"] = "not locked"; break; }
                            string nonce = null;
                            foreach (KeyValuePair<string, Challenge> o in open) if (o.Value.sid == v.Key) { nonce = o.Key; break; } // the lock screen is asking already
                            if (nonce == null)
                            {
                                nonce = NewNonce();
                                open[nonce] = new Challenge { sid = v.Key, user = st.users[v.Key].user, why = svc.Owner == Win.LocalServiceSid ? "login" : "lock", until = DateTime.UtcNow.AddMilliseconds(ChallengeMs) };
                            }
                            r["ok"] = true; r["nonce"] = nonce; r["user"] = open[nonce].user; r["wrapped"] = v.Value.wrapped;
                            break;
                        }
                    case "unlockSign":
                        {
                            string nonce = S(c, "nonce") ?? "";
                            Challenge ch;
                            if (!open.TryGetValue(nonce, out ch)) { r["ok"] = false; r["error"] = "expired"; break; }
                            KeyValuePair<string, UnlockKey> v = Find(st, S(c, "key"));
                            if (v.Value == null || v.Key != ch.sid || !UnlockCrypto.Verify(v.Value.pub, ch.user, nonce, S(c, "sig")))
                            {
                                Log.Line("unlock: a signature that isn’t right");
                                Fail(ch.sid);
                                r["ok"] = false; r["error"] = "not verified"; break;
                            }
                            byte[] k = null;
                            try { k = Convert.FromBase64String(S(c, "k") ?? ""); } catch (Exception) { }
                            string password = k != null && k.Length == 32 ? UnlockCrypto.Open(k, v.Key, v.Value.id, v.Value.vault) : null;
                            if (k != null) Array.Clear(k, 0, k.Length);
                            open.Remove(nonce);
                            if (password == null)
                            {
                                Log.Line("unlock: the phone’s key didn’t open the vault");
                                Fail(ch.sid);
                                r["ok"] = false; r["error"] = "Add the phone again on the Full KVM tab"; break;
                            }
                            fails.Remove(ch.sid);
                            cool.Remove(ch.sid);
                            Log.Line("unlock: confirmed on " + v.Value.name);
                            if (ch.waiter != null) Finish(ch.waiter, true, password, null);
                            else approved[ch.sid] = new Approved { password = password, until = DateTime.UtcNow.AddMilliseconds(ApprovedMs) }; // the provider takes it (watch: ready)
                            r["ok"] = true; r["how"] = "windows";
                            break;
                        }
                    case "unlockNo":
                        {
                            Challenge ch;
                            string nonce = S(c, "nonce") ?? "";
                            if (open.TryGetValue(nonce, out ch) && ch.waiter != null) { open.Remove(nonce); Fail(ch.sid); cool[ch.sid] = DateTime.UtcNow.AddMinutes(1); Finish(ch.waiter, false, null, "Not confirmed on the phone"); }
                            return null;
                        }
                    default: return null;
                }
            }
            return answer ? Win.Json.Serialize(r) : null;
        }

        static KeyValuePair<string, UnlockKey> Find(UnlockStore st, string keyId)
        {
            if (keyId != null)
                foreach (KeyValuePair<string, UnlockUser> u in st.users)
                    foreach (UnlockKey k in u.Value.keys)
                        if (k.id == keyId) return new KeyValuePair<string, UnlockKey>(u.Key, k);
            return new KeyValuePair<string, UnlockKey>(null, null);
        }

        static void Finish(Waiter w, bool ok, string password, string why)
        {
            w.ok = ok; w.password = password; w.why = why;
            w.done.Set();
        }

        // ---- the provider's pipe (SYSTEM only) ----

        void Serve()
        {
            while (!stopping)
            {
                NamedPipeServerStream p = null;
                try
                {
                    PipeSecurity ps = new PipeSecurity();
                    ps.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
                    ps.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
                    p = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 8, PipeTransmissionMode.Byte, PipeOptions.None, 4096, 4096, ps);
                    p.WaitForConnection();
                    NamedPipeServerStream mine = p;
                    p = null;
                    Thread t = new Thread(delegate () { Provider(mine); });
                    t.IsBackground = true;
                    t.Start();
                }
                catch (Exception e) { Log.Line("unlock pipe: " + e.Message); Thread.Sleep(1000); }
                finally { if (p != null) try { p.Dispose(); } catch (Exception) { } }
            }
        }

        static void Line(Stream s, string line)
        {
            byte[] b = Encoding.UTF8.GetBytes(line + "\n");
            s.Write(b, 0, b.Length);
            s.Flush();
        }

        void Provider(NamedPipeServerStream p)
        {
            using (p)
            {
                try
                {
                    StreamReader r = new StreamReader(p, new UTF8Encoding(false));
                    string line = r.ReadLine();
                    if (line == null || line.Length > 4096) return;
                    Dictionary<string, object> q = Win.Json.DeserializeObject(line) as Dictionary<string, object>;
                    if (q == null) return;
                    string op = S(q, "op"), sid = S(q, "sid");
                    if (sid == null || sid.Length > 184) return;
                    if (op == "watch") Watch(p, sid);
                    else if (op == "take") Take(p, sid);
                    else if (op == "bad") Bad(sid);
                }
                catch (Exception) { /* the provider went */ }
            }
        }

        // Whether this person has a phone set up, the switch is on and one is in reach.
        bool Offered(UnlockStore st, string sid, out string names)
        {
            names = "";
            UnlockUser u;
            if (!svc.HasClient || !st.users.TryGetValue(sid, out u)) return false; // reach is empty while Biometric unlock is off there
            List<string> n = new List<string>();
            foreach (UnlockKey k in u.keys) if (reach.Contains(k.id)) n.Add(k.name);
            names = string.Join(", ", n.ToArray());
            return n.Count > 0;
        }

        void Watch(NamedPipeServerStream p, string sid)
        {
            string names;
            bool tile, autoAsk;
            lock (gate)
            {
                UnlockStore st = UnlockStore.Read();
                tile = Offered(st, sid, out names);
                DateTime c;
                autoAsk = tile && ask && !Blocked(sid) && !(cool.TryGetValue(sid, out c) && c > DateTime.UtcNow);
            }
            Line(p, "{\"tile\":" + (tile ? "true" : "false") + ",\"ask\":" + (autoAsk ? "true" : "false") + ",\"name\":" + Win.Json.Serialize(names) + "}");
            // Then, for a moment (the provider asks again each second): "ready" when the phone said yes on its own.
            DateTime end = DateTime.UtcNow.AddMilliseconds(2500);
            while (!stopping && p.IsConnected && DateTime.UtcNow < end)
            {
                bool ready;
                lock (gate) { Sweep(); ready = approved.ContainsKey(sid); }
                if (ready) { Line(p, "{\"ready\":true}"); Thread.Sleep(500); break; } // read before we close
                Thread.Sleep(300);
            }
        }

        void Take(NamedPipeServerStream p, string sid)
        {
            Waiter w = null;
            string password = null;
            string names = "";
            UnlockUser u = null;
            lock (gate)
            {
                Sweep();
                UnlockStore st = UnlockStore.Read();
                st.users.TryGetValue(sid, out u);
                Approved a;
                if (u != null && approved.TryGetValue(sid, out a)) { password = a.password; approved.Remove(sid); }
                else if (u == null || !Offered(st, sid, out names)) { Line(p, "{\"ok\":false,\"why\":\"No phone in reach\"}"); return; }
                else if (Blocked(sid)) { Line(p, "{\"ok\":false,\"why\":\"Too many tries: wait 15 minutes\"}"); return; }
                else
                {
                    string nonce = NewNonce();
                    w = new Waiter();
                    open[nonce] = new Challenge { sid = sid, user = u.user, why = svc.Owner == Win.LocalServiceSid ? "login" : "lock", until = DateTime.UtcNow.AddMilliseconds(WaitMs), waiter = w };
                    List<object> keys = new List<object>();
                    Dictionary<string, object> wrapped = new Dictionary<string, object>();
                    foreach (UnlockKey k in u.keys) if (reach.Contains(k.id)) { keys.Add(k.id); wrapped[k.id] = k.wrapped; }
                    Dictionary<string, object> ev = new Dictionary<string, object>();
                    ev["event"] = "unlockAsk"; ev["nonce"] = nonce; ev["user"] = u.user; ev["why"] = open[nonce].why; ev["keys"] = keys; ev["wrapped"] = wrapped;
                    if (!svc.ToClient(Win.Json.Serialize(ev))) { open.Remove(nonce); Line(p, "{\"ok\":false,\"why\":\"TwinDesk isn’t running\"}"); return; }
                    Line(p, "{\"wait\":" + Win.Json.Serialize(names) + "}");
                    Log.Line("unlock: the lock screen asks the phone");
                }
            }
            if (w != null)
            {
                w.done.WaitOne(WaitMs + 2000);
                if (!w.ok)
                {
                    lock (gate) { cool[sid] = DateTime.UtcNow.AddMinutes(1); }
                    Line(p, "{\"ok\":false,\"why\":" + Win.Json.Serialize(w.why ?? "Not confirmed on the phone") + "}");
                    return;
                }
                password = w.password;
            }
            Dictionary<string, object> res = new Dictionary<string, object>();
            res["ok"] = true; res["user"] = u.user; res["domain"] = u.domain; res["password"] = password;
            Line(p, Win.Json.Serialize(res));
            res["password"] = null;
            password = null;
        }

        // Windows refused the password: it was changed. Forget this person's phones (the app asks to add one again).
        void Bad(string sid)
        {
            lock (gate)
            {
                UnlockStore st = UnlockStore.Read();
                if (!st.users.ContainsKey(sid)) return;
                st.users.Remove(sid);
                try { st.Write(); } catch (Exception e) { Log.Line("unlock: " + e.Message); }
                Log.Line("unlock: Windows refused the password; that person's phones are forgotten");
            }
        }
    }

    // --apply unlock-add / unlock-remove (an administrator), and what the provider's registration needs.
    static class UnlockSetup
    {
        public const string Clsid = "{6B1E1D2A-5C3F-4E8B-9A71-2D4F0C8E7B15}";
        static string Dll { get { return Path.Combine(Path.GetDirectoryName(Paths.Exe), "TwinDeskUnlock.dll"); } }

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool LogonUser(string user, string domain, string password, int type, int provider, out IntPtr token);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

        // stage: {user, domain, password, key, pub, kind, name, k, wrapped} from the app (its temp folder).
        public static int Add(string stage)
        {
            Dictionary<string, object> s;
            try { s = Win.Json.DeserializeObject(File.ReadAllText(stage)) as Dictionary<string, object>; }
            catch (Exception) { Console.Error.WriteLine("Nothing to add"); return 2; }
            if (s == null) return 2;
            string user = Str(s, "user"), domain = Str(s, "domain"), password = Str(s, "password"), key = Str(s, "key"), pub = Str(s, "pub"), kind = Str(s, "kind"), name = Str(s, "name"), kb = Str(s, "k"), wrapped = Str(s, "wrapped");
            if (user.Length == 0 || key.Length < 8 || key.Length > 64 || UnlockCrypto.Fingerprint(pub).Length == 0 || wrapped.Length < 40 || wrapped.Length > 1000) { Console.Error.WriteLine("The phone’s key isn’t one TwinDesk can use"); return 2; }
            byte[] k;
            try { k = Convert.FromBase64String(kb); } catch (Exception) { k = null; }
            if (k == null || k.Length != 32) return 2;
            // The password must be this account's: Windows says so, and gives its SID.
            IntPtr token;
            if (!LogonUser(user, domain.Length > 0 ? domain : ".", password, 2 /* INTERACTIVE */, 0, out token))
            {
                Console.Error.WriteLine("Windows didn’t accept that password");
                return 4;
            }
            string sid;
            try { using (WindowsIdentity wi = new WindowsIdentity(token)) sid = wi.User.Value; }
            finally { CloseHandle(token); }
            UnlockStore st = UnlockStore.Read();
            UnlockUser u;
            if (!st.users.TryGetValue(sid, out u)) { u = new UnlockUser(); st.users[sid] = u; }
            u.user = user; u.domain = domain.Length > 0 ? domain : Environment.MachineName;
            u.keys.RemoveAll(delegate (UnlockKey x) { return x.id == key; });
            if (u.keys.Count >= 10) { Console.Error.WriteLine("10 phones at most"); return 2; }
            UnlockKey nk = new UnlockKey { id = key, name = name.Length > 64 ? name.Substring(0, 64) : name, kind = kind == "face" || kind == "touch" || kind == "mac" || kind == "hello" ? kind : "fingerprint", pub = pub, wrapped = wrapped, added = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds };
            nk.vault = UnlockCrypto.Seal(k, sid, key, password);
            Array.Clear(k, 0, k.Length);
            u.keys.Add(nk);
            st.Write();
            Register(true);
            Poke();
            return 0;
        }

        public static int Remove(string key)
        {
            UnlockStore st = UnlockStore.Read();
            foreach (UnlockUser u in st.users.Values) u.keys.RemoveAll(delegate (UnlockKey x) { return x.id == key; });
            List<string> empty = new List<string>();
            foreach (KeyValuePair<string, UnlockUser> u in st.users) if (u.Value.keys.Count == 0) empty.Add(u.Key);
            foreach (string sid in empty) st.users.Remove(sid);
            st.Write();
            if (!st.Any()) Register(false);
            Poke();
            return 0;
        }

        public static void Wipe()
        {
            Register(false);
            try { File.Delete(UnlockStore.File_); } catch (Exception) { }
        }

        static void Poke()
        {
            try { using (System.ServiceProcess.ServiceController sc = new System.ServiceProcess.ServiceController(Paths.Service)) if (sc.Status == System.ServiceProcess.ServiceControllerStatus.Running) sc.ExecuteCommand(128); }
            catch (Exception) { }
        }

        // The credential provider in LogonUI, from where only administrators can write (under Program Files).
        static void Register(bool on)
        {
            const string Cp = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Authentication\Credential Providers\";
            const string Cls = @"SOFTWARE\Classes\CLSID\";
            if (on)
            {
                if (!File.Exists(Dll)) throw new Exception("TwinDeskUnlock.dll is missing");
                using (Microsoft.Win32.RegistryKey k = Microsoft.Win32.Registry.LocalMachine.CreateSubKey(Cp + Clsid)) k.SetValue("", "TwinDesk Biometric unlock");
                using (Microsoft.Win32.RegistryKey k = Microsoft.Win32.Registry.LocalMachine.CreateSubKey(Cls + Clsid)) k.SetValue("", "TwinDesk Biometric unlock");
                using (Microsoft.Win32.RegistryKey k = Microsoft.Win32.Registry.LocalMachine.CreateSubKey(Cls + Clsid + @"\InprocServer32"))
                {
                    k.SetValue("", Dll);
                    k.SetValue("ThreadingModel", "Apartment");
                }
            }
            else
            {
                try { Microsoft.Win32.Registry.LocalMachine.DeleteSubKeyTree(Cp + Clsid, false); } catch (Exception) { }
                try { Microsoft.Win32.Registry.LocalMachine.DeleteSubKeyTree(Cls + Clsid, false); } catch (Exception) { }
            }
        }

        static string Str(Dictionary<string, object> s, string k)
        {
            object v;
            return s.TryGetValue(k, out v) && v is string ? (string)v : "";
        }
    }
}
