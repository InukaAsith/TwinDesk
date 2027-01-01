// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream's packets (little-endian), sealed as the input lane's are (native/tdfast, docs/protocol.md):
//   0..2 'T''S' | 2 ver=2 | 3 type | 4..12 seq u64 | AES-256-GCM(body) | 16-byte tag
//   AAD = bytes 0..12, nonce = 00000000 ‖ seq (8 bytes LE).
//   keys = HKDF-SHA256(key, empty salt, "tdstream sender" | "tdstream viewer", 32);
//          the input and sound lanes: "tdstream input sender" … (lane.rs); the ways: "tdstream paths sender" (paths.rs).
use aes_gcm::aead::{AeadInPlace, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce, Tag};
use hkdf::Hkdf;
use sha2::Sha256;

pub const HDR: usize = 12;
pub const TAG: usize = 16;
pub const MAX_PACKET: usize = 1200;
pub const VER: u8 = 2;
pub const VIDEO: u8 = 1;
pub const FEEDBACK: u8 = 2;
pub const INPUT: u8 = 3;
pub const SOUND: u8 = 4;
pub const PATH: u8 = 5;
pub const VIDEO_HDR: usize = 28;
pub const PAYLOAD: usize = MAX_PACKET - HDR - TAG - VIDEO_HDR;
pub const BLOCK: usize = 128; // data packets in a repair block, at most
pub const MAX_FRAME: usize = 8 * 1024 * 1024;
pub const LOST: u16 = 0xffff;
pub const TICK: u64 = 16; // µs a step of an arrival time

pub struct Seal {
    key: Aes256Gcm,
    seq: u64,
}
pub struct Open {
    key: Aes256Gcm,
    max: u64,
    seen: Vec<u64>,
}

/// What this side seals with and opens with. sender: true for the computer whose screen it is.
pub fn keys(key: &[u8; 32], sender: bool) -> (Seal, Open) {
    lane_keys(key, sender, "")
}

/// Each lane counts its packets by itself, so each has keys of its own: a number is never used twice with a key.
pub fn lane_keys(key: &[u8; 32], sender: bool, lane: &str) -> (Seal, Open) {
    let hk = Hkdf::<Sha256>::new(None, key);
    let k = |role: &str| {
        let mut out = [0u8; 32];
        hk.expand(format!("tdstream{lane} {role}").as_bytes(), &mut out).expect("32 bytes");
        Aes256Gcm::new_from_slice(&out).expect("key")
    };
    let (tx, rx) = if sender { ("sender", "viewer") } else { ("viewer", "sender") };
    (Seal { key: k(tx), seq: 0 }, Open { key: k(rx), max: 0, seen: vec![0; Open::WINDOW as usize] })
}

fn nonce(seq: u64) -> [u8; 12] {
    let mut n = [0u8; 12];
    n[4..].copy_from_slice(&seq.to_le_bytes());
    n
}

impl Seal {
    /// (the packet, its number)
    pub fn seal(&mut self, typ: u8, body: &[&[u8]]) -> (Vec<u8>, u64) {
        self.seq += 1;
        let mut out = Vec::with_capacity(MAX_PACKET);
        out.extend_from_slice(&[b'T', b'S', VER, typ]);
        out.extend_from_slice(&self.seq.to_le_bytes());
        body.iter().for_each(|b| out.extend_from_slice(b));
        let (hdr, msg) = out.split_at_mut(HDR);
        let tag = self.key.encrypt_in_place_detached(Nonce::from_slice(&nonce(self.seq)), hdr, msg).expect("seal");
        out.extend_from_slice(&tag);
        (out, self.seq)
    }
}

impl Open {
    const WINDOW: u64 = 8192; // a frame is thousands of packets at most: late ones still count
    /// (type, seq, body), or None: not ours, not authentic, or here already.
    pub fn open(&mut self, pkt: &[u8]) -> Option<(u8, u64, Vec<u8>)> {
        if pkt.len() < HDR + TAG || pkt.len() > MAX_PACKET || pkt[..3] != [b'T', b'S', VER] {
            return None;
        }
        let seq = u64::from_le_bytes(pkt[4..12].try_into().ok()?);
        let slot = (seq % Self::WINDOW) as usize;
        if seq == 0 || seq + Self::WINDOW <= self.max || self.seen[slot] == seq {
            return None;
        }
        let end = pkt.len() - TAG;
        let mut body = pkt[HDR..end].to_vec();
        self.key.decrypt_in_place_detached(Nonce::from_slice(&nonce(seq)), &pkt[..HDR], &mut body, Tag::from_slice(&pkt[end..])).ok()?;
        self.seen[slot] = seq;
        self.max = self.max.max(seq);
        Some((pkt[3], seq, body))
    }
}

/// How a frame is cut: n data shards of `size` bytes, in `blocks` blocks.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Cut {
    pub len: usize,
    pub n: usize,
    pub size: usize,
    pub blocks: usize,
}

impl Cut {
    pub fn of(len: usize) -> Cut {
        let n = len.div_ceil(PAYLOAD).max(1);
        Cut { len, n, size: len.div_ceil(n), blocks: n.div_ceil(BLOCK) }
    }
    /// (first data shard, how many) of a block
    pub fn block(&self, b: usize) -> (usize, usize) {
        let (each, more) = (self.n / self.blocks, self.n % self.blocks);
        (b * each + b.min(more), each + (b < more) as usize)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Video {
    pub frame: u32,   // 1, 2, 3 … (one session never gets near 2^32)
    pub refs: u32,    // the frame this one is drawn on top of; 0: none, a key frame
    pub len: u32,     // the frame's bytes
    pub capture: u32, // µs, the sender's clock
    pub rtt: u16,     // in 64 µs, what the sender measured: how long the viewer waits for a resend
    pub block: u8,
    pub shard: u8, // k and up: repair
    pub m: u8,
    pub resend: bool,
}

impl Video {
    pub fn write(&self, sent: u32) -> [u8; VIDEO_HDR] {
        let mut o = [0u8; VIDEO_HDR];
        o[0..4].copy_from_slice(&self.frame.to_le_bytes());
        o[4..8].copy_from_slice(&self.refs.to_le_bytes());
        o[8..12].copy_from_slice(&self.len.to_le_bytes());
        o[12..16].copy_from_slice(&self.capture.to_le_bytes());
        o[16..20].copy_from_slice(&sent.to_le_bytes());
        o[20..22].copy_from_slice(&self.rtt.to_le_bytes());
        o[22] = self.block;
        o[23] = self.shard;
        o[24] = self.m;
        o[25] = self.resend as u8;
        o
    }
    /// The header, checked against how a frame of this length is cut, and the shard.
    pub fn read(b: &[u8]) -> Option<(Video, Cut, &[u8])> {
        if b.len() < VIDEO_HDR {
            return None;
        }
        let u32_ = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap());
        let v = Video {
            frame: u32_(0),
            refs: u32_(4),
            len: u32_(8),
            capture: u32_(12),
            rtt: u16::from_le_bytes([b[20], b[21]]),
            block: b[22],
            shard: b[23],
            m: b[24],
            resend: b[25] & 1 == 1,
        };
        let len = v.len as usize;
        if v.frame == 0 || v.refs >= v.frame || len == 0 || len > MAX_FRAME {
            return None;
        }
        let cut = Cut::of(len);
        let (block, shard, m) = (v.block as usize, v.shard as usize, v.m as usize);
        if block >= cut.blocks || shard >= cut.block(block).1 + m || cut.block(block).1 + m > 256 || b.len() != VIDEO_HDR + cut.size {
            return None;
        }
        Some((v, cut, &b[VIDEO_HDR..]))
    }
}

/// Which shards of a block to send again; block ALL: nothing of the frame came.
#[derive(Clone, Debug, PartialEq)]
pub struct Nack {
    pub frame: u32,
    pub block: u8,
    pub shards: Vec<u8>,
}
pub const ALL: u8 = 255;

/// The viewer's report: when each packet came, what to send again, and the frame to go on from.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Feedback {
    pub now: u32,     // µs, the viewer's clock, as this leaves
    pub base: u64,    // the first packet number reported
    pub t0: u32,      // µs, the viewer's clock
    pub at: Vec<u16>, // arrivals: t0 + at * TICK, or LOST
    pub shown: u32,   // the last frame handed to the decoder
    pub refresh: bool, // give up on what's missing: draw the next frame on top of `shown`
    pub nacks: Vec<Nack>,
}

impl Feedback {
    pub const MOST: usize = 400;
    pub fn write(&self) -> Vec<u8> {
        let mut o = Vec::with_capacity(MAX_PACKET);
        o.extend_from_slice(&self.now.to_le_bytes());
        o.extend_from_slice(&self.base.to_le_bytes());
        o.extend_from_slice(&self.t0.to_le_bytes());
        o.extend_from_slice(&self.shown.to_le_bytes());
        o.push(self.refresh as u8);
        o.extend_from_slice(&(self.at.len() as u16).to_le_bytes());
        self.at.iter().for_each(|a| o.extend_from_slice(&a.to_le_bytes()));
        for n in &self.nacks {
            if o.len() + 6 + n.shards.len() > MAX_PACKET - HDR - TAG {
                break; // the rest is asked for with the next one
            }
            o.extend_from_slice(&n.frame.to_le_bytes());
            o.push(n.block);
            o.push(n.shards.len() as u8);
            o.extend_from_slice(&n.shards);
        }
        o
    }
    pub fn read(b: &[u8]) -> Option<Feedback> {
        let u32_ = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap()));
        let n = u16::from_le_bytes(b.get(21..23)?.try_into().ok()?) as usize;
        let mut f = Feedback {
            now: u32_(0)?,
            base: u64::from_le_bytes(b.get(4..12)?.try_into().ok()?),
            t0: u32_(12)?,
            shown: u32_(16)?,
            refresh: b[20] & 1 == 1,
            at: b.get(23..23 + n * 2)?.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect(),
            nacks: vec![],
        };
        let mut i = 23 + n * 2;
        while i < b.len() {
            let c = *b.get(i + 5)? as usize;
            f.nacks.push(Nack { frame: u32_(i)?, block: b[i + 4], shards: b.get(i + 6..i + 6 + c)?.to_vec() });
            i += 6 + c;
        }
        Some(f)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sealed_and_opened_once() {
        let k = [9u8; 32];
        let (mut s, _) = keys(&k, true);
        let (_, mut o) = keys(&k, false);
        let (p, seq) = s.seal(VIDEO, &[b"he", b"llo"]);
        assert_eq!(o.open(&p), Some((VIDEO, seq, b"hello".to_vec())));
        assert_eq!(o.open(&p), None, "a replay");
        let (mut p, _) = s.seal(VIDEO, &[b"hello"]);
        p[14] ^= 1;
        assert_eq!(o.open(&p), None, "changed on the way");
        let (_, mut own) = keys(&k, true);
        let (p, _) = s.seal(VIDEO, &[b"hello"]);
        assert_eq!(own.open(&p), None, "sent back to its sender");
    }

    #[test]
    fn a_cut_covers_the_frame() {
        for len in [1, 5, PAYLOAD, PAYLOAD + 1, 300_000, MAX_FRAME] {
            let c = Cut::of(len);
            assert!(c.size <= PAYLOAD && c.n * c.size >= len && c.blocks <= 255);
            let mut at = 0;
            for b in 0..c.blocks {
                let (from, k) = c.block(b);
                assert_eq!(from, at);
                assert!(k >= 1 && k <= BLOCK);
                at += k;
            }
            assert_eq!(at, c.n);
        }
    }

    #[test]
    fn feedback_survives_the_wire_and_rubbish_does_not_panic() {
        let f = Feedback { now: 5, base: 77, t0: 3, at: vec![0, 4, LOST], shown: 8, refresh: true, nacks: vec![Nack { frame: 9, block: 1, shards: vec![3, 4] }] };
        let w = f.write();
        assert_eq!(Feedback::read(&w), Some(f));
        for n in 0..w.len() {
            Feedback::read(&w[..n]);
        }
        let mut x = 1u32;
        for n in 0..4000 {
            let b: Vec<u8> = (0..n % 90).map(|_| { x = x.wrapping_mul(69069).wrapping_add(1); (x >> 24) as u8 }).collect();
            Feedback::read(&b);
            Video::read(&b);
        }
    }
}
