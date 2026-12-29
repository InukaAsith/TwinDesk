// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Library page (Library.swift), as Android's: search, songs, artists, albums, playlists, videos, folders, genres and
// years of every computer; what plays at the foot, and over the page its player: the computer it plays on, its queue.
import SwiftUI

// One place in the library: what it lists, and how it's asked for.
struct LibrarySpot: Equatable {
    var tab: LibraryTab
    var kind: String // songs, artist, album, genre, year, folders, lists
    var title = "", sub = ""
    var by: JSON = [:]
    var dev = "", at = ""
    static func == (a: LibrarySpot, b: LibrarySpot) -> Bool { a.tab == b.tab && a.kind == b.kind && a.title == b.title && a.sub == b.sub && a.dev == b.dev && a.at == b.at && NSDictionary(dictionary: a.by).isEqual(to: b.by) }

    var films: Bool { by["video"] != nil }
    var kept: Bool { by["dl"] != nil }
    var songs: Bool { kind == "songs" || (kind == "folders" && !dev.isEmpty) }
    // The songs in it, as the computer finds them.
    func query(_ q: String) -> JSON {
        let place: JSON = kind == "folders" && !dev.isEmpty ? ["in": [dev, at]] : by
        return ["q": q, "by": place]
    }
}

enum LibraryTab: String, CaseIterable, Identifiable {
    case songs, artist, album, lists, down, films, folders, genre, year
    static let alone: [LibraryTab] = [.down, .films, .artist, .album, .lists, .genre, .year] // without a computer: what is on this iPhone
    var id: String { rawValue }
    var title: String {
        switch self {
        case .songs: return tr("Songs")
        case .artist: return tr("Artists")
        case .album: return tr("Albums")
        case .lists: return tr("Playlists")
        case .down: return tr("Downloads")
        case .films: return tr("Videos")
        case .folders: return tr("Folders")
        case .genre: return tr("Genres")
        case .year: return tr("Years")
        }
    }
    var spot: LibrarySpot { self == .films || self == .down ? LibrarySpot(tab: self, kind: "songs", title: title, by: [self == .down ? "dl" : "video": 1]) : LibrarySpot(tab: self, kind: rawValue, title: title) }
}

private func songCount(_ n: Int) -> String { n == 1 ? tr("1 song") : tr("{count} songs", ["count": n.formatted(.number.locale(Locale(identifier: I18n.shared.lang)))]) }

private func both(_ songs: Int, _ films: Int) -> String {
    [songs > 0 || films == 0 ? songCount(songs) : "", films == 1 ? tr("1 video") : films > 1 ? tr("{count} videos", ["count": films.formatted(.number.locale(Locale(identifier: I18n.shared.lang)))]) : ""].filter { !$0.isEmpty }.joined(separator: ", ")
}

// What a spot shows: page after page, as it's scrolled.
final class LibraryRows: ObservableObject {
    static let page = 100
    @Published private(set) var total = -1
    // How many of them the list has now: SwiftUI goes through every row it's given at each change, so it gets the ones reached and
    // some more (29,000 at once held the app up for seconds).
    @Published private(set) var reached = LibraryRows.page * 3
    var shown: Int { min(total, reached) }
    @Published private(set) var why = ""
    private(set) var length = 0.0 // of all of it, s
    @Published private var pages: [Int: [JSON]] = [:]
    private var asked = Set<Int>()
    private var run = 0
    private var spot = LibraryTab.songs.spot, q = ""
    private var lib: Library { Core.shared.library }

    // Another place, other words, or the library changed: what was there stays until the new comes.
    func show(_ s: LibrarySpot, _ words: String, again: Bool) {
        if !again { total = -1; pages = [:]; reached = Self.page * 3 }
        run += 1; asked = []; why = ""; spot = s; q = words
        need(0)
    }
    func at(_ i: Int) -> JSON? { let p = pages[i / Self.page] ?? []; return i % Self.page < p.count ? p[i % Self.page] : nil }
    func need(_ n: Int) {
        if (n + 2) * Self.page > reached { reached = (n + 3) * Self.page }
        guard asked.insert(n).inserted else { return }
        let mine = run
        let first = n == 0
        let got: (Any?, String?) -> Void = { [weak self] d, e in
            guard let self = self, mine == self.run else { return }
            guard let r = d as? JSON else { self.why = e ?? "?"; self.asked.remove(n); return }
            if first { self.pages = [:] }
            self.why = ""; self.pages[n] = r["rows"] as? [JSON] ?? []; self.length = r.num("length"); self.total = r.int("total")
        }
        var o: JSON = ["q": q, "at": n * Self.page, "n": Self.page]
        switch spot.kind {
        case "artist", "album", "genre", "year":
            o["kind"] = spot.kind; o["by"] = spot.by
            lib.lib("groups", [o], got)
        case "songs":
            o["by"] = spot.by
            lib.lib("list", [o], got)
        case "folders": folders(mine)
        default: whole((lib.ready ? lib.lists : lib.down.shelf.lists.map { l in Library.Playlist(id: l.id, name: l.name, n: l.ids.filter(lib.down.has).count) }).filter { q.isEmpty || $0.name.localizedCaseInsensitiveContains(q) }.map { ["id": $0.id, "name": $0.name, "n": $0.n] })
        }
    }
    private func whole(_ l: [JSON]) {
        pages = [:]
        for k in 0..<max(1, (l.count + Self.page - 1) / Self.page) { pages[k] = Array(l.dropFirst(k * Self.page).prefix(Self.page)); asked.insert(k) }
        total = l.count
    }
    private func folders(_ mine: Int) {
        let s = spot, words = q
        lib.lib("tree", [s.dev, s.at]) { [weak self] d, e in
            guard let self = self, mine == self.run else { return }
            guard let r = d as? JSON else { self.why = e ?? "?"; self.asked = []; return }
            let dirs = (r["rows"] as? [JSON] ?? []).map { x -> JSON in var y = x; if s.dev.isEmpty { y["name"] = self.lib.name(of: x.str("dev", max: 200)) }; return y }
                .filter { words.isEmpty || $0.str("name").localizedCaseInsensitiveContains(words) }
            if s.dev.isEmpty { return self.whole(dirs) }
            self.lib.lib("list", [["q": words, "at": 0, "n": 500, "by": ["in": [s.dev, s.at]]] as JSON]) { [weak self] d, _ in
                guard let self = self, mine == self.run else { return }
                self.whole(dirs + ((d as? JSON)?["rows"] as? [JSON] ?? []))
            }
        }
    }
}

struct LibraryView: View {
    @EnvironmentObject var core: Core
    // Kept while the app runs: coming back to the page finds it as it was.
    private final class Place: ObservableObject { static let shared = Place(); @Published var trail = [LibraryTab.songs.spot]; @Published var words = [""] }
    @ObservedObject private var place = Place.shared
    @StateObject private var rows = LibraryRows()
    @State private var player = false
    @State private var adding: Library.Song?
    @State private var filming: Library.Song?

    private var spot: LibrarySpot { place.trail.last ?? LibraryTab.songs.spot }
    private var words: Binding<String> { Binding(get: { place.words.last ?? "" }, set: { if !place.words.isEmpty { place.words[place.words.count - 1] = $0 } }) }

    var body: some View {
        let _ = core.tick
        let lib = core.library
        Group {
            if lib.ready || lib.down.shelf.count > 0 { list(lib) } else {
                PageScroll(title: tr("Library")) {
                    if !core.connected { NeedsComputer(what: tr("Library")) }
                    HStack(spacing: 14) {
                        FeatureIcon(symbol: Page.library.icon, color: Page.library.color, size: 34)
                        Text(!core.connected ? tr("The music and videos of all your computers.")
                             : lib.old ? tr("Update the Media Library plugin on {name} to use it from this phone.", ["name": core.host?.name ?? tr("the computer")])
                             : tr("Turn on the Media Library plugin on {name}, under Plugins.", ["name": core.host?.name ?? tr("the computer")]))
                            .font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .glassCard()
                    if let p = lib.player, !p.id.isEmpty { LibraryNowBar(p: p) { player = true } } // here already: it plays without a computer
                }
                .sheet(isPresented: $player) { LibraryPlayerView().environmentObject(core).presentationDetents([.large]) }
            }
        }
        .onAppear { lib.page(true); settle(lib) }
        .onChange(of: lib.ready) { _ in settle(lib) }
        .onDisappear { lib.page(false) }
    }

    private func tabs(_ lib: Library) -> [LibraryTab] { lib.ready ? LibraryTab.allCases : LibraryTab.alone.filter { $0 != .films || lib.down.shelf.films > 0 } }
    // With no computer there are only the downloads.
    private func settle(_ lib: Library) {
        if let t = place.trail.first?.tab, !tabs(lib).contains(t) { place.words = [""]; place.trail = [LibraryTab.down.spot] } else if rows.total >= 0 { rows.show(spot, words.wrappedValue, again: true) }
    }

    private func list(_ lib: Library) -> some View {
        let deep = place.trail.count > 1
        let own = lib.ready && !spot.kept ? -1 : lib.down.version // this iPhone's own list
        return LibraryList(spot: spot, words: rows.total == 0 ? words.wrappedValue : "", total: rows.total, shown: rows.shown, why: rows.why, deep: deep, ready: lib.ready) { head } row: { i in
            LibraryRow(rows: rows, i: i, spot: spot, words: words, go: go, add: { adding = $0 }, film: { filming = $0 })
        }
        .equatable()
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .background(Backdrop())
        .navigationTitle(deep ? spot.title : tr("Library"))
        .navigationBarTitleDisplayMode(deep ? .inline : .large)
        .navigationBarBackButtonHidden(deep)
        .toolbar { if deep { ToolbarItem(placement: .navigationBarLeading) { Button(action: back) { Label(tr("Back"), systemImage: "chevron.backward") } } } else { ToolbarItem(placement: .navigationBarTrailing) { options(lib) } } }
        .searchable(text: words, placement: .navigationBarDrawer(displayMode: .always), prompt: tr("Search"))
        .autocorrectionDisabled()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 8) {
                if spot.kept, lib.down.waiting > 0 { coming(lib) }
                if !lib.word.isEmpty { Text(lib.word).font(.footnote).padding(.horizontal, 14).padding(.vertical, 8).background(.regularMaterial, in: Capsule()) }
                if let p = lib.player { LibraryNowBar(p: p) { player = true } }
            }
            .padding(.horizontal, 12).padding(.bottom, 8)
        }
        .onAppear { rows.show(spot, words.wrappedValue, again: rows.total >= 0) }
        .onChange(of: place.trail) { _ in rows.show(spot, words.wrappedValue, again: false) }
        .onChange(of: lib.rev) { _ in rows.show(spot, words.wrappedValue, again: true) }
        .onChange(of: own) { _ in rows.show(spot, words.wrappedValue, again: true) }
        // Typed: a moment later, not at every letter.
        .task(id: words.wrappedValue) { let w = words.wrappedValue; try? await Task.sleep(nanoseconds: 250_000_000); if !Task.isCancelled, w != searched { searched = w; rows.show(spot, w, again: true) } }
        .sheet(isPresented: $player) { LibraryPlayerView().environmentObject(core).presentationDetents([.large]) }
        // All that is shown, onto this iPhone.
        .confirmationDialog(tr("Download {songs}?", ["songs": songCount(max(0, rows.total))]), isPresented: $getting, titleVisibility: .visible) {
            Button(tr("Download")) { lib.down.add(spot.query(words.wrappedValue), spot.title) { n, e in lib.said(e ?? (n > 0 ? tr("On the way: {songs}", ["songs": songCount(n)]) : tr("Those are here already."))) } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: { // most are 192 kbit/s
            Text([rows.length > 0 ? tr("About {size}.", ["size": librarySize(Int(rows.length * 24_000))]) : "", tr("{size} used", ["size": "\(librarySize(lib.down.used)) / \(lib.down.limit) GB"])].filter { !$0.isEmpty }.joined(separator: " "))
        }
        .confirmationDialog(tr("Remove all downloads"), isPresented: $sure, titleVisibility: .visible) {
            Button(tr("Remove"), role: .destructive) { lib.down.removeAll() }
            Button(tr("Cancel"), role: .cancel) {}
        } message: { Text(tr("The songs stay on your computers.")) }
        .sheet(item: Binding(get: { adding.map { Adding(song: $0) } }, set: { adding = $0?.song })) { a in LibraryAddTo(song: a.song).environmentObject(core).presentationDetents([.medium, .large]) }
        .modifier(LibraryFilmAsk(song: $filming))
    }
    @State private var searched = ""
    @State private var getting = false
    @State private var sure = false

    // The songs on their way, and why they wait.
    private func coming(_ lib: Library) -> some View {
        let why = lib.down.full ? tr("The limit for downloads is reached.") : lib.phone.closedWhy
        // The video that comes now, by its name.
        let (songs, films) = lib.down.waitingNames, now = films.first { $0.str("i", max: 40) == lib.down.films.now }, more = films.count - (now == nil ? 0 : 1)
        let what = [now.map { "\(Library.Song($0).title) \(Int(lib.down.films.part * 100))%" } ?? "", songs > 0 || more > 0 ? both(songs, more) : ""].filter { !$0.isEmpty }.joined(separator: ", ")
        return HStack {
            Text([tr("On the way: {songs}", ["songs": what]), why].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).lineLimit(2)
            Spacer(minLength: 8)
            Button(tr("Cancel")) { lib.down.cancel() }.font(.footnote.weight(.semibold))
        }
        .padding(.horizontal, 14).padding(.vertical, 10).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
    }
    private struct Adding: Identifiable { let song: Library.Song; var id: String { song.id } }

    // How this iPhone plays: what it may fetch, and how much before its turn.
    private func options(_ lib: Library) -> some View {
        Menu {
            Section {
                Toggle(tr("Only on Wi-Fi"), isOn: Binding(get: { lib.phone.wifiOnly }, set: { lib.phone.setWifiOnly($0) }))
            } footer: { Text(tr("On mobile data, this phone plays only what it already has. Controlling the computers still works.")) }
            Picker(tr("Songs fetched ahead"), selection: Binding(get: { lib.phone.aheadOf }, set: { lib.phone.setAhead($0) })) { ForEach(LibraryPlayer.aheads, id: \.self) { Text($0.formatted()).tag($0) } }.pickerStyle(.menu)
            Picker(tr("Limit for downloads"), selection: Binding(get: { lib.down.limit }, set: { lib.down.setLimit($0) })) { ForEach(LibraryDownloads.limits, id: \.self) { Text("\($0) GB").tag($0) } }.pickerStyle(.menu)
            if lib.down.shelf.count > 0 { Button(role: .destructive) { sure = true } label: { Label(tr("Remove all downloads"), systemImage: "trash") } }
        } label: { Image(systemName: "ellipsis.circle") }
            .accessibilityLabel(tr("Settings"))
    }

    private func back() { place.trail.removeLast(); place.words.removeLast(); searched = words.wrappedValue }
    private func go(_ s: LibrarySpot) { place.words.append(""); searched = ""; place.trail.append(s) }

    private var head: some View {
        let lib = core.library
        return VStack(alignment: .leading, spacing: 12) {
            if place.trail.count == 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(tabs(lib)) { t in
                            let on = spot.tab == t
                            Button { place.words = [words.wrappedValue]; place.trail = [t.spot] } label: {
                                Text(t.title).font(.subheadline.weight(.medium)).padding(.horizontal, 14).padding(.vertical, 8)
                                    .foregroundStyle(on ? Color.white : Color.primary)
                                    .background(on ? AnyShapeStyle(TDColor.accent) : AnyShapeStyle(.quaternary), in: Capsule())
                            }
                            .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                    .padding(.horizontal, 16)
                }
                .padding(.horizontal, -16)
            } else { // also while a search is open, when iOS shows no Back
                Button(action: back) { Label(spot.title, systemImage: "chevron.backward").font(.headline).lineLimit(1) }.buttonStyle(.plain).foregroundStyle(TDColor.accent).accessibilityHint(tr("Back"))
            }
            if !lib.ready { Text(tr("Not connected: only what is on this phone.")).font(.footnote).foregroundStyle(.secondary) }
            if rows.total > 0 {
                HStack(spacing: 10) {
                    Text([spot.kept ? tr("{size} used", ["size": librarySize(lib.down.used)]) : "", spot.kept && words.wrappedValue.isEmpty ? both(rows.total - lib.down.shelf.films, lib.down.shelf.films) : spot.kind == "songs" && !spot.films ? songCount(rows.total) : rows.total.formatted(), spot.sub].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                    Spacer(minLength: 0)
                    if spot.songs && !spot.films {
                        if lib.ready && !spot.kept { Button { getting = true } label: { Image(systemName: "arrow.down.circle").font(.title3).frame(width: 40, height: 40).contentShape(Rectangle()) }.buttonStyle(.plain).foregroundStyle(TDColor.accent).accessibilityLabel(tr("Download")) }
                        Button(tr("Shuffle")) { lib.play(spot.query(words.wrappedValue), mix: true) }.buttonStyle(.bordered)
                        Button(tr("Play")) { lib.play(spot.query(words.wrappedValue)) }.buttonStyle(.borderedProminent)
                    }
                }
                .buttonBorderShape(.capsule).font(.subheadline)
            }
        }
    }
}

// The list itself. Its rows are thousands: gone through again at each change of anything (Core.tick) they held the whole app up
// for a second. So it's made again only when what it lists is another; what changes in a row, the row sees itself (LibraryRow).
private struct LibraryList<Head: View, Row: View>: View, Equatable {
    let spot: LibrarySpot, words: String, total: Int, shown: Int, why: String, deep: Bool, ready: Bool
    let head: () -> Head
    let row: (Int) -> Row
    static func == (a: Self, b: Self) -> Bool { a.spot == b.spot && a.words == b.words && a.total == b.total && a.shown == b.shown && a.why == b.why && a.deep == b.deep && a.ready == b.ready }
    var body: some View {
        List {
            head()
                .listRowSeparator(.hidden).listRowBackground(Color.clear)
            if total == 0 || (total < 0 && !why.isEmpty) {
                Text(!why.isEmpty ? why : words.isEmpty ? tr("Nothing here yet") : tr("Nothing found"))
                    .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 60)
                    .listRowSeparator(.hidden).listRowBackground(Color.clear)
            } else if total < 0 {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 60).listRowSeparator(.hidden).listRowBackground(Color.clear)
            }
            ForEach(0..<max(0, shown), id: \.self) { i in row(i).listRowBackground(Color.clear) }
        }
    }
}

private struct LibraryRow: View {
    @EnvironmentObject var core: Core
    @ObservedObject var rows: LibraryRows
    let i: Int, spot: LibrarySpot
    let words: Binding<String>
    let go: (LibrarySpot) -> Void
    let add: (Library.Song) -> Void
    let film: (Library.Song) -> Void

    var body: some View {
        let _ = core.tick
        ZStack { row(core.library, i) }.onAppear { rows.need(i / LibraryRows.page) } // one view each, whatever is in it: the list needn't look
    }

    @ViewBuilder private func row(_ lib: Library, _ i: Int) -> some View {
        if let r = rows.at(i) {
            if r["i"] != nil { song(lib, Library.Song(r), i) } else { group(lib, r) }
        } else { Color.clear.frame(height: 48) }
    }

    private func song(_ lib: Library, _ s: Library.Song, _ i: Int) -> some View {
        let now = lib.player?.id == s.id
        return HStack(spacing: 12) {
            Button {
                if s.on && !s.bad { lib.play(spot.query(words.wrappedValue), from: s.id, at: spot.kind == "songs" ? i : nil) }
                else { lib.said(s.bad ? tr("This file is damaged.") : tr("The computer that has it is off.")) }
            } label: {
                HStack(spacing: 12) {
                    if spot.by["album"] != nil && !s.film { Text(s.track > 0 ? "\(s.track)" : "").font(.subheadline).foregroundStyle(.secondary).frame(width: 30) }
                    else { LibraryCover(id: s.pic && s.on ? s.id : "", symbol: s.film ? "film" : "music.note", size: 46) }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.title).foregroundStyle(now ? TDColor.accent : Color.primary).fontWeight(now ? .semibold : .regular).lineLimit(1)
                        Text(s.who.isEmpty ? (s.film ? tr("Video") : tr("Unknown artist")) : s.who).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    if spot.kept { EmptyView() } // all of them are here
                    else if lib.down.has(s.id) { Image(systemName: "arrow.down.circle.fill").font(.footnote).foregroundStyle(TDColor.accent).accessibilityLabel(tr("Downloaded")) }
                    else if lib.down.coming(s.id) { Image(systemName: "arrow.down.circle.dotted").font(.footnote).foregroundStyle(.secondary).accessibilityLabel(tr("Downloading")) }
                    if s.length > 0 { Text(Library.time(s.length)).font(.caption).monospacedDigit().foregroundStyle(.secondary) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Menu {
                LibraryKeep(song: s, film: film)
                Button { lib.add(s.id, next: true) } label: { Label(tr("Play next"), systemImage: "text.insert") }
                Button { lib.add(s.id, next: false) } label: { Label(tr("Add to the queue"), systemImage: "text.append") }
                Button { add(s) } label: { Label(tr("Add to a playlist"), systemImage: "music.note.list") }
            } label: { Image(systemName: "ellipsis").foregroundStyle(.secondary).frame(width: 36, height: 44).contentShape(Rectangle()) }
                .accessibilityLabel(tr("More"))
        }
        .opacity(s.on && !s.bad ? 1 : 0.5)
    }

    private func group(_ lib: Library, _ r: JSON) -> some View {
        let name = r.str("name", max: 200), n = r.int("n"), kind = spot.kind
        let sub: String
        switch kind {
        case "album": sub = [r.str("who", max: 200), r.int("y") > 0 ? "\(r.int("y"))" : "", songCount(n)].filter { !$0.isEmpty }.joined(separator: " · ")
        case "folders", "lists": sub = n.formatted()
        default: sub = songCount(n)
        }
        let sign = ["folders": spot.dev.isEmpty ? "desktopcomputer" : "folder", "lists": "music.note.list", "artist": "person"][kind] ?? "music.note"
        return Button {
            var s = LibrarySpot(tab: spot.tab, kind: "songs", title: name)
            switch kind {
            case "folders":
                s.kind = "folders"
                if spot.dev.isEmpty { s.dev = r.str("dev", max: 200) } else { s.dev = spot.dev; s.at = spot.at.isEmpty ? name : "\(spot.at)/\(name)" }
            case "lists": s.by = ["list": r.str("id", max: 80)]
            default:
                s.by = [kind: r["k"] ?? ""]
                if kind == "album" { s.sub = r.str("who", max: 200) }
            }
            go(s)
        } label: {
            HStack(spacing: 12) {
                LibraryCover(id: r.str("c", max: 40), symbol: sign, size: 46)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).lineLimit(1)
                    Text(sub).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.forward").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// A song onto this iPhone, or off it: in a menu.
private struct LibraryKeep: View {
    let song: Library.Song
    let film: (Library.Song) -> Void // a video: asked how
    var body: some View {
        let lib = Core.shared.library
        if lib.down.has(song.id) || lib.down.coming(song.id) { Button(role: .destructive) { lib.down.remove([song.id]) } label: { Label(tr("Remove the download"), systemImage: "trash") } }
        else if lib.ready, song.film, !song.bad { Button { film(song) } label: { Label(tr("Download"), systemImage: "arrow.down.circle") } }
        else if lib.ready, !song.bad { Button { lib.down.take([song.id]) { _, e in if let e = e { lib.said(e) } } } label: { Label(tr("Download"), systemImage: "arrow.down.circle") } }
    }
}

private func librarySize(_ n: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(n), countStyle: .file) }

// A song's cover, or a sign for it. Asked for when it's first seen.
struct LibraryCover: View {
    @EnvironmentObject var core: Core
    let id: String, symbol: String
    var size: CGFloat? = nil // nil: as big as there is room
    var big = false

    var body: some View {
        let _ = core.tick
        ZStack {
            RoundedRectangle(cornerRadius: big ? 20 : 9).fill(.quaternary)
            if !id.isEmpty, let i = core.library.picture(id, big: big) { Color.clear.overlay { Image(uiImage: i).resizable().scaledToFill() }.clipShape(RoundedRectangle(cornerRadius: big ? 20 : 9)) }
            else { Image(systemName: symbol).font(big ? .system(size: 64) : .body).foregroundStyle(.secondary) }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
        .task(id: "\(id)\(core.library.ready)\(core.library.picture(id, big: big) == nil)") { // also when iOS took it back, as it does off screen
            core.library.want(id, big: big)
        }
    }
}

// What plays, at the page's foot.
private struct LibraryNowBar: View {
    @EnvironmentObject var core: Core
    let p: Library.Player
    let onOpen: () -> Void
    var body: some View {
        HStack(spacing: 12) {
            Button(action: onOpen) {
                HStack(spacing: 12) {
                    LibraryCover(id: p.song?.pic == true ? p.song!.id : "", symbol: p.song?.film == true ? "film" : "music.note", size: 42)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(p.song?.title ?? tr("Nothing playing")).font(.subheadline.weight(.medium)).lineLimit(1)
                        Text([p.name, p.song?.who ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityHint(tr("Open the player"))
            Button { core.library.ctl("toggle") } label: { Image(systemName: p.playing ? "pause.fill" : "play.fill").font(.title3).frame(width: 44, height: 46).contentShape(Rectangle()) }
                .accessibilityLabel(p.playing ? tr("Pause") : tr("Play")).disabled(p.id.isEmpty)
            Button { core.library.ctl("next") } label: { Image(systemName: "forward.fill").frame(width: 44, height: 46).contentShape(Rectangle()) }
                .accessibilityLabel(tr("Next")).disabled(p.id.isEmpty)
        }
        .buttonStyle(.plain)
        .padding(.leading, 8).padding(.trailing, 6).padding(.vertical, 6)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
        .contentShape(RoundedRectangle(cornerRadius: 18)).onTapGesture {} // beside a button: not the song under it
    }
}

private struct LibraryPlayerView: View {
    @EnvironmentObject var core: Core
    @Environment(\.dismiss) private var dismiss
    @Environment(\.verticalSizeClass) private var tall
    @State private var filming: Library.Song?
    @State private var queue = false
    @State private var held: Double? // while the finger is on it
    @State private var volume: Double?
    @State private var to: Library.Player?

    var body: some View {
        let _ = core.tick
        let lib = core.library
        NavigationStack {
            Group {
                if let p = lib.player {
                    if tall == .compact { HStack(spacing: 24) { showing(p); ScrollView { controls(p) } } } // held sideways: the picture beside the buttons
                    else { VStack(spacing: 18) { showing(p); controls(p) } }
                } else { Text(tr("Nothing playing")).foregroundStyle(.secondary) }
            }
            .padding(.horizontal, 24).padding(.bottom, 16)
            .frame(maxWidth: 620)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) { Button { dismiss() } label: { Image(systemName: "chevron.down") }.accessibilityLabel(tr("Back")) }
                ToolbarItem(placement: .principal) { playOn(lib) }
                ToolbarItem(placement: .navigationBarTrailing) { Button { queue.toggle() } label: { Image(systemName: "list.bullet").foregroundStyle(queue ? TDColor.accent : Color.primary) }.accessibilityLabel(tr("Queue")) }
            }
            .navigationBarTitleDisplayMode(.inline)
            .modifier(LibraryFilmAsk(song: $filming))
            // Another one picked while something plays: move it, or only control that one.
            .confirmationDialog(to.map { tr("Play on {name}", ["name": $0.name]) } ?? "", isPresented: Binding(get: { to != nil }, set: { if !$0 { to = nil } }), titleVisibility: .visible, presenting: to) { x in
                Button(tr("Move it")) { lib.move(to: x.dev) }
                Button(tr("Leave it there")) { lib.pick(x.dev) }
                Button(tr("Cancel"), role: .cancel) {}
            } message: { _ in Text(tr("“{song}” is playing on {name}.", ["song": lib.player?.song?.title ?? "", "name": lib.player?.name ?? ""])) }
        }
    }

    private func playOn(_ lib: Library) -> some View {
        Menu {
            ForEach(lib.players, id: \.dev) { x in
                Button {
                    guard let p = lib.player, x.dev != p.dev else { return }
                    if p.playing { to = x } else { lib.pick(x.dev) }
                } label: {
                    if x.dev == lib.player?.dev { Label(x.name, systemImage: "checkmark") } else if x.playing { Label(x.name, systemImage: "speaker.wave.2") } else { Text(x.name) }
                }
            }
        } label: { Label(lib.player?.name ?? "", systemImage: lib.player?.dev == LibraryPlayer.dev ? "iphone" : "desktopcomputer").labelStyle(.titleAndIcon).font(.subheadline.weight(.medium)).lineLimit(1) }
            .accessibilityLabel(tr("Play on"))
            .accessibilityValue(lib.player?.name ?? "")
    }

    @ViewBuilder private func showing(_ p: Library.Player) -> some View {
        if queue { LibraryQueueList(p: p) }
        else {
            LibraryCover(id: p.song?.pic == true ? p.song!.id : "", symbol: p.song?.film == true ? "film" : "music.note", big: true)
                .aspectRatio(p.song?.film == true ? 16 / 9 : 1, contentMode: .fit).frame(maxWidth: .infinity, maxHeight: .infinity)
                .overlay { // a video here: back to its own screen
                    if p.dev == LibraryPlayer.dev, core.library.phone.film != nil {
                        Button { core.library.phone.run(["do": "resume"]); FilmWindow.open() } label: { Image(systemName: "arrow.up.left.and.arrow.down.right").font(.title2.weight(.semibold)).foregroundStyle(.white).padding(16).background(.black.opacity(0.55), in: Circle()) }
                            .buttonStyle(.plain).accessibilityLabel(tr("Full screen"))
                    }
                }
        }
    }

    private func controls(_ p: Library.Player) -> some View {
        let lib = core.library, has = !p.id.isEmpty
        return VStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text(p.song?.title ?? tr("Nothing playing")).font(.title3.bold()).lineLimit(1).padding(.trailing, 48)
                Text(p.note.isEmpty ? [p.song?.who ?? "", p.song?.album ?? ""].filter { !$0.isEmpty }.joined(separator: " · ") : p.note)
                    .font(.subheadline).foregroundStyle(p.note.isEmpty ? Color.secondary : TDColor.bad).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .topTrailing) { // what plays, wherever it does, kept on this iPhone
                if let s = p.song, !s.bad {
                    let here = lib.down.has(s.id), coming = lib.down.coming(s.id)
                    Menu { LibraryKeep(song: s) { filming = $0 } } label: {
                        Image(systemName: here ? "arrow.down.circle.fill" : coming ? "arrow.down.circle.dotted" : "arrow.down.circle").font(.title2).foregroundStyle(here ? TDColor.accent : Color.secondary).frame(width: 44, height: 44).contentShape(Rectangle())
                    } primaryAction: { if !here && !coming { if s.film { filming = s; return }; lib.down.take([s.id]) { _, e in if let e = e { lib.said(e) } } } }
                        .disabled(!lib.ready && !here && !coming)
                        .accessibilityLabel(here ? tr("Downloaded") : coming ? tr("Downloading") : tr("Download"))
                }
            }
            TimelineView(.periodic(from: .now, by: 0.5)) { _ in
                let len = max(1, p.length), now = held ?? min(p.pos, len)
                VStack(spacing: 2) {
                    Slider(value: Binding(get: { now }, set: { held = $0 }), in: 0...len) { on in if !on, let h = held { lib.ctl("seek", ["to": h]); DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { held = nil } } }
                        .disabled(!has || p.length <= 0)
                    HStack { Text(Library.time(now)); Spacer(); Text(p.length > 0 ? Library.time(p.length) : "") }.font(.caption).monospacedDigit().foregroundStyle(.secondary)
                }
            }
            HStack {
                sign("shuffle", tr("Shuffle"), .body, p.mix) { lib.ctl("mix", ["on": !p.mix]) }
                Spacer()
                sign("backward.fill", tr("Previous"), .title2) { lib.ctl("prev") }
                Spacer()
                sign(p.playing ? "pause.circle.fill" : "play.circle.fill", p.playing ? tr("Pause") : tr("Play"), .system(size: 68), true) { lib.ctl("toggle") }
                Spacer()
                sign("forward.fill", tr("Next"), .title2) { lib.ctl("next") }
                Spacer()
                sign(p.rep == "one" ? "repeat.1" : "repeat", p.rep == "all" ? tr("Repeating all") : p.rep == "one" ? tr("Repeating this song") : tr("Repeat"), .body, p.rep != "off") { lib.ctl("rep", ["how": ["off": "all", "all": "one"][p.rep] ?? "off"]) }
            }
            .disabled(!has)
            HStack(spacing: 10) {
                Image(systemName: "speaker.fill").foregroundStyle(.secondary)
                Slider(value: Binding(get: { volume ?? Double(p.volume) }, set: { volume = $0 }), in: 0...100) { on in if !on, let v = volume { lib.ctl("vol", ["to": Int(v.rounded())]); DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { volume = nil } } }
                    .accessibilityLabel(tr("Volume"))
                Image(systemName: "speaker.wave.3.fill").foregroundStyle(.secondary)
            }
            if !lib.word.isEmpty { Text(lib.word).font(.footnote).foregroundStyle(.secondary) }
        }
    }
    private func sign(_ symbol: String, _ label: String, _ font: Font, _ on: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(font).foregroundStyle(on ? TDColor.accent : Color.primary).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel(label)
    }
}

// The whole queue, opened at what plays; its songs come a hundred at a time, as they're reached.
private struct LibraryQueueList: View {
    let p: Library.Player
    @StateObject private var rows = LibraryQueueRows()
    var body: some View {
        LibraryQueueSongs(rows: rows, total: rows.total, stamp: rows.stamp, now: p.index).equatable().id(p.dev) // another player: from its own song
            .task(id: "\(p.dev) \(p.queue) \(p.count)") { rows.show(p.dev, p.count, p.index) }
    }
}

private final class LibraryQueueRows: ObservableObject {
    static let page = 100
    @Published private(set) var total = 0
    @Published private(set) var stamp = 0 // another one when songs came
    private var pages: [Int: [Library.Song]] = [:]
    private var asked = Set<Int>()
    private var dev = "", run = 0

    // Another player, or its queue changed: what was there stays until the new comes.
    func show(_ d: String, _ n: Int, _ at: Int) {
        if d != dev { pages = [:] }
        dev = d; run += 1; asked = []; total = n; stamp += 1
        need(max(0, at) / Self.page)
    }
    func at(_ i: Int) -> Library.Song? { pages[i / Self.page].flatMap { $0.indices.contains(i % Self.page) ? $0[i % Self.page] : nil } }
    func need(_ n: Int) {
        guard n * Self.page < max(1, total), asked.insert(n).inserted else { return }
        let mine = run
        Core.shared.library.ask("queue", ["dev": dev, "at": n * Self.page]) { [weak self] d, _ in
            guard let self = self, mine == self.run else { return }
            guard let d = d as? JSON else { self.asked.remove(n); return }
            self.pages[n] = (d["rows"] as? [JSON] ?? []).map(Library.Song.init)
            if d["total"] != nil { self.total = d.int("total") }
            self.stamp += 1
        }
    }
}

// Made again only when a song came or another one plays, not at each change of anything (as LibraryList).
private struct LibraryQueueSongs: View, Equatable {
    let rows: LibraryQueueRows
    let total: Int, stamp: Int, now: Int
    static func == (a: Self, b: Self) -> Bool { a.rows === b.rows && a.total == b.total && a.stamp == b.stamp && a.now == b.now }
    var body: some View {
        ScrollViewReader { to in
            List {
                ForEach(0..<max(0, total), id: \.self) { i in
                    ZStack { row(i) }.listRowBackground(Color.clear).onAppear { rows.need(i / LibraryQueueRows.page) }
                }
            }
            .listStyle(.plain).scrollContentBackground(.hidden)
            .onAppear { DispatchQueue.main.async { to.scrollTo(now, anchor: .center) } }
            .onChange(of: now) { n in withAnimation { to.scrollTo(n, anchor: .center) } }
        }
    }
    private func row(_ i: Int) -> some View {
        let s = rows.at(i), on = i == now
        return Button { if !on { Core.shared.library.ctl("go", ["to": i]) } } label: {
            HStack {
                VStack(alignment: .leading, spacing: 1) {
                    Text(s?.title ?? " ").foregroundStyle(on ? TDColor.accent : Color.primary).fontWeight(on ? .semibold : .regular).lineLimit(1)
                    Text(s?.who ?? " ").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 4)
                if let l = s?.length, l > 0 { Text(Library.time(l)).font(.caption).monospacedDigit().foregroundStyle(.secondary) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// A video onto this iPhone: as it is, or smaller; and in which language, when only one can come along.
private struct LibraryFilmAsk: ViewModifier {
    @Binding var song: Library.Song?
    private struct One: Identifiable { let song: Library.Song; var id: String { song.id } }
    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { song.map { One(song: $0) } }, set: { song = $0?.song })) { LibraryGetFilm(song: $0.song).environmentObject(Core.shared).presentationDetents([.medium, .large]) }
    }
}
private struct LibraryGetFilm: View {
    @EnvironmentObject var core: Core
    @Environment(\.dismiss) private var dismiss
    let song: Library.Song
    @State private var info: JSON?
    @State private var size = 0
    @State private var why = ""
    @State private var small: Bool?
    @State private var audio = 0
    @State private var asked = false

    private var plays: Bool { info.map { LibraryFilm.plays($0.obj("raw") ?? [:], audio) } ?? false }
    private var tools: Bool { info?.bool("tools") ?? false }
    private var tight: Bool { let d = core.library.down; return tools && d.used + size > d.limit * 1_000_000_000 }
    private func way(_ name: String, _ about: String, _ on: Bool, _ pick: @escaping () -> Void) -> some View {
        Button(action: pick) { HStack { Text(name).foregroundStyle(Color.primary); Spacer(); Text(about).foregroundStyle(Color.secondary); Image(systemName: "checkmark").foregroundStyle(TDColor.accent).opacity(on ? 1 : 0) } }
            .accessibilityAddTraits(on ? .isSelected : [])
    }
    var body: some View {
        let lib = core.library
        NavigationStack {
            List {
                Section {
                    Text(song.title).font(.headline)
                    if !why.isEmpty { Text(why).foregroundStyle(TDColor.bad) }
                    else if let o = info {
                        if plays { way(tr("As it is"), size > 0 ? librarySize(size) : "", small == false) { small = false } }
                        // Made by the computer: worth it when it's smaller, needed when this iPhone can't play it.
                        let about = LibraryFilmLoad.about(o, size), tall = o.obj("raw")?.int("h") ?? 0
                        if tools, !plays || size == 0 || Double(about) < Double(size) * 0.8 {
                            way(tall > 720 || tall == 0 ? tr("Smaller (720p)") : plays ? tr("Smaller") : tr("Converted"), about > 0 ? "~" + librarySize(about) : "", small == true) { small = true }
                        }
                        if !plays, !tools { Text(tr("The computer that has it needs ffmpeg for this.")).foregroundStyle(TDColor.bad) }
                    } else { ProgressView().frame(maxWidth: .infinity) }
                } footer: { Text(tr("{size} used", ["size": "\(librarySize(lib.down.used)) / \(lib.down.limit) GB"])) }
                if let o = info, small == true { let l = LibraryFilm.tracks(o, "audio"); if l.count > 1 { Section(tr("Language")) { ForEach(Array(l.enumerated()), id: \.offset) { i, t in way(t.name, "", audio == i) { audio = i } } } } }
            }
            .navigationTitle(tr("Download")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(tr("Download"), action: get).disabled(info == nil || !(plays || tools)) }
            }
        }
        .onAppear(perform: ask)
    }
    private func ask() {
        if asked { return }
        asked = true
        let lib = core.library
        lib.ask("film", ["id": song.id], wait: 45) { d, e in
            guard let o = d as? JSON else { why = e ?? "?"; return }
            audio = o.int("first"); info = o
            small = !plays || tight
        }
        lib.ask("read", ["id": song.id, "at": 0, "most": 1000]) { d, _ in size = (d as? JSON)?.int("size") ?? 0; if small == false, tight { small = true } }
    }
    private func get() {
        let lib = core.library, small = small == true, audio = audio
        dismiss()
        lib.lib("rows", [[song.id]]) { d, e in
            guard let r = (d as? [JSON])?.first else { return lib.said(e ?? "?") }
            lib.down.takeFilm(r, small: small, audio: audio)
        }
    }
}

private struct LibraryAddTo: View {
    @EnvironmentObject var core: Core
    @Environment(\.dismiss) private var dismiss
    let song: Library.Song
    @State private var name = ""
    var body: some View {
        let lib = core.library
        let done: (Any?, String?) -> Void = { _, e in lib.said(e ?? tr("Added to the playlist")); dismiss() }
        NavigationStack {
            List {
                Section {
                    HStack {
                        TextField(tr("New playlist"), text: $name)
                        Button(tr("Create")) { lib.lib("listNew", [String(name.trimmingCharacters(in: .whitespaces).prefix(100)), [song.id]], done) }.disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
                if !lib.lists.isEmpty {
                    Section { ForEach(lib.lists) { l in Button { lib.lib("listAdd", [l.id, [song.id]], done) } label: { HStack { Text(l.name).foregroundStyle(.primary); Spacer(); Text(l.n.formatted()).foregroundStyle(.secondary) } } } }
                }
            }
            .navigationTitle(tr("Add to a playlist")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } } }
        }
    }
}
