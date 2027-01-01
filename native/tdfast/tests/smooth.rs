// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdv3 against tdv2 on made-up networks, with a clock moved by hand: how late the pointer is, how evenly it goes, and that it
// ends where the mouse did.  cargo test --test smooth -- --nocapture  prints the numbers.
use tdfast::play::*;

struct Rng(u64);
impl Rng {
    fn f(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Clone, Copy)]
struct Net {
    name: &'static str,
    way: f64,            // ms, at best
    jitter: f64,         // ms, each packet
    hold: (f64, f64),    // every so many ms, nothing gets through for so long: Wi-Fi that sleeps, scans or is busy
    loss: f64,
    kbit: f64,           // 0: as much as there is
}

// A hand drawing circles, in px: about 1100 px a second.
fn hand(t: f64) -> (f64, f64) { let a = t / 1000.0 * 4.4; (250.0 * a.sin(), 250.0 * (1.0 - a.cos())) }

#[derive(Debug)]
struct Seen { late: f64, late95: f64, shake: f64, freeze: f64, end: f64 }

fn play(net: Net, v3: bool, seed: u64) -> Seen {
    let mut r = Rng(seed * 7919 + 1);
    const LONG: f64 = 12000.0;
    let (mut pace, mut show) = (Pace::new(), Play::new());
    let (mut sent_at, mut mn, mut free_at) = (-100.0f64, 0u32, 0.0f64);
    let mut air: Vec<(f64, u32, f64, f64, f64, bool)> = vec![]; // arrives, mn, made, x, y, fresh
    let mut back: Vec<(f64, Report)> = vec![];
    let (mut got, mut reported) = (0u32, 0.0);
    let mut pos = (0.0, 0.0);
    let mut path = vec![];
    let mut tails: Vec<f64> = vec![];
    let mut last = (0u32, 0.0, 0.0, 0.0);
    let skew = 123456.0; // the two clocks have nothing in common
    for k in 0..(LONG as usize + 400) * 2 {
        let t = k as f64 / 2.0;
        back.retain(|b| if b.0 <= t { pace.report(b.1); false } else { true });
        let gap = if v3 { pace.gap() } else { 2.0 };
        let moving = t <= LONG;
        let mut send = None;
        if moving && k % 2 == 0 {
            mn += 1;
            let p = hand(t);
            last = (mn, t, p.0, p.1);
        }
        if last.0 > 0 && last.1 > sent_at && t - sent_at >= gap {
            sent_at = t;
            tails = vec![t + 8.0, t + 24.0];
            send = Some(true);
        } else if tails.first().map_or(false, |x| t >= *x) {
            tails.remove(0);
            send = Some(false);
        }
        if let Some(fresh) = send {
            let mut at = t + net.way + r.f() * net.jitter;
            if net.kbit > 0.0 { // a queue before the slow part, half a second long
                let takes = 130.0 * 8.0 / net.kbit;
                if free_at - t < 500.0 { free_at = free_at.max(t) + takes; at += free_at - t; } else { at = -1.0; }
            }
            if net.hold.0 > 0.0 {
                let in_ = at % net.hold.0;
                if in_ < net.hold.1 { at += net.hold.1 - in_ + r.f() * 0.3; }
            }
            if at >= 0.0 && r.f() >= net.loss { air.push((at, last.0, last.1, last.2, last.3, fresh)); }
        }
        air.sort_by(|a, b| a.0.total_cmp(&b.0));
        while air.first().map_or(false, |a| a.0 <= t) {
            let a = air.remove(0);
            if a.1 > got {
                got = a.1;
                if v3 { show.take(a.0, a.2 + skew, a.3, a.4, a.5); } else { pos = (a.3, a.4); }
            }
        }
        if v3 {
            if k % 2 == 0 || !show.busy() { pos = show.at(t); }
            if t - reported >= 100.0 {
                reported = t;
                if let Some(x) = show.report() { back.push((t + net.way + r.f() * net.jitter, x)); }
            }
        }
        path.push(pos);
    }
    // What a screen of 240 pictures a second shows of it, after a second to get to know the network.
    let (mut lates, mut steps, mut still) = (vec![], vec![], 0usize);
    let mut from = 0usize; // the mouse's own way is looked up forwards
    let frame = 25.0 / 6.0;
    let mut f = 1000.0;
    let mut frames = 0;
    while f < LONG {
        let p = path[(f * 2.0) as usize];
        let q = path[((f - frame) * 2.0) as usize];
        let near = |h: f64| { let w = hand(h); (w.0 - p.0).hypot(w.1 - p.1) };
        let begin = (f - 700.0).max(0.0);
        let mut best = (f64::INFINITY, 0.0);
        let mut h = f;
        while h >= begin { let d = near(h); if d < best.0 - 1e-9 { best = (d, h); } if d < 0.6 { break; } h -= 0.5; }
        lates.push(f - best.1);
        let step = (p.0 - q.0).hypot(p.1 - q.1);
        steps.push((step - 1.1 * frame).abs());
        still += (step < 0.2) as usize;
        frames += 1;
        f += frame;
        from += 1;
    }
    let _ = from;
    lates.sort_by(|a, b| a.total_cmp(b));
    let end = hand(LONG);
    Seen {
        late: lates[lates.len() / 2], late95: lates[lates.len() * 95 / 100],
        shake: (steps.iter().map(|s| s * s).sum::<f64>() / steps.len() as f64).sqrt(), freeze: 100.0 * still as f64 / frames as f64,
        end: (pos.0 - end.0).hypot(pos.1 - end.1),
    }
}

const CABLE: Net = Net { name: "cable", way: 0.2, jitter: 0.1, hold: (0.0, 0.0), loss: 0.0, kbit: 0.0 };
const WIFI: Net = Net { name: "good Wi-Fi", way: 1.5, jitter: 1.2, hold: (0.0, 0.0), loss: 0.005, kbit: 0.0 };
const BUSY: Net = Net { name: "busy Wi-Fi", way: 2.0, jitter: 6.0, hold: (41.0, 11.0), loss: 0.02, kbit: 0.0 };
const BAD: Net = Net { name: "bad Wi-Fi", way: 3.0, jitter: 8.0, hold: (103.0, 30.0), loss: 0.1, kbit: 0.0 };
const THIN: Net = Net { name: "256 kbit/s", way: 15.0, jitter: 2.0, hold: (0.0, 0.0), loss: 0.0, kbit: 256.0 };

#[test]
fn every_network() {
    for net in [CABLE, WIFI, BUSY, BAD, THIN] {
        for seed in [1, 2] {
            let (old, new) = (play(net, false, seed), play(net, true, seed));
            for (v, s) in [("tdv2", &old), ("tdv3", &new)] {
                println!("{:<12} {v}  late: half {:6.1} ms, 95% {:6.1} ms   uneven {:5.2} px   stands still {:4.1}%   ends {:.3} px off", net.name, s.late, s.late95, s.shake, s.freeze, s.end);
            }
            assert!(new.end < 1e-6, "{}: it ends where the mouse did", net.name);
            assert!(new.shake <= old.shake * 1.05 + 0.02, "{}: no less even", net.name);
            assert!(new.late <= old.late + 12.5, "{}: never held longer than that", net.name);
        }
    }
    let steady = play(CABLE, true, 3);
    assert!(steady.late95 <= 2.0, "a cable: shown as it comes");
    let (old, new) = (play(THIN, false, 3), play(THIN, true, 3));
    assert!(new.late < old.late / 4.0, "a thin line: no queue");
    let (old, new) = (play(BUSY, false, 3), play(BUSY, true, 3));
    assert!(new.shake < old.shake / 2.0, "busy Wi-Fi: twice as even at least");
}
