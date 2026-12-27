// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick's views (Core/Flick.swift): the Flick page's photos (tap to choose, hold one to lift all that are chosen,
// flick them off any side), the pile under the finger, and files held over TwinDesk from another app.
import Photos
import PhotosUI
import SwiftUI

// The files under the finger. Only FlickHand watches it: nothing else is drawn again while they move.
final class FlickPile: ObservableObject {
    static let shared = FlickPile()
    @Published var pics: [UIImage?] = []
    @Published var count = 0 // 0: none held
    @Published var at = CGPoint.zero
    @Published var gone = false

    func lift(_ pics: [UIImage?], _ count: Int, _ at: CGPoint) {
        gone = false
        self.at = at
        withAnimation(.spring(response: 0.28, dampingFraction: 0.6)) { self.pics = pics; self.count = count }
    }
    func down() { withAnimation(.easeOut(duration: 0.15)) { count = 0 } }
    func fly(_ off: Flick.Off, _ size: CGSize) {
        let far: CGFloat = 140
        withAnimation(.easeIn(duration: 0.19)) {
            switch off.side {
            case "left": at = CGPoint(x: -far, y: off.at * size.height)
            case "right": at = CGPoint(x: size.width + far, y: off.at * size.height)
            case "top": at = CGPoint(x: off.at * size.width, y: -far)
            default: at = CGPoint(x: off.at * size.width, y: size.height + far)
            }
            gone = true
        }
        let n = count
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { if self.gone && self.count == n { self.count = 0; self.gone = false } }
    }
}

// Above the whole app (RootView's overlay).
struct FlickHand: View {
    @ObservedObject private var pile = FlickPile.shared

    var body: some View {
        if pile.count > 0 {
            GeometryReader { _ in
                FlickStack(pics: pile.pics, size: 92)
                    .overlay(alignment: .topTrailing) {
                        if pile.count > 1 {
                            Text("\(pile.count)").font(.caption.bold()).foregroundStyle(.white)
                                .frame(minWidth: 26, minHeight: 26).background(TDColor.accent, in: Capsule()).offset(x: 10, y: -10)
                        }
                    }
                    .scaleEffect(pile.gone ? 0.75 : 1)
                    .position(x: pile.at.x, y: pile.at.y - (pile.gone ? 0 : 30)) // a little above the finger
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
        }
    }
}

struct FlickStack: View {
    let pics: [UIImage?]
    let size: CGFloat

    var body: some View {
        ZStack {
            ForEach(Array(pics.enumerated()), id: \.offset) { i, p in
                Group {
                    if let p = p { Image(uiImage: p).resizable().scaledToFill() } else { Color.secondary.opacity(0.3) }
                }
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size / 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: size / 8, style: .continuous).strokeBorder(.white, lineWidth: 1.5))
                .shadow(color: .black.opacity(0.25), radius: 6, y: 3)
                .rotationEffect(.degrees(Double(i - pics.count + 1) * 9))
            }
        }
        .frame(width: size, height: size)
    }
}

// The page.
struct FlickPage: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        PageScroll(title: tr("Flick")) {
            if core.connected { FlickPhotos() } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text(tr("Not connected")).font(.headline)
                    Text(tr("Connect to a computer, then hold a photo here and flick it over.")).font(.subheadline).foregroundStyle(.secondary)
                    Button(tr("Connect")) { ui.open(.connection) }.primaryButton()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }
}

// The card: the newest photos and videos, what is chosen, and the gallery.
struct FlickPhotos: View {
    @EnvironmentObject var core: Core
    @State private var chosen: [PHAsset] = []
    @State private var pics: [String: UIImage] = [:] // of the chosen ones, small
    @State private var gallery: [PhotosPickerItem] = []

    var body: some View {
        let access = PhotoAccess.now
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("Photos to {name}", ["name": core.host?.name ?? tr("the computer")])).font(.headline)
            if access == .ok || access == .partial {
                FlickGrid(core: core, chosen: $chosen, pics: $pics)
                    .frame(height: 272).clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            } else if access == .ask {
                HStack {
                    Text(tr("Allow photos to choose them on this page")).font(.subheadline).foregroundStyle(.secondary)
                    Spacer()
                    Button(tr("Allow")) { core.hub.askPhotos() }.primaryButton()
                }
            }
            if chosen.isEmpty {
                if access == .ok || access == .partial {
                    Text(tr("Hold a photo and flick it off any side of the screen. Tap to choose several")).font(.footnote).foregroundStyle(.secondary)
                }
            } else {
                HStack(spacing: 14) {
                    FlickStack(pics: chosen.suffix(3).map { pics[$0.localIdentifier] }, size: 44)
                        .padding(6).contentShape(Rectangle())
                        .gesture(tray)
                    Text(trCount(chosen.count, "item"))
                    Spacer()
                    Button(tr("Clear")) { chosen = [] }.secondaryButton()
                    Button(tr("Send")) { Flick.send(core, chosen, [], nil); chosen = [] }.primaryButton()
                }
            }
            PhotosPicker(selection: $gallery, maxSelectionCount: 50, matching: .any(of: [.images, .videos]), photoLibrary: .shared()) {
                Label(tr("Open gallery"), systemImage: "photo.on.rectangle").frame(maxWidth: .infinity)
            }
            .secondaryButton()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard()
        .onChange(of: gallery) { items in picked(items) }
    }

    // From the system's picker: chosen here too, to flick or send. Ones we may not look up go straight on.
    private func picked(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        gallery = []
        var rest: [PhotosPickerItem] = []
        for it in items {
            guard PhotoAccess.now == .ok || PhotoAccess.now == .partial, let id = it.itemIdentifier,
                  let a = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { rest.append(it); continue }
            if !chosen.contains(a) { chosen.append(a) }
            FlickGrid.small(a) { pics[id] = $0 }
        }
        guard !rest.isEmpty else { return }
        Task {
            for it in rest { if let f = try? await it.loadTransferable(type: PickedFile.self) { await MainActor.run { core.files.adopt(f.url) } } }
            await MainActor.run { core.files.flushShares() }
        }
    }

    @State private var hand = Flick.Hand()
    private var tray: some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .onChanged { g in
                if FlickPile.shared.count == 0 { hand = Flick.Hand(); FlickPile.shared.lift(chosen.suffix(3).map { pics[$0.localIdentifier] }, chosen.count, g.location) }
                FlickPile.shared.at = g.location
                hand.add(g.location)
            }
            .onEnded { g in
                if Self.letGo(core, chosen, pics, g.location, hand.speed()) { chosen = [] }
            }
    }

    // true: flicked, on their way.
    static func letGo(_ core: Core, _ chosen: [PHAsset], _ pics: [String: UIImage], _ p: CGPoint, _ v: CGVector) -> Bool {
        let size = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.bounds.size ?? UIScreen.main.bounds.size
        guard let off = Flick.off(p, v, size) else { FlickPile.shared.down(); return false }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        FlickPile.shared.fly(off, size)
        Flick.send(core, chosen, chosen.prefix(3).map { pics[$0.localIdentifier] }, off)
        return true
    }
}

// The grid: UIKit's, which draws only what is on the screen and keeps scrolling and holding apart.
struct FlickGrid: UIViewRepresentable {
    let core: Core
    @Binding var chosen: [PHAsset]
    @Binding var pics: [String: UIImage]

    static func small(_ a: PHAsset, _ done: @escaping (UIImage) -> Void) {
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = true
        o.deliveryMode = .opportunistic
        PHImageManager.default().requestImage(for: a, targetSize: CGSize(width: 256, height: 256), contentMode: .aspectFill, options: o) { img, _ in if let img = img { done(img) } }
    }

    func makeCoordinator() -> Grid { Grid(self) }

    func makeUIView(context: Context) -> UICollectionView {
        let l = UICollectionViewFlowLayout()
        l.minimumInteritemSpacing = 3
        l.minimumLineSpacing = 3
        let v = UICollectionView(frame: .zero, collectionViewLayout: l)
        v.backgroundColor = .clear
        v.register(Cell.self, forCellWithReuseIdentifier: "p")
        v.dataSource = context.coordinator
        v.delegate = context.coordinator
        let hold = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Grid.held(_:)))
        hold.minimumPressDuration = 0.25
        v.addGestureRecognizer(hold)
        context.coordinator.view = v
        return v
    }

    func updateUIView(_ v: UICollectionView, context: Context) {
        context.coordinator.of = self
        context.coordinator.mark()
    }

    final class Cell: UICollectionViewCell {
        let pic = UIImageView(), badge = UILabel(), film = UIImageView(image: UIImage(systemName: "play.fill"))
        var request: PHImageRequestID?
        var id = ""

        override init(frame: CGRect) {
            super.init(frame: frame)
            pic.contentMode = .scaleAspectFill
            pic.clipsToBounds = true
            pic.frame = contentView.bounds
            pic.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            contentView.backgroundColor = .secondarySystemFill
            contentView.addSubview(pic)
            film.tintColor = .white
            contentView.addSubview(film)
            badge.textAlignment = .center
            badge.font = .systemFont(ofSize: 12, weight: .bold)
            badge.textColor = .white
            badge.layer.cornerRadius = 11
            badge.layer.borderWidth = 1.5
            badge.layer.borderColor = UIColor.white.cgColor
            badge.clipsToBounds = true
            contentView.addSubview(badge)
            isAccessibilityElement = true
        }
        required init?(coder: NSCoder) { nil }

        override func layoutSubviews() {
            super.layoutSubviews()
            badge.frame = CGRect(x: bounds.width - 26, y: 4, width: 22, height: 22)
            film.frame = CGRect(x: 6, y: bounds.height - 20, width: 13, height: 14)
        }

        func mark(_ n: Int?) {
            badge.isHidden = n == nil
            badge.text = n.map(String.init)
            badge.backgroundColor = UIColor(TDColor.accent)
            pic.transform = n == nil ? .identity : CGAffineTransform(scaleX: 0.88, y: 0.88)
            pic.layer.cornerRadius = n == nil ? 0 : 10
            accessibilityTraits = n == nil ? .image : [.image, .selected]
        }
    }

    final class Grid: NSObject, UICollectionViewDataSource, UICollectionViewDelegateFlowLayout {
        var of: FlickGrid
        weak var view: UICollectionView?
        private let all: PHFetchResult<PHAsset>
        private let images = PHCachingImageManager()
        private var hand = Flick.Hand()

        init(_ of: FlickGrid) {
            self.of = of
            let o = PHFetchOptions()
            o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
            o.predicate = NSPredicate(format: "mediaType == %d || mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
            o.fetchLimit = 3000
            all = PHAsset.fetchAssets(with: o)
        }

        func mark() {
            guard let v = view else { return }
            for i in v.indexPathsForVisibleItems { (v.cellForItem(at: i) as? Cell)?.mark(of.chosen.firstIndex(of: all[i.item]).map { $0 + 1 }) }
        }

        func collectionView(_ v: UICollectionView, numberOfItemsInSection s: Int) -> Int { all.count }

        func collectionView(_ v: UICollectionView, cellForItemAt i: IndexPath) -> UICollectionViewCell {
            let c = v.dequeueReusableCell(withReuseIdentifier: "p", for: i) as! Cell, a = all[i.item]
            if let r = c.request { images.cancelImageRequest(r) }
            c.id = a.localIdentifier
            c.pic.image = nil
            c.film.isHidden = a.mediaType != .video
            c.accessibilityLabel = a.mediaType == .video ? tr("Video") : tr("Photo")
            c.mark(of.chosen.firstIndex(of: a).map { $0 + 1 })
            let o = PHImageRequestOptions()
            o.isNetworkAccessAllowed = true
            c.request = images.requestImage(for: a, targetSize: CGSize(width: 256, height: 256), contentMode: .aspectFill, options: o) { [weak c] img, _ in
                if let c = c, c.id == a.localIdentifier, let img = img { c.pic.image = img }
            }
            return c
        }

        func collectionView(_ v: UICollectionView, layout: UICollectionViewLayout, sizeForItemAt i: IndexPath) -> CGSize {
            let n = max(3, floor(v.bounds.width / 90)), side = floor((v.bounds.width - 3 * (n - 1)) / n)
            return CGSize(width: max(1, side), height: max(1, side))
        }

        func collectionView(_ v: UICollectionView, didSelectItemAt i: IndexPath) {
            v.deselectItem(at: i, animated: false)
            let a = all[i.item]
            if let n = of.chosen.firstIndex(of: a) { of.chosen.remove(at: n) } else { choose(a, i) }
        }

        private func choose(_ a: PHAsset, _ i: IndexPath) {
            of.pics[a.localIdentifier] = (view?.cellForItem(at: i) as? Cell)?.pic.image
            of.chosen.append(a)
        }

        private var lifted: [PHAsset] = []
        private var small: [String: UIImage] = [:]

        @objc func held(_ g: UILongPressGestureRecognizer) {
            guard let v = view else { return }
            let p = g.location(in: nil)
            switch g.state {
            case .began:
                guard let i = v.indexPathForItem(at: g.location(in: v)) else { g.isEnabled = false; g.isEnabled = true; return }
                let a = all[i.item]
                lifted = of.chosen // the bindings change with the next drawing: what is lifted is kept here
                small = of.pics
                if !lifted.contains(a) { lifted.append(a); small[a.localIdentifier] = (v.cellForItem(at: i) as? Cell)?.pic.image; choose(a, i) }
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                hand = Flick.Hand()
                hand.add(p)
                FlickPile.shared.lift(lifted.suffix(3).map { small[$0.localIdentifier] }, lifted.count, p)
            case .changed:
                guard !lifted.isEmpty else { return }
                hand.add(p)
                FlickPile.shared.at = p
            case .ended:
                guard !lifted.isEmpty else { return }
                if FlickPhotos.letGo(of.core, lifted, small, p, hand.speed()) { of.chosen = [] }
                lifted = []
            default:
                lifted = []
                FlickPile.shared.down()
            }
        }
    }
}

// Files held over TwinDesk from another app (Photos, Files…): dropped, they go to the computer; let go in a flick, they
// also leave on that side.
struct FlickDrop: DropDelegate {
    let core: Core
    let size: CGSize
    @Binding var over: Bool
    private static var hand = Flick.Hand()

    func validateDrop(info: DropInfo) -> Bool { info.hasItemsConforming(to: [.fileURL, .item]) }
    func dropEntered(info: DropInfo) { Self.hand = Flick.Hand(); over = true }
    func dropExited(info: DropInfo) { over = false }
    func dropUpdated(info: DropInfo) -> DropProposal? { Self.hand.add(info.location); return DropProposal(operation: core.connected ? .copy : .cancel) }

    func performDrop(info: DropInfo) -> Bool {
        over = false
        guard core.connected else { return false }
        let l = info.itemProviders(for: [.fileURL, .item])
        guard !l.isEmpty else { return false }
        var id = ""
        if let off = Flick.off(info.location, Self.hand.speed(), size) {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            id = Flick.tell(core, off, count: l.count, files: l.prefix(3).map { ["name": $0.suggestedName ?? "file"] })
        }
        DropIn.take(l, core, flick: id)
        return true
    }
}
