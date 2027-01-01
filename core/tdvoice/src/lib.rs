// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
//! include/tdvoice.h: WebRTC's audio processing (sonora, its port to Rust, BSD) as Chromium sets it up for a microphone.
extern crate tdstream as _; // in this library too (Cargo.toml)
use sonora::config::{AdaptiveDigital, EchoCanceller, GainController2, HighPassFilter, NoiseSuppression, NoiseSuppressionLevel};
use sonora::{AudioProcessing, Config, StreamConfig};

const PIECE: usize = 480;

pub struct TdVoice(AudioProcessing);

#[no_mangle]
pub extern "C" fn td_voice_new() -> *mut TdVoice {
    let config = Config {
        high_pass_filter: Some(HighPassFilter::default()),
        echo_canceller: Some(EchoCanceller::default()),
        noise_suppression: Some(NoiseSuppression { level: NoiseSuppressionLevel::High, ..Default::default() }),
        gain_controller2: Some(GainController2 { adaptive_digital: Some(AdaptiveDigital::default()), ..Default::default() }),
        ..Default::default()
    };
    let one = StreamConfig::new(48000, 1);
    Box::into_raw(Box::new(TdVoice(AudioProcessing::builder().config(config).capture_config(one).render_config(one).build())))
}

/// # Safety
/// v is td_voice_new's, and not used again.
#[no_mangle]
pub unsafe extern "C" fn td_voice_free(v: *mut TdVoice) {
    if !v.is_null() {
        drop(Box::from_raw(v));
    }
}

/// # Safety
/// v is td_voice_new's; heard and out hold 480, and played too unless it's null.
#[no_mangle]
pub unsafe extern "C" fn td_voice_run(v: *mut TdVoice, played: *const f32, heard: *const f32, out: *mut f32) {
    let (p, out) = (&mut (*v).0, std::slice::from_raw_parts_mut(out, PIECE));
    let heard = std::slice::from_raw_parts(heard, PIECE);
    let quiet = [0f32; PIECE];
    let played = if played.is_null() { &quiet[..] } else { std::slice::from_raw_parts(played, PIECE) };
    let mut gone = [0f32; PIECE];
    let _ = p.process_render_f32(&[played], &mut [&mut gone[..]]);
    let _ = p.set_stream_delay_ms(10);
    if p.process_capture_f32(&[heard], &mut [&mut out[..]]).is_err() {
        out.copy_from_slice(heard);
    }
}
