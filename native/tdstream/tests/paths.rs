// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// paths.rs on a network that isn't there: home Wi-Fi (3 ms there and back) and Tailscale (4 ms at home, 40 ms outside).
use std::net::SocketAddr;
use tdstream::paths::Paths;

struct Net {
    lan: fn(u64) -> Option<u64>, // the trip one way at that time (µs), or None: nothing passes
    tail: fn(u64) -> Option<u64>,
}

fn at(s: &str) -> SocketAddr {
    s.parse().expect("an address")
}

/// Where each side sends over time: (µs, side, the address, whether the way before it was gone).
fn run(net: &Net, until: u64, old: bool) -> Vec<(u64, usize, SocketAddr, bool)> {
    let here = [[at("192.168.1.2:500"), at("100.100.1.2:500")], [at("192.168.1.3:600"), at("100.100.1.3:600")]];
    let key = [5u8; 32];
    let mut p = [Paths::new(&key, true, false), Paths::new(&key, false, false)];
    let mut to = [here[1][1], here[0][1]]; // it came up through Tailscale
    for i in 0..2 {
        p[i].add(to[i]);
        if i == 0 || !old {
            p[i].mine(here[i].into_iter());
        }
    }
    let (mut air, mut moves) = (vec![], vec![]);
    for now in (0..until).step_by(1000) {
        for i in 0..2 {
            while let Some((a, pkt)) = p[i].poll(now) {
                let Some(k) = here[1 - i].iter().position(|x| *x == a) else { continue };
                if let Some(t) = (if k == 0 { net.lan } else { net.tail })(now) {
                    air.push((now + t, 1 - i, here[i][k], pkt));
                }
            }
            if let Some((a, gone)) = p[i].pick(now, to[i]) {
                to[i] = a;
                moves.push((now, i, a, gone));
            }
        }
        let (due, later): (Vec<_>, Vec<_>) = air.into_iter().partition(|x| x.0 <= now);
        air = later;
        for (_, i, from, pkt) in due {
            if !(old && i == 1) {
                p[i].handle(now, from, &pkt);
            }
        }
    }
    moves
}

#[test]
fn home_then_out_then_home() {
    // Ten seconds at home, twenty outside, back home.
    let home = |t: u64| !(10_000_000..30_000_000).contains(&t);
    let net = Net { lan: |t| (!(10_000_000..30_000_000).contains(&t)).then_some(1_500), tail: |t| Some(if (10_000_000..30_000_000).contains(&t) { 20_000 } else { 2_000 }) };
    let m = run(&net, 45_000_000, false);
    println!("{m:?}");
    for side in 0..2 {
        let m: Vec<_> = m.iter().filter(|x| x.1 == side).collect();
        assert_eq!(m.len(), 3, "{m:?}");
        assert!(m[0].0 < 2_000_000 && m[0].2.ip().to_string().starts_with("192.168") && !m[0].3, "straight away by the home network: {m:?}");
        assert!(m[1].0 < 11_200_000 && m[1].2.ip().to_string().starts_with("100.") && m[1].3, "out of the house: through Tailscale within about a second: {m:?}");
        assert!(home(m[2].0) && m[2].0 < 36_000_000 && m[2].2.ip().to_string().starts_with("192.168"), "home again: {m:?}");
    }
}

#[test]
fn it_stays_where_it_is() {
    // Both as quick, give or take: no going back and forth.
    let net = Net { lan: |t| Some(3_000 + t / 1000 % 7 * 100), tail: |t| Some(3_000 + t / 1000 % 5 * 100) };
    let m = run(&net, 30_000_000, false);
    assert!(m.len() <= 2, "{m:?}");
    // An older side doesn't answer: nothing changes.
    assert!(run(&net, 30_000_000, true).is_empty());
}
