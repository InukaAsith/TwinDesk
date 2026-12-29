// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drag and drop onto TwinDesk (iPad: from Files, Photos, Safari, in Split View or Stage Manager;
// iPhone: a long press dragged in from another app): what's dropped goes to the computer.
import SwiftUI
import UniformTypeIdentifiers

enum DropIn {
    // Our own copies of what's dropped, under their names. got: one is here (not on the main thread); done: all are (on it).
    static func load(_ providers: [NSItemProvider], got: @escaping (Int, URL, String) -> Void, done: @escaping ([URL]) -> Void) {
        let group = DispatchGroup()
        var urls: [URL] = []
        let lock = NSLock()
        for (n, p) in providers.enumerated() {
            // A file's own bytes (with its name): the most specific type it offers that is data.
            let type = p.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .data) == true } ?? UTType.item.identifier
            group.enter()
            p.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                defer { group.leave() }
                guard let url = url else { return }
                // The URL lives only until this returns: our own copy, under its name.
                let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let name = p.suggestedName.map { n in url.pathExtension.isEmpty || n.hasSuffix("." + url.pathExtension) ? n : n + "." + url.pathExtension } ?? url.lastPathComponent
                let to = dir.appendingPathComponent(name)
                if (try? FileManager.default.copyItem(at: url, to: to)) != nil { lock.lock(); urls.append(to); lock.unlock() }
                got(n, to, name)
            }
        }
        group.notify(queue: .main) { done(urls) }
    }

    // flick: they were flicked in (UI/FlickView.swift): the small pictures of the first go after, for the computer to draw.
    static func take(_ providers: [NSItemProvider], _ core: Core, flick: String = "") {
        guard core.flicks else { return }
        var pics: [Int: JSON] = [:]
        let small = !flick.isEmpty && !core.link.viaBle ? min(3, providers.count) : 0
        let lock = NSLock()
        load(providers) { n, to, name in
            guard n < small else { return }
            var f: JSON = ["name": name]
            if let t = Flick.thumb(file: to) { f["thumb"] = t }
            lock.lock(); pics[n] = f; let all = pics.count == small; let files = (0..<small).compactMap { pics[$0] }; lock.unlock()
            if all { DispatchQueue.main.async { core.flick(["id": flick, "do": "pics", "files": files]) } }
        } done: { urls in
            if !flick.isEmpty { _ = core.flickFiles(urls); return } // told of to its end
            if !core.connected { core.peer.sendFiles(urls); return }
            for u in urls { core.files.adopt(u) }
            core.files.flushShares()
        }
    }
}

struct DropOverlay: View {
    let name: String?
    let connected: Bool

    var body: some View {
        ZStack {
            Color.black.opacity(0.25).ignoresSafeArea()
            VStack(spacing: 12) {
                Image(systemName: connected ? "arrow.down.doc" : "xmark.circle").font(.system(size: 44, weight: .semibold))
                Text(connected ? tr("Drop to send to {name}", ["name": name ?? tr("the computer")]) : tr("Connect to a computer first")).font(.title3.bold())
                if connected { Text(tr("Or flick it off any side of the screen")).font(.subheadline).foregroundStyle(.secondary) }
            }
            .padding(36)
            .glassCard(32, tint: connected ? .blue : .orange)
        }
        .allowsHitTesting(false)
        .transition(.opacity)
    }
}
