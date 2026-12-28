// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pictures and videos that come from a computer or another phone, saved to Photos too (File Sharing, on until turned off). A copy: the
// file stays in Received. Not what is inside a folder that was sent, nor what is pasted into an app. iOS asks once whether TwinDesk may
// add to Photos (add only: it isn't shown the library for this); what comes before that is answered, off screen, waits for it.
import Photos
import UIKit
import UniformTypeIdentifiers

enum PhotosIn {
    static let key = "files.photos"
    static func on(_ store: Store) -> Bool { store.flag(key, true) }
    static var refused: Bool { [.denied, .restricted].contains(PHPhotoLibrary.authorizationStatus(for: .addOnly)) }
    private static var waiting: [URL] = [] // main thread
    private static var asking = false

    // Main thread, once it's whole. Only what lies in Received itself.
    static func take(_ url: URL, _ store: Store) {
        guard on(store), kind(url) != nil, url.deletingLastPathComponent().standardizedFileURL.path == Files.receivedDir.standardizedFileURL.path else { return }
        waiting.append(url)
        flush()
    }

    static func flush() {
        guard !waiting.isEmpty, !asking else { return }
        switch PHPhotoLibrary.authorizationStatus(for: .addOnly) {
        case .authorized, .limited:
            let l = waiting
            waiting = []
            for u in l { save(u) }
        case .notDetermined:
            guard UIApplication.shared.applicationState == .active else { return } // asked once it's on screen (Core.setFront)
            asking = true
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { _ in DispatchQueue.main.async { asking = false; flush(); Core.shared.changed() } }
        default:
            waiting = []
        }
    }

    static func kind(_ url: URL) -> PHAssetResourceType? {
        guard let t = UTType(filenameExtension: url.pathExtension.lowercased()), !t.conforms(to: .svg) else { return nil }
        return t.conforms(to: .image) ? .photo : t.conforms(to: .movie) ? .video : nil
    }

    private static func save(_ url: URL) {
        guard let k = kind(url) else { return }
        PHPhotoLibrary.shared().performChanges({
            let o = PHAssetResourceCreationOptions()
            o.originalFilename = url.lastPathComponent
            PHAssetCreationRequest.forAsset().addResource(with: k, fileURL: url, options: o)
        }) { ok, e in if !ok { NSLog("TwinDesk: %@ stays in Received only: %@", url.lastPathComponent, e?.localizedDescription ?? "not taken by Photos") } } // a kind Photos doesn't know
    }
}
