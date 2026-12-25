// TwinDesk — GPL-3.0, see LICENSE.
// Phone hop, the part on the phone (hop/twindesk-hop.js starts it over adb, as shell, with
// app_process; nothing is installed). The computer is on this phone's USB cable (USB tethering), and
// another phone with TwinDesk is on this phone's Wi-Fi (its hotspot, or a network both are on). Phones
// connect to a computer, never the other way, and find it by its UDP beacons, which stay on one network:
// the other phone never sees the computer behind this one. Here, on this phone's Wi-Fi:
//   - the computer's beacon (as the computer sent it) goes to every broadcast address and to the
//     neighbours, from this phone's address: the other phone sees the computer at this phone;
//   - a probe from there is answered with that beacon;
//   - the computer's TCP ports (the session's and the file engines') are listened on with the same
//     numbers and forwarded to the computer. The session inside is TwinDesk's own TLS with the pinned
//     certificate: this phone carries bytes and can't read them.
// Nothing goes to the interface the computer is on (it sees itself), nor to mobile data (no broadcast).
// Commands, one JSON object per line on stdin (the launcher's): {"beacon": "<the computer's beacon>"},
// {"fwd": [[port, "host", port], …]} (the whole list each time). stdin closed (the launcher or adb gone):
// it stops. Status lines on stdout.
package com.twindesk.hop;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.json.JSONArray;
import org.json.JSONObject;

public final class Hop {
    static final int DISCOVERY_PORT = 47801;
    static final int BEACON_MS = 2000;
    static final int NEIGH_MS = 10000;

    static volatile String beacon = ""; // the computer's beacon, as it sent it
    static final Map<Integer, Forward> forwards = new HashMap<>(); // listen port → forward
    static volatile DatagramSocket udp;

    public static void main(String[] args) throws Exception {
        say("hop started");
        openUdp();
        Thread b = new Thread(Hop::beaconLoop, "beacon");
        b.setDaemon(true);
        b.start();
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String line;
        while ((line = in.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            try {
                command(new JSONObject(line));
            } catch (Exception e) {
                say("bad command: " + e);
            }
        }
        say("stdin closed, stopping");
        System.exit(0);
    }

    static synchronized void say(String s) {
        System.out.println(s);
        System.out.flush();
    }

    static void command(JSONObject m) {
        if (m.has("beacon")) {
            String b = m.optString("beacon", "");
            boolean was = beacon.isEmpty();
            beacon = b;
            if (was && !b.isEmpty()) say("beacon set");
        }
        if (m.has("fwd")) {
            JSONArray a = m.optJSONArray("fwd");
            Map<Integer, String[]> want = new HashMap<>();
            for (int i = 0; a != null && i < a.length(); i++) {
                JSONArray f = a.optJSONArray(i);
                if (f == null || f.length() < 3) continue;
                int lp = f.optInt(0), tp = f.optInt(2);
                String th = f.optString(1, "");
                if (lp < 1 || lp > 65535 || tp < 1 || tp > 65535 || th.isEmpty()) continue;
                want.put(lp, new String[] { th, String.valueOf(tp) });
            }
            synchronized (forwards) {
                for (Integer p : new ArrayList<>(forwards.keySet())) {
                    Forward f = forwards.get(p);
                    String[] w = want.get(p);
                    if (w == null || !w[0].equals(f.host) || Integer.parseInt(w[1]) != f.port) {
                        f.close();
                        forwards.remove(p);
                        say("fwd " + p + " stopped");
                    }
                }
                for (Map.Entry<Integer, String[]> e : want.entrySet()) {
                    if (forwards.containsKey(e.getKey())) continue;
                    try {
                        Forward f = new Forward(e.getKey(), e.getValue()[0], Integer.parseInt(e.getValue()[1]));
                        forwards.put(e.getKey(), f);
                        say("fwd " + e.getKey() + " -> " + f.host + ":" + f.port);
                    } catch (IOException x) {
                        say("fwd " + e.getKey() + " failed: " + x.getMessage());
                    }
                }
            }
        }
    }

    // The hosts the computer is at (forward targets): their networks are the computer's side.
    static Set<String> targets() {
        Set<String> t = new HashSet<>();
        synchronized (forwards) {
            for (Forward f : forwards.values()) t.add(f.host);
        }
        return t;
    }

    static int toInt(InetAddress a) {
        byte[] b = a.getAddress();
        return ((b[0] & 255) << 24) | ((b[1] & 255) << 16) | ((b[2] & 255) << 8) | (b[3] & 255);
    }

    static boolean sameNet(InetAddress a, InetAddress b, int prefix) {
        if (prefix <= 0) return true;
        int mask = prefix >= 32 ? -1 : ~((1 << (32 - prefix)) - 1);
        return (toInt(a) & mask) == (toInt(b) & mask);
    }

    // This phone's IPv4 networks on the other phone's side: up, not loopback, with a broadcast address
    // (Wi-Fi, a hotspot; not mobile data), and not the computer's.
    static final class Side {
        final String name;
        final InetAddress address, broadcast;
        final int prefix;
        Side(String name, InetAddress address, InetAddress broadcast, int prefix) {
            this.name = name; this.address = address; this.broadcast = broadcast; this.prefix = prefix;
        }
    }

    static List<Side> sides() {
        List<Side> out = new ArrayList<>();
        List<InetAddress> pcs = new ArrayList<>();
        for (String h : targets()) {
            try {
                InetAddress a = InetAddress.getByName(h);
                if (a instanceof Inet4Address && !a.isLoopbackAddress()) pcs.add(a);
            } catch (Exception ignored) { }
        }
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (!(a instanceof Inet4Address) || ia.getBroadcast() == null) continue;
                    boolean pcSide = false;
                    for (InetAddress pc : pcs) if (sameNet(a, pc, ia.getNetworkPrefixLength())) pcSide = true;
                    if (pcSide) continue;
                    out.add(new Side(ni.getName(), a, ia.getBroadcast(), ia.getNetworkPrefixLength()));
                }
            }
        } catch (Exception e) {
            say("interfaces: " + e);
        }
        return out;
    }

    static Side sideOf(InetAddress local) {
        if (!(local instanceof Inet4Address)) return null;
        for (Side s : sides()) if (s.address.equals(local)) return s;
        return null;
    }

    // Probes from the other side are answered on DISCOVERY_PORT when it's free here. TwinDesk on this
    // phone too keeps it, and sharing it (SO_REUSEADDR) would take the app's unicast packets (a
    // computer's invite): then only the beacons, which are enough.
    static void openUdp() {
        try {
            DatagramSocket s = new DatagramSocket(null);
            s.setReuseAddress(false);
            s.setBroadcast(true);
            s.bind(new InetSocketAddress(DISCOVERY_PORT));
            udp = s;
            say("discovery port " + DISCOVERY_PORT + " open");
            Thread r = new Thread(Hop::probeLoop, "probes");
            r.setDaemon(true);
            r.start();
        } catch (IOException e) {
            say("discovery port taken (" + e.getMessage() + "): beacons only");
            try {
                DatagramSocket s = new DatagramSocket();
                s.setBroadcast(true);
                udp = s;
            } catch (IOException x) {
                say("udp: " + x);
            }
        }
    }

    static void probeLoop() {
        byte[] buf = new byte[2048];
        while (true) {
            try {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                udp.receive(p);
                String b = beacon;
                if (b.isEmpty() || targets().isEmpty() || !(p.getAddress() instanceof Inet4Address)) continue;
                JSONObject m;
                try {
                    m = new JSONObject(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
                } catch (Exception e) {
                    continue;
                }
                if (!"probe".equals(m.optString("t"))) continue;
                if (!onSide(p.getAddress())) continue; // the computer's own side: it answers itself
                send(b, p.getAddress(), p.getPort());
            } catch (IOException e) {
                sleep(1000);
            }
        }
    }

    static boolean onSide(InetAddress from) {
        for (Side s : sides()) if (sameNet(s.address, from, s.prefix)) return true;
        return false;
    }

    static void beaconLoop() {
        long lastNeigh = 0;
        List<InetAddress> neigh = new ArrayList<>();
        Set<String> said = new HashSet<>();
        while (true) {
            String b = beacon;
            // Not before the forwards: they say where the computer is, which side is its own.
            if (!b.isEmpty() && udp != null && !targets().isEmpty()) {
                List<Side> ss = sides();
                long now = System.currentTimeMillis();
                if (now - lastNeigh > NEIGH_MS) {
                    neigh = neighbours(ss);
                    lastNeigh = now;
                }
                for (Side s : ss) {
                    send(b, s.broadcast, DISCOVERY_PORT);
                    if (said.add(s.name + s.address)) say("beacon on " + s.name + " " + s.address.getHostAddress() + " (" + s.broadcast.getHostAddress() + ")");
                }
                // Unicast too: a phone with its screen off can drop broadcasts (Discovery.kt).
                for (InetAddress n : neigh) send(b, n, DISCOVERY_PORT);
            }
            sleep(BEACON_MS);
        }
    }

    // The other side's neighbours (ip neigh: the hotspot phone is this phone's gateway there).
    static List<InetAddress> neighbours(List<Side> ss) {
        List<InetAddress> out = new ArrayList<>();
        Set<String> names = new HashSet<>();
        for (Side s : ss) names.add(s.name);
        try {
            Process p = new ProcessBuilder("ip", "-4", "neigh", "show").redirectErrorStream(true).start();
            BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
            String line;
            while ((line = r.readLine()) != null) {
                String[] f = line.trim().split("\\s+");
                // 192.168.43.1 dev wlan0 lladdr aa:bb:… REACHABLE
                if (f.length < 3 || !"dev".equals(f[1]) || !names.contains(f[2]) || line.contains("FAILED")) continue;
                try {
                    InetAddress a = InetAddress.getByName(f[0]);
                    if (a instanceof Inet4Address) out.add(a);
                } catch (Exception ignored) { }
            }
            p.waitFor();
        } catch (Exception ignored) { }
        return out;
    }

    static void send(String text, InetAddress to, int port) {
        try {
            byte[] b = text.getBytes(StandardCharsets.UTF_8);
            udp.send(new DatagramPacket(b, b.length, to, port));
        } catch (IOException ignored) { }
    }

    static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) { }
    }

    // One TCP port: listened on here, each connection copied to host:port. Only connections that came
    // in on the other side's networks (not mobile data, not the computer's own side).
    static final class Forward {
        final String host;
        final int port;
        final ServerSocket server;

        Forward(int listen, String host, int port) throws IOException {
            this.host = host;
            this.port = port;
            server = new ServerSocket();
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(listen), 50);
            Thread t = new Thread(this::accept, "fwd-" + listen);
            t.setDaemon(true);
            t.start();
        }

        void close() {
            try { server.close(); } catch (IOException ignored) { }
        }

        void accept() {
            while (!server.isClosed()) {
                final Socket in;
                try {
                    in = server.accept();
                } catch (IOException e) {
                    if (server.isClosed()) return;
                    sleep(200);
                    continue;
                }
                if (sideOf(in.getLocalAddress()) == null) {
                    try { in.close(); } catch (IOException ignored) { }
                    continue;
                }
                Thread t = new Thread(() -> connect(in), "conn");
                t.setDaemon(true);
                t.start();
            }
        }

        void connect(Socket in) {
            Socket out = new Socket();
            try {
                in.setTcpNoDelay(true); // the session carries the mouse: no batching
                out.setTcpNoDelay(true);
                out.connect(new InetSocketAddress(host, port), 5000);
            } catch (IOException e) {
                say("fwd " + server.getLocalPort() + ": " + host + ":" + port + " unreachable: " + e.getMessage());
                closeBoth(in, out);
                return;
            }
            Thread up = new Thread(() -> pump(in, out), "up");
            up.setDaemon(true);
            up.start();
            pump(out, in);
        }
    }

    // Copies until EOF, then passes the EOF on (half-close); either side failing closes both.
    static void pump(Socket from, Socket to) {
        byte[] buf = new byte[64 * 1024];
        try {
            InputStream i = from.getInputStream();
            OutputStream o = to.getOutputStream();
            int n;
            while ((n = i.read(buf)) >= 0) {
                if (n > 0) o.write(buf, 0, n);
            }
            to.shutdownOutput();
            if (from.isOutputShutdown()) closeBoth(from, to);
        } catch (IOException e) {
            closeBoth(from, to);
        }
    }

    static void closeBoth(Socket a, Socket b) {
        try { a.close(); } catch (IOException ignored) { }
        try { b.close(); } catch (IOException ignored) { }
    }
}
