// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// cargo run --release --example bench: how TdStream does on each line (src/sim.rs), and what a frame costs.
use std::time::Instant;
use tdstream::{recv::Receiver, send::*, sim};

fn main() {
    println!("{:<20}{:>6}{:>9}{:>8}{:>8}{:>8}{:>8}{:>8}{:>8}{:>9}{:>9}{:>9}{:>9}{:>9}", "line", "fps", "of", "one way", "p50", "p95", "p99", "worst", "Mb/s", "on wire", "stall ms", "click50", "click99", "sound -");
    std::thread::scope(|s| {
        let jobs: Vec<_> = sim::LINES.iter().map(|(net, fps, max)| s.spawn(move || {
            let cfg = Config { fps: *fps, start: 8e6, min: 5e5, max: *max };
            (net.name, net.rtt / 2.0, *fps, sim::run(net, cfg, 20.0, 1))
        })).collect();
        for j in jobs {
            let (name, way, fps, r) = j.join().unwrap();
            println!("{name:<20}{:>6.1}{fps:>9}{way:>8.1}{:>8.1}{:>8.1}{:>8.1}{:>8.1}{:>8.1}{:>9.1}{:>9.0}{:>9.1}{:>9.1}{:>8.2}%", r.fps, r.p50, r.p95, r.p99, r.worst, r.mbps, r.on_wire, r.gap, r.click50, r.click99, r.sound_lost * 100.0);
        }
    });
    // The work of it, both ends together: a 4K frame at 60 Mb/s and 60 a second.
    let key = [1u8; 32];
    let (mut a, mut b) = (Sender::new(&key, Config { fps: 60.0, start: 6e7, min: 1e6, max: 6e7 }), Receiver::new(&key));
    let frame = vec![7u8; 125_000];
    let (t, n) = (Instant::now(), 600);
    for i in 0..n {
        let mut now = i * 16_667;
        a.push(now, now, if i == 0 { 0 } else { i as u32 }, &frame);
        for _ in 0..4000 {
            while let Some(p) = a.poll(now) { b.handle(now, &p); }
            if b.frame().is_some() { break; }
            now += 100;
        }
        if let Some(p) = b.poll(now) { a.handle(now, &p); }
    }
    println!("\na 125 KB frame (4K at 60 Mb/s): {:.2} ms of one core, both ends together", t.elapsed().as_secs_f64() * 1000.0 / n as f64);
}
