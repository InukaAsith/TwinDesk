// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sharer's side. It never lets pictures queue: the encoder is asked for a frame (next) only when the
// last one is on its way, at the size the line takes right now, so what's sent is always the newest screen.
//   the line's speed: every frame leaves as a quick train of packets; how far apart they arrive is what the
//   line carries. A queue building up (packets arriving later than the quickest did) means slower, at once.
//   Lost packets alone don't: Wi-Fi loses some at any speed. They get more repair packets instead.
use crate::fec;
use crate::wire::{self, Cut, Feedback, Open, Seal, Video, ALL, FEEDBACK, LOST, TICK, VIDEO};
use std::collections::{BTreeMap, VecDeque};

const KEEP: u64 = 1_500_000; // µs a sent frame is kept, to send parts of it again
const QUEUE: i64 = 8_000; // µs of waiting in the line that means it's full
const CALM: i64 = 4_000;
const STILL: u64 = 20_000; // µs without news that mean the line stands still
const EMPTY: i64 = 1_500; // no queue
const DRAIN: u64 = 4_000_000; // µs without having seen it empty
const LEAST: f64 = 1_100.0; // bytes of a picture, before there are fewer of them
const STALE: u64 = 250_000; // µs a measured speed counts without a new one
const GAIN: f64 = 2.5; // a frame leaves this much faster than the rate: done in under half its time
const NEAR: f64 = 8.0; // … and on a short line that has never been full: there's nothing to be gentle with
const WIRE: usize = 28; // IP and UDP around a packet

#[derive(Clone, Debug)]
pub struct Config {
    pub fps: f64,
    pub start: f64, // bits a second
    pub min: f64,
    pub max: f64,
}

/// What to encode now.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ask {
    pub bytes: usize,
    /// Draw it on top of this frame (one the viewer has); 0: a key frame.
    pub refs: u32,
}

struct Kept {
    v: Video,
    cut: Cut,
    at: u64,
    data: Vec<Vec<u8>>, // data shards, then each block's repair shards
    repair: Vec<usize>, // where each block's repair shards start in data
}

struct Out {
    at: u64,
    size: usize,
    frame: u32,
    resend: bool,
    came: bool,
    judged: bool,
}

#[derive(Default)]
struct Train {
    n: usize,
    bytes: usize,
    sent: (u64, u64),
    came: (u32, u32),
}

pub struct Sender {
    seal: Seal,
    open: Open,
    cfg: Config,
    kept: BTreeMap<u32, Kept>,
    queue: VecDeque<(u32, u8, u8, bool)>, // frame, block, shard, again
    queued: usize,
    frame: u32,
    base_ref: u32,   // the frame the next one is drawn on
    refreshed: Option<(u32, u64)>, // what the viewer had when it asked to start over, and when that was last answered
    /// Each wish to start over is answered, by a key frame. Off, one that comes while the encoder is busy is mostly lost:
    /// the viewer often mends itself meanwhile, but one whose decoder needs a key frame stands still for longer.
    pub strict: bool,
    unanswered: bool, // … not answered yet
    answer: u32, // the frame that does
    next_at: u64,
    out: BTreeMap<u64, Out>,
    pub rate: f64,
    cap: Option<f64>,
    trains: BTreeMap<u32, Train>,
    caps: VecDeque<f64>,
    base: VecDeque<(u64, i64)>, // the quickest trips lately
    waits: VecDeque<(u64, i64)>,
    got: VecDeque<(u64, usize)>,
    pub rtt: u64,
    rtt_least: u64,
    pub loss: f64,
    loss_long: f64, // over ten times as many packets: a calm moment doesn't end the repairs
    judged: u64,
    hold: u64,
    raised: u64,
    heard: u64,
    pub restarts: u64, // times the viewer had to start over
    pub paused: u64,   // µs the line carried nothing, in all
    unheard: Option<u64>, // the first packet since the viewer last said something
    pub overhead: f64,
    burst: f64,      // packets lost in a row, on average
    run: (u64, f64), // the last lost packet, and how many in a row
    flying: usize,   // bytes sent and not heard of
    easy: u32,       // trains in a row that came as quickly as they left
    line: f64,       // what the last train says the line carries
    gain: f64,       // how much faster than the rate a frame leaves
    told: u64,       // when a train last said so
    full: bool,      // packets wait in the line
    empty: u64,      // when the line was last seen without a queue
    drain: Option<u64>, // nothing new until it's empty: since when
    asked: u64,      // when a picture was last asked for
    /// No more pictures a second than this: the viewer's decoder manages no more. Each gets the bytes of those left out.
    pub most: f64,
    news: u64,       // when a packet was last heard of
    flow: f64,       // what came in the last moments
    shake: f64,      // µs a trip differs from the one before it, on average
    trip: i64,
    standing: u64,   // µs every packet waited lately, at least
    quick: VecDeque<(u64, u64)>, // the quickest round trips lately
}

impl Sender {
    pub fn new(key: &[u8; 32], cfg: Config) -> Sender {
        let (seal, open) = wire::keys(key, true);
        Sender {
            seal,
            open,
            rate: cfg.start,
            cfg,
            kept: BTreeMap::new(),
            queue: VecDeque::new(),
            queued: 0,
            frame: 0,
            base_ref: 0,
            refreshed: None,
            strict: false,
            unanswered: false,
            answer: 0,
            next_at: 0,
            out: BTreeMap::new(),
            cap: None,
            trains: BTreeMap::new(),
            caps: VecDeque::new(),
            base: VecDeque::new(),
            waits: VecDeque::new(),
            got: VecDeque::new(),
            rtt: 20_000,
            rtt_least: 20_000,
            loss: 0.0,
            loss_long: 0.0,
            judged: 0,
            hold: 0,
            raised: 0,
            heard: 0,
            restarts: 0,
            paused: 0,
            unheard: None,
            overhead: 0.0,
            burst: 1.0,
            run: (0, 0.0),
            flying: 0,
            easy: 0,
            line: 0.0,
            gain: GAIN,
            told: 0,
            full: false,
            empty: 0,
            drain: None,
            asked: 0,
            most: f64::MAX,
            news: 0,
            flow: 0.0,
            shake: 0.0,
            trip: 0,
            standing: 0,
            quick: VecDeque::new(),
        }
    }

    fn pace(&self) -> f64 {
        // As quickly as the line takes it, whatever the rate is: a picture on its way out is delay like any other. What
        // that is shows by trying: a little quicker each time, until packets come slower than they left.
        let gain = if self.rtt_least < 6_000 && self.loss < 0.01 && self.judged > 300 { NEAR } else { self.gain };
        let most = self.cap.map_or(f64::MAX, |c| c * 1.25).max(self.rate * 1.2);
        (self.rate * gain).min(most)
    }

    fn interval(&self) -> f64 {
        1e6 / self.cfg.fps
    }

    /// The screen changed and the encoder is free: the size and the frame to draw on, or None (leave this
    /// picture out: the line is still busy, and a newer one will be along).
    pub fn next(&mut self, now: u64) -> Option<Ask> {
        let left = self.queued as f64 * 8.0 / self.pace() * 1e6;
        if left > self.interval() * 0.5 {
            return None;
        }
        // Not a word of these in all that time: they're lost, not on their way.
        let old = now.saturating_sub(self.rtt + self.rtt / 2 + 60_000);
        for o in self.out.values_mut().take_while(|o| o.at < old).filter(|o| !o.judged) {
            o.judged = true;
            self.flying = self.flying.saturating_sub(o.size);
        }
        // A line that's never empty hides how quick it can be, and the delay creeps up. Let it run dry, a few
        // milliseconds every few seconds; what comes then is the measure from there on, also of another way.
        if let Some(since) = self.drain {
            let dry = self.flying <= 2 * wire::MAX_PACKET;
            if !dry && now < since + 2 * self.rtt + 100_000 {
                return None;
            }
            self.drain = None;
            self.empty = now;
            if dry {
                self.base.clear();
                self.quick.clear();
                self.waits.clear();
            }
        } else if self.empty > 0 && now > self.empty + DRAIN {
            self.drain = Some(now);
            return None;
        }
        // Less than a packet a picture is all heads and repairs: fewer pictures then, each of them worth looking at.
        let gap = self.interval().max(1e6 / self.most).max(LEAST * 8.0 * (1.0 + self.overhead) / self.rate * 1e6);
        if gap > self.interval() && (now as f64) < self.asked as f64 + gap - self.interval() * 0.5 {
            return None;
        }
        // More is in the line than it carries in a trip: it's queueing there. Wait for it to drain, so what goes
        // next is a new picture, not one more behind old ones.
        // Nothing at all comes any more: whatever is sent now only waits behind that.
        let oldest = self.out.values().find(|o| !o.judged).map_or(now, |o| o.at);
        if self.flying > 4 * wire::MAX_PACKET && now > self.news.max(oldest) + self.rtt_least + STILL + (self.shake * 6.0) as u64 {
            return None;
        }
        if self.line > 0.0 {
            let line = if self.full && self.flow > 0.0 { self.line.min(self.flow) } else { self.line };
            let trip = self.flying as f64 * 8.0 / line * 1e6;
            // The usual trip, less what of it is waiting: on a line that shakes it's never as quick as its quickest.
            let usual = self.rtt_least.max(self.rtt.saturating_sub(self.standing));
            if trip > usual as f64 + self.interval() * 1.5 + 6_000.0 {
                return None;
            }
        }
        self.asked = now;
        Some(Ask { bytes: ((self.rate / 8e6 * gap / (1.0 + self.overhead)) as usize).clamp(200, wire::MAX_FRAME / 2), refs: self.base_ref })
    }

    /// The encoded frame next asked for (refs as asked, or 0 if the encoder made a key frame).
    pub fn push(&mut self, now: u64, capture: u64, refs: u32, data: &[u8]) -> u32 {
        self.frame += 1;
        let id = self.frame;
        if self.strict && refs != 0 && refs != self.base_ref {
            // The viewer asked to start over while the encoder had this one in hand: it can't draw it, and the
            // wish still stands.
            return id;
        }
        if self.unanswered {
            (self.unanswered, self.answer) = (false, id);
        }
        let cut = Cut::of(data.len());
        let mut shards: Vec<Vec<u8>> = data.chunks(cut.size).map(|c| c.to_vec()).collect();
        shards.resize(cut.n, vec![]);
        shards.iter_mut().for_each(|s| s.resize(cut.size, 0));
        // Near, asking again is quick, so fewer repairs; far away nearly every loss is mended without asking.
        // One that isn't holds back every frame of a round trip.
        let target = if self.rtt < 6_000 { 0.05 } else { 0.006 / (1.0 + self.rtt as f64 / self.interval()) };
        let (mut repair, mut ms) = (vec![], vec![]);
        for b in 0..cut.blocks {
            let (from, k) = cut.block(b);
            // Losses come in spells: count by spells, then mend whole ones, also one longer than most: what it can't mend comes a
            // round trip later, and those were the slowest pictures.
            let run = (self.burst + 1.0).round().clamp(1.0, 6.0) as usize;
            let mut m = (fec::repair(k.div_ceil(run), if self.full { self.loss_long.min(0.02) } else { self.loss.max(self.loss_long) }, target) * run).min(k + 2).min(255 - k);
            if self.rtt > 20_000 || self.judged < 300 {
                m = m.max(1); // a tail that gets lost shows only later
            }
            let refs: Vec<&[u8]> = shards[from..from + k].iter().map(|s| &s[..]).collect();
            let par = fec::encode(&refs, m);
            repair.push(shards.len());
            ms.push(m);
            shards.extend(par);
        }
        let more = ms.iter().sum::<usize>() as f64 / cut.n as f64;
        self.overhead += (more.min(1.0) - self.overhead) * 0.1;
        // Shard by shard across the blocks: a burst of losses is shared among them.
        let most = (0..cut.blocks).map(|b| cut.block(b).1 + ms[b]).max().unwrap_or(0);
        for s in 0..most {
            for b in 0..cut.blocks {
                if s < cut.block(b).1 + ms[b] {
                    self.queue.push_back((id, b as u8, s as u8, false));
                    self.queued += cut.size + wire::MAX_PACKET - wire::PAYLOAD + WIRE;
                }
            }
        }
        let v = Video { frame: id, refs, len: data.len() as u32, capture: capture as u32, rtt: 0, block: 0, shard: 0, m: 0, resend: false };
        self.kept.insert(id, Kept { v, cut, at: now, data: shards, repair });
        while self.kept.first_key_value().is_some_and(|(_, k)| now > k.at + KEEP) {
            self.kept.pop_first();
        }
        self.base_ref = id;
        id
    }

    /// It goes another way from here on: what was measured is the old one's. gone: that one broke, so nothing says the new
    /// one is as quick.
    pub fn moved(&mut self, now: u64, gone: bool) {
        self.base.clear();
        self.quick.clear();
        self.waits.clear();
        self.trains.clear();
        self.caps.clear();
        (self.cap, self.gain, self.easy, self.line, self.trip, self.drain) = (None, GAIN, 0, 0.0, 0, None);
        (self.empty, self.raised) = (now, now);
        if gone {
            self.rate = (self.rate * 0.5).clamp(self.cfg.min, self.cfg.max);
            self.out.clear(); // what's on the old one won't be heard of
            self.flying = 0;
        }
    }

    /// Packets are waiting for their turn.
    pub fn busy(&self) -> bool {
        !self.queue.is_empty()
    }

    pub fn last(&self) -> u32 {
        self.frame
    }

    /// The next packet to send, if it's time for one.
    pub fn poll(&mut self, now: u64) -> Option<Vec<u8>> {
        if now < self.next_at {
            return None;
        }
        while let Some((f, b, s, resend)) = self.queue.pop_front() {
            let pace = self.pace();
            let Some(k) = self.kept.get(&f) else { continue };
            let size = k.cut.size + wire::MAX_PACKET - wire::PAYLOAD + WIRE;
            self.queued = self.queued.saturating_sub(size);
            let (from, n) = k.cut.block(b as usize);
            let end = k.repair.get(b as usize + 1).copied().unwrap_or(k.data.len());
            let i = if (s as usize) < n { from + s as usize } else { k.repair[b as usize] + s as usize - n };
            let v = Video {
                block: b,
                shard: s,
                m: (end - k.repair[b as usize]) as u8,
                resend,
                rtt: (self.rtt / 64).min(65_535) as u16,
                ..k.v
            };
            let (pkt, seq) = self.seal.seal(VIDEO, &[&v.write(now as u32), &k.data[i]]);
            self.flying += size;
            if let Some(r) = self.refreshed.as_mut().filter(|_| self.strict && f == self.answer) {
                r.1 = now;
            }
            self.unheard.get_or_insert(now);
            self.out.insert(seq, Out { at: now, size, frame: f, resend, came: false, judged: false });
            // A timer that wakes late may catch up a millisecond, not more.
            self.next_at = self.next_at.max(now.saturating_sub(1_000)) + (size as f64 * 8.0 / pace * 1e6) as u64;
            return Some(pkt);
        }
        self.queued = 0;
        None
    }

    pub fn handle(&mut self, now: u64, pkt: &[u8]) {
        if pkt.get(3) != Some(&FEEDBACK) {
            return;
        }
        let Some((FEEDBACK, _, body)) = self.open.open(pkt) else { return };
        let Some(f) = Feedback::read(&body) else { return };
        self.heard = now;
        if let Some(at) = self.unheard.take().filter(|at| at + self.rtt + self.rtt / 2 + 60_000 < now) {
            self.paused += now - at;
        }
        self.arrivals(now, &f);
        if f.refresh {
            // The viewer gave up on a frame: go on from the last one it has, now. Asked again within a round
            // trip is the same wish.
            // The answer, a large frame, may still be in the encoder or on its way out: then it's the same wish too.
            let same = self.refreshed.is_some_and(|(s, at)| s == f.shown && ((self.strict && self.unanswered) || now < at + self.rtt + self.rtt / 2 + 15_000));
            if !same && f.shown <= self.frame {
                self.refreshed = Some((f.shown, now));
                self.restarts += 1;
                self.unanswered = true;
                self.queue.clear();
                self.queued = 0;
                self.base_ref = f.shown;
            }
        }
        let mut again = vec![];
        for n in &f.nacks {
            let Some(k) = self.kept.get(&n.frame) else { continue };
            if n.block == ALL {
                for b in 0..k.cut.blocks {
                    (0..k.cut.block(b).1).for_each(|s| again.push((n.frame, b as u8, s as u8, true)));
                }
            } else if (n.block as usize) < k.cut.blocks {
                let b = n.block as usize;
                let end = k.repair.get(b + 1).copied().unwrap_or(k.data.len());
                let most = k.cut.block(b).1 + end - k.repair[b];
                n.shards.iter().filter(|&&s| (s as usize) < most).for_each(|&s| again.push((n.frame, n.block, s, true)));
            }
        }
        for a in again.into_iter().rev() {
            if !self.queue.contains(&a) {
                self.queued += self.kept[&a.0].cut.size + wire::MAX_PACKET - wire::PAYLOAD + WIRE;
                self.queue.push_front(a);
            }
        }
    }

    fn arrivals(&mut self, now: u64, f: &Feedback) {
        let mut wait = i64::MAX;
        let mut newest = None;
        let high = f.base + f.at.len() as u64;
        let mut fresh = vec![];
        for (i, &a) in f.at.iter().enumerate() {
            let seq = f.base + i as u64;
            let Some(o) = self.out.get_mut(&seq) else { continue };
            if a == LOST {
                if !o.judged && seq + 3 < high {
                    o.judged = true;
                    self.judged += 1;
                    self.flying = self.flying.saturating_sub(o.size);
                    if self.run.0 + 1 == seq {
                        self.run.1 += 1.0;
                    } else {
                        if self.run.1 > 0.0 {
                            self.burst += (self.run.1 - self.burst) * 0.05;
                        }
                        self.run.1 = 1.0;
                    }
                    self.run.0 = seq;
                    self.loss += (1.0 - self.loss) / 400.0_f64.min(self.judged as f64 + 20.0);
                    self.loss_long += (1.0 - self.loss_long) / 4_000.0_f64.min(self.judged as f64 + 20.0);
                }
                continue;
            }
            if o.came {
                continue;
            }
            o.came = true;
            if !o.judged {
                o.judged = true;
                self.judged += 1;
                self.flying = self.flying.saturating_sub(o.size);
                self.loss -= self.loss / 400.0_f64.min(self.judged as f64 + 20.0);
                self.loss_long -= self.loss_long / 4_000.0_f64.min(self.judged as f64 + 20.0);
            }
            let came = f.t0.wrapping_add(a as u32 * TICK as u32);
            newest = Some((o.at, came));
            fresh.push((o.frame, o.resend, o.size, o.at, came));
        }
        // Both clocks run on their own: only how the difference moves says something.
        let trip = |at: u64, came: u32| came.wrapping_sub(at as u32) as i32 as i64;
        for (frame, resend, size, at, came) in fresh {
            let t = trip(at, came);
            if self.trip != 0 {
                self.shake += (((t - self.trip).abs() as f64).min(50_000.0) - self.shake) / 64.0;
            }
            self.trip = t;
            match self.base.back_mut() {
                Some((s, least)) if now < *s + 1_000_000 => *least = (*least).min(t),
                _ => self.base.push_back((now, t)),
            }
            wait = wait.min(t);
            self.got.push_back((now, size));
            if resend {
                continue;
            }
            let tr = self.trains.entry(frame).or_default();
            if tr.n == 0 {
                tr.sent = (at, at);
                tr.came = (came, came);
            } else {
                tr.bytes += size;
                tr.sent.1 = at;
                tr.came.1 = came;
            }
            tr.n += 1;
        }
        while self.base.front().is_some_and(|b| now > b.0 + 10_000_000) {
            self.base.pop_front();
        }
        while self.got.front().is_some_and(|g| now > g.0 + 200_000) {
            self.got.pop_front();
        }
        while self.out.first_key_value().is_some_and(|(&s, o)| now > o.at + 3_000_000 || (s + 1_000 < high && o.judged)) {
            if let Some((_, o)) = self.out.pop_first() {
                if !o.judged {
                    self.flying = self.flying.saturating_sub(o.size);
                }
            }
        }
        self.out.retain(|_, o| !(o.came && o.judged));
        if let Some((at, came)) = newest {
            let trip = now.saturating_sub(at).saturating_sub(f.now.wrapping_sub(came) as u64);
            // The quickest trip of the last ten seconds. Forgotten bit by bit, a full line would soon look like a long one.
            match self.quick.back_mut() {
                Some((s, least)) if now < *s + 1_000_000 => *least = (*least).min(trip),
                _ => self.quick.push_back((now, trip)),
            }
            while self.quick.front().is_some_and(|q| now > q.0 + 10_000_000) {
                self.quick.pop_front();
            }
            self.rtt_least = self.quick.iter().map(|q| q.1).min().unwrap_or(trip);
            self.rtt = if self.judged < 40 { trip } else { (self.rtt * 7 + trip) / 8 };
        }
        self.measure(now);
        if wait != i64::MAX {
            let least = self.base.iter().map(|b| b.1).min().unwrap_or(wait);
            self.waits.push_back((now, wait - least));
            let span = (self.interval() * 1.5) as u64 + 8_000;
            while self.waits.front().is_some_and(|w| now > w.0 + span) {
                self.waits.pop_front();
            }
            self.steer(now);
        }
    }

    /// What the line carries, from the finished trains.
    fn measure(&mut self, now: u64) {
        while self.trains.len() > 1 {
            let (_, t) = self.trains.pop_first().expect("some");
            let sent = (t.sent.1 - t.sent.0) as f64;
            let came = t.came.1.wrapping_sub(t.came.0) as i32 as f64;
            if t.n < 6 || sent <= 0.0 || came <= 0.0 {
                continue;
            }
            let bits = t.bytes as f64 * 8.0 * 1e6;
            self.line = bits / came;
            self.told = now;
            self.gain = if self.loss_long > 0.01 || self.full || self.cap.is_some() { GAIN } else { (self.gain * 1.05).min(NEAR) };
            if came > sent * 1.1 + 200.0 {
                self.easy = 0;
                self.caps.push_back(bits / came);
                if self.caps.len() > 5 {
                    self.caps.pop_front();
                }
                let mut c: Vec<f64> = self.caps.iter().copied().collect();
                c.sort_by(f64::total_cmp);
                self.cap = Some(c[c.len() / 2]);
            } else if let Some(c) = self.cap {
                // It came as quickly as it left: the line has room for at least that.
                self.cap = Some(c.max(bits / sent * 1.05));
                self.caps.clear();
                self.easy += 1;
                if self.easy >= 8 {
                    self.cap = None; // every one of them: what held it before is over
                }
            }
        }
    }

    fn steer(&mut self, now: u64) {
        let standing = self.waits.iter().map(|w| w.1).min().unwrap_or(0);
        self.full = standing > QUEUE;
        self.standing = standing as u64;
        if standing < EMPTY + self.shake as i64 || self.empty == 0 {
            self.empty = now;
        }
        if now < self.hold {
            return;
        }
        let recent = self.got.iter().filter(|g| now < g.0 + 50_000).map(|g| g.1).sum::<usize>();
        self.flow = recent as f64 * 8.0 / 0.05;
        self.news = now;
        let got = self.got.iter().map(|g| g.1).sum::<usize>() as f64 * 8.0 / 0.2;
        if standing > QUEUE {
            // The last train knows a line that just slowed down; the middle of five doesn't yet.
            let line = self.cap.unwrap_or(got).min(if self.line > 0.0 { self.line } else { got }).min(self.flow.max(got * 0.5)).min(self.rate);
            if self.line > 0.0 && self.cap.is_some_and(|c| self.line < c * 0.6) {
                self.cap = Some(self.line);
                self.caps.clear();
            }
            // The queue has to drain too.
            let to = (line * 0.8).max(self.rate * 0.15);
            self.rate = to.clamp(self.cfg.min, self.cfg.max);
            self.hold = now + self.rtt + 40_000;
        } else if standing < CALM && now > self.raised + 40_000 {
            self.raised = now;
            // Pictures of a few packets measure nothing, and after a bad moment all of them are that small: what the
            // line carried then would hold for good. With no word of it for a while, and nothing queueing, try more.
            if now > self.told + STALE && got > self.rate * 0.5 {
                self.cap = self.cap.map(|c| c.max(self.rate) * 1.15);
                self.line *= 1.15;
            }
            let room = self.cap.map(|c| c * 0.88);
            self.rate = match room {
                Some(r) if r > self.rate => self.rate + (r - self.rate) * 0.3,
                Some(_) => self.rate,
                None => self.rate * 1.15,
            }
            .clamp(self.cfg.min, self.cfg.max);
        }
    }
}
