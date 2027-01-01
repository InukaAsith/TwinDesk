// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// cargo run --release --example hard: two minutes on lines that change, at 60 and 120 pictures a second. What counts is
// how it does at the end, not in the first seconds: the last minute is given by itself.
use tdstream::{send::Config, sim::{self, Net}};

const fn n(name: &'static str, cap: fn(f64) -> f64, rtt: f64, jitter: f64, loss: f64) -> Net {
    Net { name, cap, rtt, jitter, loss, burst: 2.0, buffer: 300.0, pause: (0.0, 0.0), encode: 0.0, trips: 0.0, card: false }
}
const LINES: [(Net, f64); 11] = [
    (n("5 GHz near, 4K", |_| 6e8, 3.0, 1.0, 0.001), 150e6),
    (n("5 GHz", |_| 1.2e8, 5.0, 2.0, 0.003), 30e6),
    (n("5 GHz, 1 s bad of 20", |t| if t % 20.0 > 19.0 { 2e6 } else { 1.2e8 }, 5.0, 2.0, 0.003), 30e6),
    (n("2.4 GHz", |_| 4e7, 6.0, 4.0, 0.005), 30e6),
    (n("2.4 GHz, dips each 3 s", |t| if t % 3.0 > 2.7 { 3e6 } else { 4e7 }, 5.0, 2.0, 0.003), 30e6),
    (n("2.4 GHz, a neighbour", |t| if (t * 2.0) as u64 % 3 == 0 { 1e7 } else { 3.5e7 }, 8.0, 6.0, 0.01), 30e6),
    (Net { pause: (4_000.0, 100.0), buffer: 500.0, ..n("looks for networks", |_| 1.2e8, 5.0, 2.0, 0.002) }, 30e6),
    (n("20 Mb/s", |_| 2e7, 5.0, 2.0, 0.003), 30e6),
    (n("6 Mb/s", |_| 6e6, 5.0, 2.0, 0.003), 30e6),
    (n("2 Mb/s", |_| 2e6, 5.0, 2.0, 0.003), 30e6),
    (n("walks away, comes back", |t| if (60.0..75.0).contains(&t) { 3e6 } else { 8e7 }, 6.0, 4.0, 0.01), 30e6),
];

fn main() {
    println!("{:<26}{:>5}{:>8}{:>10}{:>8}{:>8}{:>8}{:>8}{:>9}{:>9}", "the last of two minutes", "fps", "shown", "picture", "on wire", "p50", "p95", "p99", "stall", "restarts");
    std::thread::scope(|s| {
        let jobs: Vec<_> = [60.0, 120.0].iter().flat_map(|&fps| LINES.iter().map(move |(net, max)| (net, fps, *max))).map(|(net, fps, max)| s.spawn(move || {
            let cfg = Config { fps, start: max, min: 1e6, max };
            let (a, b) = (sim::run(net, cfg.clone(), 60.0, 1), sim::run(net, cfg, 120.0, 1));
            format!("{:<26}{fps:>5}{:>8.1}{:>10.1}{:>8.1}{:>8.1}{:>8.1}{:>8.1}{:>9.0}{:>9}", net.name, b.fps * 2.0 - a.fps, b.mbps * 2.0 - a.mbps, b.on_wire * 2.0 - a.on_wire, b.p50, b.p95, b.p99, b.gap, b.restarts)
        })).collect();
        jobs.into_iter().for_each(|j| println!("{}", j.join().unwrap_or_else(|_| "broke".into())));
    });
}
