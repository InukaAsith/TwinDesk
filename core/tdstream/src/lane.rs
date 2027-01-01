// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The lanes beside the picture: input (pointer, clicks, keys, scrolling; the cursor's shape the other way)
// and sound. They never stand in the picture's queue, and a lost packet doesn't wait for a resend:
//   a state (the pointer's and the scrolling's totals): the newest wins, so the next one heals a lost one
//   a message (a click, a key): exactly once and in order; every packet carries all that aren't
//   acknowledged, and it goes three times within 12 ms before any answer could be here
//   sound: each packet carries the two before it as well
// A state never overtakes a message sent before it, nor a message a state: it says after which one it came,
// and a message that needs the pointer in place carries the totals itself (as the input lane's fence).
use crate::wire::{self, Open, Seal, HDR, INPUT, MAX_PACKET, SOUND, TAG};
use std::collections::{BTreeMap, VecDeque};

const AGAIN: [u64; 3] = [4_000, 8_000, 20_000]; // µs until a message goes again; then the last, over and over
const AHEAD: u32 = 512;
pub const STATE: usize = 128;
pub const MESSAGE: usize = 900;

#[derive(Debug, PartialEq)]
pub enum Got {
    State(Vec<u8>),
    Message(Vec<u8>),
}

pub struct Input {
    seal: Seal,
    open: Open,
    // out
    state: Vec<u8>,
    state_n: u32,
    state_after: u32,
    left: u8, // times the last state still goes: the last one of a movement could be the lost one
    wait: VecDeque<(u32, Vec<u8>)>,
    n: u32,
    tries: usize,
    at: u64,
    now: bool, // send at once
    // in
    got: u32,
    early: BTreeMap<u32, Vec<u8>>,
    seen: u32,
    held: Option<(u32, Vec<u8>)>,
    /// Packets from the other side that were really its own.
    pub heard: u64,
}

impl Input {
    /// sender: this is the computer whose screen it is.
    pub fn new(key: &[u8; 32], sender: bool) -> Input {
        let (seal, open) = wire::lane_keys(key, sender, " input");
        Input {
            seal,
            open,
            state: vec![],
            state_n: 0,
            state_after: 0,
            left: 0,
            wait: VecDeque::new(),
            n: 0,
            tries: 0,
            at: 0,
            now: false,
            got: 0,
            early: BTreeMap::new(),
            seen: 0,
            held: None,
            heard: 0,
        }
    }

    /// Say something with the next poll, even with nothing to say: opens the way, and keeps it open.
    pub fn ping(&mut self) {
        self.now = true;
    }

    /// The newest totals. False: too long.
    pub fn state(&mut self, s: &[u8]) -> bool {
        if s.len() > STATE {
            return false;
        }
        self.state = s.to_vec();
        self.state_n += 1;
        self.state_after = self.n;
        self.left = 3;
        self.tries = 0;
        self.now = true;
        true
    }

    /// Something that has to arrive once and in order. False: too long, or the other side is gone (send it
    /// over the session instead).
    pub fn message(&mut self, m: &[u8]) -> bool {
        if m.len() > MESSAGE || self.wait.len() >= AHEAD as usize {
            return false;
        }
        self.n += 1;
        self.wait.push_back((self.n, m.to_vec()));
        self.tries = 0;
        self.now = true;
        true
    }

    pub fn poll(&mut self, now: u64) -> Option<Vec<u8>> {
        let due = (self.left > 0 || !self.wait.is_empty()) && now >= self.at;
        if !self.now && !due {
            return None;
        }
        if !self.now {
            self.tries += 1;
        }
        self.now = false;
        self.at = now + AGAIN[self.tries.min(AGAIN.len() - 1)];
        let mut b = Vec::with_capacity(256);
        b.extend_from_slice(&self.got.to_le_bytes());
        b.extend_from_slice(&self.state_n.to_le_bytes());
        b.extend_from_slice(&self.state_after.to_le_bytes());
        b.push(self.state.len() as u8);
        b.extend_from_slice(&self.state);
        self.left = self.left.saturating_sub(1);
        for (n, m) in &self.wait {
            if b.len() + 6 + m.len() > MAX_PACKET - HDR - TAG {
                break;
            }
            b.extend_from_slice(&n.to_le_bytes());
            b.extend_from_slice(&(m.len() as u16).to_le_bytes());
            b.extend_from_slice(m);
        }
        Some(self.seal.seal(INPUT, &[&b]).0)
    }

    pub fn handle(&mut self, _now: u64, pkt: &[u8]) -> Vec<Got> {
        let mut out = vec![];
        if pkt.get(3) != Some(&INPUT) {
            return out;
        }
        let Some((_, _, b)) = self.open.open(pkt) else { return out };
        self.heard += 1;
        let u32_ = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes(x.try_into().expect("four")));
        let (Some(ack), Some(n), Some(after), Some(&len)) = (u32_(0), u32_(4), u32_(8), b.get(12)) else { return out };
        while self.wait.front().is_some_and(|w| w.0 <= ack) {
            self.wait.pop_front();
        }
        let mut i = 13 + len as usize;
        let Some(state) = b.get(13..i) else { return out };
        if n > self.seen {
            self.seen = n;
            self.held = Some((after, state.to_vec()));
        }
        while let (Some(n), Some(l)) = (u32_(i), b.get(i + 4..i + 6)) {
            let l = u16::from_le_bytes([l[0], l[1]]) as usize;
            let Some(m) = b.get(i + 6..i + 6 + l) else { break };
            i += 6 + l;
            self.now = true; // acknowledge it, again too: the first answer may be lost
            if n > self.got && n <= self.got.saturating_add(AHEAD) {
                self.early.insert(n, m.to_vec());
            }
        }
        while let Some(m) = self.early.remove(&(self.got + 1)) {
            self.got += 1;
            // A state from before this message goes first.
            if self.held.as_ref().is_some_and(|h| h.0 < self.got) {
                out.extend(self.held.take().map(|h| Got::State(h.1)));
            }
            out.push(Got::Message(m));
        }
        if self.held.as_ref().is_some_and(|h| h.0 <= self.got) {
            out.extend(self.held.take().map(|h| Got::State(h.1)));
        }
        out
    }
}

pub struct SoundOut {
    seal: Seal,
    n: u32,
    last: VecDeque<Vec<u8>>,
}

impl SoundOut {
    pub fn new(key: &[u8; 32]) -> SoundOut {
        SoundOut { seal: wire::lane_keys(key, true, " sound").0, n: 0, last: VecDeque::new() }
    }
    /// One Opus packet in, one packet for the line out.
    pub fn packet(&mut self, opus: &[u8]) -> Vec<u8> {
        self.n += 1;
        self.last.push_front(opus[..opus.len().min(1_100)].to_vec());
        self.last.truncate(3);
        let mut b = self.n.to_le_bytes().to_vec();
        for (i, p) in self.last.iter().enumerate() {
            if i > 0 && b.len() + 2 + p.len() > MAX_PACKET - HDR - TAG {
                break;
            }
            b.extend_from_slice(&(p.len() as u16).to_le_bytes());
            b.extend_from_slice(p);
        }
        self.seal.seal(SOUND, &[&b]).0
    }
}

pub struct SoundIn {
    open: Open,
    seen: u32,
    sent: f64, // lately, and how many of them didn't come themselves
    missed: f64,
}

impl SoundIn {
    pub fn new(key: &[u8; 32]) -> SoundIn {
        SoundIn { open: wire::lane_keys(key, false, " sound").1, seen: 0, sent: 0.0, missed: 0.0 }
    }
    /// The share of packets that were lost lately, also where the next ones brought what was in them.
    pub fn loss(&self) -> f64 {
        self.missed.max(0.0) / self.sent.max(1.0)
    }
    /// The sound packets that are new, in order: (number, Opus). A gap in the numbers: that one is lost.
    pub fn handle(&mut self, pkt: &[u8]) -> Vec<(u32, Vec<u8>)> {
        if pkt.get(3) != Some(&SOUND) {
            return vec![];
        }
        let Some((_, _, b)) = self.open.open(pkt) else { return vec![] };
        let Some(n) = b.get(..4).map(|x| u32::from_le_bytes(x.try_into().expect("four"))) else { return vec![] };
        if n > self.seen {
            let new = if self.seen == 0 { 1 } else { n - self.seen };
            self.sent += new as f64;
            self.missed += (new - 1).min(200) as f64;
            if self.sent > 2_000.0 {
                (self.sent, self.missed) = (self.sent / 2.0, self.missed / 2.0);
            }
        } else {
            self.missed -= 1.0; // it was only late
        }
        let (mut out, mut i, mut at) = (vec![], 4, n);
        while let Some(l) = b.get(i..i + 2) {
            let l = u16::from_le_bytes([l[0], l[1]]) as usize;
            let Some(p) = b.get(i + 2..i + 2 + l) else { break };
            if at > self.seen {
                out.push((at, p.to_vec()));
            }
            i += 2 + l;
            at = at.saturating_sub(1);
        }
        self.seen = self.seen.max(n);
        out.reverse();
        out
    }
}
