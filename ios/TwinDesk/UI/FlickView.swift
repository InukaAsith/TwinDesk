// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick's views (Core/Flick.swift): the pile under the finger, the light at the side of the screen, and files held over TwinDesk
// from another app. The page itself: UI/FlickPage.swift.
import Photos
import SwiftUI
import UniformTypeIdentifiers

private func mix(_ a: CGFloat, _ b: CGFloat, _ k: CGFloat) -> CGFloat { a + (b - a) * k }

// What the hand has. Only FlickHand watches it: nothing else is drawn again while it moves.
final class FlickPile: ObservableObject {
    static let shared = FlickPile()
    @Published private(set) var pics: [UIImage?] = [] // the last is on top
    @Published private(set) var from: [CGRect?] = [] // where each was lifted from
    @Published private(set) var count = 0 // 0: none held
    @Published private(set) var at = CGPoint.zero
    @Published private(set) var up: CGFloat = 0 // 0 in its place, 1 in the hand
    @Published private(set) var snap: CGFloat = 0 // 1: on the side of the screen
    @Published private(set) var side = "left"
    private(set) var gone = false
    private var lost = false // put down by linkGone, whatever the finger still does
    private(set) var went = "" // the id of the last that left, for its small pictures
    private var most: [String: CGFloat] = [:] // side -> the furthest from it so far
    private var id = "", files: [JSON] = [], sent: TimeInterval = 0, n = 0

    static var screen: CGSize { UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.bounds.size ?? UIScreen.main.bounds.size }

    func lift(_ core: Core, _ items: [FlickItem], _ pics: [UIImage?], _ from: [CGRect?], _ at: CGPoint) {
        n += 1
        lost = false
        FlickShow.shared.clear()
        look(core)
        (self.pics, self.from, count, self.at, up, snap, gone, id) = (pics, from, items.count, at, 0, 0, false, "")
        withAnimation(.spring(response: 0.32, dampingFraction: 0.72)) { up = 1 }
        // Its pictures as the computer gets them are made meanwhile, so that they are there by the time it's at the side.
        let top = Array(items.suffix(3)), ble = core.link.viaBle, me = n
        files = top.reversed().map { ["name": $0.asset == nil ? $0.name : "photo.jpg"] }
        DispatchQueue.global(qos: .userInitiated).async {
            let l: [JSON] = top.indices.reversed().map { i in
                var f: JSON = ["name": top[i].asset.map { PHAssetResource.assetResources(for: $0).first?.originalFilename ?? "photo.jpg" } ?? top[i].name]
                if !ble, i < pics.count, let p = pics[i], let t = Flick.thumb(p) { f["thumb"] = t } // over Bluetooth they'd wait in front of the rest
                return f
            }
            DispatchQueue.main.async {
                guard self.n == me else { return }
                self.files = l
                guard !self.id.isEmpty else { return }
                if !ble { core.flick(["do": "pics", "id": self.id, "files": l]) }
                FlickShow.shared.pictures(l)
            }
        }
    }
    // The screen before the pile is on it, for the light to bend.
    private func look(_ core: Core) {
        FlickShow.shared.still = ""
        most = [:]
        guard core.flicks, Flick.drawn(core.store) else { return }
        let me = n
        FlickStill.take { s in
            guard self.n == me else { return }
            FlickShow.shared.still = s
            if !FlickShow.shared.incoming { FlickShow.shared.under?.still(s) }
        }
    }
    // Files another app's drag holds over TwinDesk: iOS draws them itself, so only the light here, and the computer's screen.
    func guest(_ core: Core, _ names: [String]) {
        n += 1
        lost = false
        FlickShow.shared.clear()
        look(core)
        (pics, from, count, up, snap, gone, id) = ([], [], max(1, names.count), 1, 0, false, "")
        files = names.prefix(3).map { ["name": $0] }
    }

    // Send: up off the top of the screen, as a hand would.
    func throwUp(_ core: Core) {
        let me = n, s = Self.screen, top = CGPoint(x: s.width / 2, y: 8)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.34) {
            guard self.n == me, self.count > 0 else { return }
            withAnimation(.easeIn(duration: 0.24)) { self.at = top }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) {
                guard self.n == me, self.count > 0 else { return }
                self.move(core, top)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.32) { if self.n == me, self.count > 0 { _ = self.letGo(core, top, CGVector(dx: 0, dy: -1200)) } }
            }
        }
    }

    // The one on top in its own shape, sharp.
    func sharper(_ img: UIImage, _ me: Int) { if me == n, count > 0, !pics.isEmpty { pics[pics.count - 1] = img } }
    var turn: Int { n }

    // The hand is at p: at a side both screens show it, and along it; away from it neither does.
    func move(_ core: Core, _ p: CGPoint) {
        guard count > 0, !lost else { return }
        at = p
        let s = Self.screen, x = min(max(p.x, 0), s.width), y = min(max(p.y, 0), s.height)
        let far: [String: CGFloat] = ["left": x, "right": s.width - x, "top": y, "bottom": s.height - y]
        let along = { (d: String) -> CGFloat in d == "left" || d == "right" ? y / max(1, s.height) : x / max(1, s.width) }
        if !id.isEmpty {
            if far[side]! <= Flick.away {
                FlickShow.shared.move(along(side))
                let now = ProcessInfo.processInfo.systemUptime
                if now - sent >= (core.link.viaBle ? 0.1 : 0.033) { sent = now; core.flick(["do": "at", "id": id, "at": Double(along(side))]) }
                return
            }
            back(core)
            most = [:]
        }
        for (d, v) in far where v > most[d] ?? 0 { most[d] = v }
        guard core.flicks, let near = far.min(by: { $0.value < $1.value }), Flick.begins(near.value, most[near.key] ?? 0) else { return }
        hold(core, near.key, along(near.key), "hold")
        withAnimation(.spring(response: 0.26, dampingFraction: 0.8)) { snap = 1 }
    }
    private func hold(_ core: Core, _ d: String, _ along: CGFloat, _ what: String) {
        id = String(UUID().uuidString.prefix(12))
        side = d
        core.flick(["do": what, "id": id, "side": Flick.opposite(d), "at": Double(along), "count": count, "files": files])
        FlickShow.shared.begin(core, side: d, at: along, files: files, count: count, incoming: false)
    }
    private func back(_ core: Core) {
        guard !id.isEmpty else { return }
        core.flick(["do": "off", "id": id])
        id = ""
        FlickShow.shared.off()
        withAnimation(.easeOut(duration: 0.14)) { snap = 0 }
    }

    // Put down, or taken away by the system: back where it was.
    func down(_ core: Core) {
        back(core)
        let me = n
        withAnimation(.easeOut(duration: 0.21)) { up = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.21) { if self.n == me { self.count = 0 } }
    }

    // The computer or the other phone went while it was held: put down. The page goes too, and its drag with it, so nothing else
    // would, and a pile that stayed let nothing be lifted again.
    func linkGone(_ core: Core) {
        guard count > 0, !gone, !lost else { return }
        lost = true
        down(core)
    }

    // Let go. true: on its way.
    func letGo(_ core: Core, _ p: CGPoint, _ v: CGVector) -> Bool {
        guard count > 0, !lost else { return false }
        guard core.flicks else { down(core); return false }
        let s = Self.screen
        var off = Flick.off(p, v, s)
        if off == nil, !id.isEmpty { off = Flick.Off(side: side, at: FlickShow.shared.at) }
        guard let off = off else { down(core); return false }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        if !id.isEmpty, side == off.side {
            core.flick(["do": "go", "id": id, "side": Flick.opposite(side), "at": Double(off.at), "count": count, "files": files])
            FlickShow.shared.move(off.at)
        } else { back(core); hold(core, off.side, off.at, "go") }
        FlickShow.shared.go()
        went = id
        id = ""
        let far: CGFloat = 170, me = n
        withAnimation(.easeIn(duration: 0.2)) {
            gone = true
            switch off.side {
            case "left": at = CGPoint(x: -far, y: off.at * s.height)
            case "right": at = CGPoint(x: s.width + far, y: off.at * s.height)
            case "top": at = CGPoint(x: off.at * s.width, y: -far)
            default: at = CGPoint(x: off.at * s.width, y: s.height + far)
            }
            snap = 0
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.21) { if self.n == me { self.count = 0; self.gone = false } }
        return true
    }
}

// Above the whole app (RootView's overlay): the light, then the files.
struct FlickHand: View {
    @ObservedObject private var pile = FlickPile.shared
    @ObservedObject private var show = FlickShow.shared
    private static let large: CGFloat = 158

    var body: some View {
        if pile.count > 0 || show.phase != .none {
            GeometryReader { g in
                ZStack {
                    if show.phase != .none { FlickLight(show: show, size: g.size) }
                    if pile.count > 0, show.scene == nil || show.phase == .none { held(g.size) }
                    if show.incoming, show.scene == nil { FlickArrival(show: show, size: g.size) }
                }
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
        }
    }

    // Each photo comes from its place in the grid and takes its own shape; at a side of the screen the pile sits on it, half here.
    private func held(_ s: CGSize) -> some View {
        let k = pile.snap, p = pile.at
        let on: CGPoint = pile.side == "left" ? CGPoint(x: 0, y: p.y) : pile.side == "right" ? CGPoint(x: s.width, y: p.y) : pile.side == "top" ? CGPoint(x: p.x, y: 0) : CGPoint(x: p.x, y: s.height)
        let at = CGPoint(x: mix(p.x, on.x, k), y: mix(p.y, on.y, k)), up = pile.up
        return ZStack {
            ForEach(Array(pile.pics.enumerated()), id: \.offset) { i, img in
                let full = Self.shape(img), from = i < pile.from.count ? pile.from[i] : nil
                FlickPicture(img: img, size: CGSize(width: max(1, mix(from?.width ?? 0, full.width, up)), height: max(1, mix(from?.height ?? 0, full.height, up))), round: 14 * up)
                    .shadow(color: .black.opacity(0.3 * Double(up)), radius: 14, y: 8)
                    .rotationEffect(.degrees(Double(i - pile.pics.count + 1) * 7 * Double(up)))
                    .position(x: mix(from?.midX ?? at.x, at.x, up), y: mix(from?.midY ?? at.y, at.y, up))
            }
            if pile.count > 1, !pile.pics.isEmpty {
                let full = Self.shape(pile.pics.last ?? nil)
                FlickCount(n: pile.count).position(x: at.x + full.width / 2, y: at.y - full.height / 2).opacity(Double(up))
            }
        }
    }

    static func shape(_ img: UIImage?) -> CGSize {
        guard let i = img, i.size.height > 0 else { return CGSize(width: large, height: large) }
        let r = min(2, max(0.5, i.size.width / i.size.height))
        return r > 1 ? CGSize(width: large, height: large / r) : CGSize(width: large * r, height: large)
    }
}

struct FlickPicture: View {
    let img: UIImage?
    let size: CGSize
    var round: CGFloat = 14
    var body: some View {
        Group { if let p = img { Image(uiImage: p).resizable().scaledToFill() } else { Color(white: 0.85) } }
            .frame(width: size.width, height: size.height)
            .clipShape(RoundedRectangle(cornerRadius: round, style: .continuous))
    }
}

private struct FlickCount: View {
    let n: Int
    var body: some View { Text("\(n)").font(.caption.bold()).foregroundStyle(.white).padding(.horizontal, 6).frame(minWidth: 26, minHeight: 26).background(TDColor.accent, in: Capsule()) }
}

// TwinDesk's own light: tall along the side, a bell around the file, the page beside it blurred; let go, it bursts and a ring of
// it runs over the screen. Or the plugin's animation, in its place.
private struct FlickLight: View {
    @ObservedObject var show: FlickShow
    let size: CGSize

    var body: some View {
        let edge: UnitPoint = show.side == "left" ? .leading : show.side == "right" ? .trailing : show.side == "top" ? .top : .bottom
        let far: UnitPoint = show.side == "left" ? .trailing : show.side == "right" ? .leading : show.side == "top" ? .bottom : .top
        let c = CGPoint(x: show.side == "left" ? 0 : show.side == "right" ? size.width : show.at * size.width, y: show.side == "top" ? 0 : show.side == "bottom" ? size.height : show.at * size.height)
        let m = min(size.width, size.height), held = show.phase == .hold, went = show.phase == .go, tint = Color(uiColor: show.tint)
        ZStack {
            if let u = show.under { FlickSceneView(scene: u).id(ObjectIdentifier(u)) }
            if let s = show.scene { FlickSceneView(scene: s).id(ObjectIdentifier(s)) } else if show.plain {
                Rectangle().fill(.ultraThinMaterial)
                    .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black.opacity(0.7), location: 0.3), .init(color: .clear, location: 0.72)], startPoint: edge, endPoint: far))
                    .opacity(held ? 1 : 0)
                LinearGradient(stops: [.init(color: .white.opacity(0.78), location: 0), .init(color: tint.opacity(0.36), location: 0.12), .init(color: tint.opacity(0), location: 0.36)], startPoint: edge, endPoint: far)
                    .opacity(held ? 1 : 0)
                Circle().fill(RadialGradient(stops: [.init(color: .white.opacity(0.95), location: 0), .init(color: tint.opacity(0.42), location: 0.45), .init(color: tint.opacity(0), location: 1)], center: .center, startRadius: 0, endRadius: m * 0.46))
                    .frame(width: m * 0.92, height: m * 0.92).scaleEffect(went ? 2.1 : 1).opacity(held ? 1 : 0).position(c)
                Circle().stroke(tint.opacity(0.6), lineWidth: m * 0.07).blur(radius: 14)
                    .frame(width: m * 0.5, height: m * 0.5).scaleEffect(went ? 6 : 0.4).opacity(ring ? 0.9 : 0).position(c)
            }
        }
        .onChange(of: show.phase) { p in
            guard p == .go, !UIAccessibility.isReduceMotionEnabled else { return }
            ring = true
            withAnimation(.easeIn(duration: 0.8)) { ring = false }
        }
    }
    @State private var ring = false
}

// Files that come in: half in at the side, then out of the light, and gone.
private struct FlickArrival: View {
    @ObservedObject var show: FlickShow
    let size: CGSize
    @State private var small = false

    var body: some View {
        let on = CGPoint(x: show.side == "left" ? 0 : show.side == "right" ? size.width : show.at * size.width, y: show.side == "top" ? 0 : show.side == "bottom" ? size.height : show.at * size.height)
        let dx: CGFloat = show.side == "left" ? 1 : show.side == "right" ? -1 : 0, dy: CGFloat = show.side == "top" ? 1 : show.side == "bottom" ? -1 : 0
        let in_ = show.phase == .go
        ZStack {
            ForEach(Array(show.pics.enumerated()), id: \.offset) { i, img in
                FlickPicture(img: img, size: FlickHand.shape(img)).shadow(color: .black.opacity(0.3), radius: 14, y: 8).rotationEffect(.degrees(Double(i - show.pics.count + 1) * 7))
            }
            if show.count > 1 { FlickCount(n: show.count).offset(x: 70, y: -70) }
        }
        .position(x: on.x + (in_ ? dx * size.width * 0.45 : 0), y: on.y + (in_ ? dy * size.height * 0.34 : 0))
        .scaleEffect(small ? 0.7 : 1, anchor: .center)
        .opacity(small || show.phase == .off ? 0 : 1)
        .onChange(of: show.phase) { p in if p == .go { withAnimation(.easeIn(duration: 0.35).delay(1.2)) { small = true } } }
    }
}

// The first time: a photo lifted off a phone, half here and half there, and landing on the computer. Until Done.
struct FlickIntro: View {
    let done: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.95).ignoresSafeArea().contentShape(Rectangle()).onTapGesture {}
            VStack(spacing: 18) {
                TimelineView(.animation) { tl in
                    let t = tl.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3.6) / 3.6
                    Canvas { g, _ in Self.draw(&g, t) }
                }
                .frame(width: 300, height: 180)
                Text(tr("Off this screen, onto the computer")).font(.headline).foregroundStyle(.white).multilineTextAlignment(.center)
                Text(tr("Drag a photo or a file to any side of the screen. Let go there, or flick it.")).font(.subheadline).foregroundStyle(.white.opacity(0.8)).multilineTextAlignment(.center)
                Button(tr("Done"), action: done).primaryButton()
            }
            .padding(24)
        }
    }

    private static func draw(_ g: inout GraphicsContext, _ t: Double) {
        let part = { (a: Double, b: Double) -> CGFloat in let v = min(1, max(0, (t - a) / (b - a))); return CGFloat(v * v * (3 - 2 * v)) }
        let pc = CGRect(x: 4, y: 34, width: 178, height: 112), ph = CGRect(x: 222, y: 10, width: 74, height: 160)
        let tone: [Color] = [Color(red: 0.04, green: 0.52, blue: 1), Color(red: 0.19, green: 0.82, blue: 0.35), Color(red: 1, green: 0.62, blue: 0.04), Color(red: 0.75, green: 0.35, blue: 0.95), Color(red: 1, green: 0.22, blue: 0.37), Color(red: 0.39, green: 0.82, blue: 1)]
        let up = part(0.10, 0.20), edge = part(0.18, 0.40), gone = part(0.58, 0.66), end = Double(1 - part(0.92, 1))
        let hold = edge * (1 - gone), y = ph.minY + 62 + 14 * sin(part(0.38, 0.58) * .pi), s = 22 + 16 * up
        let round = { (r: CGRect, c: CGFloat) in Path(roundedRect: r, cornerRadius: c) }
        let tile = { (x: CGFloat, y: CGFloat) in round(CGRect(x: x - s / 2, y: y - s / 2, width: s, height: s), 6) }
        let glow = { (c: inout GraphicsContext, x: CGFloat, r: CGFloat) in
            c.fill(Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)),
                   with: .radialGradient(Gradient(colors: [.white.opacity(0.95 * Double(hold)), .white.opacity(0)]), center: CGPoint(x: x, y: y), startRadius: 0, endRadius: r))
        }
        g.fill(round(pc, 12), with: .color(Color(red: 0.08, green: 0.13, blue: 0.23)))
        g.fill(round(ph, 12), with: .color(Color(white: 0.11)))
        var a = g
        a.clip(to: round(pc, 12))
        glow(&a, pc.maxX, 74)
        let run = part(0.58, 0.80), r = 30 + 170 * run
        if run > 0, run < 1 { a.stroke(Path(ellipseIn: CGRect(x: pc.maxX - r, y: y - r, width: 2 * r, height: 2 * r)), with: .color(.white.opacity(0.6 * Double(1 - run))), lineWidth: 9) }
        if edge > 0 { a.fill(tile(pc.maxX + 40 * (1 - edge) - 92 * part(0.58, 0.74), y), with: .color(tone[0].opacity(end))) }
        var b = g
        b.clip(to: round(ph, 12))
        for i in 0..<12 where i != 4 { b.fill(round(CGRect(x: ph.minX + 5 + CGFloat(i % 3) * 22, y: ph.minY + 28 + CGFloat(i / 3) * 24, width: 20, height: 22), 3), with: .color(tone[(i + 5) % 6].opacity(0.75 - 0.35 * Double(hold)))) }
        glow(&b, ph.minX, 56)
        if gone < 1 {
            let x = mix(ph.minX + 37, ph.minX, edge) - 40 * gone, y0 = mix(ph.minY + 63, y, edge)
            b.fill(tile(x, y0), with: .color(tone[0].opacity(end)))
            b.fill(Path(ellipseIn: CGRect(x: x - 2, y: y0 - 1, width: 12, height: 12)), with: .color(.white.opacity(0.85 * Double(up))))
        }
        for x in [pc, ph] { g.stroke(round(x, 12), with: .color(.white.opacity(0.5)), lineWidth: 1.6) }
    }
}

// Files held over TwinDesk from another app (Photos, Files…). At a side of the screen they are half here and half on the computer,
// and leave there; let go in a flick, too. Put down anywhere else they go to the computer, or on the Flick page onto its shelf.
// The window itself takes them: a page's own area ends at the bars and the safe area, and the sides and corners are what's needed.
struct FlickDrop: UIViewRepresentable {
    let core: Core
    @Binding var over: Bool

    func makeUIView(context: Context) -> Catcher { Catcher(core) }
    func updateUIView(_ v: Catcher, context: Context) { v.over = { on in if over != on { over = on } } }

    final class Catcher: UIView, UIDropInteractionDelegate {
        private let core: Core
        var over: (Bool) -> Void = { _ in }
        private var hand = Flick.Hand()
        private var held = false // over TwinDesk, and not put down yet
        private lazy var drop = UIDropInteraction(delegate: self)
        private var pile: FlickPile { FlickPile.shared }

        init(_ core: Core) { self.core = core; super.init(frame: .zero); isUserInteractionEnabled = false }
        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let v = drop.view, v !== window { v.removeInteraction(drop) }
            if let w = window, drop.view == nil { w.addInteraction(drop) }
        }

        private func at(_ s: UIDropSession) -> CGPoint { s.location(in: drop.view ?? self) }
        private func left() {
            over(false)
            if held, pile.count > 0 { pile.down(core) }
            held = false
        }

        // Not TwinDesk's own drags (Home's cards).
        func dropInteraction(_ i: UIDropInteraction, canHandle s: UIDropSession) -> Bool {
            s.localDragSession == nil && s.hasItemsConforming(toTypeIdentifiers: [UTType.fileURL.identifier, UTType.item.identifier])
        }
        func dropInteraction(_ i: UIDropInteraction, sessionDidEnter s: UIDropSession) {
            hand = Flick.Hand()
            over(true)
            guard core.flicks else { return }
            held = true
            pile.guest(core, s.items.map { $0.itemProvider.suggestedName ?? "file" })
        }
        func dropInteraction(_ i: UIDropInteraction, sessionDidUpdate s: UIDropSession) -> UIDropProposal {
            let p = at(s)
            hand.add(p)
            if core.flicks, held { pile.move(core, p) }
            return UIDropProposal(operation: core.flicks ? .copy : .cancel)
        }
        func dropInteraction(_ i: UIDropInteraction, sessionDidExit s: UIDropSession) { left() }
        func dropInteraction(_ i: UIDropInteraction, sessionDidEnd s: UIDropSession) { left() }

        func dropInteraction(_ i: UIDropInteraction, performDrop s: UIDropSession) {
            over(false)
            let l = s.items.map { $0.itemProvider }
            guard core.flicks, !l.isEmpty else { left(); return }
            let off = held && pile.letGo(core, at(s), hand.speed())
            held = false
            if off { DropIn.take(l, core, flick: pile.went) }
            else if FlickPage.shown { DropIn.load(l) { _, _, _ in } done: { FlickShelf.shared.add($0.map { FlickItem($0, size: FlickFolders.size($0), date: Date()) }) } }
            else { DropIn.take(l, core) }
        }
    }
}
