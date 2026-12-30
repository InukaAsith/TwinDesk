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
