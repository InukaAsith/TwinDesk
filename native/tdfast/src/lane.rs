// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The input lane in the helper (docs/protocol.md): what shared/inputlane.js's InputLane, MoveTotals,
// MoveApply and LaneDriven do for moves, with the same timings, so a native peer and a JS peer behave
// alike. One thread: a wait for a packet of at most 1 ms (wait.rs) drives the throttle, the tail resends and the pings while
// this side drives or is active; otherwise it sleeps until its next deadline (a ping), at most WAIT_MAX,
// and whatever needs it sooner (a session, driving) wakes it at once (wake()).
// td_move runs on the event tap's thread: a short lock and a send, never a wait.

use crate::play::{Pace, Play, Report};
use crate::wire::*;
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const MOVE_GAP: Duration = Duration::from_millis(2);
const TAILS: [u64; 2] = [8, 24];
const REPORT_EVERY: Duration = Duration::from_millis(100);
// tdv3: in use, a radio is kept from dozing off between two moves (it would hold the next one back until it wakes, up to 100 ms),
// for so long after the last one.
const KEEP_EVERY: Duration = Duration::from_millis(40);
const KEEP_FOR: Duration = Duration::from_secs(30);
const TAILS3: [u64; 4] = [2, 6, 16, 40]; // tdv3: a click or a key that got lost is there again before anybody sees it
const PING_UP: u64 = 100;
const PING_ACTIVE: u64 = 250;
const PING_IDLE: u64 = 1000;
const PING_MISSED: u64 = 50;
const DOWN_AFTER: u64 = 3;
const RESEND_FOR: Duration = Duration::from_secs(3);
const RTT_EVERY: Duration = Duration::from_secs(5);
const FAST: Duration = Duration::from_millis(1); // driving or active: as it always was
const WAIT_MAX: Duration = Duration::from_secs(1); // idle: the longest sleep (a lost wake costs at most this)

/// What the lane tells the helper (outside the lock).
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    /// Driven: a delta to inject (speed applied; deduplicated; in order with the events).
    Move(f64, f64),
    /// An event from the lane: its JSON with "es" in it.
    Event(Vec<u8>),
    /// Up, with the rtt (ms): when it comes up, then again every RTT_EVERY with the latest.
    Up(f64),
    Down,
    /// A shared controller's state: its number, its 12 bytes.
    Pad(u32, Vec<u8>),
}

pub type Sink = Box<dyn Fn(Out) + Send + Sync>;

struct Session {
    keys: Keys,
    peer: SocketAddr,
    qos: Option<crate::qos::Flow>, // Windows: the voice flow to peer (qos.rs)
    seq: u64,
    win: ReplayWindow,
    up: bool,
    rtt_ms: f64,
    rtt_told: Option<Instant>,
    last_pong: Option<Instant>,
    ping_every: u64,
    ping_from: Instant, // since when it pings every ping_every (pong_late)
    next_ping: Instant,
    // driving
    drive_route: u32,
    mn: u32,
    cx: f64,
    cy: f64,
    es: u32,
    keep: usize, // events in a packet: the newest, and those before it again
    wait_es: u32, // the last event a move waits for on the other side: every one, or with fence_free only some
    mv: Option<Move>,
    move_at: Option<Instant>,
    move_due: Option<Instant>,
    move_tails: Vec<Instant>,
    events: VecDeque<(u32, Vec<u8>)>,
    event_tails: Vec<Instant>,
    // driven
    d_route: u32,
    speed: f64,
    hold: bool,
    held_d: (f64, f64),
    ma_mn: u32,
    ma_cx: f64,
    ma_cy: f64,
    done: u32,
    held: Option<Came>,
    early: Option<Came>,
    v3: V3,
}

// A move that came, and for tdv3 when it was made and when it came (ms, each by its own clock).
#[derive(Clone, Copy)]
struct Came {
    m: Move,
    when: Option<(f64, f64, bool)>, // made, came, fresh (not a copy)
}

// tdv3 (play.rs): only when both sides know it.
#[derive(Default)]
struct V3 {
    on: bool,
    pace: Pace,
    play: Play,
    made: u64, // mv was: us
    told: Option<Instant>,    // the last REPORT
    news: u32,                // moves since
    sent: Option<Instant>,    // anything
    used: Option<Instant>,    // the last move, either way
}

pub struct Lane {
    sock: Option<Arc<UdpSocket>>,
    sock4: Option<Arc<UdpSocket>>, // Windows and the Mac: IPv4 on the same port (make_socket)
    v6: bool,
    port: u16,
    active: bool,
    sess: Option<Session>,
    sink: Option<Arc<Sink>>,
    loss: f64,
    rng: u64,
    epoch: Instant,
    pub sent: u64,
    pub received: u64,
    busy: Arc<AtomicU32>, // calls of the sink on their way (settle)
    closed: bool, // close_lane(): its thread ends and its socket goes
}

// No PONG for DOWN_AFTER pings, counted from when it began to ping this often: pinging faster from now
// on (idle -> driving), the last PONG still belongs to the slower pings, and a healthy lane would go
// down just as the pointer crosses over. Never longer than an idle lane waits. The same as
// inputlane.js _pongLate.
fn pong_late(s: &Session, now: Instant) -> bool {
    let over = |t: Instant, every: u64| now.duration_since(t) > Duration::from_millis(DOWN_AFTER * every + 50);
    s.last_pong.map_or(true, |t| over(t.max(s.ping_from), s.ping_every) || over(t, PING_IDLE))
}

fn now_us(epoch: Instant) -> u64 {
    epoch.elapsed().as_micros() as u64
}

impl Lane {
    fn new() -> Self {
        let loss = std::env::var("TWINDESK_LANE_LOSS").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
        Lane {
            sock: None, sock4: None, v6: true, port: 0, active: false, sess: None, sink: None, busy: Arc::new(AtomicU32::new(0)), loss,
            rng: 0x9E3779B97F4A7C15 ^ (std::process::id() as u64), epoch: Instant::now(), sent: 0, received: 0, closed: false,
        }
    }

    fn rand(&mut self) -> f64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        (self.rng >> 11) as f64 / (1u64 << 53) as f64
    }

    fn target(&self, ip: &str) -> Option<IpAddr> {
        let ip = ip.trim_start_matches("::ffff:");
        let ip = ip.split('%').next().unwrap_or(ip);
        match ip.parse::<IpAddr>().ok()? {
            IpAddr::V4(v4) => Some(if self.v6 && self.sock4.is_none() { IpAddr::V6(v4.to_ipv6_mapped()) } else { IpAddr::V4(v4) }),
            IpAddr::V6(v6) => if self.v6 { Some(IpAddr::V6(v6)) } else { None },
        }
    }

    // The socket that reaches peer: the IPv4 one for an IPv4 peer when there are two.
    fn sock_for(&self, peer: SocketAddr) -> Option<Arc<UdpSocket>> {
        match &self.sock4 {
            Some(s4) if peer.is_ipv4() => Some(s4.clone()),
            _ => self.sock.clone(),
        }
    }

    fn send(&mut self, typ: u8, body: &[u8]) {
        let peer = match &self.sess { Some(s) => s.peer, None => return };
        let (sock, s) = match (self.sock_for(peer), &mut self.sess) {
            (Some(sock), Some(s)) => (sock, s),
            _ => return,
        };
        s.seq += 1;
        s.v3.sent = Some(Instant::now());
        let pkt = seal(&s.keys.tx, typ, s.seq, body);
        if self.loss > 0.0 && self.rand() < self.loss {
            return;
        }
        self.sent += 1;
        let _ = sock.send_to(&pkt, peer);
    }

    // Driving or active: the 1 ms loop, which the throttle and the tails need.
    fn fast(&self) -> bool {
        self.active || self.sess.as_ref().map_or(false, |s| s.drive_route != 0)
    }

    // How long the lane thread may sleep in recv: 1 ms while fast, else until the next deadline.
    fn wait(&self, now: Instant) -> Duration {
        let s = match &self.sess { Some(s) => s, None => return WAIT_MAX };
        if self.fast() {
            return FAST;
        }
        let mut at = s.next_ping;
        for t in s.move_due.iter().chain(s.move_tails.iter()).chain(s.event_tails.iter()) {
            if *t < at {
                at = *t;
            }
        }
        at.saturating_duration_since(now).clamp(FAST, WAIT_MAX)
    }

    // The lane thread(s) out of recv now: a byte to our own port (not a packet: open() drops it).
    fn wake(&self) {
        for s in [&self.sock, &self.sock4].into_iter().flatten() {
            if let Ok(a) = s.local_addr() {
                let to: SocketAddr = if a.is_ipv6() { (Ipv6Addr::LOCALHOST, a.port()).into() } else { (Ipv4Addr::LOCALHOST, a.port()).into() };
                if s.send_to(&[0u8], to).is_err() && a.is_ipv6() {
                    let _ = s.send_to(&[0u8], SocketAddr::new(IpAddr::V6(Ipv4Addr::LOCALHOST.to_ipv6_mapped()), a.port()));
                }
            }
        }
    }

    fn set_up(&mut self, up: bool, out: &mut Vec<Out>) {
        let active = self.active;
        let s = match &mut self.sess { Some(s) => s, None => return };
        let now = Instant::now();
        if s.up == up {
            // Up again every RTT_EVERY with the latest rtt: the helpers pass it on, and Node's [link] line has it.
            if up && s.rtt_told.map_or(true, |t| now.duration_since(t) >= RTT_EVERY) {
                s.rtt_told = Some(now);
                out.push(Out::Up(s.rtt_ms));
            }
            return;
        }
        s.up = up;
        s.ping_every = if up { if active { PING_ACTIVE } else { PING_IDLE } } else { PING_UP };
        s.ping_from = now;
        s.next_ping = now; // a ping at once, as the JS _pingLoop
        if up {
            s.rtt_told = Some(now);
        }
        out.push(if up { Out::Up(s.rtt_ms) } else { Out::Down });
    }

    fn ping(&mut self, now: Instant, out: &mut Vec<Out>) {
        let (up, overdue) = match &self.sess {
            Some(s) => (s.up, pong_late(s, now)),
            None => return,
        };
        if up && overdue {
            self.set_up(false, out);
        }
        let t = now_us(self.epoch);
        self.send(PING, &t.to_le_bytes());
        let active = self.active;
        let resend = match &self.sess {
            Some(s) if s.up && active => match (s.mv, s.move_at) {
                (Some(m), Some(at)) if now.duration_since(at) < RESEND_FOR => Some(m),
                _ => None,
            },
            _ => None,
        };
        if resend.is_some() {
            self.send_move(true);
        }
        if let Some(s) = &mut self.sess {
            // In use and the last one wasn't answered: asked more often, so that a few lost in a row on a bad Wi-Fi don't end it.
            let missed = active && s.up && s.last_pong.map_or(false, |t| now.duration_since(t.max(s.ping_from)) > Duration::from_millis(s.ping_every));
            s.next_ping = now + Duration::from_millis(if missed { PING_MISSED } else { s.ping_every });
        }
    }

    fn flush_move(&mut self, now: Instant) {
        match &mut self.sess {
            Some(s) => {
                s.move_due = None;
                if s.mv.is_none() {
                    return;
                }
                s.move_at = Some(now);
                let tails: &[u64] = if s.v3.on { &TAILS3 } else { &TAILS };
                s.move_tails = tails.iter().map(|ms| now + Duration::from_millis(*ms)).collect();
            }
            None => return,
        }
        self.send_move(false);
    }

    // The latest totals; again: they may be there already.
    fn send_move(&mut self, again: bool) {
        let (m, v3) = match &self.sess { Some(Session { mv: Some(m), v3, .. }) => (*m, v3.on.then_some(v3.made)), _ => return };
        match v3 {
            Some(made) => self.send(MOVE3, &encode_move3(&m, made, again)),
            None => self.send(MOVE, &encode_move(&m)),
        }
    }

    // tdv3, each time the thread looks: what's to be shown by now, how the network is, and a radio kept awake.
    fn tick3(&mut self, now: Instant, out: &mut Vec<Out>) {
        let at = now_us(self.epoch) as f64 / 1000.0;
        let s = match &mut self.sess { Some(s) if s.v3.on => s, _ => return };
        if s.v3.play.busy() {
            s.show(at, out);
        }
        let over = |t: Option<Instant>, d: Duration| t.map_or(true, |t| now.duration_since(t) >= d);
        let report = if s.v3.news >= 8 && over(s.v3.told, REPORT_EVERY) { s.v3.play.report() } else { None };
        if let Some(r) = report {
            s.v3.news = 0;
            s.v3.told = Some(now);
            let mut b = [0u8; 8];
            b[..4].copy_from_slice(&r.half.to_le_bytes());
            b[4..].copy_from_slice(&r.most.to_le_bytes());
            return self.send(REPORT, &b);
        }
        if s.up && (s.drive_route != 0 || s.d_route != 0) && !over(s.v3.used, KEEP_FOR) && over(s.v3.sent, KEEP_EVERY) {
            self.send(KEEP, &[]);
        }
    }

    fn send_events(&mut self) {
        let body = match &mut self.sess {
            Some(s) => encode_newest(s.events.make_contiguous(), s.keep),
            None => None,
        };
        if let Some(b) = body {
            self.send(EVENTS, &b);
        }
    }

    /// Timers due: the throttled move, the tails, the ping.
    fn tick(&mut self, now: Instant, out: &mut Vec<Out>) {
        let (due, mtail, etail, ping) = match &mut self.sess {
            Some(s) => {
                let due = s.move_due.map_or(false, |t| now >= t);
                let mt = s.move_tails.first().map_or(false, |t| now >= *t);
                if mt { s.move_tails.remove(0); }
                let et = s.event_tails.first().map_or(false, |t| now >= *t);
                if et { s.event_tails.remove(0); }
                (due, mt, et, now >= s.next_ping)
            }
            None => return,
        };
        if due {
            self.flush_move(now);
        }
        if mtail {
            self.send_move(true);
        }
        if etail {
            self.send_events();
        }
        if ping {
            self.ping(now, out);
        }
        self.tick3(now, out);
    }

    fn packet(&mut self, pkt: &[u8], from: SocketAddr, out: &mut Vec<Out>) {
        let reply = self.sock_for(from);
        let (typ, body) = {
            let s = match &mut self.sess { Some(s) => s, None => return };
            let (typ, seq, body) = match open(&s.keys.rx, pkt) { Some(p) => p, None => return };
            if !s.win.ok(seq) {
                return;
            }
            s.win.mark(seq);
            if s.peer != from {
                s.peer = from; // the lane follows a switch between Wi-Fi and cable
                if let Some(sock) = &reply {
                    s.qos = None;
                    s.qos = crate::qos::Flow::add(sock, from);
                }
            }
            (typ, body)
        };
        self.received += 1;
        match typ {
            PING if body.len() == 8 => self.send(PONG, &body),
            PONG if body.len() == 8 => {
                let t = u64::from_le_bytes(body[..8].try_into().unwrap());
                let rtt = (now_us(self.epoch) as f64 - t as f64) / 1000.0;
                if let Some(s) = &mut self.sess {
                    if (0.0..10000.0).contains(&rtt) {
                        s.rtt_ms = rtt;
                    }
                    s.last_pong = Some(Instant::now());
                }
                self.set_up(true, out);
            }
            MOVE => {
                if let Some(m) = decode_move(&body) {
                    if let Some(s) = &mut self.sess {
                        s.driven_move(Came { m, when: None }, out);
                    }
                }
            }
            MOVE3 => {
                let came = now_us(self.epoch) as f64 / 1000.0;
                if let (Some((m, made, again)), Some(s)) = (decode_move3(&body), &mut self.sess) {
                    s.v3.news += !again as u32;
                    if !again {
                        s.v3.used = Some(Instant::now());
                    }
                    s.driven_move(Came { m, when: Some((made as f64 / 1000.0, came, !again)) }, out);
                }
            }
            REPORT if body.len() == 8 => {
                let f = |o: usize| f32::from_le_bytes(body[o..o + 4].try_into().unwrap());
                if let Some(s) = &mut self.sess {
                    s.v3.pace.report(Report { half: f(0), most: f(4) });
                }
            }
            EVENTS => {
                for (es, json) in decode_events(&body) {
                    if let Some(j) = with_es(&json, es) {
                        out.push(Out::Event(j));
                    }
                }
            }
            PAD if body.len() == PAD_BODY || body.len() == PAD_MOTION => out.push(Out::Pad(u32::from_le_bytes(body[..4].try_into().unwrap()), body[4..].to_vec())),
            _ => {}
        }
    }
}

// {"es":N, …the event's fields} (the JSON lane copy, as inputlane.js's decodeEvents gives it).
fn with_es(json: &[u8], es: u32) -> Option<Vec<u8>> {
    if json.len() < 2 || json[0] != b'{' || json[json.len() - 1] != b'}' {
        return None;
    }
    let rest = &json[1..];
    let mut v = format!("{{\"es\":{es}").into_bytes();
    if rest != b"}" {
        v.push(b',');
    }
    v.extend_from_slice(rest);
    Some(v)
}

// A 256th of a pixel: steps that are whole numbers of those add up to where they should end, without a rounding left over.
fn even(v: f64) -> f64 {
    (v * 256.0).round() / 256.0
}

impl Session {
    // LaneDriven.move: totals for this crossing, after the event they name.
    fn driven_move(&mut self, c: Came, out: &mut Vec<Out>) {
        let m = c.m;
        if m.route != self.d_route {
            if m.route > self.d_route && self.early.map_or(true, |e| e.m.route != m.route || m.mn > e.m.mn) {
                self.early = Some(c);
            }
            return;
        }
        if m.es > self.done {
            if self.held.map_or(true, |h| m.mn > h.m.mn) {
                self.held = Some(c);
            }
            return;
        }
        if let (Some((made, came, fresh)), true) = (c.when, self.v3.on) {
            if m.mn > self.ma_mn {
                self.ma_mn = m.mn;
                self.v3.play.take(came, made, m.mn, m.cx, m.cy, fresh);
                self.show(came, out);
            }
            return;
        }
        if let Some((dx, dy)) = self.take(m) {
            self.inject(dx, dy, out);
        }
    }

    // tdv3: the pointer to where it should be by now.
    fn show(&mut self, now: f64, out: &mut Vec<Out>) {
        let (x, y) = self.v3.play.at(now);
        let (x, y) = if self.v3.play.busy() { (even(x), even(y)) } else { (x, y) }; // on the way; at its end, what the mouse said
        let (dx, dy) = ((x - self.ma_cx) * self.speed, (y - self.ma_cy) * self.speed);
        self.ma_cx = x;
        self.ma_cy = y;
        if dx != 0.0 || dy != 0.0 {
            self.inject(dx, dy, out);
        }
    }

    // MoveApply.take: what's new in a total, once (only a newer mn counts), speed applied.
    fn take(&mut self, m: Move) -> Option<(f64, f64)> {
        // tdv3: the newest may have come and not be shown yet. A click is at that one's place: there now.
        let waits = self.v3.play.busy() && m.mn == self.ma_mn;
        if m.route != self.d_route {
            return None;
        }
        if m.mn < self.ma_mn && self.v3.play.busy() { // newer ones came, and the pointer may not be as far as this one yet
            let (x, y) = self.v3.play.reach(m.mn, m.cx, m.cy)?;
            let d = ((x - self.ma_cx) * self.speed, (y - self.ma_cy) * self.speed);
            self.ma_cx = x;
            self.ma_cy = y;
            return if d.0 == 0.0 && d.1 == 0.0 { None } else { Some(d) };
        }
        if m.mn <= self.ma_mn && !waits {
            return None;
        }
        self.v3.play.jump(m.mn, m.cx, m.cy);
        let d = ((m.cx - self.ma_cx) * self.speed, (m.cy - self.ma_cy) * self.speed);
        self.ma_mn = m.mn;
        self.ma_cx = m.cx;
        self.ma_cy = m.cy;
        if d.0 == 0.0 && d.1 == 0.0 { None } else { Some(d) }
    }

    fn inject(&mut self, dx: f64, dy: f64, out: &mut Vec<Out>) {
        if self.hold {
            self.held_d.0 += dx;
            self.held_d.1 += dy;
        } else {
            out.push(Out::Move(dx, dy));
        }
    }
}

// ---- the lanes of the process ----
// Lane 0 is the one-to-one app's (the API without an id). The multi-device apps make one per device
// (its session's lane, #273), each with its own socket and thread. The tap's moves and fences go on
// the lane that drives (drive_reset with a route): one at a time, as there's one pointer.

type Shared = Arc<Mutex<Lane>>;
static LANES: OnceLock<Mutex<HashMap<u32, Shared>>> = OnceLock::new();
static DRIVE: AtomicU32 = AtomicU32::new(0);

fn lanes() -> &'static Mutex<HashMap<u32, Shared>> {
    LANES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lane(id: u32) -> Shared {
    let mut m = lanes().lock().unwrap_or_else(|e| e.into_inner());
    m.entry(id).or_insert_with(|| Arc::new(Mutex::new(Lane::new()))).clone()
}

fn with_lane<R>(l: &Shared, f: impl FnOnce(&mut Lane, &mut Vec<Out>) -> R) -> R {
    let mut out = Vec::new();
    let (r, sink) = {
        let mut g = l.lock().unwrap_or_else(|e| e.into_inner());
        let r = f(&mut g, &mut out);
        let sink = if out.is_empty() { None } else { g.sink.clone() };
        (r, sink.map(|s| (s, g.busy.clone(), g.busy.fetch_add(1, Ordering::AcqRel))))
    };
    if let Some((sink, busy, _)) = sink {
        for o in out {
            sink(o);
        }
        busy.fetch_sub(1, Ordering::AcqRel);
    }
    r
}

// A lane by id; one not bound (or closed already) answers as a lane with no session would, and
// isn't made (lane 0 always is, as before).
fn with<R>(id: u32, f: impl FnOnce(&mut Lane, &mut Vec<Out>) -> R) -> R {
    let l = if id == 0 { Some(lane(0)) } else { lanes().lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned() };
    match l {
        Some(l) => with_lane(&l, f),
        None => with_lane(&Arc::new(Mutex::new(Lane::new())), f),
    }
}

// The lane's socket: dual-stack where it can be, IPv4 otherwise. On Windows and the Mac, an IPv6-only socket and an IPv4 one on
// the same port instead: qWAVE (qos.rs) can't put a dual-stack socket's IPv4 in a flow, and macOS gives a dual-stack socket a
// port that another program has on IPv4, which then gets the lane's packets (test/ports.js: 51 of 900).
fn make_socket() -> Option<(UdpSocket, bool, Option<UdpSocket>)> {
    use socket2::{Domain, Protocol, Socket, Type};
    #[cfg(any(windows, target_os = "macos"))]
    for _ in 0..8 {
        let v6 = match Socket::new(Domain::IPV6, Type::DGRAM, Some(Protocol::UDP)) { Ok(s) => s, Err(_) => break };
        if v6.set_only_v6(true).is_err() || v6.bind(&SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 0).into()).is_err() {
            break;
        }
        let port = match v6.local_addr().ok().and_then(|a| a.as_socket()) { Some(a) => a.port(), None => break };
        let v4 = match Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) { Ok(s) => s, Err(_) => break };
        if v4.bind(&SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), port).into()).is_ok() {
            return Some((tune(v6, true), true, Some(tune(v4, false))));
        } // that port is taken on IPv4: another one
    }
    let v6 = Socket::new(Domain::IPV6, Type::DGRAM, Some(Protocol::UDP)).ok().and_then(|s| {
        s.set_only_v6(false).ok()?;
        s.bind(&SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 0).into()).ok()?;
        Some(s)
    });
    let (s, is6) = match v6 {
        Some(s) => (s, true),
        None => {
            let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
            s.bind(&SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0).into()).ok()?;
            (s, false)
        }
    };
    Some((tune(s, is6), is6, None))
}

fn tune(s: socket2::Socket, is6: bool) -> UdpSocket {
    let _ = s.set_send_buffer_size(256 * 1024);
    // DSCP EF (voice): Wi-Fi's WMM voice queue sends input ahead of screen video and files. Best effort.
    let _ = s.set_tos(0xB8);
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    if is6 {
        let _ = s.set_tclass_v6(0xB8);
    }
    let _ = is6; // Windows: qWAVE instead (qos.rs)
    let _ = s.set_read_timeout(Some(FAST));
    s.into()
}

fn run(me: Shared, sock: Arc<UdpSocket>) {
    let mut buf = [0u8; 2048];
    crate::prio::urgent();
    let mut wait = crate::wait::Wait::new(&sock, FAST);
    let mut most = FAST;
    loop {
        let got = wait.packet(&sock, &mut buf, most);
        let next = with_lane(&me, |l, out| {
            if l.closed {
                return None;
            }
            if let Some((n, from)) = got {
                if n <= MAX_PACKET {
                    l.packet(&buf[..n], from, out);
                }
            }
            let now = Instant::now();
            l.tick(now, out);
            Some(l.wait(now))
        });
        most = match next { Some(n) => n, None => return }; // closed: the socket goes with this thread
    }
}

// ---- the API (ffi.rs wraps it for C) ----

/// The socket (once, dual-stack where it can be) and its thread: the port, 0 when there's none.
pub fn bind_lane(id: u32) -> u16 {
    let me = lane(id);
    with_lane(&me.clone(), |l, _| {
        if l.port != 0 {
            return l.port;
        }
        let (s, v6, s4) = match make_socket() { Some(x) => x, None => return 0 };
        let port = s.local_addr().map(|a| a.port()).unwrap_or(0);
        let s = Arc::new(s);
        l.sock = Some(s.clone());
        l.v6 = v6;
        l.port = port;
        let m1 = me.clone();
        std::thread::Builder::new().name("tdfast-lane".into()).spawn(move || run(m1, s)).ok();
        if let Some(s4) = s4 {
            let s4 = Arc::new(s4);
            l.sock4 = Some(s4.clone());
            let m2 = me.clone();
            std::thread::Builder::new().name("tdfast-lane4".into()).spawn(move || run(m2, s4)).ok();
        }
        port
    })
}

pub fn set_sink_lane(id: u32, sink: Option<Sink>) {
    with(id, |l, _| l.sink = sink.map(Arc::new));
}

/// A session: role "host" | "guest", the welcome's key (64 hex), the peer's address. false: can't.
pub fn start_lane(id: u32, role: &str, key_hex: &str, ip: &str, port: u16) -> bool {
    with(id, |l, out| {
        let key = match hex32(key_hex) { Some(k) => k, None => return false };
        let addr = match l.target(ip) { Some(a) => a, None => return false };
        if l.sock.is_none() || port == 0 {
            return false;
        }
        stop_in(l, out);
        let now = Instant::now();
        let peer = SocketAddr::new(addr, port);
        let qos = l.sock_for(peer).and_then(|sock| crate::qos::Flow::add(&sock, peer));
        l.sess = Some(Session {
            keys: derive_keys(&key, if role == "host" { "host" } else { "guest" }),
            peer, qos, seq: 0, win: ReplayWindow::new(), up: false, rtt_ms: -1.0, rtt_told: None, last_pong: None,
            ping_every: PING_UP, ping_from: now, next_ping: now,
            drive_route: 0, mn: 0, cx: 0.0, cy: 0.0, es: 0, keep: EVENTS_KEEP, wait_es: 0, mv: None, move_at: None, move_due: None, move_tails: vec![],
            events: VecDeque::new(), event_tails: vec![],
            d_route: 0, speed: 1.0, hold: false, held_d: (0.0, 0.0), ma_mn: 0, ma_cx: 0.0, ma_cy: 0.0, done: 0, held: None, early: None, v3: V3::default(),
        });
        l.ping(now, out);
        l.wake();
        true
    })
}

fn stop_in(l: &mut Lane, out: &mut Vec<Out>) {
    if let Some(s) = l.sess.take() {
        if s.up {
            out.push(Out::Down);
        }
    }
}

/// tdv3 (play.rs, docs/protocol.md) from now on: both sides said that they know it. After start_lane.
pub fn v3_lane(id: u32, on: bool) {
    with(id, |l, _| if let Some(s) = &mut l.sess { s.v3.on = on });
}

/// The session ended: no keys, no pings; the socket stays for the next one.
pub fn stop_lane(id: u32) {
    with(id, |l, out| stop_in(l, out));
}

pub fn is_up_lane(id: u32) -> bool {
    with(id, |l, _| l.sess.as_ref().map_or(false, |s| s.up))
}

pub fn rtt_ms_lane(id: u32) -> f64 {
    with(id, |l, _| l.sess.as_ref().map_or(-1.0, |s| s.rtt_ms))
}

pub fn active_lane(id: u32, on: bool) {
    with(id, |l, _| {
        if l.active == on {
            return;
        }
        l.active = on;
        if let Some(s) = &mut l.sess {
            if s.up {
                s.ping_every = if on { PING_ACTIVE } else { PING_IDLE };
                s.ping_from = Instant::now();
                s.next_ping = s.ping_from;
            }
        }
        l.wake();
    })
}

/// Driving from this crossing (route 0: not driving).
pub fn drive_reset_lane(id: u32, route: u32) {
    if route != 0 {
        DRIVE.store(id, Ordering::SeqCst);
    }
    with(id, |l, _| {
        if let Some(s) = &mut l.sess {
            s.drive_route = route;
            s.mn = 0;
            s.cx = 0.0;
            s.cy = 0.0;
            s.mv = None;
            s.move_due = None;
            s.move_tails.clear();
        }
        if route != 0 {
            l.wake();
        }
    })
}

/// A move while driving: (sent on the lane, the totals). None: not driving on a lane (as always).
pub fn move_by(dx: f64, dy: f64) -> Option<(bool, Move)> {
    with(DRIVE.load(Ordering::SeqCst), |l, _| {
        let now = Instant::now();
        let made = now_us(l.epoch);
        let (up, m, flush_now) = {
            let s = l.sess.as_mut()?;
            if s.drive_route == 0 {
                return None;
            }
            s.mn += 1;
            s.cx += dx;
            s.cy += dy;
            let m = Move { route: s.drive_route, mn: s.mn, es: s.wait_es, cx: s.cx, cy: s.cy };
            if !s.up {
                return Some((false, m));
            }
            s.mv = Some(m);
            // Due already: from here, not when the lane's thread wakes. Its 1 ms is 4 to 8 on a Linux with a 250 Hz tick.
            s.v3.made = made;
            s.v3.used = Some(now);
            let gap = if s.v3.on { Duration::from_secs_f64(s.v3.pace.gap() / 1000.0) } else { MOVE_GAP };
            let flush_now = s.move_at.map_or(true, |at| now.duration_since(at) >= gap);
            if !flush_now && s.move_due.is_none() {
                s.move_due = s.move_at.map(|at| at + gap);
            }
            (true, m, flush_now)
        };
        if flush_now {
            l.flush_move(now);
        }
        Some((up, m))
    })
}

/// A click, key, wheel or gesture while driving: its event number and fence (where the moves took the
/// pointer). None: no session.
pub fn fence() -> Option<(u32, Move)> {
    fence_for(true)
}

/// fence(), for an event the moves after it don't wait for (a key, a scroll): lost on the way, it doesn't hold the pointer up.
pub fn fence_free() -> Option<(u32, Move)> {
    fence_for(false)
}

fn fence_for(waits: bool) -> Option<(u32, Move)> {
    with(DRIVE.load(Ordering::SeqCst), |l, _| {
        let s = l.sess.as_mut()?;
        s.es += 1;
        if waits {
            s.wait_es = s.es;
        } else {
            s.keep = EVENTS_KEEP_FREE;
        }
        Some((s.es, Move { route: s.drive_route, mn: s.mn, es: s.es, cx: s.cx, cy: s.cy }))
    })
}

/// An event (its JSON without es; es from fence()) on the lane, with the few before it.
pub fn send_event_lane(id: u32, json: &[u8], es: u32) {
    with(id, |l, _| {
        if json.len() > MAX_PACKET - HDR - TAG - 7 {
            return; // too big: its WSS copy is enough
        }
        let now = Instant::now();
        match &mut l.sess {
            Some(s) if s.up => {
                s.events.push_back((es, json.to_vec()));
                while s.events.len() > s.keep {
                    s.events.pop_front();
                }
                let tails: &[u64] = if s.v3.on { &TAILS3 } else { &TAILS };
                s.event_tails = tails.iter().map(|ms| now + Duration::from_millis(*ms)).collect();
            }
            _ => return,
        }
        l.send_events();
        if !l.fast() {
            l.wake(); // its tails are due in 8 ms
        }
    })
}

/// A shared controller's state. False: the lane isn't up.
pub fn send_pad_lane(id: u32, n: u32, state: &[u8]) -> bool {
    with(id, |l, _| {
        if (state.len() != PAD_BODY - 4 && state.len() != PAD_MOTION - 4) || !l.sess.as_ref().map_or(false, |s| s.up) {
            return false;
        }
        let mut b = n.to_le_bytes().to_vec();
        b.extend_from_slice(state);
        l.send(PAD, &b);
        true
    })
}

/// Driven by this crossing (kvm.take), with this speed; route 0: not driven.
pub fn driven_lane(id: u32, route: u32, speed: f64) {
    with(id, |l, out| {
        if let Some(s) = &mut l.sess {
            s.d_route = route;
            s.speed = if speed.is_finite() && speed > 0.0 { speed } else { 1.0 };
            s.ma_mn = 0;
            s.ma_cx = 0.0;
            s.ma_cy = 0.0;
            s.v3.play.reset();
            s.v3.used = Some(Instant::now());
            s.held = None;
            s.hold = false;
            s.held_d = (0.0, 0.0);
            if let Some(e) = s.early.take() {
                if e.m.route == route {
                    s.driven_move(e, out);
                }
            }
        }
    })
}

/// Hold the moves (a drag from the other computer starts where the pointer came in): summed, then
/// injected as one when it ends.
pub fn hold_lane(id: u32, on: bool) {
    with(id, |l, out| {
        if let Some(s) = &mut l.sess {
            s.hold = on;
            if !on && (s.held_d.0 != 0.0 || s.held_d.1 != 0.0) {
                out.push(Out::Move(s.held_d.0, s.held_d.1));
                s.held_d = (0.0, 0.0);
            }
        }
    })
}

/// A fence (an event's, or a WSS k.mm's totals): the delta to inject first (speed applied), if any.
pub fn fence_apply_lane(id: u32, route: u32, mn: u32, cx: f64, cy: f64) -> Option<(f64, f64)> {
    with(id, |l, _| {
        let s = l.sess.as_mut()?;
        let d = s.take(Move { route, mn, es: 0, cx, cy })?;
        if s.hold {
            s.held_d.0 += d.0;
            s.held_d.1 += d.1;
            return None;
        }
        Some(d)
    })
}

/// After a fence: a move counted as taken may still be on its way to the sink, from the lane's own thread. This waits for it
/// (it's a few microseconds, and never more than 20 ms). Not from inside the sink.
pub fn settle_lane(id: u32) {
    let busy = with(id, |l, _| l.busy.clone());
    let from = Instant::now();
    while busy.load(Ordering::Acquire) > 0 && from.elapsed() < Duration::from_millis(20) {
        std::thread::yield_now();
    }
}

/// Every event up to es is through (after it was injected): a move that waited for it goes now.
pub fn done_lane(id: u32, es: u32) {
    with(id, |l, out| {
        if let Some(s) = &mut l.sess {
            if es > s.done {
                s.done = es;
            }
            if let Some(h) = s.held {
                if h.m.es <= s.done {
                    s.held = None;
                    s.driven_move(h, out);
                }
            }
        }
    })
}

pub fn counts_lane(id: u32) -> (u64, u64) {
    with(id, |l, _| (l.sent, l.received))
}

/// A multi-device lane is done with (its device went): the session stops, its thread ends within a
/// second and its socket closes. Lane 0 keeps its socket (close() only stops it).
pub fn close_lane(id: u32) {
    let l = match lanes().lock().unwrap_or_else(|e| e.into_inner()).remove(&id) { Some(l) => l, None => return };
    let _ = DRIVE.compare_exchange(id, 0, Ordering::SeqCst, Ordering::SeqCst);
    with_lane(&l, |l, out| {
        stop_in(l, out);
        l.closed = true;
        l.wake();
    });
}

// Lane 0, the one-to-one app's: the API as it always was.
pub fn bind() -> u16 { bind_lane(0) }
pub fn set_sink(sink: Option<Sink>) { set_sink_lane(0, sink) }
pub fn start(role: &str, key_hex: &str, ip: &str, port: u16) -> bool { start_lane(0, role, key_hex, ip, port) }
pub fn stop() { stop_lane(0) }
pub fn is_up() -> bool { is_up_lane(0) }
pub fn rtt_ms() -> f64 { rtt_ms_lane(0) }
pub fn active(on: bool) { active_lane(0, on) }
pub fn drive_reset(route: u32) { drive_reset_lane(0, route) }
pub fn send_event(json: &[u8], es: u32) { send_event_lane(0, json, es) }
pub fn driven(route: u32, speed: f64) { driven_lane(0, route, speed) }
pub fn hold(on: bool) { hold_lane(0, on) }
pub fn fence_apply(route: u32, mn: u32, cx: f64, cy: f64) -> Option<(f64, f64)> { fence_apply_lane(0, route, mn, cx, cy) }
pub fn done(es: u32) { done_lane(0, es) }
pub fn counts() -> (u64, u64) { counts_lane(0) }

#[cfg(test)]
mod tests {
    use super::*;

    static ONE: Mutex<()> = Mutex::new(()); // one lane drives at a time

    // A fast mouse: the lane never sends new totals more often than every 2 ms, and doesn't wait for its thread either.
    #[test]
    fn moves_go_every_two_ms_whatever_the_tick() {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        peer.set_nonblocking(true).unwrap();
        let key = "ab".repeat(32);
        bind_lane(7);
        assert!(start_lane(7, "guest", &key, "127.0.0.1", peer.local_addr().unwrap().port()));
        with(7, |l, _| {
            let s = l.sess.as_mut().unwrap();
            s.up = true;
            s.last_pong = Some(Instant::now());
        });
        drive_reset_lane(7, 1);
        let keys = derive_keys(&hex32(&key).unwrap(), "host");
        let (begin, mut next, mut news, mut last) = (Instant::now(), Instant::now(), 0, 0);
        let mut buf = [0u8; 2048];
        while begin.elapsed() < Duration::from_millis(400) {
            if Instant::now() >= next {
                next += Duration::from_micros(500);
                move_by(1.0, 0.0);
            }
            while let Ok(n) = peer.recv(&mut buf) {
                if let Some(m) = open(&keys.rx, &buf[..n]).filter(|p| p.0 == MOVE).and_then(|p| decode_move(&p.2)) {
                    if m.mn > last {
                        last = m.mn;
                        news += 1;
                    }
                }
            }
        }
        close_lane(7);
        assert!((80..=201).contains(&news), "{news} of about 200");
    }

    // The last of a few quick moves waits for the lane's own thread: a millisecond or two, on Windows too.
    #[test]
    fn a_lanes_port_is_its_own_on_ipv4_too() {
        let held: Vec<UdpSocket> = (0..150).filter_map(|_| UdpSocket::bind("0.0.0.0:0").ok()).collect();
        let theirs: std::collections::HashSet<u16> = held.iter().map(|s| s.local_addr().unwrap().port()).collect();
        for _ in 0..300 { // few are open at a time: a Mac allows 256
            let (s, _, s4) = make_socket().expect("a socket");
            let port = s.local_addr().unwrap().port();
            assert!(!theirs.contains(&port), "{port} is someone else's on IPv4");
            if let Some(s4) = s4 {
                assert_eq!(s4.local_addr().unwrap().port(), port);
            }
        }
    }

    #[test]
    fn the_last_move_isnt_late() {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        peer.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let key = "cd".repeat(32);
        bind_lane(8);
        assert!(start_lane(8, "guest", &key, "127.0.0.1", peer.local_addr().unwrap().port()));
        with(8, |l, _| {
            let s = l.sess.as_mut().unwrap();
            s.up = true;
            s.last_pong = Some(Instant::now() + Duration::from_secs(5));
        });
        drive_reset_lane(8, 1);
        let keys = derive_keys(&hex32(&key).unwrap(), "host");
        let mut buf = [0u8; 2048];
        let mut took: Vec<f64> = vec![];
        for k in 1..=40 {
            with(8, |l, _| l.sess.as_mut().unwrap().last_pong = Some(Instant::now()));
            let begin = Instant::now();
            move_by(1.0, 0.0);
            move_by(1.0, 0.0);
            loop {
                let n = peer.recv(&mut buf).expect("the last move");
                if let Some(m) = open(&keys.rx, &buf[..n]).filter(|p| p.0 == MOVE).and_then(|p| decode_move(&p.2)) {
                    if m.cx == 2.0 * k as f64 {
                        break;
                    }
                }
            }
            took.push(begin.elapsed().as_secs_f64() * 1000.0);
            std::thread::sleep(Duration::from_millis(5));
        }
        close_lane(8);
        took.sort_by(|a, b| a.total_cmp(b));
        assert!(took[20] < 6.0, "{:.1} ms, most of the time", took[20]);
    }

    // Crossing over late in an idle second: a healthy lane stays up; one that is really gone still goes down.
    #[test]
    fn crossing_late_in_an_idle_second_keeps_the_lane_up() {
        let key = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
        // Nobody answers on the discard port: the PONGs are set by hand.
        let mut l = Lane::new();
        l.sess = Some(Session {
            keys: derive_keys(&hex32(key).unwrap(), "guest"),
            peer: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 9), qos: None, seq: 0, win: ReplayWindow::new(), up: true, rtt_ms: 1.0,
            rtt_told: None, last_pong: None, ping_every: PING_ACTIVE, ping_from: Instant::now(), next_ping: Instant::now(),
            drive_route: 0, mn: 0, cx: 0.0, cy: 0.0, es: 0, keep: EVENTS_KEEP, wait_es: 0, mv: None, move_at: None, move_due: None, move_tails: vec![],
            events: VecDeque::new(), event_tails: vec![],
            d_route: 0, speed: 1.0, hold: false, held_d: (0.0, 0.0), ma_mn: 0, ma_cx: 0.0, ma_cy: 0.0, done: 0, held: None, early: None, v3: V3::default(),
        });
        l.active = true;
        let pong = Instant::now();
        let at = |ms| pong + Duration::from_millis(ms);
        let s = l.sess.as_mut().unwrap();
        s.last_pong = Some(pong);
        s.ping_from = at(950); // crossed over
        assert!(!pong_late(s, at(950 + 800)), "three fast pings to answer");
        assert!(pong_late(s, at(950 + 801)), "then it is late");
        s.ping_from = at(3000); // crossing back and forth doesn't keep a dead lane up
        assert!(pong_late(s, at(3051)), "never longer than an idle lane waits");
        s.ping_from = at(950);
        let mut out = vec![];
        l.ping(at(950), &mut out);
        assert!(l.sess.as_ref().unwrap().up, "healthy: stays up");
        l.ping(at(1950), &mut out);
        assert!(!l.sess.as_ref().unwrap().up, "no answer to the fast pings: down");
    }
}
