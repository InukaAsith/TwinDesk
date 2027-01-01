// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdv3's timing (docs/protocol.md), without a clock or a socket of its own: times are milliseconds that are handed in, so
// tests/smooth.rs can play any network to it.
// Pace: how often the driving side sends. Play: when the driven side shows what came. On a steady network a move is shown the
// moment it's here. On one that bunches packets up, moves are shown a little later, as far apart as they were made, by no
// more than that network needs and never more than MOST; the pointer always ends exactly where the mouse took it.

use std::collections::VecDeque;

pub const QUICK: f64 = 0.45; // ms between two moves on a steady network: a mouse of 1000 a second goes through as it is, however unevenly it ticks
pub const START: f64 = 2.0; // until the other side has said how the network is; and the most often on one that isn't steady
pub const SLOW: f64 = 16.0;

/// What the driven side says of the network, every REPORT ms while moves come.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Report {
    pub half: f32, // ms later than the quickest: half of the moves were no later
    pub most: f32, // and nine in ten
}

pub struct Pace {
    gap: f64,
}

impl Pace {
    pub fn new() -> Self { Pace { gap: START } }
    pub fn gap(&self) -> f64 { self.gap }
    // Half of them late: they queue up somewhere on the way, and sending less is what helps. Otherwise back, bit by bit.
    pub fn report(&mut self, r: Report) {
        if !r.half.is_finite() || !r.most.is_finite() {
            return;
        }
        if r.half > 8.0 {
            self.gap = (self.gap * 1.5).min(SLOW);
        } else if r.most < STEADY as f32 {
            self.gap = (self.gap * 0.5).max(QUICK);
        } else if r.half < 4.0 {
            self.gap = if self.gap > START { (self.gap * 0.9).max(START) } else { (self.gap * 1.1).min(START) };
        }
    }
}

impl Default for Pace {
    fn default() -> Self { Self::new() }
}

const STEADY: f64 = 1.5; // all but the odd one no later than this: nothing to smooth
const MOST: f64 = 12.0; // the longest anything is held, whatever the network does
const LATES: usize = 96; // the moves that say how steady it is
const BASE_FOR: f64 = 5000.0; // the quickest way is looked for anew this often: clocks drift, networks change
const DRIFT: f64 = 0.2; // the delay changes by this much of the time that passes: the pointer only goes a little slower or faster
const EASE: f64 = 3.0; // after a gap, the way to where it should be: a third of it each ms, or so
const POINTS: usize = 256;

#[derive(Clone, Copy, Debug)]
struct Point {
    t: f64, // when it was made, by the other side's clock
    mn: u32, // its number
    x: f64,
    y: f64,
}

pub struct Play {
    base: [f64; 2], // the quickest way (arrived - made) of these BASE_FOR and of those before
    base_from: f64,
    lates: VecDeque<f64>,
    delay: f64,
    want: f64,
    last_tick: f64,
    points: VecDeque<Point>, // the first: at or before what's shown
    clock: f64, // the other side's time that was shown last
    mn: u32, // with no points: the last one shown
    shown: (f64, f64),
    off: (f64, f64), // shown - where it should be: after a gap, let go of bit by bit
    starved: bool,
}

impl Play {
    pub fn new() -> Self {
        Play {
            base: [f64::INFINITY; 2], base_from: f64::NEG_INFINITY, lates: VecDeque::with_capacity(LATES), delay: 0.0, want: 0.0, last_tick: 0.0,
            points: VecDeque::with_capacity(POINTS), shown: (0.0, 0.0), off: (0.0, 0.0), starved: false, clock: f64::NEG_INFINITY, mn: 0,
        }
    }

    /// A new crossing: totals from 0 again. What's known of the network stays.
    pub fn reset(&mut self) { self.jump(0, 0.0, 0.0); }

    /// The pointer is here now (a click's place, or the session's totals): nothing before it is still to come.
    pub fn jump(&mut self, mn: u32, x: f64, y: f64) {
        self.mn = mn;
        self.points.clear();
        self.shown = (x, y);
        self.off = (0.0, 0.0);
        self.starved = false;
    }

    /// A key or a scroll was made at this move's place, and later moves are here already: the pointer is there now if it wasn't yet, or it
    /// would scroll what it only passes. Those later ones come as they would. None: it has been there.
    pub fn reach(&mut self, mn: u32, x: f64, y: f64) -> Option<(f64, f64)> {
        let first = *self.points.front()?;
        if first.mn >= mn {
            if self.off == (0.0, 0.0) {
                return None;
            }
            self.shown = (self.shown.0 - self.off.0, self.shown.1 - self.off.1); // still easing its way there
        } else {
            while self.points.front().is_some_and(|p| p.mn <= mn) {
                self.points.pop_front();
            }
            self.points.push_front(Point { t: self.clock.max(first.t), mn, x, y });
            self.shown = (x, y);
        }
        self.off = (0.0, 0.0);
        self.starved = false;
        Some(self.shown)
    }

    pub fn delay(&self) -> f64 { self.delay }
    /// Something is still on its way to the screen: tick() is wanted every millisecond.
    pub fn busy(&self) -> bool { !self.points.is_empty() }

    fn base(&self) -> f64 { self.base[0].min(self.base[1]) }

    /// A move that came: when it was made, its totals. fresh: sent when it was made, not a copy for one that got lost.
    pub fn take(&mut self, now: f64, made: f64, mn: u32, x: f64, y: f64, fresh: bool) {
        let way = now - made;
        if now - self.base_from > BASE_FOR {
            self.base = [f64::INFINITY, if now - self.base_from > 4.0 * BASE_FOR { f64::INFINITY } else { self.base[0] }];
            self.base_from = now;
        }
        if fresh || !self.base().is_finite() {
            self.base[0] = self.base[0].min(way);
            if self.lates.len() == LATES {
                self.lates.pop_front();
            }
            self.lates.push_back(way - self.base());
            let most = self.late(0.98);
            self.want = if most < STEADY { 0.0 } else { most.min(MOST) };
        }
        if self.want == 0.0 && self.delay == 0.0 {
            self.jump(mn, x, y); // steady: shown as it comes
            return;
        }
        if self.points.is_empty() { // from where it stands
            self.last_tick = now;
            self.points.push_back(Point { t: made - START, mn: self.mn, x: self.shown.0, y: self.shown.1 });
        }
        if self.points.back().map_or(true, |p| made > p.t) {
            if self.points.len() == POINTS {
                self.points.pop_front();
            }
            self.points.push_back(Point { t: made, mn, x, y });
        } else if let Some(p) = self.points.back_mut() {
            p.mn = mn;
            p.x = x;
            p.y = y;
        }
    }

    fn late(&self, part: f64) -> f64 {
        let mut v: Vec<f64> = self.lates.iter().copied().collect();
        if v.is_empty() {
            return 0.0;
        }
        let k = ((v.len() - 1) as f64 * part) as usize;
        *v.select_nth_unstable_by(k, |a, b| a.total_cmp(b)).1
    }

    /// How the network is; None: not enough came to say.
    pub fn report(&self) -> Option<Report> {
        if self.lates.len() < 8 { None } else { Some(Report { half: self.late(0.5) as f32, most: self.late(0.9) as f32 }) }
    }

    /// Where the pointer should be by now.
    pub fn at(&mut self, now: f64) -> (f64, f64) {
        let dt = (now - self.last_tick).clamp(0.0, 20.0);
        self.last_tick = now;
        let step = (self.want - self.delay).clamp(-DRIFT * dt, DRIFT * dt);
        self.delay += step;
        let Some(last) = self.points.back().copied() else { return self.shown };
        let t = now - self.base() - self.delay; // the other side's time that's shown now
        self.clock = t;
        while self.points.len() > 1 && self.points[1].t <= t {
            self.points.pop_front();
        }
        let p = self.points[0];
        let to = if self.points.len() == 1 || t <= p.t { (p.x, p.y) } else {
            let n = self.points[1];
            let f = ((t - p.t) / (n.t - p.t)).clamp(0.0, 1.0);
            (p.x + (n.x - p.x) * f, p.y + (n.y - p.y) * f)
        };
        if self.starved {
            self.off = (self.shown.0 - to.0, self.shown.1 - to.1); // it came after its time: no leap to it
        }
        let keep = (-dt / EASE).exp();
        self.off = (self.off.0 * keep, self.off.1 * keep);
        if self.off.0.abs() < 0.3 && self.off.1.abs() < 0.3 {
            self.off = (0.0, 0.0);
        }
        self.shown = (to.0 + self.off.0, to.1 + self.off.1);
        self.starved = t > last.t && self.off == (0.0, 0.0);
        if t >= last.t + MOST && self.off == (0.0, 0.0) {
            self.points.clear(); // all of it is shown, and the mouse rests
            self.shown = (last.x, last.y);
            self.mn = last.mn;
            self.starved = false;
        }
        self.shown
    }
}

impl Default for Play {
    fn default() -> Self { Self::new() }
}

#[cfg(test)]
mod tests {
    use super::*;

    // On a network that bunches them up, a scroll finds the pointer at its place or past it, never short of it; the moves after it still
    // come, and it ends where the mouse did.
    #[test]
    fn a_scroll_is_where_it_was_made() {
        let mut p = Play::new();
        let (mut early, mut here) = (0, 0.0);
        for k in 1..=4000u32 {
            let made = f64::from(k);
            let now = made + 3.0 + f64::from(k % 11); // the later, the longer: then eleven at once
            p.take(now, made, k, f64::from(k), 0.0, true);
            here = p.at(now).0;
            if k > 200 && k % 7 == 0 {
                let of = k - k % 5; // made a little before the newest move
                if let Some((x, _)) = p.reach(of, f64::from(of), 0.0) {
                    early += 1;
                    here = x;
                }
                assert!(here >= f64::from(of), "{here} is short of {of}");
            }
        }
        assert!(early > 20, "{early}: nothing was waiting, so this shows nothing");
        for t in 0..100 {
            here = p.at(4020.0 + f64::from(t)).0;
        }
        assert_eq!(here, 4000.0);
        assert!(!p.busy());
    }
}
