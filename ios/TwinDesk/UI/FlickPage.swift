// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Flick page: Photos and Files, as Apple's own do it. A tap opens, up and down scrolls, a sideways drag or a hold lifts one,
// two fingers make the photos larger or smaller. Select, and only it, starts choosing: a tap or a sideways sweep then.
// The chosen wait on the shelf at the bottom, from both tabs, the gallery and Apple's file browser: drag them off any side of the
// screen, or Send does it.
import Photos
import PhotosUI
import QuickLook
import SwiftUI

struct FlickPage: View {
    private(set) static var shown = false // files dropped here wait on the shelf
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @ObservedObject private var shelf = FlickShelf.shared
    @ObservedObject private var folders = FlickFolders.shared
    @Environment(\.scenePhase) private var phase
    @AppStorage("flick.tab") private var tab = "photos"
    @AppStorage("flick.list") private var photoList = false
    @AppStorage("flick.fileList") private var fileList = true
    @State private var source: FlickSource?
    @State private var turn = 0 // of the last look: an older one that ends later isn't shown
    @State private var albums: [PHAssetCollection] = []
    @State private var album: PHAssetCollection?
    @State private var trail: [FlickItem] = [] // the folders gone into
    @State private var find = ""
    @State private var gallery: [PhotosPickerItem] = []
    @State private var galleryOpen = false
    @State private var picking = false
    @State private var adding = false
    @State private var preview: URL?
    @State private var settings = false
    @State private var opening = false
    @State private var intro = !DeckTourStore.done("flick")

    private var files: Bool { tab == "files" }
    private var list: Bool { files ? fileList : photoList }

    var body: some View {
        if core.flicks { page } else {
            PageScroll(title: tr("Flick")) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(tr("Not connected")).font(.headline)
                    Text(tr("Drag a file or a photo off any side of the screen, to the computer.")).font(.subheadline).foregroundStyle(.secondary)
                    Button(tr("Connect")) { ui.open(.connection) }.primaryButton()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }

    private var page: some View {
        let access = PhotoAccess.now
        return VStack(spacing: 0) {
            Picker("", selection: $tab) { Text(tr("Photos")).tag("photos"); Text(tr("Files")).tag("files") }
                .pickerStyle(.segmented).labelsHidden().padding(.horizontal, 16).padding(.vertical, 8)
            if files { fileBar }
            if files || access == .ok || access == .partial { grid } else {
                VStack(spacing: 12) {
                    Text(tr("Allow photos to choose them on this page")).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    if access == .ask { Button(tr("Allow")) { core.hub.askPhotos() }.primaryButton() }
                }
                .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .safeAreaInset(edge: .bottom) { if !shelf.items.isEmpty { FlickTray(core: core) { open($0) } } }
        .background(Backdrop())
        .navigationTitle(shelf.items.isEmpty ? (files ? trail.last?.name : album?.localizedTitle) ?? tr("Flick") : trCount(shelf.items.count, "item"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .navigationBarTrailing) {
                Button(shelf.selecting ? tr("Cancel") : tr("Select")) { if shelf.selecting { shelf.clear() } else { shelf.selecting = true } }
                menu
                Button { settings = true } label: { Image(systemName: "gearshape") }.accessibilityLabel(tr("Settings"))
            }
        }
        .overlay { if opening { ProgressView(tr("Opening…")).padding(24).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16)) } }
        .overlay { if intro { FlickIntro { DeckTourStore.set("flick"); withAnimation { intro = false } } } }
        .photosPicker(isPresented: $galleryOpen, selection: $gallery, maxSelectionCount: 50, matching: .any(of: [.images, .videos]), photoLibrary: .shared())
        // Two file choosers can't share a view: the folder's has its own.
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in if case .success(let l) = r { shelf.take(l) } }
        .background(Color.clear.fileImporter(isPresented: $adding, allowedContentTypes: [.folder]) { r in if case .success(let u) = r { folders.add(u); look() } })
        .quickLookPreview($preview)
        .sheet(isPresented: $settings) { FlickSettings().environmentObject(core) }
        .onAppear { Self.shown = true; look(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { if Self.shown { FlickShow.shared.shown(core, true) } } }
        .onDisappear { Self.shown = false; FlickShow.shared.shown(core, false) }
        .onChange(of: core.tick) { _ in FlickShow.shared.warm(core) } // the computer came or went, or has another animation
        .onChange(of: gallery) { items in picked(items) }
        .onChange(of: tab) { _ in source = nil; look() }
        .onChange(of: find) { _ in look() }
        .onChange(of: access) { _ in look() }
        .onChange(of: phase) { p in if p == .active { look() } } // one taken or saved meanwhile
        .onChange(of: core.files.batches.first?.finished) { _ in if files { look() } }
    }

    private var menu: some View {
        Menu {
            if files {
                Button { picking = true } label: { Label(tr("Choose files"), systemImage: "doc.badge.plus") }
                Button { adding = true } label: { Label(tr("Add a folder"), systemImage: "folder.badge.plus") }
                if let p = trail.last?.url?.path, folders.added(p) {
                    Button(role: .destructive) { folders.remove(p); trail = []; look() } label: { Label(tr("Remove folder from this list"), systemImage: "folder.badge.minus") }
                }
            } else {
                Button { galleryOpen = true } label: { Label(tr("Open gallery"), systemImage: "photo.on.rectangle.angled") }
                if !albums.isEmpty {
                    Menu {
                        Button(tr("All photos")) { album = nil; look() }
                        ForEach(albums, id: \.localIdentifier) { a in Button(a.localizedTitle ?? "") { album = a; look() } }
                    } label: { Label(tr("Albums"), systemImage: "rectangle.stack") }
                }
            }
            Button { if files { fileList.toggle() } else { photoList.toggle() } } label: {
                Label(list ? tr("Show as a grid") : tr("Show as a list"), systemImage: list ? "square.grid.3x3" : "list.bullet")
            }
        } label: { Image(systemName: "ellipsis.circle") }
        .accessibilityLabel(tr("More"))
    }

    private var fileBar: some View {
        HStack(spacing: 10) {
            if !trail.isEmpty {
                Button { trail.removeLast(); find = ""; look() } label: { Image(systemName: "chevron.left").font(.body.weight(.semibold)).frame(width: 30, height: 36) }.accessibilityLabel(tr("Back"))
            }
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField(tr("Search files"), text: $find).autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.done)
                if !find.isEmpty { Button { find = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }.accessibilityLabel(tr("Clear")) }
            }
            .padding(.horizontal, 10).frame(height: 36).background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .padding(.horizontal, 16).padding(.bottom, 8)
    }

    @ViewBuilder
    private var grid: some View {
        if let s = source {
            ZStack {
                FlickGrid(core: core, source: s, list: list, open: { open($0) }).ignoresSafeArea(.container, edges: .bottom)
                if files, trail.isEmpty, find.isEmpty, folders.places.isEmpty {
                    VStack(spacing: 10) {
                        Text(tr("Add a folder from iCloud Drive or this {device} to see its files here.", ["device": Device.word])).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        HStack { Button(tr("Add a folder")) { adding = true }.primaryButton(); Button(tr("Choose files")) { picking = true }.secondaryButton() }
                    }
                    .padding(20).frame(maxHeight: .infinity, alignment: .bottom)
                } else if s.count == 0 { Text(find.isEmpty ? tr("No files here") : tr("Nothing found")).foregroundStyle(.secondary) }
            }
        } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
    }

    // What the tab shows, looked up off the main thread.
    private func look() {
        turn += 1
        let me = turn
        if !files {
            guard PhotoAccess.now == .ok || PhotoAccess.now == .partial else { return }
            let a = album, first = albums.isEmpty
            DispatchQueue.global(qos: .userInitiated).async {
                let s = FlickSource(album: a)
                DispatchQueue.main.async { if me == turn { source = s } }
                if first { let l = FlickSource.albums(); DispatchQueue.main.async { albums = l } }
            }
            return
        }
        let roots = folders.roots, dir = trail.last?.url, named = find.trimmingCharacters(in: .whitespaces)
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + (named.isEmpty ? 0 : 0.2)) {
            guard me == turn else { return }
            let s: FlickSource
            if !named.isEmpty { s = FlickSource(files: [("", FlickFolders.recent(dir.map { [$0] } ?? roots.compactMap { $0.url }, named: named))]) }
            else if let d = dir { s = FlickSource(files: [("", FlickFolders.list(d))]) }
            else { s = FlickSource(files: [(tr("Folders"), roots), (tr("Recent"), FlickFolders.recent(roots.compactMap { $0.url }))]) }
            DispatchQueue.main.async { if me == turn { source = s } }
        }
    }

    private func open(_ x: FlickItem) {
        if x.folder { trail.append(x); find = ""; look(); return }
        guard !opening else { return }
        opening = true
        let show = { (u: URL?) in opening = false; preview = u }
        if let a = x.asset { core.hub.originals(of: [a]) { l in DispatchQueue.main.async { show(l.first) } } }
        else if let u = x.url { DispatchQueue.global(qos: .userInitiated).async { let c = FlickFolders.copy(u); DispatchQueue.main.async { show(c) } } }
    }

    // From the system's picker: onto the shelf. Ones we may not look up come as files.
    private func picked(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        gallery = []
        var rest: [PhotosPickerItem] = [], got: [FlickItem] = []
        for it in items {
            if PhotoAccess.now == .ok || PhotoAccess.now == .partial, let id = it.itemIdentifier,
               let a = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject { got.append(FlickItem(a)) } else { rest.append(it) }
        }
        shelf.add(got)
        guard !rest.isEmpty else { return }
        Task {
            for it in rest {
                if let f = try? await it.loadTransferable(type: PickedFile.self) { await MainActor.run { shelf.add([FlickItem(f.url, size: FlickFolders.size(f.url), date: Date())]) } }
            }
        }
    }
}

// The shelf: what goes, in a row. Dragged up (or off it) they are all in the hand; Send throws them.
private struct FlickTray: View {
    let core: Core
    let open: (FlickItem) -> Void
    @ObservedObject private var shelf = FlickShelf.shared
    @State private var hand = Flick.Hand()
    @State private var held: [FlickItem] = []
    @State private var places: [String: CGRect] = [:]
    @GestureState private var down = false
    private static let side: CGFloat = 58

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 12) { ForEach(shelf.items, id: \.id) { x in tile(x) } }.padding(.horizontal, 16).padding(.top, 8)
            }
            .frame(height: Self.side + 10)
            .scrollDisabled(!held.isEmpty)
            HStack(spacing: 10) {
                Text(tr("Drag one to take them all")).font(.footnote).foregroundStyle(.secondary)
                Spacer()
                Button(tr("Clear")) { withAnimation { shelf.clear() } }.secondaryButton()
                Button { send() } label: { Label(tr("Send"), systemImage: "paperplane.fill") }.primaryButton()
            }
            .padding(.horizontal, 16)
        }
        .padding(.bottom, 10).background(.regularMaterial)
        .opacity(held.isEmpty ? 1 : 0.35)
        .onPreferenceChange(FlickPlaces.self) { places = $0 }
        .simultaneousGesture(drag)
        // Taken away by the system: put back.
        .onChange(of: down) { d in if !d { DispatchQueue.main.async { if !held.isEmpty { held = []; FlickPile.shared.down(core) } } } }
    }

    private func tile(_ x: FlickItem) -> some View {
        FlickPicture(img: shelf.pics[x.id], size: CGSize(width: Self.side, height: Self.side), round: 10)
            .background(GeometryReader { g in Color.clear.preference(key: FlickPlaces.self, value: [x.id: g.frame(in: .global)]) })
            .onTapGesture { open(x) }
            .overlay(alignment: .topTrailing) {
                Button { withAnimation { shelf.remove(x); if shelf.items.isEmpty { shelf.selecting = false } } } label: {
                    Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, Color(white: 0.35)).font(.system(size: 19)).padding(8).contentShape(Rectangle())
                }
                .offset(x: 14, y: -14).accessibilityLabel(tr("Remove"))
            }
            .accessibilityLabel(x.name.isEmpty ? (x.video ? tr("Video") : tr("Photo")) : x.name)
            .onAppear { shelf.look(x) }
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .global)
            .updating($down) { _, s, _ in s = true }
            .onChanged { g in
                if held.isEmpty {
                    guard g.translation.height < -10, -g.translation.height > abs(g.translation.width), FlickPile.shared.count == 0, !shelf.items.isEmpty else { return }
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    hand = Flick.Hand()
                    held = shelf.items
                    lift(held, g.location)
                }
                hand.add(g.location)
                FlickPile.shared.move(core, g.location)
            }
            .onEnded { g in
                guard !held.isEmpty else { return }
                let l = held
                held = []
                if FlickPile.shared.letGo(core, g.location, hand.speed()) { Flick.send(core, l); shelf.clear() }
            }
    }

    private func lift(_ l: [FlickItem], _ at: CGPoint) {
        let top = l.suffix(3)
        FlickPile.shared.lift(core, l, top.map { shelf.pics[$0.id] }, top.map { places[$0.id] }, at)
    }

    private func send() {
        guard core.flicks, FlickPile.shared.count == 0 else { return }
        let l = shelf.items, s = FlickPile.screen
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        if Flick.drawn(core.store) {
            lift(l, CGPoint(x: s.width / 2, y: s.height * 0.55))
            FlickPile.shared.throwUp(core)
        } else { Flick.tell(core, Flick.Off(side: "top", at: 0.5), count: l.count, files: l.suffix(3).reversed().map { ["name": $0.asset == nil ? $0.name : "photo.jpg"] }) }
        Flick.send(core, l) // whatever becomes of the picture
        withAnimation { shelf.clear() }
    }
}

private struct FlickPlaces: PreferenceKey {
    static var defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) { value.merge(nextValue()) { $1 } }
}

// The photos or files: UIKit's grid, which draws only what is on the screen and keeps scrolling and lifting apart.
struct FlickGrid: UIViewRepresentable {
    let core: Core
    let source: FlickSource
    let list: Bool
    let open: (FlickItem) -> Void

    func makeCoordinator() -> Grid { Grid(self) }

    func makeUIView(context: Context) -> UICollectionView {
        let l = UICollectionViewFlowLayout()
        l.sectionHeadersPinToVisibleBounds = true
        let v = UICollectionView(frame: .zero, collectionViewLayout: l), c = context.coordinator
        v.backgroundColor = .clear
        v.alwaysBounceVertical = true
        v.keyboardDismissMode = .onDrag
        v.register(Cell.self, forCellWithReuseIdentifier: "p")
        v.register(Head.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionHeader, withReuseIdentifier: "h")
        v.dataSource = c
        v.delegate = c
        let hold = UILongPressGestureRecognizer(target: c, action: #selector(Grid.held(_:)))
        hold.minimumPressDuration = 0.35
        let side = UIPanGestureRecognizer(target: c, action: #selector(Grid.held(_:)))
        side.maximumNumberOfTouches = 1
        let pinch = UIPinchGestureRecognizer(target: c, action: #selector(Grid.pinched(_:)))
        for g in [hold, side, pinch] { g.delegate = c; v.addGestureRecognizer(g) }
        v.panGestureRecognizer.require(toFail: side) // sideways is a lift; anything else scrolls
        c.side = side
        c.view = v
        return v
    }

    func updateUIView(_ v: UICollectionView, context: Context) {
        let c = context.coordinator, turned = c.of.list != list || c.of.source !== source
        c.of = self
        if turned { v.reloadData(); v.collectionViewLayout.invalidateLayout() } else { c.mark() }
    }

    // A day's, over its photos.
    final class Head: UICollectionReusableView {
        let label = UILabel(), back = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
        override init(frame: CGRect) {
            super.init(frame: frame)
            label.font = .preferredFont(forTextStyle: .headline)
            addSubview(back)
            addSubview(label)
        }
        required init?(coder: NSCoder) { nil }
        override func layoutSubviews() { super.layoutSubviews(); back.frame = bounds; label.frame = bounds.insetBy(dx: 16, dy: 0) }
    }

    final class Cell: UICollectionViewCell {
        enum Shape { case photo, tile, row }
        let pic = UIImageView(), tick = UIImageView(), veil = UIView(), time = UILabel(), name = UILabel(), note = UILabel(), go = UIImageView(image: UIImage(systemName: "chevron.right"))
        var id = ""
        var folder = false
        var shape = Shape.photo { didSet { setNeedsLayout() } }

        override init(frame: CGRect) {
            super.init(frame: frame)
            pic.clipsToBounds = true
            pic.tintColor = UIColor(TDColor.accent)
            veil.backgroundColor = UIColor.white.withAlphaComponent(0.35)
            time.font = .systemFont(ofSize: 12, weight: .semibold)
            time.textColor = .white
            time.textAlignment = .right
            time.layer.shadowOpacity = 0.6
            time.layer.shadowRadius = 2
            time.layer.shadowOffset = .zero
            name.lineBreakMode = .byTruncatingMiddle
            note.textColor = .secondaryLabel
            go.tintColor = .tertiaryLabel
            go.contentMode = .scaleAspectFit
            tick.preferredSymbolConfiguration = UIImage.SymbolConfiguration(paletteColors: [.white, UIColor(TDColor.accent)])
            tick.image = UIImage(systemName: "checkmark.circle.fill")
            for x in [pic, veil, time, name, note, go, tick] as [UIView] { contentView.addSubview(x) }
            isAccessibilityElement = true
        }
        required init?(coder: NSCoder) { nil }

        override func layoutSubviews() {
            super.layoutSubviews()
            let b = contentView.bounds, row = shape == .row
            pic.frame = row ? CGRect(x: 16, y: 7, width: b.height - 14, height: b.height - 14) : shape == .tile ? CGRect(x: 8, y: 4, width: b.width - 16, height: b.height - 44) : b
            pic.layer.cornerRadius = row ? 8 : shape == .tile ? 10 : 0
            veil.frame = pic.frame
            veil.layer.cornerRadius = pic.layer.cornerRadius
            time.frame = CGRect(x: pic.frame.minX + 4, y: pic.frame.maxY - 20, width: pic.frame.width - 9, height: 16)
            time.isHidden = row
            name.isHidden = shape == .photo
            note.isHidden = shape == .photo
            name.font = .preferredFont(forTextStyle: row ? .body : .caption1)
            note.font = .preferredFont(forTextStyle: row ? .footnote : .caption2)
            name.textAlignment = row ? .natural : .center
            note.textAlignment = name.textAlignment
            if row {
                let x = pic.frame.maxX + 12, w = max(0, b.width - x - 48)
                name.frame = CGRect(x: x, y: 9, width: w, height: b.height / 2 - 9)
                note.frame = CGRect(x: x, y: b.height / 2, width: w, height: b.height / 2 - 9)
            } else {
                name.frame = CGRect(x: 2, y: b.height - 37, width: b.width - 4, height: 18)
                note.frame = CGRect(x: 2, y: b.height - 20, width: b.width - 4, height: 16)
            }
            go.isHidden = !row || !folder
            go.frame = CGRect(x: b.width - 30, y: b.midY - 7, width: 14, height: 14)
            tick.frame = row ? CGRect(x: b.width - 40, y: b.midY - 12, width: 24, height: 24) : CGRect(x: pic.frame.maxX - 28, y: pic.frame.maxY - 28, width: 23, height: 23)
        }

        func mark(_ on: Bool, held: Bool) {
            tick.isHidden = !on
            veil.isHidden = !on || shape == .row
            time.alpha = on ? 0 : 1
            contentView.alpha = held ? 0 : 1
            accessibilityTraits = on ? [.image, .selected] : folder ? .button : .image
        }
    }

    final class Grid: NSObject, UICollectionViewDataSource, UICollectionViewDelegateFlowLayout, UIGestureRecognizerDelegate {
        var of: FlickGrid
        weak var view: UICollectionView?
        weak var side: UIPanGestureRecognizer?
        private let shelf = FlickShelf.shared
        private var hand = Flick.Hand()
        private var lifted: [FlickItem] = []
        private var still: CGPoint? // lifted there by a hold, and not moved since
        private var sweep: (from: Int, was: [FlickItem], last: Int)?
        private var link: CADisplayLink?
        private var finger = CGPoint.zero // on the view's own frame, while sweeping
        private static let widths: [CGFloat] = [190, 124, 84, 58]
        private var zoom = min(3, max(0, UserDefaults.standard.object(forKey: "flick.zoom") as? Int ?? 1))
        private static let details = NSCache<NSString, NSString>() // a photo's name and size, once looked up

        init(_ of: FlickGrid) { self.of = of }

        private var photos: Bool { of.source.photos != nil }
        private func item(_ p: IndexPath) -> FlickItem { of.source[of.source.index(p)] }

        func mark() {
            guard let v = view else { return }
            for p in v.indexPathsForVisibleItems where p.section < of.source.parts.count {
                let x = item(p)
                (v.cellForItem(at: p) as? Cell)?.mark(shelf.has(x), held: lifted.contains(x))
            }
        }

        func numberOfSections(in v: UICollectionView) -> Int { of.source.parts.count }
        func collectionView(_ v: UICollectionView, numberOfItemsInSection s: Int) -> Int { of.source.parts[s].range.count }

        func collectionView(_ v: UICollectionView, viewForSupplementaryElementOfKind kind: String, at p: IndexPath) -> UICollectionReusableView {
            let h = v.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: "h", for: p) as! Head
            h.label.text = of.source.parts[p.section].title
            return h
        }
        func collectionView(_ v: UICollectionView, layout: UICollectionViewLayout, referenceSizeForHeaderInSection s: Int) -> CGSize {
            of.source.parts[s].title.isEmpty ? .zero : CGSize(width: v.bounds.width, height: 36)
        }

        func collectionView(_ v: UICollectionView, cellForItemAt p: IndexPath) -> UICollectionViewCell {
            let c = v.dequeueReusableCell(withReuseIdentifier: "p", for: p) as! Cell, x = item(p)
            c.id = x.id
            c.folder = x.folder
            c.shape = of.list ? .row : photos ? .photo : .tile
            c.pic.image = nil
            c.pic.contentMode = x.asset != nil ? .scaleAspectFill : .scaleAspectFit
            c.pic.backgroundColor = x.asset != nil ? .secondarySystemFill : .clear
            c.time.text = x.video ? Self.length(x.asset?.duration ?? 0) : ""
            let day = x.date.map { DateFormatter.localizedString(from: $0, dateStyle: .medium, timeStyle: of.list ? .short : .none) } ?? ""
            c.name.text = x.name.isEmpty ? (x.video ? tr("Video") : tr("Photo")) : x.name
            c.note.text = x.folder ? "" : [day, x.size > 0 ? ByteCountFormatter.string(fromByteCount: x.size, countStyle: .file) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
            c.accessibilityLabel = x.asset != nil ? [c.name.text ?? "", day].joined(separator: ", ") : x.name
            if of.list, let a = x.asset { detail(a, day, c) }
            c.mark(shelf.has(x), held: lifted.contains(x))
            if x.folder { c.pic.image = UIImage(systemName: "folder.fill"); return c }
            x.picture(zoom == 0 ? 560 : 300) { [weak c] img in if let c = c, c.id == x.id { c.pic.image = img } }
            return c
        }

        private static func length(_ s: Double) -> String {
            let n = Int(s.rounded())
            return n >= 3600 ? String(format: "%d:%02d:%02d", n / 3600, n / 60 % 60, n % 60) : String(format: "%d:%02d", n / 60, n % 60)
        }

        // A photo's own name and size, for the list.
        private func detail(_ a: PHAsset, _ day: String, _ c: Cell) {
            let id = a.localIdentifier
            let put = { (s: String) in
                let l = s.components(separatedBy: "\n")
                c.name.text = l[0]
                if l.count > 1, !l[1].isEmpty { c.note.text = day + " · " + l[1] }
            }
            if let s = Self.details.object(forKey: id as NSString) { return put(s as String) }
            DispatchQueue.global(qos: .userInitiated).async { [weak c] in
                guard let r = PHAssetResource.assetResources(for: a).first else { return }
                let n = r.responds(to: NSSelectorFromString("fileSize")) ? (r.value(forKey: "fileSize") as? NSNumber)?.int64Value ?? 0 : 0
                let s = r.originalFilename + "\n" + (n > 0 ? ByteCountFormatter.string(fromByteCount: n, countStyle: .file) : "")
                Self.details.setObject(s as NSString, forKey: id as NSString)
                DispatchQueue.main.async { if c?.id == id { put(s) } }
            }
        }

        private var gap: CGFloat { of.list ? 0 : photos ? 2 : 8 }
        func collectionView(_ v: UICollectionView, layout: UICollectionViewLayout, minimumLineSpacingForSectionAt s: Int) -> CGFloat { gap }
        func collectionView(_ v: UICollectionView, layout: UICollectionViewLayout, minimumInteritemSpacingForSectionAt s: Int) -> CGFloat { gap }
        func collectionView(_ v: UICollectionView, layout: UICollectionViewLayout, sizeForItemAt p: IndexPath) -> CGSize {
            if of.list { return CGSize(width: max(1, v.bounds.width), height: 62) }
            let n = max(photos ? 2 : 3, floor(v.bounds.width / (photos ? Self.widths[zoom] : 118))), side = floor((v.bounds.width - gap * (n - 1)) / n)
            return CGSize(width: max(1, side), height: max(1, side + (photos ? 0 : 36)))
        }

        func collectionView(_ v: UICollectionView, didSelectItemAt p: IndexPath) {
            v.deselectItem(at: p, animated: false)
            let x = item(p)
            if shelf.selecting, !x.folder { shelf.toggle(x) } else { of.open(x) }
        }

        // Two fingers: fewer and larger, or more and smaller.
        @objc func pinched(_ g: UIPinchGestureRecognizer) {
            guard let v = view, g.state == .changed, photos, !of.list else { return }
            let to = g.scale > 1.3 ? zoom - 1 : g.scale < 0.77 ? zoom + 1 : zoom
            guard to != zoom, Self.widths.indices.contains(to) else { return }
            g.scale = 1
            zoom = to
            UserDefaults.standard.set(to, forKey: "flick.zoom")
            UISelectionFeedbackGenerator().selectionChanged()
            v.performBatchUpdates { v.collectionViewLayout.invalidateLayout() } completion: { _ in if to == 0 { v.reconfigureItems(at: v.indexPathsForVisibleItems) } }
        }

        // Only a drag that starts sideways, on a file or a photo.
        func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
            if g is UIPinchGestureRecognizer { return photos && !of.list && lifted.isEmpty && sweep == nil }
            guard let v = view, FlickPile.shared.count == 0, let p = v.indexPathForItem(at: g.location(in: v)), !item(p).folder else { return false }
            guard let pan = g as? UIPanGestureRecognizer else { return true }
            let d = pan.velocity(in: v)
            return abs(d.x) > abs(d.y) * 1.1
        }

        @objc func held(_ g: UIGestureRecognizer) {
            guard let v = view else { return }
            let p = g.location(in: nil)
            switch g.state {
            case .began:
                guard lifted.isEmpty, sweep == nil, let at = v.indexPathForItem(at: g.location(in: v)) else { return }
                let x = item(at)
                // Choosing (Select), a sideways sweep chooses. Anything else lifts it, with all the chosen; a hold never chooses.
                if !shelf.has(x), g === side, shelf.selecting {
                    sweep = (of.source.index(at), shelf.items, -1)
                    swept(g)
                    return
                }
                still = g === side ? nil : p
                lift(x, p)
            case .changed:
                if sweep != nil { swept(g); return }
                guard !lifted.isEmpty else { return }
                if let s = still { if hypot(p.x - s.x, p.y - s.y) > 10 { still = nil } else { return } }
                hand.add(p)
                FlickPile.shared.move(of.core, p)
            case .ended:
                if sweep != nil { endSweep(); return }
                guard !lifted.isEmpty else { return }
                if still != nil { FlickPile.shared.down(of.core); settle(0.21); return } // held and let go: put back, at a side of the screen too
                let l = lifted, sent = FlickPile.shared.letGo(of.core, p, hand.speed())
                if sent { Flick.send(of.core, l); shelf.clear() }
                settle(sent ? 0 : 0.21)
            default:
                if sweep != nil { endSweep(); return }
                guard !lifted.isEmpty else { return }
                FlickPile.shared.down(of.core)
                settle(0.21)
            }
        }

        private func settle(_ after: Double) { DispatchQueue.main.asyncAfter(deadline: .now() + after) { self.lifted = []; self.mark() } }

        private func lift(_ x: FlickItem, _ p: CGPoint) {
            guard let v = view else { return }
            lifted = shelf.items.filter { $0 != x } + [x] // the one under the finger on top
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            hand = Flick.Hand()
            hand.add(p)
            let top = lifted.suffix(3), cells = v.visibleCells.compactMap { $0 as? Cell }
            let shown = top.map { t in cells.first { $0.id == t.id } }
            FlickPile.shared.lift(of.core, lifted, zip(top, shown).map { t, c in c?.pic.image ?? shelf.pics[t.id] }, shown.map { c in c.map { $0.pic.convert($0.pic.bounds, to: nil) } }, p)
            let me = FlickPile.shared.turn
            if let a = x.asset {
                let o = PHImageRequestOptions()
                o.isNetworkAccessAllowed = true
                o.deliveryMode = .opportunistic
                PHImageManager.default().requestImage(for: a, targetSize: CGSize(width: 640, height: 640), contentMode: .aspectFit, options: o) { img, _ in if let img = img { FlickPile.shared.sharper(img, me) } }
            } else { x.picture(640) { FlickPile.shared.sharper($0, me) } }
            mark()
        }

        // Over the photos: all from the first to the one under the finger; at the top or the bottom the grid goes on.
        private func swept(_ g: UIGestureRecognizer) {
            guard let v = view else { return }
            finger = g.location(in: v.superview)
            let y = finger.y - v.frame.minY, near = y < 70 || y > v.bounds.height - v.adjustedContentInset.bottom - 60
            if near, link == nil, sweep?.last != -1 { link = CADisplayLink(target: self, selector: #selector(tick)); link?.add(to: .main, forMode: .common) }
            if !near { link?.invalidate(); link = nil }
            reach()
        }
        @objc private func tick() {
            guard let v = view, sweep != nil else { endSweep(); return }
            let up = finger.y - v.frame.minY < 70, most = max(0, v.contentSize.height - v.bounds.height + v.adjustedContentInset.bottom)
            v.contentOffset.y = min(most, max(-v.adjustedContentInset.top, v.contentOffset.y + (up ? -8 : 8)))
            reach()
        }
        private func reach() {
            guard let v = view, let s = sweep else { return }
            let p = v.convert(finger, from: v.superview)
            guard let at = v.indexPathForItem(at: CGPoint(x: min(max(p.x, 1), v.bounds.width - 1), y: p.y)) else { return }
            let i = of.source.index(at)
            guard i != s.last, s.from < of.source.count else { return }
            sweep?.last = i
            let was = Set(s.was)
            shelf.items = s.was + (min(s.from, i)...max(s.from, i)).map { of.source[$0] }.filter { !$0.folder && !was.contains($0) }
            if s.last != -1 { UISelectionFeedbackGenerator().selectionChanged() }
        }
        private func endSweep() { sweep = nil; link?.invalidate(); link = nil }
    }
}

// The gear on the Flick page.
private struct FlickSettings: View {
    @EnvironmentObject var core: Core
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let _ = core.tick
        NavigationStack {
            Form {
                Section {
                    ToggleRow(symbol: "tray.and.arrow.down.fill", title: tr("Allow flicking to this device"), detail: tr("Off: files flicked here are refused"), on: flag("flick.here", Flick.here(core.store)))
                    ToggleRow(symbol: "sparkles", title: tr("Flick animations"), detail: tr("The light at the edge as files leave and come in"), on: flag("flick.show", Flick.drawn(core.store)))
                    PhotosInRow()
                }
                Section { } footer: { Text(tr("Files flicked here are in the Files app, under TwinDesk › Received.")) }
            }
            .navigationTitle(tr("Flick")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func flag(_ key: String, _ now: Bool) -> Binding<Bool> {
        Binding(get: { now }, set: { core.store.setFlag(key, $0); core.changed() })
    }
}
