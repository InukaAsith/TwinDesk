// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Flick page shows and holds (UI/FlickPage.swift): photos by day, files, and the shelf of the chosen ones.
//   iOS shows no app another app's files, so Files lists TwinDesk's own and the folders added once (iCloud Drive's, On My iPhone's,
//   another app's), and Choose files takes any others from Apple's own browser.
import Photos
import QuickLookThumbnailing
import SwiftUI
import UIKit

struct FlickItem: Hashable {
    let id: String
    var asset: PHAsset?
    var url: URL?
    var name = ""
    var size: Int64 = 0
    var date: Date?
    var folder = false

    init(_ a: PHAsset) { id = a.localIdentifier; asset = a; date = a.creationDate }
    init(_ u: URL, size: Int64 = 0, date: Date? = nil, folder: Bool = false) {
        id = u.path; url = u; name = u.lastPathComponent; self.size = size; self.date = date; self.folder = folder
    }
    static func == (a: FlickItem, b: FlickItem) -> Bool { a.id == b.id }
    func hash(into h: inout Hasher) { h.combine(id) }

    var video: Bool { asset?.mediaType == .video }

    // Its small picture; a file's is made by the system, as Files does. Told on the main thread, twice at most (a rough one first).
    func picture(_ side: CGFloat, _ got: @escaping (UIImage) -> Void) {
        if let a = asset {
            let o = PHImageRequestOptions()
            o.isNetworkAccessAllowed = true
            PHImageManager.default().requestImage(for: a, targetSize: CGSize(width: side, height: side), contentMode: .aspectFill, options: o) { img, _ in if let img = img { got(img) } }
        } else if let u = url {
            let r = QLThumbnailGenerator.Request(fileAt: u, size: CGSize(width: side / 2, height: side / 2), scale: 2, representationTypes: .all)
            QLThumbnailGenerator.shared.generateBestRepresentation(for: r) { t, _ in if let img = t?.uiImage { DispatchQueue.main.async { got(img) } } }
        }
    }
}

// What the grid draws: photos day by day, or files.
final class FlickSource {
    struct Part { let title: String; let range: Range<Int> }
    let photos: PHFetchResult<PHAsset>?
    let files: [FlickItem]
    private(set) var parts: [Part] = []
    var count: Int { photos?.count ?? files.count }
    subscript(i: Int) -> FlickItem { photos.map { FlickItem($0[i]) } ?? files[i] }

    init(files: [(title: String, items: [FlickItem])]) {
        photos = nil
        self.files = files.flatMap { $0.items }
        var at = 0
        for p in files where !p.items.isEmpty { parts.append(Part(title: p.title, range: at..<(at + p.items.count))); at += p.items.count }
    }

    // The newest photos and videos, of one album or all. Not on the main thread: it looks at each one's day.
    init(album: PHAssetCollection?) {
        files = []
        let o = PHFetchOptions()
        o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        o.predicate = NSPredicate(format: "mediaType == %d || mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
        o.fetchLimit = 5000
        let all = album.map { PHAsset.fetchAssets(in: $0, options: o) } ?? PHAsset.fetchAssets(with: o)
        photos = all
        let f = DateFormatter()
        f.dateStyle = .long
        f.timeStyle = .none
        f.doesRelativeDateFormatting = true
        let cal = Calendar.current
        var from = 0, day: Date?
        all.enumerateObjects { a, i, _ in
            let d = cal.startOfDay(for: a.creationDate ?? .distantPast)
            guard d != day else { return }
            if let was = day { self.parts.append(Part(title: was < Date(timeIntervalSince1970: 0) ? "" : f.string(from: was), range: from..<i)) }
            (from, day) = (i, d)
        }
        if let was = day { parts.append(Part(title: was < Date(timeIntervalSince1970: 0) ? "" : f.string(from: was), range: from..<all.count)) }
    }

    func path(_ i: Int) -> IndexPath? { parts.firstIndex { $0.range.contains(i) }.map { IndexPath(item: i - parts[$0].range.lowerBound, section: $0) } }
    func index(_ p: IndexPath) -> Int { parts[p.section].range.lowerBound + p.item }

    // The albums there is something in: the phone's own first.
    static func albums() -> [PHAssetCollection] {
        var out: [PHAssetCollection] = []
        for s in [PHAssetCollectionSubtype.smartAlbumFavorites, .smartAlbumVideos, .smartAlbumScreenshots, .smartAlbumSelfPortraits] {
            PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: s, options: nil).enumerateObjects { a, _, _ in out.append(a) }
        }
        PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { a, _, _ in out.append(a) }
        let one = PHFetchOptions()
        one.fetchLimit = 1
        return out.filter { PHAsset.fetchAssets(in: $0, options: one).count > 0 }
    }
}

// The chosen ones, from anywhere: they stay until sent or taken off, whichever page is open.
final class FlickShelf: ObservableObject {
    static let shared = FlickShelf()
    @Published var items: [FlickItem] = [] { didSet { ids = Set(items.map { $0.id }); pics = pics.filter { ids.contains($0.key) } } }
    @Published var selecting = false
    @Published private(set) var pics: [String: UIImage] = [:]
    private var ids = Set<String>()

    func has(_ x: FlickItem) -> Bool { ids.contains(x.id) }
    func add(_ l: [FlickItem]) {
        let new = l.filter { !$0.folder && !has($0) }
        if !new.isEmpty { items += new; selecting = true }
    }
    func toggle(_ x: FlickItem) { if has(x) { remove(x) } else { add([x]) } }
    func remove(_ x: FlickItem) { items.removeAll { $0 == x } }
    func clear() { items = []; selecting = false }
    func look(_ x: FlickItem) { if pics[x.id] == nil { x.picture(240) { img in if self.has(x) { self.pics[x.id] = img } } } }

    // Files we may read only now (Apple's browser): our own copies of them.
    func take(_ urls: [URL]) {
        DispatchQueue.global(qos: .userInitiated).async {
            let l = urls.compactMap { u -> FlickItem? in
                let scoped = u.startAccessingSecurityScopedResource()
                defer { if scoped { u.stopAccessingSecurityScopedResource() } }
                return FlickFolders.copy(u).map { FlickItem($0, size: FlickFolders.size($0), date: Date()) }
            }
            DispatchQueue.main.async { self.add(l) }
        }
    }
}

// The folders of the Files tab. Read only, and only while the page shows them.
final class FlickFolders: ObservableObject {
    static let shared = FlickFolders()
    struct Place: Codable { let id: String, name: String, mark: Data }
    private static let key = "flick.folders", most = 12
    @Published private(set) var places: [Place]
    private var open: [String: URL] = [:] // access is kept while the app runs: what is on its way is still read

    private init() { places = UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([Place].self, from: $0) } ?? [] }

    func add(_ u: URL) {
        let scoped = u.startAccessingSecurityScopedResource()
        defer { if scoped { u.stopAccessingSecurityScopedResource() } }
        guard places.count < Self.most, let m = try? u.bookmarkData(), !places.contains(where: { url($0)?.path == u.path }) else { return }
        places.append(Place(id: UUID().uuidString, name: u.lastPathComponent, mark: m))
        save()
    }
    func remove(_ path: String) {
        for p in places where url(p)?.path == path { open.removeValue(forKey: p.id)?.stopAccessingSecurityScopedResource() }
        places.removeAll { p in url(p)?.path == path }
        save()
    }
    func added(_ path: String) -> Bool { places.contains { url($0)?.path == path } }
    private func save() { UserDefaults.standard.set(try? JSONEncoder().encode(places), forKey: Self.key) }

    private func url(_ p: Place) -> URL? {
        if let u = open[p.id] { return u }
        var old = false
        guard let u = try? URL(resolvingBookmarkData: p.mark, bookmarkDataIsStale: &old) else { return nil }
        if u.startAccessingSecurityScopedResource() { open[p.id] = u }
        return u
    }

    // Main thread: the top of the tab.
    var roots: [FlickItem] {
        var own = FlickItem(Files.receivedDir, folder: true)
        own.name = "TwinDesk"
        return [own] + places.compactMap { p in url(p).map { var x = FlickItem($0, folder: true); x.name = p.name; return x } }
    }

    // ---- not on the main thread ----

    static func size(_ u: URL) -> Int64 { Int64((try? u.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0) }

    // A folder's own: folders first, by name; files newest first.
    static func list(_ dir: URL) -> [FlickItem] {
        let keys: [URLResourceKey] = [.isDirectoryKey, .isPackageKey, .fileSizeKey, .contentModificationDateKey]
        let l = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys)) ?? []).compactMap { u -> FlickItem? in
            var u = u
            let n = u.lastPathComponent
            if n.hasPrefix(".") { // one iCloud keeps, not on the phone yet: .name.icloud
                guard n.hasSuffix(".icloud") else { return nil }
                u = dir.appendingPathComponent(String(n.dropFirst().dropLast(7)))
                return FlickItem(u)
            }
            let v = try? u.resourceValues(forKeys: Set(keys))
            if v?.isPackage == true { return nil } // a folder that looks like a file: it can't go as one
            return FlickItem(u, size: Int64(v?.fileSize ?? 0), date: v?.contentModificationDate, folder: v?.isDirectory == true)
        }
        return l.filter { $0.folder }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            + l.filter { !$0.folder }.sorted { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }
    }

    // The files in these folders and the ones in them, newest first. A look, not a search of the phone: it stops at `most`.
    static func recent(_ roots: [URL], most: Int = 3000, shown: Int = 200, named: String = "") -> [FlickItem] {
        var out: [FlickItem] = [], next = roots.map { ($0, 0) }, seen = 0
        while !next.isEmpty, seen < most {
            let (d, deep) = next.removeFirst()
            for x in list(d) {
                seen += 1
                if x.folder { if deep < 3, let u = x.url { next.append((u, deep + 1)) } }
                else if named.isEmpty || x.name.localizedCaseInsensitiveContains(named) { out.append(x) }
            }
        }
        var once = Set<String>()
        return Array(out.sorted { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }.filter { once.insert($0.id).inserted }.prefix(shown))
    }

    // Our own copy (a clone: no room taken on the phone's own disk), fetched from iCloud first where it's only there.
    static func copy(_ u: URL) -> URL? {
        let fm = FileManager.default, dir = fm.temporaryDirectory.appendingPathComponent("flick-" + UUID().uuidString, isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let to = dir.appendingPathComponent(u.lastPathComponent)
        var ok = false, e: NSError?
        NSFileCoordinator().coordinate(readingItemAt: u, options: .withoutChanges, error: &e) { r in ok = (try? fm.copyItem(at: r, to: to)) != nil }
        if !ok { try? fm.removeItem(at: dir) }
        return ok ? to : nil
    }
}
