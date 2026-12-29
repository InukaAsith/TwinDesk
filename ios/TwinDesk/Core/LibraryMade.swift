// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A film as the computer makes it while it's watched (LibraryFilm.swift), from one moment on: its pieces are asked for a
// way ahead, taken apart (LibraryBoxes.swift), and its pictures and sounds given to iOS with the time each has. Another
// moment is another of these. All on the main thread.
import Foundation
import AVFoundation
import AudioToolbox

final class LibraryMade: FilmPlayer {
    private static let ahead = 30.0 // seconds asked for
    private static let begins = 1.5 // seconds here before it (again) goes on

    private let picture = AVSampleBufferDisplayLayer(), sound = AVSampleBufferAudioRenderer(), clock = AVSampleBufferRenderSynchronizer()
    private let changed: () -> Void, ended: () -> Void, broke: (String) -> Void, waits: () -> String
    private let target: Double // the moment wanted: pictures before it are only decoded
    private var lib: Library?
    private var dev = "", s = ""
    private var start = 0.0 // the film's time where this begins
    private var first: Double? // the stream's own time of its first picture
    private var boxes = LibraryBoxes()
    private var looks: [Int: CMFormatDescription] = [:]
    private var pictures: [LibraryBoxes.Sample] = [], sounds: [LibraryBoxes.Sample] = []
    private var pAt = 0, sAt = 0
    private var till = (picture: 0.0, sound: 0.0) // how far they are here, in the film's time
    private var asking = false, end = false, over = false, shut = false, playing = false, going = false, said = false
    private var timer: Timer?
    private var watch: NSObjectProtocol?
    private(set) var shape = 16.0 / 9

    init(at: Double, changed: @escaping () -> Void, ended: @escaping () -> Void, broke: @escaping (String) -> Void, waits: @escaping () -> String) {
        target = at; self.changed = changed; self.ended = ended; self.broke = broke; self.waits = waits
        picture.videoGravity = .resizeAspect
        picture.preventsDisplaySleepDuringVideoPlayback = true
        clock.addRenderer(picture); clock.addRenderer(sound)
        clock.setRate(0, time: Self.time(at))
        watch = NotificationCenter.default.addObserver(forName: .AVSampleBufferDisplayLayerFailedToDecode, object: picture, queue: .main) { [weak self] n in self?.fail((n.userInfo?[AVSampleBufferDisplayLayerFailedToDecodeNotificationErrorKey] as? Error)?.localizedDescription ?? "") }
        let t = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common) // also while a finger is on something
        timer = t
    }
    func begin(_ l: Library, _ device: String, _ session: String, _ from: Double) { lib = l; dev = device; s = session; start = from; pump() }

    private static func time(_ t: Double) -> CMTime { CMTime(seconds: t, preferredTimescale: 90_000) }
    private func fail(_ why: String) { if !shut { broke(why) } }

    // ---- the pieces ----

    private func pump() {
        guard let l = lib, !shut, !asking, !end, !over, till.picture - pos < Self.ahead else { return }
        if !waits().isEmpty { return } // the clock asks again
        asking = true
        l.ask("conv", ["do": "read", "from": dev, "s": s], wait: 60) { [weak self] d, e in
            guard let self = self, !self.shut else { return }
            self.asking = false
            guard let o = d as? JSON else {
                if e?.hasSuffix("over") == true { self.over = true; return } // left alone for long: goes on from here once what is here has played
                return self.fail(e ?? "")
            }
            if o.int("end") == 1 { self.end = true; return self.tick() }
            do { try self.take(self.boxes.add(Data(base64Encoded: o["b"] as? String ?? "") ?? Data())) } catch { return self.fail("\(error)") }
            self.pump()
        }
    }
    private func take(_ l: [LibraryBoxes.Sample]) throws {
        if looks.isEmpty { for t in boxes.tracks { looks[t.id] = try Self.look(t); if t.video, t.height > 0 { shape = Double(t.width * t.wide) / Double(t.height * t.high) } } }
        for x in l {
            if x.video {
                if first == nil { first = x.shown }
                pictures.append(x); till.picture = max(till.picture, film(x.shown) + x.long)
            } else { sounds.append(x); till.sound = max(till.sound, film(x.shown) + x.long) }
        }
        feed()
    }
    private func film(_ t: Double) -> Double { start + t - (first ?? 0) }

    // What iOS has to know before the first of them.
    private static func look(_ t: LibraryBoxes.Track) throws -> CMFormatDescription {
        var f: CMFormatDescription?
        if t.video {
            let hevc = t.codec.hasPrefix("h")
            var more: [CFString: Any] = [kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms: [hevc ? "hvcC" : "avcC": t.config]]
            if t.wide != t.high { more[kCMFormatDescriptionExtension_PixelAspectRatio] = [kCMFormatDescriptionKey_PixelAspectRatioHorizontalSpacing: t.wide, kCMFormatDescriptionKey_PixelAspectRatioVerticalSpacing: t.high] }
            CMVideoFormatDescriptionCreate(allocator: nil, codecType: hevc ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264, width: Int32(t.width), height: Int32(t.height), extensions: more as CFDictionary, formatDescriptionOut: &f)
        } else {
            var a = AudioStreamBasicDescription(mSampleRate: Double(t.rate), mFormatID: kAudioFormatMPEG4AAC, mFormatFlags: 0, mBytesPerPacket: 0, mFramesPerPacket: 1024, mBytesPerFrame: 0, mChannelsPerFrame: UInt32(t.channels), mBitsPerChannel: 0, mReserved: 0)
            t.config.withUnsafeBytes { c in
                var n = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
                _ = AudioFormatGetProperty(kAudioFormatProperty_FormatInfo, UInt32(c.count), c.baseAddress, &n, &a) // its own words are better: the rate doubled, the channels
                CMAudioFormatDescriptionCreate(allocator: nil, asbd: &a, layoutSize: 0, layout: nil, magicCookieSize: c.count, magicCookie: c.baseAddress, extensions: nil, formatDescriptionOut: &f)
            }
        }
        guard let f = f else { throw LibraryBoxes.Bad.odd }
        return f
    }
    private func buffer(_ x: LibraryBoxes.Sample) -> CMSampleBuffer? {
        guard let look = looks[x.track] else { return nil }
        var b: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: x.data.count, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: x.data.count, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &b) == noErr, let block = b else { return nil }
        guard x.data.withUnsafeBytes({ CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: x.data.count) }) == noErr else { return nil }
        var out: CMSampleBuffer?, size = x.data.count
        if x.video {
            var t = CMSampleTimingInfo(duration: Self.time(x.long), presentationTimeStamp: Self.time(film(x.shown)), decodeTimeStamp: Self.time(film(x.at)))
            CMSampleBufferCreateReady(allocator: nil, dataBuffer: block, formatDescription: look, sampleCount: 1, sampleTimingEntryCount: 1, sampleTimingArray: &t, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &out)
            if let o = out, let l = CMSampleBufferGetSampleAttachmentsArray(o, createIfNecessary: true) as? [NSMutableDictionary], let a = l.first {
                if !x.whole { a[kCMSampleAttachmentKey_NotSync] = true }
                if film(x.shown) + x.long <= target { a[kCMSampleAttachmentKey_DoNotDisplay] = true }
            }
        } else {
            var d = AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(size))
            CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block, formatDescription: look, sampleCount: 1, presentationTimeStamp: Self.time(film(x.shown)), packetDescriptions: &d, sampleBufferOut: &out)
        }
        return out
    }

    // ---- to iOS, as much as it takes ----

    private func feed() {
        guard first != nil else { return }
        while pAt < pictures.count, picture.isReadyForMoreMediaData { if let b = buffer(pictures[pAt]) { picture.enqueue(b) }; pAt += 1 }
        while sAt < sounds.count, sound.isReadyForMoreMediaData {
            let x = sounds[sAt]
            if film(x.shown) + x.long > target, let b = buffer(x) { sound.enqueue(b) }
            sAt += 1
        }
        if pAt > 200 { pictures.removeFirst(pAt); pAt = 0 }
        if sAt > 200 { sounds.removeFirst(sAt); sAt = 0 }
        if picture.status == .failed { fail(picture.error?.localizedDescription ?? "") } else if sound.status == .failed { fail(sound.error?.localizedDescription ?? "") }
    }
    private func tick() {
        if shut { return }
        feed(); pump()
        let here = here - pos
        if end, first != nil, here < 0.15 { going = false; clock.rate = 0; if !said { said = true; ended() }; return }
        if over, here < 0.3, playing { return fail("over") }
        let enough = here > (going ? 0.1 : Self.begins) || (end && first != nil)
        if enough != going {
            going = enough
            // From the moment wanted, not from when it came.
            if playing { clock.setRate(enough ? 1 : 0, time: Self.time(pos)) }
            changed()
        }
    }
    // Both are here until then.
    private var here: Double { boxes.tracks.contains { !$0.video } && !end ? min(till.picture, till.sound) : till.picture }

    // ---- controls ----

    var layer: CALayer { picture }
    var ready: Bool { going }
    var lost: Bool { picture.requiresFlushToResumeDecoding || picture.status == .failed } // iOS took its place away while it was off screen
    var pos: Double { let t = clock.currentTime(); return t.isNumeric ? max(0, t.seconds) : target }
    func play() { playing = true; if going { clock.setRate(1, time: Self.time(pos)) } }
    func pause() { playing = false; clock.rate = 0 }
    func loud(_ v: Float) { sound.volume = v }
    func close() {
        if shut { return }
        shut = true
        timer?.invalidate()
        if let w = watch { NotificationCenter.default.removeObserver(w) }
        clock.rate = 0
        picture.flushAndRemoveImage(); sound.flush()
        picture.removeFromSuperlayer()
        if !s.isEmpty, !end { lib?.ask("conv", ["do": "close", "from": dev, "s": s]) }
        pictures = []; sounds = []
    }
}
