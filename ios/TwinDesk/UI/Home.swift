// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Home (iPhone and iPad), as on the computers and Android (shared/ui/ui-home.js, Home.kt): the first page, a
// deck of cards to arrange. Three states:
//   connected  a computer or a phone is in session: its Home (what Overview was), its cards;
//   away       nothing is, but one was: it leads Home (last seen, Connect, Not now), with what waits for it;
//   none       never connected, or let go: This iPhone, Nearby devices, Pair a computer, Explore, Get started.
// Customize Home (the link under the cards): drag a card by its grip, drag its right
// edge or tap its width to resize it (half or whole on an iPhone; whole columns on an iPad; upright,
// whole until made half, a width of its own), × hides it;
// Add card brings back a hidden one, any page as a shortcut, or a page's settings, whose Edit settings picks
// which show and in what order. Each state keeps its own arrangement; until it's arranged, the default.
import SwiftUI
import UniformTypeIdentifiers

// ---- The device Home is about ----

enum HomeFocus {
    struct Dev: Codable, Equatable { let id: String; let name: String; let kind: String; let at: Double }
    private static let LAST = "focus.last", OFF = "focus.off"

    private static var read: (text: String, dev: Dev?) = ("", nil) // main: asked several times at every redraw, decoded once
    static func last(_ core: Core) -> Dev? {
        let text = core.store.string(LAST, "")
        if Thread.isMainThread, text == read.text { return read.dev }
        let dev = text.data(using: .utf8).flatMap { try? JSONDecoder().decode(Dev.self, from: $0) }
        if Thread.isMainThread { read = (text, dev) }
        return dev
    }

    // While something is connected: remembered, its last-seen time written at most once a minute.
    static func record(_ core: Core) {
        let now = Date().timeIntervalSince1970
        let d: Dev
        if core.connected, let h = core.host { d = Dev(id: h.id, name: h.name, kind: "computer", at: now) }
        else if core.peer.connected, !core.peer.peerId.isEmpty {
            d = Dev(id: core.peer.peerId, name: core.peer.peerName, kind: core.peer.can("tv") ? "tv" : core.peer.peerOs == "ios" ? "ios" : "phone", at: now)
        } else { return }
        let was = last(core)
        if was == nil || was!.id != d.id || was!.name != d.name || now - was!.at > 60,
           let data = try? JSONEncoder().encode(d), let s = String(data: data, encoding: .utf8) { core.store.setString(LAST, s) }
        if !core.store.string(OFF, "").isEmpty { core.store.setString(OFF, "") }
        if !core.store.flag("home.used", false) { core.store.setFlag("home.used", true) }
    }

    static func away(_ core: Core) -> Dev? {
        if core.connected || core.peer.connected { return nil }
        guard let d = last(core), core.store.string(OFF, "") != d.id else { return nil }
        let paired = d.kind == "computer" ? core.hosts.contains { $0.id == d.id } : core.peer.isPaired(d.id)
        return paired ? d : nil
    }

    static func nearby(_ core: Core, _ d: Dev) -> Bool {
        d.kind == "computer" ? (core.nearby.contains { $0.id == d.id } || core.ble.near[d.id] != nil) : core.peer.on && core.peer.nearby().contains { $0.id == d.id }
    }

    static func connect(_ core: Core, _ d: Dev) {
        if d.kind == "computer" { if let h = core.hosts.first(where: { $0.id == d.id }) { core.connect(h) } }
        else if let f = core.peer.nearby().first(where: { $0.id == d.id }) { core.peer.connect(f) }
    }

    static func letGo(_ core: Core) { if let d = last(core) { core.store.setString(OFF, d.id) }; core.changed() }

    static func ago(_ at: Double) -> String {
        if Date().timeIntervalSince1970 - at < 60 { return tr("just now") }
        return full.localizedString(for: Date(timeIntervalSince1970: at), relativeTo: Date())
    }

    private static let full: RelativeDateTimeFormatter = { let f = RelativeDateTimeFormatter(); f.unitsStyle = .full; return f }()

    static func symbol(_ kind: String) -> String { kind == "computer" ? "desktopcomputer" : kind == "tv" ? "appletv" : "iphone" }
}

// ---- The deck ----

struct HomeSetting { let id: String; let label: String; let get: () -> Bool; let set: (Bool) -> Void }

struct DeckCard: Identifiable {
    let id: String
    let title: String
    let group: String
    var w = 12            // of 12 columns (an iPhone: under 12 is half)
    var on = true         // on Home until hidden
    var present = true    // has something to show now; else it takes no place
    var settings: [HomeSetting]? = nil
    var whenShown = ""    // a card that comes and goes: when it does, said in its place while customizing
    let view: AnyView
}

// w: the width sideways; u: the one picked upright (none: whole).
private struct Slot: Codable, Equatable { let id: String; var w: Int; var h: Bool; var u: Int? = nil }

private enum DeckStore {
    private static var read: [String: (text: String, slots: [Slot]?)] = [:] // main: a deck asks at every redraw of its page
    static func load(_ core: Core, _ key: String) -> [Slot]? {
        let s = core.store.string(key, "")
        guard !s.isEmpty, let d = s.data(using: .utf8) else { return nil }
        if let r = read[key], r.text == s { return r.slots }
        let slots = try? JSONDecoder().decode([Slot].self, from: d)
        read[key] = (s, slots)
        return slots
    }
    static func save(_ core: Core, _ key: String, _ l: [Slot]?) {
        guard let l = l, let d = try? JSONEncoder().encode(l) else { core.store.setString(key, ""); return }
        core.store.setString(key, String(data: d, encoding: .utf8) ?? "")
    }
    // Edit settings: { cardId: { off: [ids], order: [ids] } }
    struct Rows: Codable { var off: [String] = []; var order: [String] = [] }
    static func rows(_ core: Core, _ key: String) -> [String: Rows] {
        (core.store.string(key + ".rows", "").data(using: .utf8)).flatMap { try? JSONDecoder().decode([String: Rows].self, from: $0) } ?? [:]
    }
    static func saveRows(_ core: Core, _ key: String, _ r: [String: Rows]) {
        if let d = try? JSONEncoder().encode(r) { core.store.setString(key + ".rows", String(data: d, encoding: .utf8) ?? "") }
    }
    static func ordered(_ s: [HomeSetting], _ r: Rows) -> [HomeSetting] {
        s.enumerated().sorted { a, b in
            let i = r.order.firstIndex(of: a.element.id) ?? 1000 + a.offset, j = r.order.firstIndex(of: b.element.id) ?? 1000 + b.offset
            return i < j
        }.map(\.element)
    }
}

private func arrange(_ saved: [Slot]?, _ cards: [DeckCard]) -> [Slot] {
    var out = (saved ?? []).filter { s in cards.contains { $0.id == s.id } }
    // The ones that come and go: at the top, until they're moved.
    let live = cards.filter { c in !c.whenShown.isEmpty && !out.contains { $0.id == c.id } }.map { Slot(id: $0.id, w: $0.w, h: !$0.on) }
    for c in cards where c.whenShown.isEmpty && !out.contains(where: { $0.id == c.id }) { out.append(Slot(id: c.id, w: c.w, h: !c.on)) }
    return live + out
}

// An iPhone: half or whole. An iPad: whole columns, 3 to 12.
private func span(_ w: Int, _ wide: Bool) -> Int { wide ? min(max(w, 3), 12) : (w < 12 ? 6 : 12) }
private func nextSpan(_ w: Int, _ wide: Bool) -> Int { !wide ? (w < 12 ? 12 : 6) : (w < 4 ? 4 : w < 6 ? 6 : w < 8 ? 8 : w < 12 ? 12 : 4) }
private func snap(_ w: Double, _ wide: Bool) -> Int { wide ? min(max(Int(w.rounded()), 3), 12) : (w < 9 ? 6 : 12) }
private func spanLabel(_ w: Int, _ wide: Bool) -> String { let n = span(w, wide); return n == 12 ? tr("Full") : n == 6 ? "½" : "\(n)/12" }

// The cards in rows, by their spans of 12 columns, all of a row as tall as its tallest. One layout for the whole deck: a
// card stays the same view whatever comes or goes above it, so the others glide to their places instead of being made anew.
private struct DeckCell: Equatable { var row = 0; var span = 12 }
private struct DeckCellKey: LayoutValueKey { static let defaultValue = DeckCell() }
private struct DeckGrid: Layout {
    var gap: CGFloat = 12
    var between: CGFloat = 14
    struct Cache { var width: CGFloat = -1; var rows: [Range<Int>] = []; var heights: [CGFloat] = [] }
    func makeCache(subviews: Subviews) -> Cache { Cache() }
    func updateCache(_ cache: inout Cache, subviews: Subviews) { cache = Cache() }
    private func width(_ v: LayoutSubview, _ w: CGFloat) -> CGFloat {
        let n = CGFloat(v[DeckCellKey.self].span)
        return max(0, (w - gap * 11) / 12 * n + gap * (n - 1))
    }
    private func measure(_ w: CGFloat, _ subviews: Subviews, _ cache: inout Cache) {
        if cache.width == w { return }
        var rows: [Range<Int>] = [], heights: [CGFloat] = [], from = 0
        while from < subviews.count {
            var to = from + 1
            while to < subviews.count, subviews[to][DeckCellKey.self].row == subviews[from][DeckCellKey.self].row { to += 1 }
            rows.append(from..<to)
            heights.append((from..<to).map { subviews[$0].sizeThatFits(ProposedViewSize(width: width(subviews[$0], w), height: nil)).height }.max() ?? 0)
            from = to
        }
        cache = Cache(width: w, rows: rows, heights: heights)
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize {
        let w = proposal.width.map { $0.isFinite ? $0 : 360 } ?? 360
        measure(w, subviews, &cache)
        return CGSize(width: w, height: cache.heights.reduce(0, +) + between * CGFloat(max(0, cache.heights.count - 1)))
    }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) {
        measure(b.width, subviews, &cache)
        var y = b.minY
        for (row, h) in zip(cache.rows, cache.heights) {
            var x = b.minX
            for i in row {
                let w = width(subviews[i], b.width)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: w, height: h))
                x += w + gap
            }
            y += h + between
        }
    }
}

// A narrow place (half an iPhone, a third of an iPad): a card's compact layout.
private struct CompactKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues { var homeCompact: Bool { get { self[CompactKey.self] } set { self[CompactKey.self] = newValue } } }

struct CardDeck: View {
    @EnvironmentObject var core: Core
    @Environment(\.pageWide) private var wide
    @Environment(\.pageSingle) private var single // upright: whole or half, apart from the widths sideways
    let key: String
    let cards: [DeckCard]
    @State private var saved: [Slot]?
    @State private var edit = false
    @State private var adding = false
    @State private var editing: DeckCard?
    @State private var dragging: String?
    @State private var sizing: String?
    @State private var sizeFrom = 0
    @State private var deckWidth: CGFloat = 360
    @State private var rowsRev = 0

    // Arranged as saved from its first frame: loaded once it was there, the cards jumped to their places as Home changed.
    init(key: String, cards: [DeckCard]) {
        self.key = key
        self.cards = cards
        _saved = State(initialValue: DeckStore.load(Core.shared, key))
    }

    private func shownSpan(_ s: Slot) -> Int {
        guard single else { return span(s.w, wide) }
        if let u = s.u { return span(u, false) }
        // An iPhone's card made half before upright had widths of its own stays half; an iPad's was for sideways.
        if !Device.isPad, let c = card(s.id), c.w != s.w { return span(s.w, false) }
        return 12
    }
    // As they come (nothing arranged yet), the last card of a line reaches its end: no hole beside it.
    private func spans(_ row: [Slot]) -> [Int] {
        var w = row.map(shownSpan)
        if saved == nil && !edit, let last = w.last { w[w.count - 1] = last + 12 - w.reduce(0, +) }
        return w
    }
    private func resized(_ id: String, _ w: Int) -> [Slot] {
        slots.map { s in
            guard s.id == id else { return s }
            var n = s
            if single { n.u = w } else { n.w = w }
            return n
        }
    }
    private var slots: [Slot] { arrange(saved, cards) }
    private func card(_ id: String) -> DeckCard? { cards.first { $0.id == id } }
    private func commit(_ l: [Slot]) { withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { saved = l }; DeckStore.save(core, key, l) }

    var body: some View {
        let visible = slots.filter { s in !s.h && card(s.id).map { $0.present || (edit && !$0.whenShown.isEmpty) } == true }
        var rows: [[Slot]] = []
        var used = 12
        for s in visible {
            let w = shownSpan(s)
            if used + w > 12 { rows.append([]); used = 0 }
            rows[rows.count - 1].append(s); used += w
        }
        var cells: [String: DeckCell] = [:]
        for (i, row) in rows.enumerated() { for (s, n) in zip(row, spans(row)) { cells[s.id] = DeckCell(row: i, span: n) } }
        return VStack(spacing: 14) {
            if edit { editBar.transition(.move(edge: .top).combined(with: .opacity)) }
            if !visible.isEmpty {
                DeckGrid {
                    ForEach(visible, id: \.id) { s in
                        cardFrame(s).layoutValue(key: DeckCellKey.self, value: cells[s.id] ?? DeckCell()).transition(.opacity)
                    }
                }
                // A card that comes (the computer's controls, what plays) fades in while the rest move down for it.
                .animation(.spring(response: 0.38, dampingFraction: 0.95), value: visible.map(\.id))
            }
            if visible.isEmpty { Text(tr("No cards")).font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 24) }
            if !edit {
                Button { withAnimation(.spring(response: 0.35)) { edit = true } } label: {
                    Label(tr("Customize Home"), systemImage: "gearshape").font(.footnote)
                }.buttonStyle(.borderless).foregroundStyle(.secondary).padding(.top, 4)
            }
        }
        .background(GeometryReader { g in Color.clear.onAppear { deckWidth = g.size.width }.onChange(of: g.size.width) { deckWidth = $0 } })
        .sheet(isPresented: $adding) { addSheet }
        .sheet(item: Binding(get: { editing.map { IdBox(id: $0.id) } }, set: { if $0 == nil { editing = nil } })) { _ in if let c = editing { settingsSheet(c) } }
    }

    private struct IdBox: Identifiable { let id: String }

    private var editBar: some View {
        // The buttons under the title when they don't fit beside it.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                Text(tr("Customize Home")).font(.headline).lineLimit(1)
                Spacer()
                editButtons
            }
            VStack(alignment: .leading, spacing: 10) {
                Text(tr("Customize Home")).font(.headline)
                ButtonRow { editButtons }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .controlSize(.small)
        .padding(14)
        .background(TDColor.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    @ViewBuilder
    private var editButtons: some View {
        Button(tr("Add card")) { adding = true }.secondaryButton()
        Button(tr("Reset")) { withAnimation(.spring(response: 0.35)) { saved = nil }; DeckStore.save(core, key, nil) }.secondaryButton()
        Button(tr("Done")) { withAnimation(.spring(response: 0.35)) { edit = false } }.primaryButton()
    }

    @ViewBuilder
    private func cardFrame(_ s: Slot) -> some View {
        if let c = card(s.id) {
            VStack(spacing: 6) {
                if edit { strip(s, c).transition(.opacity.combined(with: .move(edge: .top))) }
                Group {
                    if c.present { c.view } else { HomeCard { Text(c.whenShown).font(.footnote).foregroundStyle(.secondary) } }
                }
                    .environment(\.inRow, true)
                    .environment(\.homeCompact, shownSpan(s) <= (wide ? 4 : 6))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .allowsHitTesting(!edit)
                    .opacity(edit ? 0.88 : 1)
                    // Customizing: a dashed outline round the card, and its right edge to drag (as on the computers).
                    .overlay {
                        if edit {
                            RoundedRectangle(cornerRadius: 28, style: .continuous)
                                .strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])).foregroundStyle(.secondary.opacity(0.6))
                                .padding(-4)
                        }
                    }
                    .overlay(alignment: .trailing) { if edit { edge(s) } }
            }
            .scaleEffect(dragging == s.id ? 0.98 : 1)
            .opacity(dragging == s.id ? 0.6 : 1)
            .onDrop(of: [.text], delegate: Reorder(target: s.id, dragging: $dragging, move: move))
        }
    }

    private func strip(_ s: Slot, _ c: DeckCard) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "line.3.horizontal").foregroundStyle(.white).font(.caption.weight(.bold))
                .frame(width: 34, height: 24).background(TDColor.accent, in: Capsule())
                .onDrag { dragging = s.id; return NSItemProvider(object: s.id as NSString) }
                .accessibilityLabel(tr("Move"))
            Text(c.title).font(.footnote.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 4)
            if c.settings != nil { Button { editing = c } label: { Image(systemName: "pencil") }.buttonStyle(.borderless).accessibilityLabel(tr("Edit settings")) }
            Button(spanLabel(shownSpan(s), wide)) { commit(resized(s.id, nextSpan(shownSpan(s), wide))) }
                .buttonStyle(.borderless).font(.footnote.weight(.semibold)).lineLimit(1).fixedSize()
            Button { commit(slots.map { x in var n = x; if n.id == s.id { n.h = true }; return n }) } label: { Image(systemName: "xmark") }
                .buttonStyle(.borderless).foregroundStyle(.secondary).accessibilityLabel(tr("Hide"))
        }
        .padding(.horizontal, 6).padding(.vertical, 4)
        .background(.thinMaterial, in: Capsule())
    }

    // The right edge: drag to resize by whole columns (an iPhone: half or whole).
    private func edge(_ s: Slot) -> some View {
        Capsule().fill(TDColor.accent).frame(width: sizing == s.id ? 7 : 5, height: 40)
            .shadow(color: .black.opacity(0.25), radius: 2)
            .frame(width: 32).frame(maxHeight: .infinity).contentShape(Rectangle())
            .offset(x: 18)
            .gesture(DragGesture(minimumDistance: 4)
                .onChanged { g in
                    if sizing != s.id { sizing = s.id; sizeFrom = shownSpan(s) }
                    let col = max(deckWidth / 12, 1)
                    let w = snap(Double(sizeFrom) + Double(g.translation.width / col), wide)
                    if let cur = slots.first(where: { $0.id == s.id }), shownSpan(cur) != w {
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { saved = resized(s.id, w) }
                    }
                }
                .onEnded { _ in sizing = nil; DeckStore.save(core, key, slots) })
            .accessibilityLabel(tr("Resize"))
    }

    private func move(_ from: String, _ to: String) {
        var l = slots
        guard let i = l.firstIndex(where: { $0.id == from }), let j = l.firstIndex(where: { $0.id == to }), i != j else { return }
        l.insert(l.remove(at: i), at: j)
        commit(l)
    }

    private struct Reorder: DropDelegate {
        let target: String
        @Binding var dragging: String?
        let move: (String, String) -> Void
        func dropEntered(info: DropInfo) { if let d = dragging, d != target { move(d, target) } }
        func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }
        func performDrop(info: DropInfo) -> Bool { dragging = nil; return true }
    }

    // Add card: hidden cards by group (Connect, TwinDesk, This device, Pages, Settings).
    private var addSheet: some View {
        NavigationStack {
            List {
                let hidden = slots.filter(\.h).compactMap { card($0.id) }.filter { $0.present || !$0.whenShown.isEmpty }
                if hidden.isEmpty { Text(tr("Every card is here.")).foregroundStyle(.secondary) }
                ForEach(Array(Dictionary(grouping: hidden, by: \.group).sorted { $0.key < $1.key }), id: \.key) { entry in
                    Section(entry.key) {
                        ForEach(entry.value) { c in
                            Button {
                                var n = slots.first { $0.id == c.id } ?? Slot(id: c.id, w: c.w, h: false)
                                n.h = false
                                commit(slots.filter { $0.id != c.id } + [n])
                            } label: { Label(c.title, systemImage: "plus.circle.fill") }
                        }
                    }
                }
            }
            .navigationTitle(tr("Add card")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { adding = false } } }
        }
        .presentationDetents([.medium, .large])
    }

    // Edit settings: which of a settings card's settings show here, and their order.
    private func settingsSheet(_ c: DeckCard) -> some View {
        let all = DeckStore.rows(core, key)
        let r = all[c.id] ?? DeckStore.Rows()
        let order = DeckStore.ordered(c.settings ?? [], r).map(\.id)
        return NavigationStack {
            List {
                ForEach(order, id: \.self) { id in
                    if let st = c.settings?.first(where: { $0.id == id }) {
                        Toggle(st.label, isOn: Binding(get: { _ = rowsRev; return !(DeckStore.rows(core, key)[c.id]?.off ?? []).contains(id) }, set: { on in
                            var a = DeckStore.rows(core, key); var x = a[c.id] ?? DeckStore.Rows(order: order)
                            x.off.removeAll { $0 == id }; if !on { x.off.append(id) }
                            a[c.id] = x; DeckStore.saveRows(core, key, a); rowsRev += 1
                        }))
                    }
                }
                .onMove { from, to in
                    var a = DeckStore.rows(core, key); var x = a[c.id] ?? DeckStore.Rows()
                    var o = DeckStore.ordered(c.settings ?? [], x).map(\.id); o.move(fromOffsets: from, toOffset: to)
                    x.order = o; a[c.id] = x; DeckStore.saveRows(core, key, a); rowsRev += 1
                }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle(tr("Edit {card}", ["card": c.title])).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { editing = nil; core.changed() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

// ---- Cards' pieces ----

// A card of Home's own: it fills its place in a row.
struct HomeCard<Content: View>: View {
    var title = ""
    var detail = ""
    @ViewBuilder var content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !title.isEmpty {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.headline)
                    if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(.secondary) }
                }
            }
            content()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .glassCard(26)
    }
}

// ---- Home ----

// Under the page's title while nothing is connected (connected, the first card says who and how).
struct HomeHead: View {
    @EnvironmentObject var core: Core
    var body: some View {
        let _ = core.tick
        let away = HomeFocus.away(core)
        let (title, status, color): (String, String, Color) = {
            if let d = away {
                let near = HomeFocus.nearby(core, d)
                return (d.name, near ? tr("Nearby, not connected") : tr("Away · last seen {when}", ["when": HomeFocus.ago(d.at)]), near ? TDColor.warn : TDColor.muted)
            }
            return ("", tr("No device connected"), TDColor.muted)
        }()
        VStack(alignment: .leading, spacing: 3) {
            if !title.isEmpty { Text(title).font(.headline).lineLimit(1) }
            HStack(spacing: 6) {
                Circle().fill(color).frame(width: 6, height: 6)
                Text(status).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .animation(.easeInOut(duration: 0.25), value: title)
    }
}

// Pages as shortcuts: any page there is now.
func homePageCards(_ core: Core, _ ui: AppUI, wide: Bool) -> [DeckCard] {
    Page.allCases.filter { $0 != .overview && $0.shown(core) }.map { p in
        DeckCard(id: "page:" + p.rawValue, title: p.title, group: tr("Pages"), w: wide ? 4 : 6, on: false, view: AnyView(
            Button { ui.open(p) } label: {
                HomeCard {
                    FeatureIcon(symbol: p.icon, color: p.color, size: 34)
                    Text(p.title).font(.subheadline.weight(.semibold)).foregroundStyle(TDColor.text).lineLimit(1)
                    Text(tr("Open")).font(.caption).foregroundStyle(.secondary)
                }
            }.buttonStyle(PressScale())
        ))
    }
}

// A page's settings as a card: its icon and name (to its page), and the settings picked for Home.
struct SettingsCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    let key: String
    let id: String
    let page: Page
    let settings: [HomeSetting]
    var body: some View {
        let _ = core.tick
        let r = DeckStore.rows(core, key)[id] ?? DeckStore.Rows()
        let shown = DeckStore.ordered(settings, r).filter { !r.off.contains($0.id) }
        HomeCard {
            Button { ui.open(page) } label: {
                HStack(spacing: 10) {
                    FeatureIcon(symbol: page.icon, color: page.color, size: 30)
                    Text(page.title).font(.headline).foregroundStyle(TDColor.text)
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                }
            }.buttonStyle(.plain)
            if shown.isEmpty { Text(tr("No settings selected")).font(.caption).foregroundStyle(.secondary) }
            ForEach(shown, id: \.id) { s in
                ToggleRow(title: s.label, on: Binding(get: { _ = core.tick; return s.get() }, set: { s.set($0); core.changed() }))
            }
        }
    }
}

func homeSettingsCards(_ core: Core) -> [DeckCard] {
    let name = core.host?.name ?? tr("the computer")
    let key = "home.deck.pc"
    let sets: [(Page, [HomeSetting])] = [
        (.clipboard, [
            HomeSetting(id: "out", label: tr("Send to {name}", ["name": name]), get: { core.sync.get("clipboard", "out") }, set: { core.sync.set("clipboard", "out", $0) }),
            HomeSetting(id: "in", label: tr("Receive from {name}", ["name": name]), get: { core.sync.get("clipboard", "in") }, set: { core.sync.set("clipboard", "in", $0) }),
        ]),
        (.notifications, [
            HomeSetting(id: "in", label: tr("Show {name}’s notifications here", ["name": name]), get: { core.sync.get("notifs", "in") }, set: { core.sync.set("notifs", "in", $0) }),
        ]),
        (.audio, [
            HomeSetting(id: "in", label: tr("Play {name}’s sound here", ["name": name]), get: { core.sound.on }, set: { core.sound.set($0) }),
            HomeSetting(id: "mic", label: tr("Microphone on {name}", ["name": name]), get: { core.sync.get("mic", "out") }, set: { core.sync.set("mic", "out", $0) }),
        ]),
    ]
    return sets.filter { $0.0.shown(core) }.map { p, list in
        let id = "set:" + p.rawValue
        return DeckCard(id: id, title: tr("{page} settings", ["page": p.title]), group: tr("Settings"), on: false, settings: list,
                        view: AnyView(SettingsCard(key: key, id: id, page: p, settings: list)))
    }
}

// The cards that come and go by themselves, as on the computers (shared/ui/ui-live-cards.js): each only while it has something
// to show, at the top. They read what the app knows already: nothing runs for them.
func homeLiveCards(_ core: Core, _ ui: AppUI) -> [DeckCard] {
    let dev = tr("This device")
    var out: [DeckCard] = []
    func add(_ id: String, _ title: String, _ present: Bool, _ when: String, _ view: LiveCard) {
        out.append(DeckCard(id: "live:" + id, title: title, group: dev, present: present, whenShown: when, view: AnyView(view)))
    }
    if core.connected {
        let name = core.host?.name ?? tr("the computer")
        let batt = core.dev.battery ?? 100
        add("battery", tr("Low battery"), batt <= 20 && !core.dev.charging, tr("Shows when its battery is low"),
            LiveCard(symbol: "battery.25", color: TDColor.bad, title: tr("Low battery"), line: name + ", " + tr("{percent}% and not charging", ["percent": batt])))
        if Page.camera.shown(core) {
            add("webcam", tr("Webcam"), core.camera.on, tr("Shows while its camera is this computer’s webcam"),
                LiveCard(symbol: Page.camera.icon, color: Page.camera.color, title: tr("Webcam"), line: tr("On {device}", ["device": name]), label: tr("Stop")) { core.camera.stop(tell: true) })
        }
        if Page.audio.shown(core) {
            add("mic", tr("Microphone"), core.mic.running, tr("Shows while a microphone is in use"),
                LiveCard(symbol: "mic.fill", color: Page.audio.color, title: tr("Microphone"), line: tr("Live on {name}", ["name": name]), label: tr("Open")) { ui.open(.audio) })
        }
        if Page.apps.shown(core) {
            let n = core.pcApps.windows.filter { !$0.popup }.count
            add("apps", tr("Apps"), n > 0, tr("Shows while apps from one computer are open on the other"),
                LiveCard(symbol: Page.apps.icon, color: Page.apps.color, title: tr("Apps"), line: tr("{count} open here", ["count": n]), label: tr("Open")) { ui.open(.apps) })
        }
        if Page.remote.shown(core) {
            let pad = core.remote.controllerName ?? ""
            add("pad", tr("Controller"), core.remote.controllerOn && !pad.isEmpty, tr("Shows while a controller plays here"),
                LiveCard(symbol: "gamecontroller.fill", color: Page.remote.color, title: tr("Controller"), line: tr("{name} connected", ["name": pad]), label: tr("Open")) { ui.open(.remote) })
        }
    }
    if Page.share.shown(core) {
        let name = core.host?.name ?? (core.peerMode ? core.peer.peerName : tr("the computer"))
        add("share", tr("Share screen"), core.mirror.sharing, tr("Shows while another device sees this screen"),
            LiveCard(symbol: Page.share.icon, color: Page.share.color, title: tr("Share screen"), line: tr("On {device}", ["device": name]), label: tr("Open")) { ui.open(.share) })
    }
    if Page.drop.shown(core) {
        let n = core.drop.unread()
        add("drop", tr("Drop"), n > 0, tr("Shows when something new is in Drop"),
            LiveCard(symbol: Page.drop.icon, color: Page.drop.color, title: tr("Drop"), line: tr("{count} new", ["count": n]), label: tr("Open")) { ui.open(.drop) })
    }
    if Page.files.shown(core) {
        let going = core.files.batches.filter { !$0.finished }
        let line = going.first.map { b in "\(b.name), \(Int(b.progress * 100))%" + (going.count > 1 ? " · +\(going.count - 1)" : "") } ?? ""
        add("transfers", tr("Transfers"), !going.isEmpty, tr("Shows while files are on their way"),
            LiveCard(symbol: Page.files.icon, color: Page.files.color, title: tr("Transfers"), line: line, label: tr("Open")) { ui.open(.files) })
    }
    return out
}

// One line: what it is, which device or how much, and its button.
struct LiveCard: View {
    let symbol: String
    let color: Color
    let title: String
    let line: String
    var label = ""
    var go: () -> Void = {}
    var body: some View {
        HStack(spacing: 14) {
            FeatureIcon(symbol: symbol, color: color, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline).lineLimit(1)
                Text(line).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer(minLength: 8)
            if !label.isEmpty { Button(label, action: go).secondaryButton().controlSize(.small).fixedSize() }
        }
        .fillsRow()
        .glassCard(26)
    }
}

// Nothing connected: the last device (away), this iPhone, devices nearby, pairing, Explore, Get started.
func homeIdleCards(_ core: Core, _ ui: AppUI, wide: Bool) -> [DeckCard] {
    let paired = !core.hosts.isEmpty || !core.peer.paired().isEmpty
    let away = HomeFocus.away(core)
    let conn = tr("Connect")
    let half = wide ? 6 : 12
    return homeLiveCards(core, ui) + [
        DeckCard(id: "away", title: tr("Last connected"), group: conn, present: away != nil, view: AnyView(AwayCard())),
        DeckCard(id: "me", title: tr("This {device}", ["device": Device.word]), group: conn, view: AnyView(MeCard())),
        DeckCard(id: "nearby", title: tr("Nearby devices"), group: conn, w: half, view: AnyView(DevicesCard(which: "nearby"))),
        DeckCard(id: "pair", title: tr("Pair a computer"), group: conn, w: half, view: AnyView(PairCard())),
        DeckCard(id: "paired", title: tr("Paired devices"), group: conn, on: paired, view: AnyView(DevicesCard(which: "paired"))),
        DeckCard(id: "found", title: tr("New devices"), group: conn, w: half, on: false, view: AnyView(DevicesCard(which: "found"))),
        DeckCard(id: "explore", title: tr("Explore TwinDesk"), group: "TwinDesk", view: AnyView(ExploreCard())),
        DeckCard(id: "start", title: tr("Get started"), group: "TwinDesk", present: !core.store.flag("home.used", false) && !paired, view: AnyView(StartCard())),
    ] + homePageCards(core, ui, wide: wide)
}

// ---- Nothing connected: the cards ----

struct AwayCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    var body: some View {
        let _ = core.tick
        if let d = HomeFocus.away(core) {
            let near = HomeFocus.nearby(core, d)
            let connecting = core.state == "connecting" && core.host?.id == d.id || core.peer.waitingFor == d.id
            HomeCard {
                HStack(spacing: 12) {
                    FeatureIcon(symbol: HomeFocus.symbol(d.kind), color: TDColor.accent, size: 50)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(d.name).font(.headline).lineLimit(1)
                        Text(connecting ? tr("Connecting…") : near ? tr("Nearby, not connected") : tr("Away, last seen {when}", ["when": HomeFocus.ago(d.at)]))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                }
                ButtonRow {
                    if connecting { ProgressView() }
                    else if d.kind == "computer" || near { Button(tr("Connect")) { HomeFocus.connect(core, d) }.primaryButton() }
                    Button(tr("Not now")) { HomeFocus.letGo(core) }.secondaryButton()
                }.controlSize(.small)
                if d.kind == "computer" {
                    DenseRow(symbol: "clock.arrow.circlepath", color: TDColor.accent, title: tr("Clipboard history")) { Image(systemName: "chevron.right").foregroundStyle(.tertiary) }
                        .contentShape(Rectangle()).onTapGesture { ui.history = "clip" }
                }
            }
        }
    }
}

struct MeCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.homeCompact) private var compact
    var body: some View {
        let _ = core.tick
        HomeCard {
            HStack(spacing: 14) {
                Image(systemName: Device.isPad ? "ipad" : "iphone").font(.system(size: compact ? 20 : 28)).foregroundStyle(.white)
                    .frame(width: compact ? 36 : 52, height: compact ? 48 : 68)
                    .background(LinearGradient(colors: [TDColor.accent, Color(red: 0.37, green: 0.36, blue: 0.9)], startPoint: .top, endPoint: .bottom),
                                in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                if !compact {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(core.store.deviceName).font(.headline).lineLimit(1)
                        Text(core.store.modelName).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            }
            if compact { Text(core.store.deviceName).font(.subheadline.weight(.semibold)).lineLimit(1) }
            // Who can find it: other phones, and devices off this network over Bluetooth.
            let phones = Binding(get: { _ = core.tick; return core.peer.on }, set: { core.peer.set("peer.on", $0) })
            let ble = Binding(get: { _ = core.tick; return core.ble.on }, set: { core.ble.setOn($0) })
            if compact {
                Toggle(isOn: phones) { Text(tr("Phones")).font(.caption).lineLimit(1) }
                Toggle(isOn: ble) { Text(tr("Bluetooth")).font(.caption).lineLimit(1) }
            } else {
                ToggleRow(symbol: "iphone.radiowaves.left.and.right", title: tr("Connect with phones"), detail: core.peer.on ? tr("Phones, tablets and TVs nearby can find this one") : tr("Off: hidden from other devices"), on: phones)
                Divider()
                ToggleRow(symbol: "dot.radiowaves.left.and.right", title: tr("Discoverable over Bluetooth"), detail: core.ble.on ? tr("On any network nearby") : tr("On this network"), on: ble)
            }
        }
    }
}

struct DevicesCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.homeCompact) private var compact
    let which: String
    private struct D: Identifiable { let id: String; let symbol: String; let name: String; let sub: String; let pair: Bool; let busy: Bool; let go: () -> Void }
    var body: some View {
        let _ = core.tick
        let list = items
        let (title, detail, empty): (String, String, String) =
            which == "paired" ? (tr("Paired devices"), "", tr("No paired devices yet"))
            : which == "found" ? (tr("New devices"), tr("Computers nearby, not paired yet"), tr("Looking for computers…"))
            : (tr("Nearby devices"), "", tr("Looking for devices…"))
        HomeCard(title: title, detail: detail) {
            if list.isEmpty { DenseRow(symbol: "magnifyingglass", title: empty, divider: false) { ProgressView() } }
            ForEach(Array(list.prefix(6).enumerated()), id: \.element.id) { i, d in
                DenseRow(symbol: d.symbol, color: TDColor.accent, title: d.name, hint: d.sub, divider: i > 0, stacked: compact) {
                    if d.busy { ProgressView() }
                    else if d.pair { Button(tr("Pair"), action: d.go).primaryButton() }
                    else { Button(tr("Connect"), action: d.go).secondaryButton() }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
            if which == "nearby" { // at the foot of the card, however few devices
                Spacer(minLength: 0)
                Button { ui.open(.connection) } label: {
                    DenseRow(title: tr("All devices")) { Image(systemName: "chevron.right").foregroundStyle(.tertiary) }
                }.buttonStyle(.plain)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: list.map(\.id))
    }

    private var items: [D] {
        var out: [D] = []
        let away = HomeFocus.away(core)?.id
        let nearIds = Set(core.nearby.map(\.id)).union(core.ble.near.keys)
        if which != "found" {
            for h in core.hosts where h.id != away {
                let near = nearIds.contains(h.id)
                if which == "nearby" && !near { continue }
                out.append(D(id: h.id, symbol: osSymbol(h.os), name: h.name, sub: near ? tr("Paired · Nearby") : tr("Paired · Not nearby"), pair: false,
                             busy: core.state == "connecting" && core.host?.id == h.id) { core.connect(h) })
            }
            let phones = core.peer.on ? core.peer.nearby() : []
            for p in core.peer.paired() where p.id != away {
                let f = phones.first { $0.id == p.id }
                if which == "nearby" && f == nil { continue }
                out.append(D(id: p.id, symbol: "iphone", name: p.name, sub: f != nil ? tr("Paired · Nearby") : tr("Paired · Not nearby"), pair: false,
                             busy: core.peer.waitingFor == p.id) { if let f = f { core.peer.connect(f) } })
            }
        }
        if which != "paired" {
            for f in core.nearby where !core.hosts.contains(where: { $0.id == f.id }) {
                out.append(D(id: f.id, symbol: osSymbol(f.os), name: f.name, sub: f.os == "mac" ? "Mac" : f.os == "linux" ? "Linux" : "PC", pair: true,
                             busy: core.pair?.name == f.name) { core.pair(f) })
            }
        }
        return out
    }
}

struct PairCard: View {
    @EnvironmentObject var ui: AppUI
    @Environment(\.homeCompact) private var compact
    var body: some View {
        HomeCard(title: tr("Pair a computer"), detail: tr("Mac, Windows or Linux")) {
            HStack(spacing: 12) {
                if !compact {
                    FeatureIcon(symbol: "qrcode.viewfinder", color: TDColor.accent, size: 52)
                }
                Text(tr("Computer: Connection › Pair a phone. Scan its code with the Camera.")).font(.caption).foregroundStyle(.secondary)
            }
            ButtonRow { Button(tr("By address")) { ui.open(.connection) }.secondaryButton() }.controlSize(.small)
        }
    }
}

struct StartCard: View {
    @EnvironmentObject var ui: AppUI
    var body: some View {
        HomeCard(title: tr("Get started")) {
            Button { ui.open(.general) } label: { DenseRow(symbol: "checkmark.shield", color: TDColor.accent, title: tr("Permissions"), divider: false) { Image(systemName: "chevron.right").foregroundStyle(.tertiary) } }.buttonStyle(.plain)
            Button { ui.open(.about) } label: { DenseRow(symbol: "info.circle", color: TDColor.accent, title: tr("About TwinDesk")) { Image(systemName: "chevron.right").foregroundStyle(.tertiary) } }.buttonStyle(.plain)
        }
    }
}

// ---- Explore: what each kind of device does with this iPhone ----

private struct Kind: Identifiable { let id: String; let name: String; let symbol: String; let pages: [(Page, String)] }
private func kinds() -> [Kind] {
    [
        Kind(id: "computer", name: tr("Computer"), symbol: "desktopcomputer", pages: [
            (.receive, tr("The computer’s screen here")), (.share, tr("This screen on the computer")), (.remote, tr("Touchpad, keyboard, gamepad, voice typing")),
            (.deck, tr("Tiles for shortcuts, media and windows")), (.clipboard, tr("Copy on one device and paste on the other.")),
            (.notifications, tr("The computer’s notifications here")), (.files, tr("Send, copy and drag files.")), (.audio, tr("Sound and microphone")),
            (.camera, tr("Webcam for the computer")), (.media, tr("Now playing and volume")), (.airplay, tr("AirPlay and SMB")),
        ]),
        Kind(id: "phone", name: tr("Android"), symbol: "iphone.gen2", pages: [
            (.receive, tr("Its screen")), (.clipboard, tr("Copy on one phone, paste on the other")), (.notifications, tr("Notifications both ways")),
            (.files, tr("Send files both ways")), (.photos, tr("Its photos and videos")), (.messages, tr("Its text messages")),
        ]),
        Kind(id: "ios", name: tr("iPhone"), symbol: "iphone", pages: [
            (.receive, tr("Its screen, when shared")), (.clipboard, tr("Copy on one phone, paste on the other")), (.files, tr("Send files both ways")), (.photos, tr("Its photos and videos")),
        ]),
        Kind(id: "tv", name: tr("TV"), symbol: "appletv", pages: [(.remote, tr("Touchpad and keyboard"))]),
    ]
}

struct ExploreCard: View {
    @EnvironmentObject var ui: AppUI
    @Environment(\.homeCompact) private var compact
    @State private var kind: String?
    var body: some View {
        HomeCard(title: tr("Explore TwinDesk"), detail: tr("What each device can do")) {
            let ks = kinds()
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: compact ? 2 : 4), spacing: 10) {
                ForEach(ks) { k in
                    Button { kind = k.id } label: {
                        VStack(spacing: 6) {
                            FeatureIcon(symbol: k.symbol, color: TDColor.accent, size: 52)
                            Text(k.name).font(.caption).foregroundStyle(TDColor.text).lineLimit(1)
                        }
                    }.buttonStyle(PressScale())
                }
            }
        }
        .sheet(item: Binding(get: { kind.flatMap { id in kinds().first { $0.id == id } } }, set: { kind = $0?.id })) { k in
            NavigationStack {
                List {
                    ForEach(Array(k.pages.enumerated()), id: \.offset) { item in
                        let (p, line) = item.element
                        HStack(spacing: 12) {
                            FeatureIcon(symbol: p.icon, color: p.color, size: 32)
                            VStack(alignment: .leading, spacing: 2) { Text(p.title).font(.subheadline.weight(.semibold)); Text(line).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                    Button(k.id == "computer" ? tr("Pair a computer") : tr("Connect")) { kind = nil; ui.open(.connection) }
                }
                .navigationTitle(k.name).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { kind = nil } } }
            }
            .presentationDetents([.medium, .large])
        }
    }
}
