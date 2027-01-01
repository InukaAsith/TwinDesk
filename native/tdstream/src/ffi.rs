// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// include/tdstream.h: the protocol on a socket. One thread reads, one keeps the time (the pace of the
// packets, resends); whoever has something to send sends it at once from its own thread.
use crate::came;
use crate::lane::{Got, Input, SoundIn, SoundOut};
use crate::paths::Paths;
use crate::recv::{Frame, Receiver};
use crate::send::{Config, Sender};
use crate::wire::{MAX_FRAME, MAX_PACKET};
use std::ffi::{c_char, c_void, CStr};
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

type Bytes = Option<extern "C" fn(*mut c_void, *const u8, usize)>;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Callbacks {
    ctx: *mut c_void,
    frame: Option<extern "C" fn(*mut c_void, u32, u32, u32, *const u8, usize)>,
    sound: Option<extern "C" fn(*mut c_void, u32, *const u8, usize)>,
    state: Bytes,
    message: Bytes,
}
// SAFETY: the header says callbacks come from TdStream's threads; ctx is only handed back.
unsafe impl Send for Callbacks {}
unsafe impl Sync for Callbacks {}

#[repr(C)]
pub struct Stats {
    rate: f64,
    rtt_ms: f64,
    loss: f64,
    heard_ms: u64,
    restarts: u64,
    paused_ms: u64,
}

enum Side {
    Sharer(Box<Sender>, SoundOut),
    Viewer(Box<Receiver>, SoundIn),
}

struct Engine {
    side: Side,
    input: Input,
    peer: Option<SocketAddr>,
    paths: Paths,
    came: u64, // when something last came from peer
    heard: Option<u64>,
    pinged: u64,
    unread: Option<u64>, // packets wait to be read: since when that was seen
    last: u64, // when the last one came
}

struct Shared {
    sock: UdpSocket,
    start: Instant,
    engine: Mutex<Engine>,
    wake: Condvar,
    stop: AtomicBool,
    cb: Callbacks,
}

pub struct Tds {
    s: Arc<Shared>,
    threads: Vec<JoinHandle<()>>,
}

enum Call {
    Frame(Frame),
    Sound(u32, Vec<u8>),
    Input(Got),
}

impl Shared {
    fn now(&self) -> u64 {
        self.start.elapsed().as_micros() as u64
    }
    fn lock(&self) -> MutexGuard<'_, Engine> {
        self.engine.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Sends what's due. True: more is to come by itself, look again soon.
    fn flush(&self, e: &mut Engine) -> bool {
        let now = self.now();
        if now >= e.pinged + 100_000 {
            e.pinged = now;
            e.input.ping();
        }
        while let Some((to, p)) = e.paths.poll(now) {
            drop(self.sock.send_to(&p, to));
        }
        let Some(mut to) = e.peer else { return false };
        if let Some((better, gone)) = e.paths.pick(now, to) {
            to = better;
            (e.peer, e.came) = (Some(to), now);
            if let Side::Sharer(s, _) = &mut e.side {
                s.moved(now, gone);
            }
        }
        // A full socket or an unreachable network is a lost packet: the protocol mends it.
        let send = |p: Vec<u8>| drop(self.sock.send_to(&p, to));
        while let Some(p) = e.input.poll(now) {
            send(p);
        }
        match &mut e.side {
            Side::Sharer(s, _) => {
                while let Some(p) = s.poll(now) {
                    send(p);
                }
                s.busy()
            }
            Side::Viewer(v, _) => {
                // What isn't read yet isn't missing. Not for long, though: a device may never get to the end of it.
                let sure = !came::more(&self.sock) || now > *e.unread.get_or_insert(now) + 40_000;
                if sure {
                    e.unread = None;
                }
                if let Some(p) = v.poll_if(now, sure) {
                    send(p);
                }
                v.begun() && e.heard.is_some_and(|h| now < h + 200_000) // sound alone has nothing to report
            }
        }
    }

    fn read(&self) {
        urgent();
        let mut buf = [0u8; MAX_PACKET + 1];
        while !self.stop.load(Ordering::Acquire) {
            let (n, from, lay) = match came::recv(&self.sock, &mut buf) {
                Ok(x) => x,
                Err(e) => {
                    // The timeout, or Windows saying an earlier packet found nobody (it comes at once: don't spin).
                    if !matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) {
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    continue;
                }
            };
            let pkt = &buf[..n];
            let mut calls = vec![];
            {
                let mut e = self.lock();
                let now = self.now();
                let at = now.saturating_sub(lay).max(e.last); // when it came
                e.last = at;
                let before = e.input.heard;
                calls.extend(e.input.handle(now, pkt).into_iter().map(Call::Input));
                if e.input.heard > before {
                    // Really the other side, and this is where it is now (Wi-Fi to mobile data).
                    e.heard = Some(now);
                    // A side that knows several ways sends on the one it finds best, which needn't be ours.
                    if e.peer.is_none() || e.peer == Some(from) || !e.paths.speaks || now > e.came + 400_000 {
                        (e.peer, e.came) = (Some(from), now);
                    }
                    e.paths.add(from);
                }
                e.paths.handle(now, from, pkt);
                match &mut e.side {
                    Side::Sharer(s, _) => s.handle(at, pkt),
                    Side::Viewer(v, sound) => {
                        v.handle(at, pkt);
                        while let Some(f) = v.frame() {
                            calls.push(Call::Frame(f));
                        }
                        calls.extend(sound.handle(pkt).into_iter().map(|(n, p)| Call::Sound(n, p)));
                    }
                }
                self.flush(&mut e);
                self.wake.notify_one();
            }
            let c = &self.cb;
            for call in &calls {
                match call {
                    Call::Frame(f) => c.frame.map(|g| g(c.ctx, f.id, f.refs, f.capture, f.data.as_ptr(), f.data.len())),
                    Call::Sound(n, p) => c.sound.map(|g| g(c.ctx, *n, p.as_ptr(), p.len())),
                    Call::Input(Got::State(b)) => c.state.map(|g| g(c.ctx, b.as_ptr(), b.len())),
                    Call::Input(Got::Message(b)) => c.message.map(|g| g(c.ctx, b.as_ptr(), b.len())),
                };
            }
        }
    }

    fn time(&self) {
        urgent();
        while !self.stop.load(Ordering::Acquire) {
            let mut e = self.lock();
            if self.flush(&mut e) {
                drop(e);
                std::thread::sleep(Duration::from_micros(250)); // Rust's sleep is a high-resolution timer on Windows
            } else {
                drop(self.wake.wait_timeout(e, Duration::from_millis(4)));
            }
        }
    }
}

/// SAFETY (all of these): pointers as include/tdstream.h says; s from tds_open and not closed yet.
#[no_mangle]
pub unsafe extern "C" fn tds_open(sharer: i32, key: *const u8, port: u16, fps: f64, start: f64, min: f64, max: f64, cb: Callbacks) -> *mut Tds {
    let null = std::ptr::null_mut();
    if key.is_null() {
        return null;
    }
    let mut k = [0u8; 32];
    k.copy_from_slice(std::slice::from_raw_parts(key, 32));
    // Both kinds of address on one socket where the system has IPv6, else IPv4 alone.
    let Ok(sock) = bind(port) else { return null };
    came::noted(&sock);
    let _ = sock.set_read_timeout(Some(Duration::from_millis(50)));
    let side = if sharer != 0 {
        let ok = |v: f64, d: f64| if v.is_finite() && v > 0.0 { v } else { d };
        let min = ok(min, 5e5);
        let cfg = Config { fps: ok(fps, 60.0).clamp(1.0, 480.0), start: ok(start, 8e6).max(min), min, max: ok(max, 5e7).max(min) };
        Side::Sharer(Box::new(Sender::new(&k, cfg)), SoundOut::new(&k))
    } else {
        Side::Viewer(Box::new(Receiver::new(&k)), SoundIn::new(&k))
    };
    let six = sock.local_addr().is_ok_and(|a| a.is_ipv6());
    let engine = Engine { side, input: Input::new(&k, sharer != 0), peer: None, paths: Paths::new(&k, sharer != 0, six), came: 0, heard: None, pinged: 0, unread: None, last: 0 };
    let s = Arc::new(Shared { sock, start: Instant::now(), engine: Mutex::new(engine), wake: Condvar::new(), stop: AtomicBool::new(false), cb });
    let (a, b) = (s.clone(), s.clone());
    let named = |n: &str| std::thread::Builder::new().name(n.into());
    let threads: Vec<_> = [named("tdstream-read").spawn(move || a.read()), named("tdstream-time").spawn(move || b.time())].into_iter().flatten().collect();
    let t = Box::into_raw(Box::new(Tds { s, threads }));
    if (*t).threads.len() < 2 {
        tds_close(t);
        return null;
    }
    t
}

/// This thread is what someone waits for: macOS lets the timers of other threads run late.
fn urgent() {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        extern "C" {
            fn pthread_set_qos_class_self_np(class: u32, relative: i32) -> i32;
        }
        // SAFETY: a plain call about this thread; 0x21 is QOS_CLASS_USER_INTERACTIVE.
        unsafe { pthread_set_qos_class_self_np(0x21, 0) };
    }
}

fn bind(port: u16) -> std::io::Result<UdpSocket> {
    use socket2::{Domain, Protocol, Socket, Type};
    let six = || -> std::io::Result<Socket> {
        let s = Socket::new(Domain::IPV6, Type::DGRAM, Some(Protocol::UDP))?;
        s.set_only_v6(false)?;
        s.bind(&SocketAddr::from(([0u16; 8], port)).into())?;
        Ok(s)
    };
    let s = six().or_else(|_| {
        let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
        s.bind(&SocketAddr::from(([0u8; 4], port)).into())?;
        Ok::<_, std::io::Error>(s)
    })?;
    // A key frame comes as one quick train: room for all of it.
    let _ = s.set_recv_buffer_size(4 << 20);
    let _ = s.set_send_buffer_size(1 << 20);
    // Video (DSCP CS5): Wi-Fi sends it ahead of downloads, and it waits less for the air. Windows takes no such wish from a program.
    let _ = s.set_tos(0xa0);
    Ok(s.into())
}

#[no_mangle]
pub unsafe extern "C" fn tds_port(s: *const Tds) -> u16 {
    tds_port_of(&(*s).s)
}
fn tds_port_of(s: &Shared) -> u16 {
    s.sock.local_addr().map_or(0, |a| a.port())
}

#[no_mangle]
pub unsafe extern "C" fn tds_peer(s: *mut Tds, ip: *const c_char, port: u16) -> i32 {
    if ip.is_null() {
        return 0;
    }
    let Some(ip) = CStr::from_ptr(ip).to_str().ok().and_then(|x| x.parse::<IpAddr>().ok()) else { return 0 };
    let s = &(*s).s;
    let six = s.sock.local_addr().is_ok_and(|a| a.is_ipv6());
    let ip = match ip {
        IpAddr::V4(v) if six => IpAddr::V6(v.to_ipv6_mapped()),
        ip => ip,
    };
    let mut e = s.lock();
    e.peer = Some((ip, port).into());
    e.came = s.now();
    e.paths.add((ip, port).into());
    e.input.ping();
    s.flush(&mut e);
    1
}

#[no_mangle]
pub unsafe extern "C" fn tds_here(s: *mut Tds, ips: *const c_char) {
    if ips.is_null() {
        return;
    }
    let s = &(*s).s;
    let port = tds_port_of(s);
    let Ok(l) = CStr::from_ptr(ips).to_str() else { return };
    let mut e = s.lock();
    e.paths.mine(l.split(',').filter_map(|x| x.trim().parse::<IpAddr>().ok()).map(|ip| (ip, port).into()));
    s.flush(&mut e);
}

#[no_mangle]
pub unsafe extern "C" fn tds_where(s: *const Tds, out: *mut c_char, len: usize) {
    if out.is_null() || len == 0 {
        return;
    }
    let to = (*s).s.lock().peer.map_or(String::new(), |a| match a.ip() {
        IpAddr::V6(v) => v.to_ipv4_mapped().map_or(v.to_string(), |v| v.to_string()),
        ip => ip.to_string(),
    });
    let n = to.len().min(len - 1);
    std::ptr::copy_nonoverlapping(to.as_ptr(), out as *mut u8, n);
    *out.add(n) = 0;
}

#[no_mangle]
pub unsafe extern "C" fn tds_next(s: *mut Tds, bytes: *mut usize, refs: *mut u32) -> i32 {
    let s = &(*s).s;
    let now = s.now();
    let mut e = s.lock();
    let ask = match (&mut e.side, bytes.is_null() || refs.is_null()) {
        (Side::Sharer(x, _), false) => x.next(now),
        _ => None,
    };
    ask.map_or(0, |a| {
        *bytes = a.bytes;
        *refs = a.refs;
        1
    })
}

#[no_mangle]
pub unsafe extern "C" fn tds_push(s: *mut Tds, capture: u32, refs: u32, data: *const u8, len: usize) -> u32 {
    if data.is_null() || len == 0 || len > MAX_FRAME {
        return 0;
    }
    let data = std::slice::from_raw_parts(data, len);
    let s = &(*s).s;
    let mut e = s.lock();
    let now = s.now();
    let id = match &mut e.side {
        Side::Sharer(x, _) if refs <= x.last() => x.push(now, capture as u64, refs, data),
        _ => return 0,
    };
    s.flush(&mut e);
    s.wake.notify_one();
    id
}

#[no_mangle]
pub unsafe extern "C" fn tds_strict(s: *mut Tds) {
    if let Side::Sharer(x, _) = &mut (*s).s.lock().side {
        x.strict = true;
    }
}

#[no_mangle]
pub unsafe extern "C" fn tds_fps(s: *mut Tds, most: f64) {
    if let Side::Sharer(x, _) = &mut (*s).s.lock().side {
        x.most = if most.is_finite() && most >= 1.0 { most } else { f64::MAX };
    }
}

#[no_mangle]
pub unsafe extern "C" fn tds_key(s: *mut Tds) {
    let s = &(*s).s;
    let mut e = s.lock();
    if let Side::Viewer(v, _) = &mut e.side {
        v.forget();
    }
    s.flush(&mut e);
}

#[no_mangle]
pub unsafe extern "C" fn tds_sound(s: *mut Tds, opus: *const u8, len: usize) {
    if opus.is_null() || len == 0 {
        return;
    }
    let s = &(*s).s;
    let mut e = s.lock();
    let to = e.peer;
    if let (Side::Sharer(_, out), Some(to)) = (&mut e.side, to) {
        let _ = s.sock.send_to(&out.packet(std::slice::from_raw_parts(opus, len)), to);
    }
}

unsafe fn say(s: *mut Tds, data: *const u8, len: usize, f: impl Fn(&mut Input, &[u8]) -> bool) -> i32 {
    if data.is_null() && len > 0 {
        return 0;
    }
    let data = if len == 0 { &[] } else { std::slice::from_raw_parts(data, len) };
    let s = &(*s).s;
    let mut e = s.lock();
    let ok = f(&mut e.input, data);
    s.flush(&mut e);
    ok as i32
}

#[no_mangle]
pub unsafe extern "C" fn tds_state(s: *mut Tds, data: *const u8, len: usize) -> i32 {
    say(s, data, len, |i, d| i.state(d))
}

#[no_mangle]
pub unsafe extern "C" fn tds_message(s: *mut Tds, data: *const u8, len: usize) -> i32 {
    say(s, data, len, |i, d| i.message(d))
}

#[no_mangle]
pub unsafe extern "C" fn tds_get_stats(s: *const Tds) -> Stats {
    let s = &(*s).s;
    let e = s.lock();
    let heard_ms = e.heard.map_or(u64::MAX, |h| s.now().saturating_sub(h) / 1000);
    match &e.side {
        Side::Sharer(x, _) => Stats { rate: x.rate, rtt_ms: if x.last() > 0 { x.rtt as f64 } else { e.paths.trip() } / 1000.0, loss: x.loss, heard_ms, restarts: x.restarts, paused_ms: x.paused / 1000 },
        Side::Viewer(_, sound) => Stats { rate: 0.0, rtt_ms: e.paths.trip() / 1000.0, loss: sound.loss(), heard_ms, restarts: 0, paused_ms: 0 },
    }
}

#[no_mangle]
pub unsafe extern "C" fn tds_close(s: *mut Tds) {
    if s.is_null() {
        return;
    }
    let mut t = Box::from_raw(s);
    t.s.stop.store(true, Ordering::Release);
    t.s.wake.notify_all();
    t.threads.drain(..).for_each(|h| drop(h.join()));
}
