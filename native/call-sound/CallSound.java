// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's end of a call's sound over TwinDesk's own connection (shared/callsound.js), without
// Bluetooth. adb starts it as the shell user, which Android 13 and later lets reach a call's sound
// (CALL_AUDIO_INTERCEPTION); no app can. It runs only while a call's sound is on the computer.
//
//   CLASSPATH=twindesk-callsound.jar app_process / com.twindesk.callsound.CallSound call <socket>
//                                                                                   app <socket> <package>
//                                                                                   chats
//
// stdin: the session's key (64 hex digits, one line), then held open: when it closes (the computer's adb
// shell ended) the phone gets its call back and this exits. `chats` takes no key.
// stdout, lines: LISTEN | OK <how> | NOTE <text> | ERR <code> <text> | END <code> <text>
//                CHAT <package> <name> ... DONE
// The abstract socket takes one connection, from adbd only, that starts with the key's 32 bytes. After OK
// it carries 16 kHz mono 16-bit PCM: the other people's voices out, the computer's microphone in.
//
// call: the phone line. Android offers the redirected downlink and uplink where the phone's audio
//   hardware has the telephony devices; some phones refuse those, or stop them once the call runs, so the
//   plain call sources and the assistant usage are tried after them. That phones need those, and that a
//   source stopping doesn't mean the call ended, was found by NectarLink (github.com/thtbee/nectarlink).
//   The computer ends this when the call does.
// app: a call or voice chat in an app (WhatsApp, a game): an audio policy for that app alone takes what it
//   plays as voice and feeds what it records as voice. Android drops the policy with this process.
package com.twindesk.callsound;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.security.MessageDigest;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class CallSound {
    private static final int RATE = 16000;
    private static final int CHUNK = RATE / 50 * 2; // 20 ms
    private static final int CONNECT_MS = 15000;
    private static final int QUIET_MS = 2000;  // a source that gives nothing this long has stopped
    private static final int SILENT_MS = 3000; // a fallback that only ever gave exact zeros isn't fed
    private static final int LEFT_MS = 4000;   // an app silent in between isn't one that left its chat

    private static final int USAGE_CALL_ASSISTANT = 17;
    private static final int VOICE_DOWNLINK = 3;
    private static final int VOICE_CALL = 4;
    private static final int VOICE_COMMUNICATION = 7;
    private static final int REDIRECT_PSTN = 1;

    private static final Object lock = new Object();
    private static Audio audio;       // what is open now; under lock
    private static boolean over;      // under lock: nothing opens any more
    private static int volumeBefore = -1;

    private interface Audio {
        int read(byte[] b, int n);
        int write(byte[] b, int n);
        // The part that failed, opened another way; null: no way left.
        String again(boolean hearing, String why) throws Exception;
        String how();
        boolean fallback(); // hearing through something Android doesn't promise carries the call
        void close();
    }

    public static void main(String[] args) {
        try {
            run(args);
        } catch (Refused e) {
            finish("ERR", e.code, e.getMessage());
        } catch (Throwable e) {
            finish("ERR", "failed", cause(e));
        }
    }

    private static void run(final String[] args) throws Exception {
        final String mode = args.length > 0 ? args[0] : "";
        if (Build.VERSION.SDK_INT < 33) { finish("ERR", "old", "Android " + Build.VERSION.RELEASE); return; }
        if (mode.equals("chats")) { chats(); System.exit(0); return; }

        final BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        final String hex = in.readLine();
        if (hex == null || !hex.trim().matches("[0-9a-f]{64}")) { finish("ERR", "failed", "no key"); return; }
        final byte[] key = unhex(hex.trim());
        daemon("stdin", new Runnable() { public void run() {
            try { while (in.readLine() != null) { } } catch (IOException ignored) { }
            finish("END", "closed", "the computer went");
        } });

        final LocalSocket s = accept(args[1], key);
        final Audio a = mode.equals("app") ? new AppAudio(args[2]) : new LineAudio();
        synchronized (lock) {
            if (over) { a.close(); return; }
            audio = a;
        }
        if (mode.equals("call")) quiet();
        say("OK", a.how());
        daemon("mic", new Runnable() { public void run() { speak(s, a); } });
        if (mode.equals("app")) daemon("left", new Runnable() { public void run() { watchLeft(((AppAudio) a).uid); } });
        hear(s, a);
    }

    // ---- the connection ----

    private static LocalSocket accept(String name, final byte[] key) throws IOException {
        final LocalServerSocket server = new LocalServerSocket(name);
        final boolean[] in = { false };
        daemon("connect", new Runnable() { public void run() {
            sleep(CONNECT_MS);
            if (!in[0]) finish("ERR", "failed", "nothing connected");
        } });
        say("LISTEN", "");
        for (;;) {
            LocalSocket s = server.accept();
            try {
                int uid = s.getPeerCredentials().getUid();
                s.setSoTimeout(5000);
                byte[] got = new byte[key.length];
                int n = 0;
                while (n < got.length) {
                    int r = s.getInputStream().read(got, n, got.length - n);
                    if (r < 0) break;
                    n += r;
                }
                if ((uid == 2000 || uid == 0) && n == got.length && MessageDigest.isEqual(got, key)) {
                    s.setSoTimeout(0);
                    in[0] = true;
                    server.close();
                    return s;
                }
            } catch (IOException ignored) { }
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    // The other people, to the computer.
    private static void hear(LocalSocket s, Audio a) throws Exception {
        OutputStream out = s.getOutputStream();
        byte[] b = new byte[CHUNK];
        long opened = now(), last = opened;
        boolean heard = false;
        for (;;) {
            int n = a.read(b, b.length);
            String why = null;
            if (n > 0) {
                last = now();
                if (!heard) heard = !zeros(b, n);
                if (!heard && a.fallback() && last - opened > SILENT_MS) why = "only silence";
                else {
                    try { out.write(b, 0, n); } catch (IOException e) { finish("END", "closed", "the computer hung up"); return; }
                }
            } else if (n < 0) why = "error " + n;
            else if (now() - last > QUIET_MS) why = "nothing came";
            else sleep(10);
            if (why == null) continue;
            String left = a.again(true, why);
            if (left != null) { finish("END", "sound", left); return; }
            say("NOTE", a.how());
            opened = last = now();
            heard = false;
        }
    }

    // The computer's microphone, into the call. Never waits: what doesn't fit is dropped, so the voice
    // stays live.
    private static void speak(LocalSocket s, Audio a) {
        try {
            InputStream in = s.getInputStream();
            byte[] b = new byte[CHUNK];
            int kept = 0; // half a sample left over from the last read
            for (;;) {
                int n = in.read(b, kept, b.length - kept);
                if (n < 0) break;
                int all = kept + n, whole = all & ~1;
                int w = whole > 0 ? a.write(b, whole) : 0;
                if (w < 0) {
                    String left = a.again(false, "error " + w);
                    if (left != null) { finish("END", "mic", left); return; }
                    say("NOTE", a.how());
                }
                kept = all - whole;
                if (kept > 0) b[0] = b[whole];
            }
        } catch (Exception ignored) { }
        finish("END", "closed", "the computer hung up");
    }

    // ---- the phone line ----

    private static final class LineAudio implements Audio {
        private static final String[] HEAR = { "redirected", "downlink", "call", "downlink-line", "call-line" };
        private static final String[] SPEAK = { "redirected", "assistant", "assistant-line", "music-line" };
        private AudioRecord rec;
        private AudioTrack track;
        private int h, p;
        private int hFails, pFails;
        private final StringBuilder whys = new StringBuilder();

        LineAudio() throws Exception {
            Object service = service("audio", "android.media.IAudioService$Stub");
            int mode = (Integer) service.getClass().getMethod("getMode").invoke(service);
            if (mode != 2 && mode != 5) throw new Refused("nocall", "audio mode " + mode); // in a call, or one already redirected
            boolean can = false;
            try { can = (Boolean) service.getClass().getMethod("isPstnCallAudioInterceptable").invoke(service); } catch (Exception ignored) { }
            if (!can) throw new Refused("phone", "this phone keeps its calls' sound to itself");
            if (!openSpeak()) throw new Refused("phone", whys.toString());
            if (!openHear()) { close(); throw new Refused("phone", whys.toString()); }
        }

        private boolean openHear() {
            for (; h < HEAR.length; h++, hFails = 0) {
                try { rec = record(HEAR[h]); return true; } catch (Exception e) { whys.append(HEAR[h]).append(": ").append(cause(e)).append("; "); }
            }
            return false;
        }

        private boolean openSpeak() {
            for (; p < SPEAK.length; p++, pFails = 0) {
                try { track = play(SPEAK[p]); return true; } catch (Exception e) { whys.append(SPEAK[p]).append(": ").append(cause(e)).append("; "); }
            }
            return false;
        }

        public int read(byte[] b, int n) { return rec.read(b, 0, n); }

        public int write(byte[] b, int n) {
            synchronized (this) { return track == null ? 0 : track.write(b, 0, n, AudioTrack.WRITE_NON_BLOCKING); }
        }

        // One that stopped is opened once more as it was (the audio server restarts), then the next way.
        public String again(boolean hearing, String why) {
            if (hearing) {
                whys.append(HEAR[h]).append(": ").append(why).append("; ");
                stop(rec);
                if (++hFails > 1 || why.startsWith("only")) { h++; hFails = 0; }
                return openHear() ? null : whys.toString();
            }
            synchronized (this) {
                whys.append(SPEAK[p]).append(": ").append(why).append("; ");
                stop(track);
                track = null;
                if (++pFails > 1) { p++; pFails = 0; }
                return openSpeak() ? null : whys.toString();
            }
        }

        public String how() { return "hear=" + HEAR[Math.min(h, HEAR.length - 1)] + " speak=" + SPEAK[Math.min(p, SPEAK.length - 1)]; }
        public boolean fallback() { return h > 0; }
        public void close() { stop(rec); stop(track); }
    }

    private static AudioRecord record(String way) throws Exception {
        AudioDeviceInfo line = way.endsWith("-line") ? telephony(AudioManager.GET_DEVICES_INPUTS) : null;
        AudioRecord.Builder b = new AudioRecord.Builder().setAudioFormat(pcm(AudioFormat.CHANNEL_IN_MONO))
            .setBufferSizeInBytes(Math.max(CHUNK * 4, AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)));
        if (way.equals("redirected")) {
            AudioAttributes.Builder at = new AudioAttributes.Builder();
            hidden(at, "setInternalCapturePreset", int.class, VOICE_DOWNLINK);
            hidden(b, "setAudioAttributes", AudioAttributes.class, at.build());
            hidden(b, "setCallRedirectionMode", int.class, REDIRECT_PSTN);
        } else b.setAudioSource(way.startsWith("downlink") ? VOICE_DOWNLINK : VOICE_CALL);
        AudioRecord r = b.build();
        try {
            if (line != null && !r.setPreferredDevice(line)) throw new IOException("the call's device was refused");
            return started(r);
        } catch (Exception e) { stop(r); throw e; }
    }

    private static AudioTrack play(String way) throws Exception {
        AudioDeviceInfo line = way.endsWith("-line") ? telephony(AudioManager.GET_DEVICES_OUTPUTS) : null;
        AudioAttributes.Builder at = new AudioAttributes.Builder().setContentType(AudioAttributes.CONTENT_TYPE_SPEECH);
        if (way.equals("music-line")) at.setUsage(AudioAttributes.USAGE_MEDIA); // Android's in-call music
        else hidden(at, "setSystemUsage", int.class, USAGE_CALL_ASSISTANT);
        AudioTrack.Builder b = new AudioTrack.Builder().setAudioAttributes(at.build()).setAudioFormat(pcm(AudioFormat.CHANNEL_OUT_MONO))
            .setBufferSizeInBytes(Math.max(CHUNK * 4, AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)));
        if (way.equals("redirected")) hidden(b, "setCallRedirectionMode", int.class, REDIRECT_PSTN);
        AudioTrack t = b.build();
        try {
            if (line != null && !t.setPreferredDevice(line)) throw new IOException("the call's device was refused");
            started(t);
            // Pinned to the call, never left on the speaker, where the room would hear the computer.
            AudioDeviceInfo to = line == null ? null : t.getRoutedDevice();
            if (to != null && to.getType() != AudioDeviceInfo.TYPE_TELEPHONY) throw new IOException("it went to device " + to.getType());
            return t;
        } catch (Exception e) { stop(t); throw e; }
    }

    private static AudioDeviceInfo telephony(int flags) throws Exception {
        Method m = AudioManager.class.getDeclaredMethod("getDevicesStatic", int.class);
        m.setAccessible(true);
        for (AudioDeviceInfo d : (AudioDeviceInfo[]) m.invoke(null, flags)) {
            if (d.getType() == AudioDeviceInfo.TYPE_TELEPHONY) return d;
        }
        throw new IOException("no such device");
    }

    // ---- an app's call or voice chat ----

    private static final class AppAudio implements Audio {
        private static final String POLICY = "android.media.audiopolicy.";
        final int uid;
        private final Object policy;
        private AudioRecord rec;
        private AudioTrack track;

        AppAudio(String pkg) throws Exception {
            if (Looper.getMainLooper() == null) Looper.prepareMainLooper(); // the policy wants one; nothing runs on it
            int found = -1;
            for (int u : talking()) if (packages(u).contains(pkg)) found = u;
            if (found < 0) throw new Refused("nochat", pkg + " isn't in a call");
            uid = found;
            Object hear = mix(true), speak = mix(false);
            Class<?> mixes = Class.forName(POLICY + "AudioMix");
            Object b = Class.forName(POLICY + "AudioPolicy$Builder").getConstructor(Context.class).newInstance((Object) null);
            hidden(b, "addMix", mixes, hear);
            hidden(b, "addMix", mixes, speak);
            policy = b.getClass().getMethod("build").invoke(b);
            int r = (Integer) manager("registerAudioPolicyStatic");
            if (r != 0) throw new Refused("phone", "Android refused it (" + r + ")");
            try {
                rec = started((AudioRecord) policy.getClass().getMethod("createAudioRecordSink", mixes).invoke(policy, hear));
                track = started((AudioTrack) policy.getClass().getMethod("createAudioTrackSource", mixes).invoke(policy, speak));
            } catch (Exception e) { close(); throw new Refused("phone", cause(e)); }
        }

        // What the app plays as voice (hear), or what its voice microphone records (speak): this app's only.
        private Object mix(boolean hear) throws Exception {
            Class<?> ruleClass = Class.forName(POLICY + "AudioMixingRule");
            Object rule = Class.forName(POLICY + "AudioMixingRule$Builder").getConstructor().newInstance();
            AudioAttributes.Builder at = new AudioAttributes.Builder();
            if (hear) {
                at.setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION);
                hidden(rule, "voiceCommunicationCaptureAllowed", boolean.class, true);
            } else hidden(at, "setCapturePreset", int.class, VOICE_COMMUNICATION);
            rule.getClass().getMethod("addRule", AudioAttributes.class, int.class).invoke(rule, at.build(), hear ? 1 : 2); // by usage | by capture preset
            rule.getClass().getMethod("addMixRule", int.class, Object.class).invoke(rule, 4, uid); // and by uid
            hidden(rule, "setTargetMixRole", int.class, hear ? 0 : 1); // players | an injector
            Object b = Class.forName(POLICY + "AudioMix$Builder").getConstructor(ruleClass).newInstance(rule.getClass().getMethod("build").invoke(rule));
            hidden(b, "setFormat", AudioFormat.class, pcm(AudioFormat.CHANNEL_OUT_MONO));
            hidden(b, "setRouteFlags", int.class, 2); // looped back here, not on the phone's speaker too
            return b.getClass().getMethod("build").invoke(b);
        }

        private Object manager(String name) throws Exception {
            Method m = AudioManager.class.getDeclaredMethod(name, Class.forName(POLICY + "AudioPolicy"));
            m.setAccessible(true);
            return m.invoke(null, policy);
        }

        public int read(byte[] b, int n) { return rec.read(b, 0, n); }
        public int write(byte[] b, int n) { return track.write(b, 0, n, AudioTrack.WRITE_NON_BLOCKING); }
        public String again(boolean hearing, String why) { return why; }
        public String how() { return "app"; }
        public boolean fallback() { return false; }
        public void close() {
            stop(rec);
            stop(track);
            try { manager("unregisterAudioPolicyAsyncStatic"); } catch (Exception ignored) { }
        }
    }

    // The apps playing voice now (their uids).
    private static Set<Integer> talking() throws Exception {
        Object service = service("audio", "android.media.IAudioService$Stub");
        Class<?> c = Class.forName("android.media.AudioPlaybackConfiguration");
        Set<Integer> out = new LinkedHashSet<>();
        for (Object o : (List<?>) service.getClass().getMethod("getActivePlaybackConfigurations").invoke(service)) {
            int uid = (Integer) c.getMethod("getClientUid").invoke(o);
            boolean playing = (Integer) c.getMethod("getPlayerState").invoke(o) == 2;
            int usage = ((AudioAttributes) c.getMethod("getAudioAttributes").invoke(o)).getUsage();
            if (playing && usage == AudioAttributes.USAGE_VOICE_COMMUNICATION && uid % 100000 >= 10000) out.add(uid);
        }
        return out;
    }

    private static void watchLeft(int uid) {
        long seen = now();
        for (;;) {
            sleep(1000);
            try { if (talking().contains(uid)) seen = now(); } catch (Exception e) { seen = now(); } // can't tell: not gone
            if (now() - seen > LEFT_MS) { finish("END", "left", "the app left its call"); return; }
        }
    }

    private static Set<String> packages(int uid) throws Exception {
        Object pm = service("package", "android.content.pm.IPackageManager$Stub");
        String[] all = (String[]) pm.getClass().getMethod("getPackagesForUid", int.class).invoke(pm, uid);
        Set<String> out = new LinkedHashSet<>();
        if (all != null) for (String p : all) out.add(p);
        return out;
    }

    private static void chats() throws Exception {
        Context ctx = null;
        for (int uid : talking()) {
            for (String pkg : packages(uid)) {
                String name = pkg;
                try {
                    if (ctx == null) {
                        if (Looper.getMainLooper() == null) Looper.prepareMainLooper();
                        Class<?> at = Class.forName("android.app.ActivityThread");
                        ctx = (Context) at.getMethod("getSystemContext").invoke(at.getMethod("systemMain").invoke(null));
                    }
                    name = ctx.getPackageManager().getApplicationLabel(ctx.getPackageManager().getApplicationInfo(pkg, 0)).toString();
                } catch (Throwable ignored) { } // the package's name does
                say("CHAT", pkg + " " + name);
                break; // packages sharing a uid share its sound
            }
        }
        say("DONE", "");
    }

    // ---- the phone's own earpiece: the call plays there too, so its volume goes to the lowest meanwhile ----

    private static final Pattern VOLUME = Pattern.compile("volume is (\\d+) in range \\[(\\d+)\\.\\.(\\d+)\\]");

    private static void quiet() {
        try {
            Matcher m = VOLUME.matcher(shell("--get"));
            if (!m.find()) return;
            int now = Integer.parseInt(m.group(1)), low = Integer.parseInt(m.group(2));
            if (now <= low) return;
            synchronized (lock) { if (over) return; volumeBefore = now; }
            shell("--set", String.valueOf(low));
        } catch (Exception ignored) { }
    }

    private static String shell(String... more) throws Exception {
        List<String> cmd = new java.util.ArrayList<>(java.util.Arrays.asList("cmd", "media_session", "volume", "--stream", "0"));
        cmd.addAll(java.util.Arrays.asList(more));
        Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
        StringBuilder out = new StringBuilder();
        BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()));
        for (String l; (l = r.readLine()) != null; ) out.append(l).append('\n');
        p.waitFor();
        return out.toString();
    }

    // ---- the end ----

    // Says why, once, gives the phone its call back, and exits. Everything ends here.
    private static void finish(String kind, String code, String text) {
        Audio a;
        int volume;
        synchronized (lock) {
            if (over) return;
            over = true;
            a = audio;
            volume = volumeBefore;
        }
        say(kind, code + " " + text);
        daemon("bye", new Runnable() { public void run() { sleep(3000); Runtime.getRuntime().halt(1); } }); // a stuck audio server
        if (volume >= 0) try { shell("--set", String.valueOf(volume)); } catch (Exception ignored) { }
        if (a != null) a.close();
        System.exit(0);
    }

    private static final class Refused extends Exception {
        final String code;
        Refused(String code, String text) { super(text); this.code = code; }
    }

    private static synchronized void say(String kind, String text) {
        String line = (kind + " " + text).replaceAll("[\\p{Cntrl}]", " ").trim();
        System.out.println(line.length() > 600 ? line.substring(0, 600) : line);
        System.out.flush();
    }

    private static String cause(Throwable e) {
        while (e instanceof InvocationTargetException && e.getCause() != null) e = e.getCause();
        while (e.getCause() != null) e = e.getCause();
        return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
    }

    private static AudioRecord started(AudioRecord r) throws IOException {
        if (r.getState() == AudioRecord.STATE_INITIALIZED) r.startRecording();
        if (r.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException("it didn't start");
        return r;
    }

    private static AudioTrack started(AudioTrack t) throws IOException {
        if (t.getState() == AudioTrack.STATE_INITIALIZED) t.play();
        if (t.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) throw new IOException("it didn't start");
        return t;
    }

    private static void stop(AudioRecord r) {
        if (r == null) return;
        try { r.stop(); } catch (Exception ignored) { }
        r.release();
    }

    private static void stop(AudioTrack t) {
        if (t == null) return;
        try { t.stop(); } catch (Exception ignored) { }
        t.release();
    }

    private static AudioFormat pcm(int channels) {
        return new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(channels).build();
    }

    private static Object service(String name, String stub) throws Exception {
        Object binder = Class.forName("android.os.ServiceManager").getMethod("getService", String.class).invoke(null, name);
        return Class.forName(stub).getMethod("asInterface", IBinder.class).invoke(null, binder);
    }

    private static void hidden(Object on, String name, Class<?> type, Object value) throws Exception {
        on.getClass().getMethod(name, type).invoke(on, value);
    }

    private static boolean zeros(byte[] b, int n) {
        for (int i = 0; i < n; i++) if (b[i] != 0) return false;
        return true;
    }

    private static byte[] unhex(String s) {
        byte[] b = new byte[s.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        return b;
    }

    private static long now() { return System.nanoTime() / 1000000; }

    private static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) { } }

    private static void daemon(String name, Runnable r) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
    }
}
