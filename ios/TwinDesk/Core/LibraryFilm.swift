// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A video of the library played on this iPhone (LibraryPlayer.swift has it in its queue, UI/LibraryFilmView.swift shows
// it), as android/…/LibraryFilm.kt. As it is, whatever its size, when iOS opens that kind of file: its bytes come as
// they're needed, and only a part of them is kept (LibraryFilmFile). Else as the computer that has it converts it while
// it's watched, from the moment that is wanted (LibraryMade.swift). Everything on the main thread.
import Foundation
import AVFoundation
import UIKit
import VideoToolbox

// One of the two ways, on the screen's layer.
protocol FilmPlayer: AnyObject {
    var layer: CALayer { get }
    var pos: Double { get }
    var ready: Bool { get }
    var shape: Double { get }
    func play()
    func pause()
    func loud(_ v: Float)
    func close()
}

final class LibraryFilm {
    struct Track: Hashable { let key: String, name: String, lang: String }
    // What LibraryPlayer hears; waits: why nothing may be fetched now, "" when it may.
    struct Events { let changed: () -> Void, ended: () -> Void, failed: (String) -> Void, waits: () -> String }

    let id: String
    let screen = FilmScreen()
    private(set) var length = 0.0
    private(set) var audio: [Track] = [], subs: [Track] = []
    private(set) var audioAt = 0, sub = ""
    var shape: Double { engine?.shape ?? 16 / 9 }
    var converted: Bool { info != nil && !direct }

    private unowned let core: Core
    private unowned let lib: Library
    private let on: Events
    private var info: JSON?
    private var from: Double? // nil: where it was left, as the computer says
    private var playing: Bool
    private var level: Float
    private var engine: FilmPlayer?
    private var direct = true
    private var tries = 0, run = 0
    private var closed = false, finished = false
    private var cues: LibraryCues?
    private let here: Bool // downloaded: nothing is asked of a computer

    static let hevc = VTIsHardwareDecodeSupported(kCMVideoCodecType_HEVC)
    private static let files = ["mp4": "public.mpeg-4", "m4v": "com.apple.m4v-video", "mov": "com.apple.quicktime-movie", "3gp": "public.3gpp"] // what iOS' player opens
    private static let sounds: Set<String> = ["aac", "mp3", "ac3", "eac3", "alac", "flac"]
    // Can iOS play it as it is? raw: what the computer says of the file.
    static func plays(_ raw: JSON, _ audio: Int) -> Bool {
        guard files[raw.str("x", max: 10)] != nil else { return false }
        let codec = raw.str("codec", max: 20), pix = raw.str("pix", max: 20)
        if codec.isEmpty { return true } // the computer can't tell: tried
        let all = raw["audio"] as? [String] ?? [], sound = all.indices.contains(audio) ? all[audio] : ""
        let picture = codec == "h264" ? ["yuv420p", "yuvj420p"].contains(pix) : codec == "hevc" ? hevc && ["yuv420p", "yuv420p10le"].contains(pix) : false
        return picture && (sound.isEmpty || sounds.contains(sound))
    }
    static func tracks(_ o: JSON, _ k: String) -> [Track] {
        (o[k] as? [JSON] ?? []).enumerated().map { i, x in
            let lang = x.str("lang", max: 12), said = lang.isEmpty ? "" : Locale(identifier: I18n.shared.lang).localizedString(forLanguageCode: lang)?.localizedCapitalized ?? lang
            let name = [said, x.str("title", max: 80)].filter { !$0.isEmpty }.joined(separator: " · ")
            return Track(key: k == "subs" ? x.str("k", max: 12) : String(i), name: name.isEmpty ? "\(i + 1)" : name, lang: lang)
        }
    }

    init(_ core: Core, _ lib: Library, _ id: String, from: Double?, play: Bool, level: Float, _ on: Events) {
        self.core = core; self.lib = lib; self.id = id; self.from = from; playing = play; self.level = level; self.on = on; here = lib.down.has(id)
        if here {
            let u = lib.down.about(id), at = lib.down.shelf.row(id)?.num("at") ?? 0
            DispatchQueue.main.async { [weak self] in
                guard let self = self, !self.closed else { return }
                guard let b = try? Data(contentsOf: u), var o = (try? JSONSerialization.jsonObject(with: b)) as? JSON else { return on.failed("") }
                o["at"] = at
                self.know(o)
            }
            return
        }
        lib.ask("film", ["id": id], wait: 45) { [weak self] d, e in
            guard let self = self, !self.closed else { return }
            guard let o = d as? JSON else { return on.failed(e == "unknown" ? tr("Update the Media Library plugin on {name} to use it from this phone.", ["name": core.host?.name ?? ""]) : e ?? "") }
            self.know(o)
        }
    }
    private func know(_ o: JSON) {
        info = o; length = o.num("l")
        audio = Self.tracks(o, "audio"); subs = Self.tracks(o, "subs")
        let a = o.str("aud", max: 12), s = o.str("sub", max: 12) // the languages chosen last, on any film
        audioAt = (a.isEmpty ? nil : audio.firstIndex { $0.lang == a }) ?? o.int("first")
        let was = from ?? o.num("at")
        direct = here || Self.plays(o.obj("raw") ?? [:], audioAt)
        NSLog("TwinDesk: film: %@ direct %d", String(describing: o["raw"] ?? ""), direct ? 1 : 0)
        start(was)
        if !s.isEmpty, s != "-", let t = subs.first(where: { $0.lang == s }) { subtitle(t.key) }
        on.changed()
    }

    // ---- which way ----

    private func start(_ at: Double) {
        if closed { return }
        run += 1
        let mine = run, still = { [weak self] () -> Bool in self.map { !$0.closed && $0.run == mine } ?? false }
        engine?.close(); engine = nil
        from = at
        guard let o = info else { return }
        if direct {
            let raw = o.obj("raw") ?? [:]
            let kept = here ? link(raw.str("x", max: 10)) : nil
            if here, kept == nil { return on.failed("") }
            let f = here ? nil : LibraryFilmFile(id, Self.files[raw.str("x", max: 10)] ?? "public.mpeg-4", lib, waits: { [weak self] in self?.waits() ?? "" })
            put(FilmDirect(f, kept, at: at, audio: audio.count > 1 ? audioAt : nil, of: audio.count,
                changed: { [weak self] in if still(), let s = self { if s.length <= 0, let d = s.engine as? FilmDirect { s.length = d.length }; if s.engine?.ready == true { s.tries = 0 }; s.on.changed() } },
                ended: { [weak self] in if still() { self?.over() } },
                broke: { [weak self] why in if still() { self?.broke(why) } }))
            return
        }
        let m = LibraryMade(at: at, changed: { [weak self] in if still() { if self?.engine?.ready == true { self?.tries = 0 }; self?.on.changed() } },
            ended: { [weak self] in if still() { self?.over() } },
            broke: { [weak self] why in if still() { self?.broke(why) } },
            waits: { [weak self] in self?.waits() ?? "" })
        put(m)
        open(m, at, still)
    }
    private func put(_ p: FilmPlayer) {
        engine = p
        screen.show(p.layer)
        p.loud(level)
        if playing { p.play() }
    }
    private func waits() -> String { let w = on.waits(); if !w.isEmpty { on.changed() }; return w }
    private func open(_ m: LibraryMade, _ at: Double, _ still: @escaping () -> Bool) {
        guard still(), let o = info else { return }
        if !waits().isEmpty { DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.open(m, at, still) }; return }
        let dev = o.str("from", max: 80)
        lib.ask("conv", ["do": "open", "from": dev, "id": id, "at": at, "audio": audioAt, "can": ["hevc": Self.hevc], "again": tries > 1], wait: 60) { [weak self] d, e in
            guard let self = self else { return }
            let s = (d as? JSON)?.str("s", max: 40) ?? ""
            guard still() else { if !s.isEmpty { self.lib.ask("conv", ["do": "close", "from": dev, "s": s]) }; return }
            guard let r = d as? JSON, !s.isEmpty else { return self.on.failed(e ?? "") }
            m.begin(self.lib, dev, s, r["start"] == nil ? at : r.num("start"))
        }
    }
    private func over() {
        // Over long before its end: a file iOS can't follow, though it says it can.
        if direct, length > 0, pos < length * 0.9 - 5, info?.bool("tools") == true { return broke("over at \(pos) of \(length)") }
        seen(length); finished = true
        on.ended()
    }
    private func broke(_ why: String) {
        let at = pos
        NSLog("TwinDesk: film: %@ at %f, direct %d", why, at, direct ? 1 : 0)
        if why.hasSuffix("over"), tries < 5 { tries += 1; return start(at) } // paused for long: the computer let it go
        if direct, info?.bool("tools") == true { direct = false; tries = 1; start(at); return on.changed() } // as the computer makes it, then
        tries += 1
        if !direct, tries <= 2 { return start(at) }
        on.failed(direct ? "" : why)
    }

    // ---- controls ----

    var ready: Bool { engine?.ready == true }
    var pos: Double { engine.map { $0.pos } ?? from ?? 0 }
    var known: Bool { info != nil }
    func words() -> String { cues?.at(pos) ?? "" }
    func play() { playing = true; engine?.play() }
    func pause() { guard playing else { return }; playing = false; engine?.pause(); seen(pos) }
    func loud(_ v: Float) { level = v; engine?.loud(v) }
    func seek(_ to: Double) {
        let t = min(max(0, to), length > 0 ? max(0, length - 1) : 1e6)
        if info == nil { from = t } else if let d = engine as? FilmDirect { d.seek(t) } else { start(t) }
        seen(t)
    }
    func language(_ n: Int) {
        guard n != audioAt, audio.indices.contains(n), let o = info else { return }
        let at = pos
        audioAt = n
        direct = here || (Self.plays(o.obj("raw") ?? [:], n) && direct)
        if direct, let d = engine as? FilmDirect { d.sound(n) } else { start(at) }
        on.changed()
    }
    func subtitle(_ k: String) {
        sub = k; cues = nil
        on.changed()
        guard !k.isEmpty, let o = info else { return }
        if here { cues = (o.obj("texts")?[k] as? String).map(LibraryCues.init); return }
        lib.ask("sub", ["from": o.str("from", max: 80), "id": id, "k": k], wait: 120) { [weak self] d, e in
            guard let self = self, !self.closed, self.sub == k else { return }
            guard let z = (d as? JSON)?["z"] as? String, !z.isEmpty else { return self.lib.said(e ?? "?") }
            DispatchQueue.global(qos: .userInitiated).async {
                let c = LibraryCues(Self.unzip(z))
                DispatchQueue.main.async { if !self.closed, self.sub == k { self.cues = c } }
            }
        }
    }
    // gzip as Node writes it, in base64: ten bytes, what's packed, eight bytes.
    static func unzip(_ s: String) -> String {
        guard let z = Data(base64Encoded: s), z.count > 18 else { return "" }
        let t = (try? (Data(z.dropFirst(10).dropLast(8)) as NSData).decompressed(using: .zlib)) as Data?
        return String(decoding: (t ?? Data()).prefix(5_000_000), as: UTF8.self)
    }
    // iOS tells a file's kind by its name: another name for the one that is kept.
    private func link(_ x: String) -> URL? {
        let fm = FileManager.default, to = fm.temporaryDirectory.appendingPathComponent("library-film." + (Self.files[x] == nil ? "mp4" : x))
        try? fm.removeItem(at: to)
        return (try? fm.linkItem(at: lib.down.file(id), to: to)).map { to }
    }
    // Back on the screen: what converts may have lost its place there.
    func back() { if let m = engine as? LibraryMade, m.lost { start(pos) } }

    // How far it was watched, for every computer.
    private var noted = Date.distantPast
    func note() { if playing, ready, Date().timeIntervalSince(noted) > 45 { seen(pos) } }
    private func seen(_ at: Double) {
        guard info != nil, length > 0 else { return }
        noted = Date()
        if here { lib.down.watched(id, at, length); if !lib.ready { return } }
        lib.ask("watched", ["id": id, "at": at, "len": length])
    }
    func close() {
        if closed { return }
        if !finished { seen(pos) }
        from = pos
        closed = true; run += 1
        engine?.close(); engine = nil
    }
}

// Where it's drawn, whichever page shows it.
final class FilmScreen: UIView {
    private var shown: CALayer?
    override init(frame: CGRect) { super.init(frame: frame); backgroundColor = .black; isUserInteractionEnabled = false }
    required init?(coder: NSCoder) { fatalError() }
    func show(_ l: CALayer) { shown?.removeFromSuperlayer(); shown = l; layer.addSublayer(l); setNeedsLayout() }
    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin(); CATransaction.setDisableActions(true); shown?.frame = bounds; CATransaction.commit()
    }
}

// ---- as it is ----

final class FilmDirect: FilmPlayer {
    private let player: AVPlayer, item: AVPlayerItem, asset: AVURLAsset
    private let file: LibraryFilmFile? // nil: a file of this iPhone
    private let screen = AVPlayerLayer()
    private var watch: [NSKeyValueObservation] = [], ends: [NSObjectProtocol] = []
    private var at: Double, playing = false, open = false, stalled = false, closed = false
    private var seeking = 0
    private var wanted: Int?
    private let sounds: Int
    private let changed: () -> Void, broke: (String) -> Void

    init(_ f: LibraryFilmFile?, _ kept: URL?, at: Double, audio: Int?, of sounds: Int, changed: @escaping () -> Void, ended: @escaping () -> Void, broke: @escaping (String) -> Void) {
        file = f; self.at = at; wanted = audio; self.sounds = sounds; self.changed = changed; self.broke = broke
        asset = AVURLAsset(url: kept ?? URL(string: "td-film://film/\(f?.id ?? "")")!)
        if let f = f { asset.resourceLoader.setDelegate(f, queue: .main) }
        item = AVPlayerItem(asset: asset)
        item.preferredForwardBufferDuration = 30
        player = AVPlayer(playerItem: item)
        player.allowsExternalPlayback = false
        player.preventsDisplaySleepDuringVideoPlayback = true
        screen.player = player
        screen.videoGravity = .resizeAspect
        f?.enough = { [weak self] in self.map { $0.ahead > 60 } ?? true }
        f?.broke = { [weak self] why in self?.fail(why) }
        watch = [
            item.observe(\.status) { [weak self] _, _ in DispatchQueue.main.async { self?.status() } },
            player.observe(\.timeControlStatus) { [weak self] p, _ in
                DispatchQueue.main.async {
                    guard let self = self, !self.closed, self.open else { return }
                    let s = p.timeControlStatus == .waitingToPlayAtSpecifiedRate
                    if s != self.stalled { self.stalled = s; changed() }
                }
            },
        ]
        let c = NotificationCenter.default
        ends = [
            c.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in if self?.closed == false { ended() } },
            c.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] n in self?.fail((n.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error)?.localizedDescription ?? "") },
        ]
    }
    private func fail(_ why: String) { if !closed { broke(why) } }
    private func status() {
        guard !closed, !open else { return }
        if item.status == .failed { return fail(item.error?.localizedDescription ?? "") }
        guard item.status == .readyToPlay else { return }
        // Its picture is of a kind iOS doesn't draw (HEVC under another name…): only the sound would play.
        if let v = item.tracks.compactMap(\.assetTrack).first(where: { $0.mediaType == .video }) { if !v.isPlayable { return fail("its picture can't be drawn") } } else { return fail("no picture") }
        open = true
        if let n = wanted { sound(n) }
        if at > 0.5 { seek(at) }
        if playing { player.play() }
        changed()
    }
    private var ahead: Double {
        guard open, let r = item.loadedTimeRanges.map(\.timeRangeValue).first(where: { $0.containsTime(player.currentTime()) }) else { return 0 }
        return (r.end - player.currentTime()).seconds
    }
    var layer: CALayer { screen }
    var length: Double { item.duration.isNumeric ? item.duration.seconds : 0 }
    var ready: Bool { open && !stalled && seeking == 0 }
    var pos: Double { if !open || seeking > 0 { return at }; let t = player.currentTime(); return t.isNumeric ? max(0, t.seconds) : at }
    var shape: Double { let s = item.presentationSize; return s.width > 0 && s.height > 0 ? s.width / s.height : 16 / 9 }
    func play() { playing = true; if open { player.play() } }
    func pause() { playing = false; player.pause() }
    func loud(_ v: Float) { player.volume = v }
    func seek(_ to: Double) {
        at = to
        guard open else { return }
        seeking += 1
        let t = CMTime(seconds: to, preferredTimescale: 1000), some = CMTime(seconds: 2, preferredTimescale: 1)
        player.seek(to: t, toleranceBefore: some, toleranceAfter: .zero) { [weak self] _ in DispatchQueue.main.async { if let s = self, !s.closed { s.seeking -= 1; s.changed() } } }
    }
    func sound(_ n: Int) {
        wanted = n
        guard open else { return }
        asset.loadMediaSelectionGroup(for: .audible) { [weak self] g, _ in
            DispatchQueue.main.async {
                guard let self = self, !self.closed, self.wanted == n else { return }
                guard let g = g, g.options.count == self.sounds else { if n > 0 { self.fail("its sounds aren't told apart") }; return }
                self.item.select(g.options[n], in: g)
            }
        }
    }
    func close() {
        if closed { return }
        closed = true
        watch = []; for e in ends { NotificationCenter.default.removeObserver(e) }; ends = []
        player.pause(); player.replaceCurrentItem(with: nil); screen.player = nil
        screen.removeFromSuperlayer()
        file?.close()
    }
}

// The file on the computer, in blocks: read anywhere, asked for a way ahead, a part of it kept on the disk.
final class LibraryFilmFile: NSObject, AVAssetResourceLoaderDelegate {
    private static let block = 180_000 // the computer's own most
    let id: String
    var enough: () -> Bool = { false }
    var broke: (String) -> Void = { _ in }
    private let type: String
    private unowned let lib: Library
    private let waits: () -> String
    private let disk: FileHandle?
    private var b = FilmBlocks(places: 700, ahead: 150, block: LibraryFilmFile.block) // 126 MB here, 27 MB ahead
    private var asks: [AVAssetResourceLoadingRequest] = []
    private var busy = 0, missed = 0, shut = false
    private var later: DispatchWorkItem?

    init(_ id: String, _ type: String, _ lib: Library, waits: @escaping () -> String) {
        self.id = id; self.type = type; self.lib = lib; self.waits = waits
        let fm = FileManager.default, dir = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0], f = dir.appendingPathComponent("library-film-\(UUID().uuidString)")
        fm.createFile(atPath: f.path, contents: nil)
        disk = try? FileHandle(forUpdating: f)
        try? fm.removeItem(at: f) // gone with the last one that holds it
        super.init()
        fetch()
    }
    private var want: Int { (asks.last?.dataRequest).map { Int($0.currentOffset) / Self.block } ?? 0 }
    private var starving: Bool { asks.contains { r in r.dataRequest.map { !b.has(Int($0.currentOffset) / Self.block) } ?? true } }
    private func again(_ s: Double) {
        later?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.fetch() }
        later = w
        DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
    }
    private func fetch() {
        later?.cancel()
        if shut { return }
        if !waits().isEmpty { return again(2) }
        while busy < (b.size < 0 ? 1 : 4) {
            if b.size >= 0, asks.isEmpty || (!starving && enough()) { return again(0.5) }
            guard let n = b.next(want) else { return }
            busy += 1
            part(n, Data())
        }
    }
    // A block, in more pieces than one when it comes through another computer.
    private func part(_ n: Int, _ had: Data) {
        let need = b.size < 0 ? Self.block : b.length(n)
        lib.ask("read", ["id": id, "at": n * Self.block + had.count, "most": need - had.count], wait: 25) { [weak self] d, e in
            guard let self = self, !self.shut else { return }
            guard let o = d as? JSON, let x = Data(base64Encoded: o["b"] as? String ?? ""), !x.isEmpty, self.b.size(o.int("size")) else { return self.miss(n, d == nil ? e ?? "" : "it changed") }
            let all = had + x, whole = self.b.length(n)
            if all.count < whole { return self.part(n, all) }
            let p = self.b.room(self.want)
            do { try self.disk?.seek(toOffset: UInt64(p * Self.block)); try self.disk?.write(contentsOf: all.prefix(whole)) } catch { return self.miss(n, error.localizedDescription) }
            self.b.have(n, p)
            self.busy -= 1; self.missed = 0
            self.serve()
            self.fetch()
        }
    }
    private func miss(_ n: Int, _ why: String) {
        busy -= 1; b.missed(n); missed += 1
        NSLog("TwinDesk: film: %@", why)
        if missed > 12 { missed = 0; return broke(why) }
        again(1)
    }
    func resourceLoader(_ l: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource r: AVAssetResourceLoadingRequest) -> Bool {
        if shut { return false }
        asks.append(r)
        serve(); fetch()
        return true
    }
    func resourceLoader(_ l: AVAssetResourceLoader, didCancel r: AVAssetResourceLoadingRequest) { asks.removeAll { $0 === r } }
    private func serve() {
        guard b.size > 0, let f = disk else { return }
        asks.removeAll { r in
            if r.isCancelled || r.isFinished { return true }
            if let c = r.contentInformationRequest { c.contentType = type; c.contentLength = Int64(b.size); c.isByteRangeAccessSupported = true }
            guard let d = r.dataRequest else { r.finishLoading(); return true }
            let end = d.requestsAllDataToEndOfResource ? b.size : min(b.size, Int(d.requestedOffset) + d.requestedLength)
            while Int(d.currentOffset) < end {
                let at = Int(d.currentOffset), n = at / Self.block, i = at % Self.block
                guard let p = b.at(n) else { return false }
                guard (try? f.seek(toOffset: UInt64(p * Self.block + i))) != nil, let x = try? f.read(upToCount: min(b.length(n) - i, end - at)), !x.isEmpty else { r.finishLoading(with: URLError(.cannotOpenFile)); return true }
                d.respond(with: x)
            }
            r.finishLoading()
            return true
        }
    }
    func close() {
        if shut { return }
        shut = true
        later?.cancel()
        for r in asks { r.finishLoading(with: URLError(.cancelled)) }
        asks = []
        try? disk?.close()
    }
}
