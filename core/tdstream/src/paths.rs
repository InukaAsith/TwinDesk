// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two devices often reach each other in more than one way: on the home network, and through Tailscale. The session may have
// come up on either. Here both sides tell each other where else they are, measure every way, and each sends on the best
// one; when that one goes quiet (the phone left the house) the other takes over and the picture goes on.
//   ask:    0 | number u32 | how many u8 | each: 4 or 16 u8, the address, port u16    (where the asker can be reached)
//   answer: 1 | number u32                                                          (back to where the question came from)
// An older side doesn't know these packets and says nothing: then it stays as it was.
use crate::wire::{self, Open, Seal, PATH};
use std::collections::VecDeque;
use std::net::{IpAddr, SocketAddr};

const MOST: usize = 12; // ways
const EVERY: u64 = 250_000; // µs between questions on each
const USED: u64 = 70_000; // … and on the one in use
const SILENT: u64 = 280_000; // without an answer on the one in use, while another has one: it's gone
const QUIET: u64 = 700_000; // without an answer for so long it's gone
const TUNNEL: f64 = 1_000.0; // µs a way through a tunnel has to be quicker by: each packet costs both ends work
const BETTER: f64 = 500.0; // µs: less isn't worth a change

struct Way {
    to: SocketAddr,
    trips: VecDeque<u64>, // the last answers'
    heard: u64,
    asked: VecDeque<(u32, u64)>,
    next: u64,
    tries: u32, // since it last answered
}

impl Way {
    fn trip(&self) -> f64 {
        self.trips.iter().min().map_or(f64::MAX, |&t| t as f64) + if tunnel(self.to.ip()) { TUNNEL } else { 0.0 }
    }
    fn alive(&self, now: u64) -> bool {
        self.trips.len() >= 3 && now < self.heard + QUIET
    }
}

/// One of Tailscale's addresses.
fn tunnel(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => a.octets()[0] == 100 && a.octets()[1] & 0xc0 == 64,
        IpAddr::V6(a) => a.to_ipv4_mapped().map_or(a.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0], |v| tunnel(v.into())),
    }
}

/// Worth telling the other side about.
fn useful(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => !(a.is_unspecified() || a.is_multicast() || a.is_link_local() || a.is_broadcast()),
        IpAddr::V6(a) => !(a.is_unspecified() || a.is_multicast() || a.segments()[0] & 0xffc0 == 0xfe80),
    }
}

pub struct Paths {
    seal: Seal,
    open: Open,
    mine: Vec<SocketAddr>,
    six: bool, // our socket takes IPv6 addresses, and IPv4's as such
    ways: Vec<Way>,
    answers: VecDeque<(SocketAddr, u32)>,
    n: u32,
    used: Option<SocketAddr>,
    better: Option<(SocketAddr, u64)>, // than the one in use: since when
    /// The other side knows all this.
    pub speaks: bool,
}

impl Paths {
    pub fn new(key: &[u8; 32], sender: bool, six: bool) -> Paths {
        let (seal, open) = wire::lane_keys(key, sender, " paths");
        Paths { seal, open, mine: vec![], six, ways: vec![], answers: VecDeque::new(), n: 0, used: None, better: None, speaks: false }
    }

    /// Where this side can be reached.
    pub fn mine(&mut self, l: impl Iterator<Item = SocketAddr>) {
        self.mine = l.filter(|a| useful(a.ip())).take(MOST - 2).collect();
    }

    pub fn add(&mut self, to: SocketAddr) {
        let ip = match to.ip() {
            IpAddr::V4(v) if self.six => IpAddr::V6(v.to_ipv6_mapped()),
            IpAddr::V6(v) if !self.six => match v.to_ipv4_mapped() {
                Some(v) => IpAddr::V4(v),
                None => return,
            },
            ip => ip,
        };
        let to = SocketAddr::new(ip, to.port());
        if to.port() != 0 && self.ways.len() < MOST && !self.ways.iter().any(|w| w.to == to) {
            self.ways.push(Way { to, trips: VecDeque::new(), heard: 0, asked: VecDeque::new(), next: 0, tries: 0 });
        }
    }

    /// The next packet of its own, and where to.
    pub fn poll(&mut self, now: u64) -> Option<(SocketAddr, Vec<u8>)> {
        if let Some((to, n)) = self.answers.pop_front() {
            return Some((to, self.seal.seal(PATH, &[&[1], &n.to_le_bytes()]).0));
        }
        if self.mine.is_empty() {
            return None; // nobody said where we are: this isn't used
        }
        let used = self.used;
        // Nothing on the one in use for a moment: how are the others just now?
        let hurry = self.ways.iter().any(|w| Some(w.to) == used && w.trips.len() >= 3 && now > w.heard + SILENT / 2);
        let w = self.ways.iter_mut().find(|w| now >= w.next || (hurry && w.tries < 8 && now >= w.next.min(w.asked.back().map_or(0, |a| a.1 + 40_000))))?;
        // Quick at first; one that never answers is asked ever less. A network may come back, though.
        w.next = now + if w.trips.len() < 4 && w.tries < 8 { 40_000 } else if Some(w.to) == used && w.tries < 20 { USED } else if w.tries < 20 { EVERY } else { 3_000_000 };
        w.tries += 1;
        self.n += 1;
        w.asked.push_back((self.n, now));
        if w.asked.len() > 16 {
            w.asked.pop_front();
        }
        let mut b = vec![0u8];
        b.extend_from_slice(&self.n.to_le_bytes());
        b.push(self.mine.len() as u8);
        for a in &self.mine {
            match a.ip() {
                IpAddr::V4(v) => (b.push(4), b.extend_from_slice(&v.octets())),
                IpAddr::V6(v) => (b.push(16), b.extend_from_slice(&v.octets())),
            };
            b.extend_from_slice(&a.port().to_le_bytes());
        }
        Some((w.to, self.seal.seal(PATH, &[&b]).0))
    }

    pub fn handle(&mut self, now: u64, from: SocketAddr, pkt: &[u8]) {
        if pkt.get(3) != Some(&PATH) {
            return;
        }
        let Some((_, _, b)) = self.open.open(pkt) else { return };
        let Some(n) = b.get(1..5).map(|x| u32::from_le_bytes(x.try_into().expect("four"))) else { return };
        self.speaks = true;
        if b[0] == 1 {
            for w in &mut self.ways {
                if let Some(&(_, at)) = w.asked.iter().find(|a| a.0 == n) {
                    w.trips.push_back(now.saturating_sub(at));
                    if w.trips.len() > 8 {
                        w.trips.pop_front();
                    }
                    (w.heard, w.tries) = (now, 0);
                    w.asked.retain(|a| a.0 > n);
                }
            }
        } else if b[0] == 0 {
            self.answers.push_back((from, n));
            self.add(from);
            let mut r = &b[5..];
            let many = r.first().copied().unwrap_or(0);
            r = r.get(1..).unwrap_or(&[]);
            for _ in 0..many {
                let Some((&len, rest)) = r.split_first() else { return };
                let len = len as usize;
                if (len != 4 && len != 16) || rest.len() < len + 2 {
                    return;
                }
                let ip: IpAddr = if len == 4 { <[u8; 4]>::try_from(&rest[..4]).expect("four").into() } else { <[u8; 16]>::try_from(&rest[..16]).expect("sixteen").into() };
                if useful(ip) {
                    self.add((ip, u16::from_le_bytes([rest[len], rest[len + 1]])).into());
                }
                r = &rest[len + 2..];
            }
        }
    }

    /// µs there and back on the one in use, 0: not known.
    pub fn trip(&self) -> f64 {
        self.ways.iter().find(|w| Some(w.to) == self.used).and_then(|w| w.trips.iter().min()).map_or(0.0, |&t| t as f64)
    }

    /// The way to send on from now on, if it's another one. True with it: the one before was gone.
    pub fn pick(&mut self, now: u64, to: SocketAddr) -> Option<(SocketAddr, bool)> {
        self.used = Some(to);
        let silent = self.ways.iter().find(|w| w.to == to && w.trips.len() >= 3 && now > w.heard + SILENT).map(|w| w.heard);
        let best = self.ways.iter().filter(|w| w.alive(now) && silent.map_or(true, |h| w.to != to && w.heard > h + SILENT / 2)).min_by(|a, b| a.trip().total_cmp(&b.trip()))?;
        if best.to == to {
            self.better = None;
            return None;
        }
        let gone = match self.ways.iter().find(|w| w.to == to) {
            Some(w) if w.alive(now) && silent.is_none() => {
                if best.trip() + BETTER > w.trip() {
                    self.better = None;
                    return None;
                }
                false
            }
            Some(w) => w.tries > 3 || w.trips.len() >= 3, // it gets a moment to answer at all
            None => true,
        };
        // Not for one quick answer: it has to stay the better one for a moment.
        let since = match self.better {
            Some((b, at)) if b == best.to => at,
            _ => now,
        };
        self.better = Some((best.to, since));
        if !gone && now < since + 1_000_000 {
            return None;
        }
        self.better = None;
        Some((best.to, gone))
    }
}
