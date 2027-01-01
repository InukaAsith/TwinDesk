// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every line of src/sim.rs, three times with other luck. run() itself checks that each frame comes out
// byte for byte, that clicks arrive once and in order, and that the pointer never goes back.
use tdstream::{send::Config, sim};

#[test]
fn every_line_holds() {
    // The most the slowest 1% may take past the one-way trip (ms), the longest stall (ms), clicks past the trip.
    let most = [(6.0, 30.0, 2.0), (25.0, 60.0, 6.0), (90.0, 250.0, 25.0), (90.0, 400.0, 10.0), (60.0, 250.0, 12.0), (260.0, 900.0, 60.0), (330.0, 700.0, 30.0)];
    std::thread::scope(|s| {
        for ((net, fps, max), (p99, gap, click)) in sim::LINES.iter().zip(most) {
            s.spawn(move || {
                for seed in 1..=3 {
                    let r = sim::run(net, Config { fps: *fps, start: 8e6, min: 5e5, max: *max }, 20.0, seed);
                    println!("{} {seed}: {r:?}", net.name);
                    assert!(r.p99 < net.rtt / 2.0 + p99, "{}: {r:?}", net.name);
                    assert!(r.gap < gap && r.fps > fps * 0.85, "{}: {r:?}", net.name);
                    assert!(r.click99 < net.rtt / 2.0 + click && r.sound_lost < 0.02, "{}: {r:?}", net.name);
                }
            });
        }
    });
}

// A tablet asks to start over while the card has a picture in hand: that picture must not undo it.
#[test]
fn a_start_over_is_heard() {
    for ms in [0.0, 10.0, 14.0] {
        for seed in 1..=4 {
            let (net, fps, max) = sim::slow_card(ms);
            let r = sim::run_as(&net, Config { fps, start: 8e6, min: 5e5, max }, 20.0, seed, true);
            println!("as it was {ms} ms {seed}: {:?}", sim::run(&net, Config { fps, start: 8e6, min: 5e5, max }, 20.0, seed));
            println!("{ms} ms {seed}: {r:?}");
            // 13 times its decoder can't go on, and now and then a loss: it was up to 98 of them and 538 ms.
            assert!(r.restarts <= 22 && r.keys <= 22 && r.gap < 150.0 && r.fps > 55.0, "{ms} ms: {r:?}");
        }
    }
}

// One bad moment, a line that's never empty, a viewer that answers late: each of these used to hold the picture down, or
// still, for good. What counts is the end, not the average.
#[test]
fn it_comes_back() {
    use sim::Net;
    let net = |name, cap| Net { name, cap, rtt: 5.0, jitter: 2.0, loss: 0.003, burst: 2.0, buffer: 300.0, pause: (0.0, 0.0), encode: 0.0, trips: 0.0, card: false };
    // The network, pictures a second, Mb/s and pictures a second at least in the last 20 s, the slowest 1% at most (ms).
    let lines: [(Net, f64, f64, f64, f64); 4] = [
        (net("2.4 GHz, dips each 3 s", |t| if t % 3.0 > 2.7 { 3e6 } else { 4e7 }), 120.0, 13.0, 95.0, 220.0),
        (net("5 GHz, 1 s bad of 20", |t| if t % 20.0 > 19.0 { 2e6 } else { 1.2e8 }), 120.0, 20.0, 105.0, 60.0),
        (net("2 Mb/s", |_| 2e6), 120.0, 0.35, 35.0, 110.0),
        (net("2 Mb/s", |_| 2e6), 60.0, 0.35, 35.0, 110.0),
    ];
    std::thread::scope(|s| {
        for (net, fps, mbps, shown, p99) in &lines {
            for seed in 1..=3 {
                s.spawn(move || {
                    let cfg = Config { fps: *fps, start: 3e7, min: 1e6, max: 3e7 };
                    let (a, b) = (sim::run(net, cfg.clone(), 60.0, seed), sim::run(net, cfg, 80.0, seed));
                    let (m, f) = ((b.mbps * 80.0 - a.mbps * 60.0) / 20.0, (b.shown - a.shown) as f64 / 20.0);
                    println!("{} at {fps}, {seed}: {m:.1} Mb/s, {f:.1} shown at the end, {b:?}", net.name);
                    assert!(m > *mbps && f > *shown && b.p99 < *p99, "{} at {fps}, {seed}: {m:.1} Mb/s, {f:.1} shown at the end, {b:?}", net.name);
                });
            }
        }
    });
}
