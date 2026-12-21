// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The intro (as the computers' shared/ui-intro.js and Android's Intro.kt): TwinDesk's icon, then a phone, a
// laptop, a monitor, a tablet and a TV around it, linked to it one by one, and "All your devices. TwinDesk"
// with Get started and Skip. About 3 seconds; on a first start, and once after an update (then What's new).
// Light on purpose: one Canvas of flat shapes and the icon, driven by one clock; gone when it ends.
import SwiftUI

enum Intro {
    private static let SEEN = "intro.v", NEWS = "news.v"
    static var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
    private static func minor(_ v: String) -> String { v.split(separator: ".").prefix(2).joined(separator: ".") }

    // A first start, or the first start of a new version (major.minor): once.
    static func due(_ core: Core) -> Bool { core.store.string(SEEN, "") != minor(version) }

    // Played (or skipped): marked. Returns whether What's new follows (someone who had TwinDesk before).
    static func done(_ core: Core) -> Bool {
        let updated = !core.hosts.isEmpty || !core.peer.paired().isEmpty
        core.store.setString(SEEN, minor(version))
        let show = updated && core.store.string(NEWS, "") != version && newsFor(version) != nil
        core.store.setString(NEWS, version)
        return show
    }

    struct News { let v: String; let items: [(String, String)]; var changes: [(String, String)] = [] }
    private static var list: [News] {
        [News(v: "3.4", items: [
            (tr("Home"), tr("The first page. Cards for nearby devices, pairing and Explore; while connected, the device’s own.")),
            (tr("Customize Home"), tr("Hold a card. Drag to move, drag the right edge to resize, Add card for any page’s settings.")),
            (tr("Last connected"), tr("While away, the last device leads Home: last seen, Connect, Not now.")),
            (tr("Explore"), tr("What a computer, a phone, an iPhone or a TV does with this {device}.", ["device": Device.word])),
        ], changes: [
            (tr("Phones, tablets and TVs"), tr("Connect with other phones and TVs, in Connection.")),
        ])]
    }
    static func newsFor(_ v: String) -> News? { list.first { v.hasPrefix($0.v + ".") || v == $0.v } }
    static var latest: News { newsFor(version) ?? list[0] }
}

// ---- The scene: 760 × 400, the icon at its centre (380, 200) ----

private let C: [Color] = [Color(rgb: 0xFFD166), Color(rgb: 0x06D6A0), Color(rgb: 0x4CC9F0), Color(rgb: 0xF472B6), Color(rgb: 0xA78BFA), Color(rgb: 0xFB923C)]
private let DARK = Color(rgb: 0x1C1F27), STAND = Color(rgb: 0x2B2E35)

private extension Color {
    init(rgb hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: alpha)
    }
}

private func r(_ g: inout GraphicsContext, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ rad: CGFloat, _ c: Color) {
    g.fill(Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: rad), with: .color(c))
}
private func dot(_ g: inout GraphicsContext, _ x: CGFloat, _ y: CGFloat, _ rad: CGFloat, _ c: Color) {
    g.fill(Path(ellipseIn: CGRect(x: x - rad, y: y - rad, width: rad * 2, height: rad * 2)), with: .color(c))
}

private func device(_ g: inout GraphicsContext, _ k: String) {
    switch k {
    case "tv":
        g.translateBy(x: 250, y: 0)
        r(&g, 0, 0, 260, 148, 5, Color(rgb: 0x111318)); r(&g, 5, 5, 250, 138, 3, Color(rgb: 0x151B2E))
        r(&g, 18, 20, 224, 66, 6, Color(rgb: 0x6D3FD1)); r(&g, 30, 56, 80, 9, 2, .white)
        for i in 0..<5 { r(&g, 18 + CGFloat(i) * 46, 96, 40, 32, 4, C[i]) }
        r(&g, 120, 148, 20, 12, 0, STAND); r(&g, 85, 158, 90, 7, 3.5, STAND)
    case "monitor":
        g.translateBy(x: 0, y: 140)
        r(&g, 0, 0, 210, 134, 6, DARK); r(&g, 6, 6, 198, 122, 3, Color(rgb: 0x1E5FD0))
        r(&g, 36, 22, 110, 74, 4, Color(rgb: 0xF2F3F7)); r(&g, 6, 117, 198, 11, 0, Color(rgb: 0x14203C))
        for i in 0..<4 { r(&g, 88 + CGFloat(i) * 9, 119, 6, 7, 1.5, .white.opacity(0.67)) }
        r(&g, 95, 134, 20, 26, 0, STAND); r(&g, 66, 158, 78, 8, 4, STAND)
    case "laptop":
        g.translateBy(x: 548, y: 178)
        r(&g, 0, 0, 180, 114, 8, DARK); r(&g, 6, 6, 168, 102, 4, Color(rgb: 0x4A5BD6)); r(&g, 6, 6, 168, 7, 0, .white.opacity(0.25))
        r(&g, 40, 24, 96, 62, 5, Color(rgb: 0xF2F3F7))
        dot(&g, 47, 30, 2, Color(rgb: 0xFF5F57)); dot(&g, 53, 30, 2, Color(rgb: 0xFEBC2E)); dot(&g, 59, 30, 2, Color(rgb: 0x28C840))
        r(&g, 52, 94, 76, 9, 4, .white.opacity(0.33))
        var base = Path(); base.move(to: CGPoint(x: -14, y: 114)); base.addLine(to: CGPoint(x: 194, y: 114)); base.addLine(to: CGPoint(x: 182, y: 126)); base.addLine(to: CGPoint(x: -2, y: 126)); base.closeSubpath()
        g.fill(base, with: .color(Color(rgb: 0xB8BCC6)))
    case "tablet":
        g.translateBy(x: 196, y: 246)
        r(&g, 0, 0, 104, 136, 11, DARK); r(&g, 6, 6, 92, 124, 7, Color(rgb: 0x7A49B8))
        for i in 0..<12 { r(&g, 16 + CGFloat(i % 4) * 19, 18 + CGFloat(i / 4) * 22, 12, 12, 3, C[i % 6]) }
        r(&g, 18, 108, 68, 14, 5, .white.opacity(0.27))
    default: // phone
        g.translateBy(x: 345, y: 246)
        r(&g, 0, 0, 70, 140, 13, DARK); r(&g, 4, 4, 62, 132, 10, Color(rgb: 0x2F4866))
        r(&g, 20, 22, 30, 12, 3, .white.opacity(0.87))
        for i in 0..<4 { dot(&g, 15 + CGFloat(i) * 13.5, 90, 4.5, C[i]) }
        r(&g, 12, 118, 46, 6, 3, .white.opacity(0.8))
    }
}

private let ORDER: [(String, CGPoint)] = [("phone", CGPoint(x: 380, y: 250)), ("laptop", CGPoint(x: 600, y: 232)), ("monitor", CGPoint(x: 160, y: 202)),
                                          ("tablet", CGPoint(x: 260, y: 266)), ("tv", CGPoint(x: 380, y: 136))]
private let PAINT = ["tv", "monitor", "laptop", "tablet", "phone"] // back to front

// cubic-bezier(.2,.8,.2,1), close enough: an ease-out.
private func phase(_ t: Double, _ at: Double, _ len: Double) -> CGFloat {
    let x = min(max((t - at) / len, 0), 1)
    return CGFloat(1 - pow(1 - x, 3.2))
}
private func at(_ k: String) -> Double { 900 + Double(ORDER.firstIndex { $0.0 == k } ?? 0) * 280 }

struct IntroView: View {
    var onDone: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var start = Date()
    @State private var skipped = false
    @State private var leaving = false

    init(onDone: @escaping () -> Void) { self.onDone = onDone }

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = skipped || still ? 3000 : min(ctx.date.timeIntervalSince(start) * 1000, 3000)
            ZStack {
                Color(rgb: 0x07090F).ignoresSafeArea()
                VStack(spacing: 6) {
                    ZStack {
                        Canvas { g, size in
                            let k = size.width / 760
                            g.scaleBy(x: k, y: k)
                            for (name, to) in ORDER {
                                let p = phase(t, at(name), 380)
                                guard p > 0 else { continue }
                                var l = Path(); l.move(to: CGPoint(x: 380, y: 200))
                                l.addLine(to: CGPoint(x: 380 + (to.x - 380) * p, y: 200 + (to.y - 200) * p))
                                g.stroke(l, with: .color(Color(rgb: 0x3D8BFF, alpha: 0.8)), style: StrokeStyle(lineWidth: 2, lineCap: .round))
                            }
                            for name in PAINT {
                                let p = phase(t, at(name) + 160, 380)
                                guard p > 0 else { continue }
                                g.drawLayer { layer in
                                    layer.opacity = p
                                    layer.translateBy(x: 0, y: 12 * (1 - p))
                                    device(&layer, name)
                                }
                            }
                        }
                        .aspectRatio(760 / 400, contentMode: .fit)
                        // The icon: big in the middle, then smaller at the scene's centre, where the lines start.
                        let inP = phase(t, 0, 630), sh = phase(t, 630, 520)
                        Image("Mark").resizable().interpolation(.high).frame(width: 104, height: 104)
                            .clipShape(RoundedRectangle(cornerRadius: 23, style: .continuous))
                            .scaleEffect((0.7 + 0.3 * inP) * (1 - 0.4 * sh)).opacity(inP)
                    }
                    .frame(maxWidth: 720).padding(.horizontal, 20)
                    let tp = phase(t, 2400, 450)
                    VStack(spacing: 2) {
                        Text(tr("All your devices.")).font(.system(size: 19)).foregroundStyle(Color(rgb: 0xA9B2C8))
                        Text("TwinDesk").font(.system(size: 44, weight: .bold)).kerning(-0.9).foregroundStyle(Color(rgb: 0xF5F5F7)).padding(.bottom, 16)
                        HStack(spacing: 10) {
                            choice(tr("Get started"), primary: true)
                            choice(tr("Skip"), primary: false)
                        }
                        .allowsHitTesting(tp > 0.5)
                    }
                    .opacity(tp).offset(y: (1 - tp) * 10)
                }
                if t < 2400 {
                    Button(tr("Skip intro")) { skipped = true }
                        .font(.footnote).foregroundStyle(Color(rgb: 0xC9CDD8))
                        .padding(.horizontal, 14).padding(.vertical, 6)
                        .overlay(Capsule().strokeBorder(.white.opacity(0.16)))
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(16)
                }
            }
        }
        .opacity(leaving ? 0 : 1)
        .preferredColorScheme(.dark)
        .statusBarHidden(false)
    }

    private func choice(_ label: String, primary: Bool) -> some View {
        Button {
            guard !leaving else { return }
            withAnimation(.easeOut(duration: 0.25)) { leaving = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { onDone() }
        } label: {
            Text(label).font(.system(size: 15, weight: primary ? .semibold : .regular)).foregroundStyle(.white)
                .padding(.horizontal, 22).padding(.vertical, 10)
                .background(primary ? Color(rgb: 0x0A84FF) : .white.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(primary ? Color(rgb: 0x0A84FF) : .white.opacity(0.16)))
        }
        .buttonStyle(PressScale())
    }
}

// ---- What's new ----

struct WhatsNewSheet: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let n = Intro.latest
        NavigationStack {
            List {
                Section { ForEach(Array(n.items.enumerated()), id: \.offset) { item in row(item.element.0, item.element.1) } }
                if !n.changes.isEmpty {
                    Section(tr("Changes and fixes")) { ForEach(Array(n.changes.enumerated()), id: \.offset) { item in row(item.element.0, item.element.1) } }
                }
            }
            .navigationTitle(tr("What’s new")).navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .principal) { Text(tr("TwinDesk {version}", ["version": Intro.version])).font(.caption).foregroundStyle(.secondary) }
                ToolbarItem(placement: .confirmationAction) { Button(tr("Continue")) { dismiss() } }
            }
        }
    }
    private func row(_ title: String, _ line: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.subheadline.weight(.semibold))
            Text(line).font(.caption).foregroundStyle(.secondary)
        }.padding(.vertical, 2)
    }
}
