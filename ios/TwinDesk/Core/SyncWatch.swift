// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A synced folder's changes, told by iOS while TwinDesk is on screen (no polling, no timer):
//   - NSFilePresenter: what the Files app and other apps change in it;
//   - the system's own events for the top folders (files that come, go or get another name, whoever did
//     it, TwinDesk included). Each holds a file descriptor, and iOS gives an app few: 48 folders at most.
// Off screen there is none (Apple asks presenters to go then): a scan when TwinDesk is back finds the rest.
import Foundation

final class SyncWatch: NSObject, NSFilePresenter {
    static let maxDirs = 48
    let presentedItemURL: URL?
    let presentedItemOperationQueue = OperationQueue()
    private let changed: (String, Bool) -> Void // a path, and whether it's a folder to look at
    private var sources: [String: DispatchSourceFileSystemObject] = [:]
    private let q = DispatchQueue(label: "td.drive.watch", qos: .utility)

    init(_ folder: String, _ changed: @escaping (String, Bool) -> Void) {
        presentedItemURL = URL(fileURLWithPath: folder, isDirectory: true)
        self.changed = changed
        super.init()
        presentedItemOperationQueue.maxConcurrentOperationCount = 1
        presentedItemOperationQueue.qualityOfService = .utility
        NSFileCoordinator.addFilePresenter(self)
    }

    // These folders from now on (the engine's queue). The ones not watched until now.
    func watch(_ dirs: [String]) -> [String] {
        let want = dirs.prefix(Self.maxDirs)
        let keep = Set(want)
        for (d, s) in sources where !keep.contains(d) { s.cancel(); sources[d] = nil }
        var added: [String] = []
        for d in want where sources[d] == nil {
            let fd = open(d, O_EVTONLY)
            if fd < 0 { continue }
            let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete], queue: q)
            s.setEventHandler { [weak self, weak s] in
                let gone = s?.data.isDisjoint(with: [.rename, .delete]) == false
                self?.changed(gone ? (d as NSString).deletingLastPathComponent : d, true)
            }
            s.setCancelHandler { close(fd) }
            sources[d] = s
            s.resume()
            added.append(d)
        }
        return added
    }

    func stop() {
        NSFileCoordinator.removeFilePresenter(self)
        for s in sources.values { s.cancel() }
        sources = [:]
    }

    // The path as the engine has it (/var is a link to /private/var); the file itself may be gone already.
    private func tell(_ u: URL) { changed(SyncWatch.real(u.deletingLastPathComponent().path) + "/" + u.lastPathComponent, false) }
    static func real(_ p: String) -> String {
        guard let r = realpath(p, nil) else { return p }
        defer { free(r) }
        return String(cString: r)
    }

    func presentedSubitemDidChange(at url: URL) { tell(url) }
    func presentedSubitemDidAppear(at url: URL) { tell(url) }
    func presentedSubitem(at oldURL: URL, didMoveTo newURL: URL) { tell(oldURL); tell(newURL) }
}
