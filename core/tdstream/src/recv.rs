// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The viewer's side: packets in, whole frames out. A lost packet is rebuilt from the repair packets; more
// than those can mend is asked for again, once; still not here, and the sender is told to draw the next
// frame on top of the last one shown (no key frame, no waiting for the past).
use crate::fec;
use crate::wire::{self, Cut, Feedback, Nack, Open, Seal, Video, ALL, FEEDBACK, LOST, TICK, VIDEO};
use std::collections::{BTreeMap, VecDeque};

const KEEP: usize = 16; // frames the decoder may still draw on top of
const FRAMES: u32 = 400; // frames ahead of the shown one that are kept
const REORDER: u64 = 1_500; // µs a packet may be overtaken by
const SILENT: u64 = 5_000; // µs without any packet, after which the first ones are given …
const BACK: u64 = 4_000; // … so long for what was asked for to be among them
const OUT: u64 = 30_000; // µs more to wait for it when nothing comes at all
const REPORT: u64 = 5_000; // µs between reports, at most this often without a reason

struct Block {
    k: usize,
    shards: Vec<Option<Vec<u8>>>,
    have: usize,
    high: usize, // past the last shard sent for the first time
    asked: Vec<u8>, // times each shard was asked for
    done: bool,
}

struct Part {
    v: Video,
    cut: Cut,
    blocks: Vec<Block>,
    first: u64,
    last: u64,
    packets: u32,
    asked: Option<u64>,
    whole: bool,
}

/// A frame for the decoder.
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub id: u32,
    pub refs: u32,
    pub capture: u32,
    pub data: Vec<u8>,
}

pub struct Receiver {
    seal: Seal,
    open: Open,
    parts: BTreeMap<u32, Part>,
    gone: BTreeMap<u32, (u64, bool)>, // frames of which nothing came: when that showed, asked for
    shown: VecDeque<u32>,
    past: u32, // the last frame shown before forget()
    newest: u32,
    log: BTreeMap<u64, u64>,
    reported: [u64; 2], // the highest packet number of the last two reports: each arrival goes in two
    out: VecDeque<Frame>,
    rtt: u64,
    refresh: bool,
    fresh: bool, // something worth reporting at once
    last_report: u64,
    came: u64, // when the last packet did
    back: u64, // … and the first one after a silence
    wide: f64, // µs between two packets of a picture, at most, lately
}

impl Receiver {
    pub fn new(key: &[u8; 32]) -> Receiver {
        let (seal, open) = wire::keys(key, false);
        Receiver {
            seal,
            open,
            parts: BTreeMap::new(),
            gone: BTreeMap::new(),
            shown: VecDeque::new(),
            past: 0,
            newest: 0,
            log: BTreeMap::new(),
            reported: [0; 2],
            out: VecDeque::new(),
            rtt: 20_000,
            refresh: false,
            fresh: false,
            last_report: 0,
            came: 0,
            back: 0,
            wide: 5_000.0,
        }
    }

    fn last_shown(&self) -> u32 {
        self.shown.back().copied().unwrap_or(0)
    }

    /// Frames up to here are over.
    fn over(&self) -> u32 {
        self.last_shown().max(self.past)
    }

    /// Can the decoder draw this one now?
    fn drawable(&self, refs: u32) -> bool {
        refs == 0 || self.shown.contains(&refs)
    }

    pub fn handle(&mut self, now: u64, pkt: &[u8]) {
        if pkt.get(3) != Some(&VIDEO) {
            return;
        }
        let Some((VIDEO, seq, body)) = self.open.open(pkt) else { return };
        let Some((v, cut, shard)) = Video::read(&body) else { return };
        self.log.insert(seq, now);
        if now > self.came + SILENT {
            self.back = now;
        }
        self.came = self.came.max(now);
        self.rtt = v.rtt as u64 * 64;
        let shown = self.over();
        if v.frame <= shown || (shown > 0 && v.frame > shown + FRAMES) {
            return;
        }
        for f in self.newest.max(shown) + 1..v.frame {
            if self.gone.len() < FRAMES as usize {
                self.gone.insert(f, (now, false));
            }
        }
        self.newest = self.newest.max(v.frame);
        self.gone.remove(&v.frame);
        let p = self.parts.entry(v.frame).or_insert_with(|| Part {
            v,
            cut,
            blocks: (0..cut.blocks)
                .map(|b| Block { k: cut.block(b).1, shards: vec![], have: 0, high: 0, asked: vec![], done: false })
                .collect(),
            first: now,
            last: now,
            packets: 0,
            asked: None,
            whole: false,
        });
        if p.cut != cut || p.whole {
            return; // another length for the same frame: not ours to guess; or complete already
        }
        if p.packets > 0 && !v.resend {
            // At once when it's more, slowly back when it's less.
            let gap = (now - p.last) as f64;
            self.wide = gap.max(self.wide - self.wide / 300.0).min(20_000.0);
        }
        p.last = now;
        p.packets += 1;
        let b = &mut p.blocks[v.block as usize];
        let n = (b.k + v.m as usize).max(b.shards.len());
        b.shards.resize(n, None);
        b.asked.resize(n, 0);
        let s = v.shard as usize;
        if !v.resend {
            b.high = b.high.max(s + 1);
        }
        if b.done || b.shards[s].is_some() {
            return;
        }
        b.shards[s] = Some(shard.to_vec());
        b.have += 1;
        if b.have >= b.k {
            b.done = fec::decode(&mut b.shards, b.k);
        }
        if p.blocks.iter().all(|b| b.done) {
            p.whole = true;
            self.fresh = true;
            self.show();
        }
    }

    /// Hands over every frame that can be drawn now, in order.
    fn show(&mut self) {
        while let Some(id) = self.parts.iter().find(|(_, p)| p.whole && self.drawable(p.v.refs)).map(|(&id, _)| id) {
            let p = self.parts.remove(&id).expect("found");
            let mut data = Vec::with_capacity(p.cut.n * p.cut.size);
            for b in &p.blocks {
                b.shards[..b.k].iter().for_each(|s| data.extend_from_slice(s.as_ref().expect("done")));
            }
            data.truncate(p.cut.len);
            self.out.push_back(Frame { id, refs: p.v.refs, capture: p.v.capture, data });
            self.shown.push_back(id);
            if self.shown.len() > KEEP {
                self.shown.pop_front();
            }
            // What's older than it is the past.
            self.parts = self.parts.split_off(&(id + 1));
            self.gone = self.gone.split_off(&(id + 1));
            self.refresh = false;
        }
    }

    /// The decoder can't go on from what it has: only a key frame helps.
    pub fn forget(&mut self) {
        self.past = self.over();
        self.shown.clear();
        self.out.clear();
        self.refresh = true;
        self.fresh = true;
    }

    pub fn frame(&mut self) -> Option<Frame> {
        self.out.pop_front()
    }

    /// What to ask for again.
    fn nacks(&mut self, now: u64) -> Vec<Nack> {
        let mut out = vec![];
        // A resend takes a round trip; past that and a margin it was lost too, or the line is slow.
        let again = self.rtt + self.rtt / 4 + 8_000;
        // Where nothing at all came since, the other side or the line stood still, and what was asked for is on its way with the
        // rest: giving up on it costs more than it does.
        let (came, back) = (self.came, self.back);
        let given_up = |at: u64| now > at + again && if came > at { now > back + BACK } else { now > at + again + OUT };
        // From the newest frame that can be drawn once whole: older ones aren't needed any more.
        let from = self.parts.iter().rev().find(|(_, p)| self.drawable(p.v.refs)).map(|(&id, _)| id);
        let mut late = false;
        if from.is_none() || self.refresh {
            late |= self.gone.values().any(|&(at, asked)| asked && given_up(at));
        }
        for (&f, g) in self.gone.iter_mut() {
            if g.1 || now < g.0 + REORDER || self.refresh || from.is_some_and(|x| f < x) {
                continue;
            }
            *g = (now, true);
            out.push(Nack { frame: f, block: ALL, shards: vec![] });
        }
        let newest = self.newest;
        // So long after its last packet no more of a picture comes: on a line whose packets come close together that shows soon.
        let quiet = (self.wide * 3.0 + 500.0).clamp(1_500.0, 5_000.0) as u64;
        for (&f, p) in self.parts.iter_mut() {
            let first = from == Some(f);
            if p.whole || from.is_some_and(|x| f < x) || (self.refresh && !first) {
                continue;
            }
            let gap = (p.last - p.first) / p.packets.max(1) as u64;
            // Every packet of it that comes by itself is past.
            let ended = (newest > f && now > p.last + REORDER) || now > p.last + (3 * gap).max(quiet);
            if let Some(at) = p.asked {
                if given_up(at) {
                    late = true;
                    p.asked = Some(now); // and ask for the rest once more, meanwhile
                    p.blocks.iter_mut().for_each(|b| b.asked.iter_mut().for_each(|a| *a = 0));
                } else if !ended {
                    continue;
                }
            }
            for (i, b) in p.blocks.iter_mut().enumerate() {
                if b.done {
                    continue;
                }
                if b.shards.is_empty() {
                    if ended && p.asked.is_none_or(|a| a == now) {
                        out.push(Nack { frame: f, block: i as u8, shards: (0..b.k as u8).collect() });
                    }
                    continue;
                }
                let seen = if ended { b.shards.len() } else { b.high.saturating_sub(2) };
                let coming = b.shards.len() - seen; // still on the way by themselves
                let waiting = b.asked.iter().zip(&b.shards).filter(|(a, s)| **a > 0 && s.is_none()).count();
                let need = b.k.saturating_sub(b.have + coming + waiting);
                if need == 0 {
                    continue;
                }
                // Far away, a lost resend costs another trip: ask for a spare.
                let spare = if self.rtt > 15_000 { 1 + need / 8 } else { 0 };
                let ask: Vec<u8> = (0..seen).filter(|&s| b.shards[s].is_none() && b.asked[s] == 0).take(need + spare).map(|s| s as u8).collect();
                ask.iter().for_each(|&s| b.asked[s as usize] = 1);
                if !ask.is_empty() {
                    out.push(Nack { frame: f, block: i as u8, shards: ask });
                }
            }
            if p.asked.is_none() && out.last().is_some_and(|n| n.frame == f) {
                p.asked = Some(now);
            }
        }
        // Whole pictures that can't be drawn, and nothing missing that could be asked for: what they're drawn on is too
        // long ago here. Without a word from us that stays so for good.
        late |= self.parts.values().next().is_some_and(|p| now > p.first + 2 * again + 30_000);
        if late && !self.refresh {
            self.refresh = true;
            self.fresh = true;
        }
        out
    }

    /// Did any picture come?
    pub fn begun(&self) -> bool {
        self.newest > 0 || !self.log.is_empty()
    }

    /// A report to send now, if there's one. Call it after packets came and every millisecond or so.
    pub fn poll(&mut self, now: u64) -> Option<Vec<u8>> {
        self.poll_if(now, true)
    }

    /// sure: every packet that came was given to handle(). Else it's only said what did.
    pub fn poll_if(&mut self, now: u64, sure: bool) -> Option<Vec<u8>> {
        let nacks = if sure { self.nacks(now) } else { vec![] };
        let high = self.log.keys().next_back().copied().unwrap_or(0);
        let news = high > self.reported[0];
        let due = now >= self.last_report + REPORT;
        if nacks.is_empty() && !(self.fresh && news) && !(due && (news || self.refresh)) {
            return None;
        }
        self.fresh = false;
        self.last_report = now;
        let base = (self.reported[1] + 1).max(high.saturating_sub(Feedback::MOST as u64 - 1)).max(1);
        self.log = self.log.split_off(&base);
        let t0 = self.log.values().min().copied().unwrap_or(now);
        let at = (base..=high)
            .map(|s| self.log.get(&s).map_or(LOST, |t| ((t - t0) / TICK).min(LOST as u64 - 1) as u16))
            .collect();
        self.reported = [high, self.reported[0]];
        let f = Feedback { now: now as u32, base, t0: t0 as u32, at, shown: self.last_shown(), refresh: self.refresh, nacks };
        Some(self.seal.seal(FEEDBACK, &[&f.write()]).0)
    }
}
