// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A network and an encoder that aren't there, on a clock of their own: a minute of sharing in a moment,
// the same every time. The tests and examples/bench.rs use it.
use crate::lane::{Got, Input, SoundIn, SoundOut};
use crate::recv::Receiver;
use crate::send::{Config, Sender};
use std::collections::VecDeque;

pub struct Rng(pub u64);
impl Rng {
    pub fn f(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Clone)]
pub struct Net {
    pub name: &'static str,
    pub cap: fn(f64) -> f64, // second -> bits a second
    pub rtt: f64,            // ms
    pub jitter: f64,         // ms, at most, one way
    pub loss: f64,
    pub burst: f64, // packets lost in a row, on average (1: each by itself)
    pub buffer: f64, // ms the line queues before it drops
    pub pause: (f64, f64), // every so many ms, nothing passes for so many: a device looks for other networks
    pub encode: f64, // ms the encoder takes for a picture; the viewer may ask to start over meanwhile
    pub trips: f64, // ms between moments the viewer's decoder can't go on: only a key frame helps it
    pub card: bool, // a graphics card's encoder: it draws on its last picture or on none (gate.h), and a key frame is large
}

impl Net {
    /// Is the line paused at t (µs)? Until when.
    fn paused(&self, t: f64) -> Option<f64> {
        let (every, long) = (self.pause.0 * 1000.0, self.pause.1 * 1000.0);
        let at = if every > 0.0 { t % every } else { 0.0 };
        (every > 0.0 && at >= every - long).then(|| t - at + every)
    }
}

struct Line {
    net: Net,
    busy: f64,
    last: f64,
    bad: bool,
    q: VecDeque<(u64, Vec<u8>)>,
    back: bool,
}

impl Line {
    fn send(&mut self, now: u64, p: Vec<u8>, r: &mut Rng) {
        let cap = if self.back { 1e8 } else { (self.net.cap)(now as f64 / 1e6) };
        let mut start = self.busy.max(now as f64);
        if start - now as f64 > self.net.buffer * 1000.0 && !self.back {
            return;
        }
        if let Some(end) = self.net.paused(start) {
            start = end;
        }
        self.busy = start + (p.len() + 28) as f64 * 8.0 / cap * 1e6;
        // Good and bad spells (Gilbert): the average loss as given.
        let leave = 1.0 / self.net.burst;
        let enter = self.net.loss / (1.0 - self.net.loss) * leave;
        self.bad = if self.bad { r.f() >= leave } else { r.f() < enter };
        if self.bad {
            return;
        }
        self.last = self.last.max(self.busy + self.net.rtt * 500.0 + r.f() * self.net.jitter * 1000.0);
        self.q.push_back((self.last as u64, p));
    }
    fn recv(&mut self, now: u64) -> Option<Vec<u8>> {
        if self.q.front()?.0 > now {
            return None;
        }
        self.q.pop_front().map(|x| x.1)
    }
}

#[derive(Debug, Clone)]
pub struct Report {
    pub captured: usize,
    pub sent: usize,
    pub shown: usize,
    pub fps: f64,
    pub p50: f64, // ms from the encoded frame to the whole frame at the viewer
    pub p95: f64,
    pub p99: f64,
    pub worst: f64,
    pub mbps: f64,    // picture, received
    pub on_wire: f64, // everything sent
    pub gap: f64,     // the longest time without a new picture, ms
    pub click50: f64, // ms from a click at the viewer to the computer
    pub click99: f64,
    pub sound_lost: f64, // part of the sound that never came
    pub blur: f64,       // ms a pause goes on as a poor picture, on average: under half the speed from before it
    pub restarts: u64,   // times the viewer asked to start over and was heard
    pub keys: usize,     // key frames after the first: each a moment of poorer picture
}

/// `seconds` of a screen that changes all the time. Each frame's bytes are checked on arrival.
pub fn run(net: &Net, cfg: Config, seconds: f64, seed: u64) -> Report {
    run_as(net, cfg, seconds, seed, false)
}
pub fn run_as(net: &Net, cfg: Config, seconds: f64, seed: u64, strict: bool) -> Report {
    let key = [3u8; 32];
    let mut r = Rng(seed * 2 + 1);
    let fps = cfg.fps;
    let mut s = Sender::new(&key, cfg);
    s.strict = strict;
    let mut v = Receiver::new(&key);
    let line = |back| Line { net: net.clone(), busy: 0.0, last: 0.0, bad: false, q: VecDeque::new(), back };
    let (mut there, mut home) = (line(false), line(true));
    let end = (seconds * 1e6) as u64;
    const OFF: u64 = (1 << 32) - 5_000_000; // the viewer's clock is another one, and wraps on the way
    let (mut captured, mut sent, mut bytes, mut wire) = (0usize, 0usize, 0usize, 0usize);
    let mut lat: Vec<f64> = vec![];
    let mut when: Vec<u64> = vec![];
    let (mut last_shown, mut gap) = (0u64, 0u64);
    let mut next = 0.0;
    // Someone moves the pointer all the time and clicks 10 times a second; sound plays (100 packets a second).
    let (mut hand, mut desk) = (Input::new(&key, false), Input::new(&key, true));
    let (mut play, mut hear) = (SoundOut::new(&key), SoundIn::new(&key));
    let (mut clicks, mut clicked, mut sounds, mut heard) = (vec![], vec![], 0u32, 0u32);
    let mut moved = (0u32, 0u32);
    let (mut keys, mut last, mut inside) = (0, 0, None); // gate.h's last_; the picture in the encoder
    let (mut good, mut poor, mut pauses, mut was) = (0.0f64, 0u64, 0u64, false);
    let body = |id: u32, n: usize| -> Vec<u8> { (0..n).map(|i| (i as u32).wrapping_mul(31).wrapping_add(id * 7) as u8).collect() };
    let mut now = 0u64;
    while now < end {
        if now as f64 >= next && inside.is_none() {
            next = (next + 1e6 / fps).max(now as f64 - 1e6 / fps);
            captured += 1;
            if let Some(ask) = s.next(now) {
                let key = net.card && ask.refs != last;
                keys += key as usize;
                // Encoders miss the size they're given by some; a key frame is larger.
                let n = (ask.bytes as f64 * (0.7 + 0.6 * r.f()) * if ask.refs > 0 && !key { 1.0 } else if net.card { 4.0 } else { 2.0 }) as usize;
                inside = Some((now + (net.encode * 1000.0) as u64, now, if key { 0 } else { ask.refs }, n.max(1)));
            }
        }
        if let Some((_, at, refs, n)) = inside.filter(|x| x.0 <= now) {
            last = sent as u32 + 1;
            assert_eq!(s.push(now, at, refs, &body(last, n)), last);
            when.push(at);
            sent += 1;
            inside = None;
        }
        while let Some(p) = s.poll(now) {
            wire += p.len() + 28;
            there.send(now, p, &mut r);
        }
        if now % 8_000 == 0 {
            moved.0 += 1;
            hand.state(&moved.0.to_le_bytes());
        }
        if now % 100_000 == 50_000 && now + 1_000_000 < end {
            hand.message(&(clicks.len() as u32).to_le_bytes());
            clicks.push(now);
        }
        while let Some(p) = hand.poll(now + OFF) {
            home.send(now, p, &mut r);
        }
        if now % 10_000 == 0 && now + 1_000_000 < end {
            sounds += 1;
            let p = play.packet(&[sounds as u8; 160]);
            there.send(now, p, &mut r);
        }
        while let Some(p) = desk.poll(now) {
            there.send(now, p, &mut r);
        }
        while let Some(p) = there.recv(now) {
            hand.handle(now + OFF, &p);
            heard += hear.handle(&p).len() as u32;
            v.handle(now + OFF, &p);
            while let Some(f) = v.frame() {
                assert!(f.data == body(f.id, f.data.len()), "frame {} came out wrong", f.id);
                assert!(f.id > 0 && f.refs < f.id);
                let t = now - when[f.id as usize - 1];
                lat.push(t as f64 / 1000.0);
                bytes += f.data.len();
                gap = gap.max(now - last_shown);
                last_shown = now;
            }
        }
        if net.trips > 0.0 && now % (net.trips * 1000.0) as u64 == 0 && now > 0 {
            v.forget();
        }
        if let Some(p) = v.poll(now + OFF) {
            home.send(now, p, &mut r);
        }
        while let Some(p) = home.recv(now) {
            s.handle(now, &p);
            for g in desk.handle(now, &p) {
                let n = |b: &[u8]| u32::from_le_bytes(b.try_into().expect("four"));
                match g {
                    Got::Message(b) => {
                        assert_eq!(n(&b) as usize, clicked.len(), "clicks in order, each once");
                        clicked.push((now - clicks[clicked.len()]) as f64 / 1000.0);
                    }
                    Got::State(b) => {
                        assert!(n(&b) > moved.1, "the pointer never goes back");
                        moved.1 = n(&b);
                    }
                }
            }
        }
        let pause = net.paused(now as f64).is_some();
        if pause && !was {
            (good, pauses) = (s.rate, pauses + 1);
        }
        poor += (pauses > 0 && s.rate < good / 2.0) as u64 * 50;
        was = pause;
        now += 50;
    }
    gap = gap.max(end - last_shown);
    assert_eq!(clicks.len(), clicked.len(), "every click arrives");
    clicked.sort_by(f64::total_cmp);
    let c = |q: f64| clicked[((clicked.len() as f64 * q) as usize).min(clicked.len() - 1)];
    let shown = lat.len();
    lat.sort_by(f64::total_cmp);
    let p = |q: f64| lat.get(((lat.len() as f64 * q) as usize).min(lat.len().saturating_sub(1))).copied().unwrap_or(f64::NAN);
    Report {
        captured,
        sent,
        shown,
        fps: shown as f64 / seconds,
        p50: p(0.5),
        p95: p(0.95),
        p99: p(0.99),
        worst: p(1.0),
        mbps: bytes as f64 * 8.0 / seconds / 1e6,
        on_wire: wire as f64 * 8.0 / seconds / 1e6,
        gap: gap as f64 / 1000.0,
        click50: c(0.5),
        click99: c(0.99),
        sound_lost: 1.0 - heard as f64 / sounds as f64,
        blur: poor as f64 / 1000.0 / pauses.max(1) as f64,
        restarts: s.restarts,
        keys,
    }
}

const fn n(name: &'static str, cap: fn(f64) -> f64, rtt: f64, jitter: f64, loss: f64, burst: f64) -> Net {
    Net { name, cap, rtt, jitter, loss, burst, buffer: 300.0, pause: (0.0, 0.0), encode: 0.0, trips: 0.0, card: false }
}

/// Wi-Fi whose device looks for other networks every few seconds: (the network, frames a second, most bits a second).
pub const fn paused(ms: f64, card: bool) -> (Net, f64, f64) {
    (Net { pause: (4_000.0, ms), buffer: 500.0, card, ..n("Wi-Fi that pauses", |_| 1.2e8, 5.0, 2.0, 0.002, 2.0) }, 60.0, 30e6)
}

/// A graphics card that takes most of a picture's time, on Wi-Fi as good as a tablet's.
pub const fn slow_card(ms: f64) -> (Net, f64, f64) {
    (Net { encode: ms, trips: 1_500.0, card: true, ..n("Wi-Fi, a slow encoder", |_| 1.2e8, 8.0, 4.0, 0.004, 3.0) }, 60.0, 30e6)
}

/// The lines it's measured on: (the network, frames a second, most bits a second).
pub const LINES: [(Net, f64, f64); 7] = [
    (n("cable 1 Gb/s", |_| 1e9, 0.6, 0.1, 0.0, 1.0), 120.0, 60e6),
    (n("good Wi-Fi", |_| 3e8, 4.0, 1.5, 0.002, 2.0), 120.0, 60e6),
    (n("busy Wi-Fi", |_| 6e7, 8.0, 6.0, 0.02, 3.0), 60.0, 40e6),
    (n("speed 20-4-15 Mb/s", |t| if t < 7.0 { 2e7 } else if t < 14.0 { 4e6 } else { 1.5e7 }, 20.0, 1.0, 0.0, 1.0), 60.0, 40e6),
    (n("80 ms, 3% lost", |_| 3e7, 80.0, 2.0, 0.03, 1.0), 60.0, 20e6),
    (n("mobile, 5% lost", |_| 1.2e7, 60.0, 12.0, 0.05, 3.0), 60.0, 20e6),
    (n("240 ms away", |_| 5e7, 240.0, 4.0, 0.005, 1.5), 60.0, 20e6),
];
