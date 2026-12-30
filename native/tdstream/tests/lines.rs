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

// A device on Wi-Fi looks for other networks: for a moment nothing passes, then all of it at once. The picture stands still
// that long and no longer, and nobody starts over: a graphics card can only do that with a key frame, and that one looks poor.
// 900 ms is longer than the line queues: there packets are really lost, and are asked for again.
#[test]
fn a_pause_is_only_a_pause() {
    std::thread::scope(|s| {
        for ms in [40.0, 100.0, 200.0, 400.0, 900.0] {
            for (seed, card) in (1..5).flat_map(|s| [(s, true), (s, false)]) {
                s.spawn(move || {
                    let (net, fps, max) = sim::paused(ms, card);
                    let r = sim::run(&net, Config { fps, start: 8e6, min: 5e5, max }, 30.0, seed);
                    assert!(r.gap < ms + if ms > 500.0 { 250.0 } else { 150.0 }, "{ms} ms, seed {seed}, {card}: it stood still for {} ms", r.gap);
                    assert!(r.keys <= if ms > 500.0 { 7 } else { 1 }, "{ms} ms, seed {seed}: {} key frames", r.keys);
                    assert!(r.blur < 60.0, "{ms} ms, seed {seed}: slow for {} ms after each", r.blur);
                });
            }
        }
    });
}
