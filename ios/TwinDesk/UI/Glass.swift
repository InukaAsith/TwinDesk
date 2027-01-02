// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Liquid Glass on iOS 26, frosted material before it: one set of modifiers for every page.
import SwiftUI
import UIKit

extension View {
    // A card: glass on iOS 26, thin material with a hairline before.
    @ViewBuilder
    func glassCard(_ radius: CGFloat = 26, tint: Color? = nil) -> some View {
        if #available(iOS 26.0, *) {
            self.padding(18)
                .glassEffect(tint.map { Glass.regular.tint($0.opacity(0.14)) } ?? .regular, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
        } else {
            self.padding(18)
                .background {
                    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
                    ZStack { shape.fill(TDColor.card); shape.fill(tint?.opacity(0.14) ?? .clear) }
                }
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(TDColor.line))
        }
    }

    // A primary action: glassProminent on iOS 26, a filled capsule before.
    @ViewBuilder
    func primaryButton() -> some View {
        if #available(iOS 26.0, *) { self.buttonStyle(.glassProminent) }
        else { self.buttonStyle(.borderedProminent).buttonBorderShape(.capsule) }
    }

    @ViewBuilder
    func secondaryButton() -> some View {
        if #available(iOS 26.0, *) { self.buttonStyle(.glass) }
        else { self.buttonStyle(.bordered).buttonBorderShape(.capsule) }
    }

    // A round icon chip (device glyphs).
    @ViewBuilder
    func glassChip(_ size: CGFloat = 52, tint: Color = .accentColor) -> some View {
        if #available(iOS 26.0, *) {
            self.frame(width: size, height: size).glassEffect(.regular.tint(tint.opacity(0.35)), in: Circle())
        } else {
            self.frame(width: size, height: size).background(tint.opacity(0.22), in: Circle())
        }
    }
}

// A group of glass shapes that melt into each other on iOS 26.
struct GlassGroup<Content: View>: View {
    var spacing: CGFloat = 14
    @ViewBuilder var content: () -> Content
    var body: some View {
        if #available(iOS 26.0, *) { GlassEffectContainer(spacing: spacing) { content() } }
        else { content() }
    }
}

// TwinDesk's colours, light and dark as the computers have them: deep blacks (OLED black behind,
// near-black cards) in dark; the computers' light grey with white cards in light. The accents stay.
enum TDColor {
    private static func dyn(_ light: UIColor, _ dark: UIColor) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
    private static func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> UIColor { UIColor(red: r, green: g, blue: b, alpha: a) }

    static let bg = dyn(rgb(0.95, 0.95, 0.97), .black)
    static let content = dyn(rgb(0.949, 0.949, 0.969), rgb(0.02, 0.02, 0.024)) // #f2f2f7 / #050506
    // Translucent, so the backdrop's glows show through (the glass on iOS 26 does it itself).
    static let card = dyn(UIColor.white.withAlphaComponent(0.78), UIColor.white.withAlphaComponent(0.065))
    static let control = dyn(rgb(0.9, 0.9, 0.92), rgb(0.16, 0.16, 0.17)) // #e5e5ea / #29292b
    static let line = dyn(UIColor.black.withAlphaComponent(0.08), UIColor.white.withAlphaComponent(0.08))
    static let text = dyn(rgb(0.07, 0.07, 0.08), rgb(0.96, 0.96, 0.97))
    static let muted = dyn(rgb(0.42, 0.42, 0.45), rgb(0.58, 0.58, 0.6))
    static let sheen = dyn(UIColor.white.withAlphaComponent(0.6), UIColor.white.withAlphaComponent(0.045))
    // The accent colour (General › Appearance, the computers' swatches; "" = System: iOS has no
    // accent of its own to follow, so the computers' blue). RootView redraws when it changes.
    static var accent: Color { Color(uiAccent) }
    static var uiAccent: UIColor { Accent.color(UserDefaults.standard.string(forKey: Accent.key) ?? "") }
    static let good = Color(red: 0.2, green: 0.84, blue: 0.29) // #32d74b
    static let warn = Color(red: 1, green: 0.7, blue: 0.25)
    static let bad = Color(red: 1, green: 0.27, blue: 0.23)
}

// The computers' accent swatches (shared/look.js ACCENTS), any #rrggbb.
enum Accent {
    static let key = "accent"
    static let fallback = "#0a84ff"
    static let swatches = ["#0a84ff", "#5e5ce6", "#bf5af2", "#ff375f", "#ff453a", "#ff9f0a", "#30d158", "#00c7be", "#8e8e93"]

    static func color(_ hex: String) -> UIColor {
        let h = hex.lowercased()
        let v = (h.count == 7 && h.hasPrefix("#")) ? UInt32(h.dropFirst(), radix: 16) : nil
        guard let n = v ?? UInt32(fallback.dropFirst(), radix: 16) else { return .systemBlue }
        return UIColor(red: CGFloat(n >> 16 & 255) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
    }

    // The accent turned round the colour wheel (the backdrop's other glows), as saturated as it is.
    static func shifted(_ turn: CGFloat, brightness: CGFloat = 1) -> Color {
        var hue: CGFloat = 0, sat: CGFloat = 0, bri: CGFloat = 0, a: CGFloat = 0
        TDColor.uiAccent.getHue(&hue, saturation: &sat, brightness: &bri, alpha: &a)
        let h2 = (hue + turn).truncatingRemainder(dividingBy: 1)
        return Color(UIColor(hue: h2 < 0 ? h2 + 1 : h2, saturation: sat, brightness: min(1, bri * brightness), alpha: 1))
    }
}

// General › Appearance's accent: System first (half of it lighter), then the swatches.
struct AccentPicker: View {
    @AppStorage(Accent.key) private var accent = ""
    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 34), spacing: 10)], spacing: 10) {
            swatch("", Color(Accent.color(Accent.fallback)), label: tr("System"))
            ForEach(Accent.swatches, id: \.self) { h in swatch(h, Color(Accent.color(h)), label: h) }
        }
    }

    private func swatch(_ value: String, _ c: Color, label: String) -> some View {
        let on = accent == value
        return Button {
            withAnimation(.easeInOut(duration: 0.25)) { accent = value }
        } label: {
            ZStack {
                if value.isEmpty {
                    Circle().fill(AngularGradient(colors: [c, c, c.opacity(0.45), c.opacity(0.45)], center: .center))
                } else {
                    Circle().fill(c)
                }
            }
            .frame(width: 30, height: 30)
            .padding(3)
            .overlay(Circle().strokeBorder(on ? c : .clear, lineWidth: 2))
            .scaleEffect(on ? 1.06 : 1)
        }
        .buttonStyle(PressScale())
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// Light, dark or as the system is (General › Appearance).
enum Appearance: String, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }
    var title: String { switch self { case .system: return tr("Automatic"); case .light: return tr("Light"); case .dark: return tr("Dark") } }
    var scheme: ColorScheme? { switch self { case .system: return nil; case .light: return .light; case .dark: return .dark } }
}

// The background every page sits on, as the computers' Aether: near black (the system's grouped grey in light) with
// two faint glows of the accent, from the top left and the bottom right. Still, so it costs nothing.
struct Backdrop: View {
    @Environment(\.colorScheme) private var scheme
    @AppStorage(Accent.key) private var accent = "" // redraws when it changes
    var body: some View {
        let dark = scheme == .dark
        GeometryReader { g in
            let r = max(g.size.width, g.size.height) * 0.85
            ZStack {
                (dark ? Color(red: 0.062, green: 0.062, blue: 0.07) : TDColor.content)
                RadialGradient(colors: [Accent.shifted(0.09).opacity(dark ? 0.13 : 0.08), .clear], center: .topLeading, startRadius: 0, endRadius: r)
                RadialGradient(colors: [TDColor.accent.opacity(dark ? 0.12 : 0.09), .clear], center: .bottomTrailing, startRadius: 0, endRadius: r)
            }
        }
        .ignoresSafeArea()
    }
}

// TwinDesk's mark, as the computers' sidebar shows it: the icon in the page itself (no frame, no
// button around it), with a soft shadow so it sits on the glass.
struct AppMark: View {
    var size: CGFloat = 30
    var body: some View {
        Image("Mark").resizable().interpolation(.high).frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
            .shadow(color: .black.opacity(0.25), radius: size * 0.12, y: size * 0.05)
            .accessibilityLabel("TwinDesk")
    }
}

// The top of the sidebar, as the computers' is: the mark, TwinDesk, and how it's connected.
struct BrandHeader: View {
    @EnvironmentObject var core: Core
    var compact = false // iPad's sidebar: a little smaller
    var body: some View {
        HStack(spacing: compact ? 10 : 14) {
            AppMark(size: compact ? 50 : 58)
            VStack(alignment: .leading, spacing: compact ? 1 : 3) {
                Text("TwinDesk").font(compact ? .title3.weight(.bold) : .title2.weight(.bold)).foregroundStyle(TDColor.text)
                HStack(spacing: 6) {
                    if core.connected { LiveDot(size: compact ? 7 : 8) }
                    else { Circle().fill(core.state == "connecting" ? TDColor.warn : TDColor.muted.opacity(0.6)).frame(width: compact ? 7 : 8, height: compact ? 7 : 8) }
                    Text(line).font(compact ? .footnote : .subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
    private var line: String {
        switch core.state {
        case "connected": return tr("Connected")
        case "connecting": return tr("Connecting…")
        default: return tr("Not connected")
        }
    }
}

// The computers' page animation: content rises into place (mac/control.css `rise`).
private struct Rise: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var still
    let delay: Double
    @State private var shown = false
    func body(content: Content) -> some View {
        content
            .opacity(shown || still ? 1 : 0)
            .offset(y: shown || still ? 0 : 8)
            .onAppear { withAnimation(.easeOut(duration: 0.42).delay(delay)) { shown = true } }
    }
}

// Without an animation, whatever is under way: a first measure or what was saved, taken as the page appears.
func atOnce(_ f: () -> Void) {
    var t = Transaction()
    t.disablesAnimations = true
    withTransaction(t, f)
}

// One of Home's decks giving way to another: the old one is gone before the new one is half there. Both half seen, two sets of
// cards lay over each other, the old ones emptying as their device went.
extension AnyTransition {
    static var deck: AnyTransition { .asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.26).delay(0.06)), removal: .opacity.animation(.easeOut(duration: 0.12))) }
}

extension View {
    // iOS 26 melts glass that comes into glass that goes near it: not cards.
    @ViewBuilder
    func stillGlass() -> some View {
        if #available(iOS 26.0, *) { glassEffectTransition(.identity) } else { self }
    }

    func rise(_ delay: Double = 0) -> some View { modifier(Rise(delay: delay)) }
}

// A green dot that breathes while something is live (mac/control.css `.dot.good`).
struct LiveDot: View {
    var color: Color = TDColor.good
    var size: CGFloat = 8
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var out = false
    var body: some View {
        Circle().fill(color).frame(width: size, height: size)
            .background(Circle().stroke(color.opacity(out ? 0 : 0.45), lineWidth: out ? 6 : 0).frame(width: size, height: size))
            .onAppear { if !still { withAnimation(.easeInOut(duration: 2.8).repeatForever(autoreverses: false)) { out = true } } }
    }
}

private struct InRowKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues { var inRow: Bool { get { self[InRowKey.self] } set { self[InRowKey.self] = newValue } } }
private struct FillsRow: ViewModifier {
    @Environment(\.inRow) private var inRow
    func body(content: Content) -> some View { content.frame(maxWidth: .infinity, maxHeight: inRow ? .infinity : nil, alignment: .topLeading) }
}
extension View {
    // A card's inside: as wide as its place, and among Home's cards as tall as the one beside it.
    func fillsRow() -> some View { modifier(FillsRow()) }
}

// A small label in a capsule (Connected, Paired, Online).
struct Pill: View {
    let text: String
    var color: Color = TDColor.good
    var body: some View {
        Text(text).font(.caption2.weight(.semibold)).foregroundStyle(color)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(color.opacity(0.16), in: Capsule())
    }
}

// A card as the computers draw theirs: an optional title row with actions, then dense rows.
struct DenseCard<Content: View, Actions: View>: View {
    var title: String = ""
    @ViewBuilder var actions: () -> Actions
    @ViewBuilder var content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !title.isEmpty {
                HStack {
                    Text(title).font(.headline)
                    Spacer()
                    actions().lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
                }
                .padding(.bottom, 6)
            }
            content()
        }
        .fillsRow()
        .glassCard(26)
    }
}

extension DenseCard where Actions == EmptyView {
    init(title: String = "", @ViewBuilder content: @escaping () -> Content) {
        self.title = title
        self.actions = { EmptyView() }
        self.content = content
    }
}

// One row of a dense card: an icon, a name, a line under it, what's on the right.
struct DenseRow<Trailing: View>: View {
    var symbol: String? = nil
    var color: Color? = nil // the symbol as a feature's icon, in colour
    let title: String
    var hint: String = ""
    var hintColor: Color = .secondary
    var divider = true
    var stacked = false // a narrow card: what's on the right (a button) under the words
    @ViewBuilder var trailing: () -> Trailing
    var body: some View {
        VStack(spacing: 0) {
            if divider { Divider().overlay(TDColor.line) }
            HStack(spacing: 12) {
                if let s = symbol, let c = color { FeatureIcon(symbol: s, color: c, size: 32) }
                else if let s = symbol {
                    Image(systemName: s).font(.system(size: 17, weight: .medium)).foregroundStyle(TDColor.text.opacity(0.85))
                        .frame(width: 30)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    if !hint.isEmpty { Text(hint).font(.caption).foregroundStyle(hintColor).lineLimit(2) }
                }
                Spacer(minLength: stacked ? 0 : 8)
                // Buttons keep their size (two capsules beside a long hint were squeezed into circles);
                // the title and hint give way instead.
                if !stacked { HStack(spacing: 8) { trailing() }.controlSize(.small).lineLimit(1).fixedSize().layoutPriority(1) }
            }
            .padding(.top, 9).padding(.bottom, stacked ? 6 : 9)
            if stacked {
                ButtonRow(spacing: 8) { trailing() }.controlSize(.small)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 9)
            }
        }
    }
}

// Buttons side by side while they fit, on further lines when they don't; one wider than the whole
// place gets its width, its label smaller. So a row of buttons never leaves its card or breaks a word.
struct ButtonRow<Content: View>: View {
    var spacing: CGFloat = 10
    @ViewBuilder var content: () -> Content
    var body: some View {
        WrapLayout(gap: spacing) { content() }.lineLimit(1).minimumScaleFactor(0.6)
    }
}

private struct WrapLayout: Layout {
    var gap: CGFloat = 10
    private struct Line { var items: [(Int, CGSize)] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func lines(_ room: CGFloat, _ subviews: Subviews) -> [Line] {
        var out: [Line] = []
        for (i, v) in subviews.enumerated() {
            var size = v.sizeThatFits(.unspecified)
            if size.width > room { size = CGSize(width: room, height: v.sizeThatFits(ProposedViewSize(width: room, height: nil)).height) }
            if let last = out.last, last.width + gap + size.width <= room {
                out[out.count - 1].items.append((i, size))
                out[out.count - 1].width += gap + size.width
                out[out.count - 1].height = max(last.height, size.height)
            } else {
                out.append(Line(items: [(i, size)], width: size.width, height: size.height))
            }
        }
        return out
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let l = lines(max(0, proposal.width ?? .infinity), subviews)
        return CGSize(width: l.map(\.width).max() ?? 0, height: l.map(\.height).reduce(0, +) + gap * CGFloat(max(0, l.count - 1)))
    }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = b.minY
        for line in lines(b.width + 0.5, subviews) { // half a point: rounding must not wrap what was measured to fit
            var x = b.minX
            for (i, size) in line.items {
                subviews[i].place(at: CGPoint(x: x, y: y + (line.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + gap
            }
            y += line.height + gap
        }
    }
}

// Pressed: a little smaller, springing back (the computers' sidebar tiles).
struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.6), value: configuration.isPressed)
    }
}

// A level as one thick bar with its icon in it (the computer's volume), as Control Center's. VoiceOver changes it as a slider.
struct LevelBar: View {
    let symbol: String
    let label: String
    let value: Double
    let set: (Double) -> Void
    @State private var drag: Double?
    var body: some View {
        let v = min(1, max(0, drag ?? value))
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Rectangle().fill(TDColor.card)
                Rectangle().fill(TDColor.text.opacity(0.92)).frame(width: g.size.width * v)
                HStack {
                    Image(systemName: symbol).font(.system(size: 18, weight: .medium)).foregroundStyle(v > 0.13 ? TDColor.bg : TDColor.text)
                    Spacer()
                    Text("\(Int((v * 100).rounded()))%").font(.footnote.weight(.semibold)).monospacedDigit().foregroundStyle(v > 0.9 ? TDColor.bg : TDColor.text)
                }
                .padding(.horizontal, 20)
            }
            .contentShape(Rectangle())
            // Sideways only, so the page still scrolls from here.
            .gesture(DragGesture(minimumDistance: 8).onChanged { d in
                guard drag != nil || abs(d.translation.width) > abs(d.translation.height) else { return }
                let x = min(1, max(0, d.location.x / max(1, g.size.width))); drag = x; set(x)
            }.onEnded { _ in drag = nil })
        }
        .frame(height: 56)
        .clipShape(Capsule())
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue("\(Int((v * 100).rounded()))%")
        .accessibilityAdjustableAction { way in set(min(1, max(0, v + (way == .increment ? 0.05 : -0.05)))) }
    }
}

// A round button in a capsule with its name and how it is now, as Control Center's: filled with the accent while on.
struct RoundControl: View {
    let symbol: String
    let title: String
    let state: String
    var on = false
    let go: () -> Void
    var body: some View {
        Button(action: go) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 18, weight: .medium)).foregroundStyle(on ? Color.white : TDColor.text)
                    .frame(width: 46, height: 46).background(on ? TDColor.accent : Color(uiColor: .tertiarySystemFill), in: Circle())
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(TDColor.text).lineLimit(2).minimumScaleFactor(0.85)
                    Text(state).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(13).frame(maxWidth: .infinity, minHeight: 72)
            .background(TDColor.card, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(PressScale())
        .hoverLift()
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct SectionTitle: View {
    let text: String
    var body: some View {
        Text(text).font(.footnote.weight(.semibold)).textCase(.uppercase).foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6).padding(.top, 8)
    }
}

// A feature's icon as the computers draw it: a shape in its colours behind a pane of glass (Assets, Glass; drawn from
// shared/ui/ui-icons.js), a still picture. A symbol without one: white on a rounded square of its colour.
struct FeatureIcon: View {
    let symbol: String
    let color: Color
    var size: CGFloat = 30
    var body: some View {
        if let name = Self.glass[symbol] {
            Image("glass-" + name).resizable().interpolation(.medium).frame(width: size, height: size).accessibilityHidden(true)
        } else {
            Image(systemName: symbol)
                .font(.system(size: size * 0.48, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(LinearGradient(colors: [color.opacity(0.95), color.opacity(0.75)], startPoint: .top, endPoint: .bottom),
                            in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
        }
    }

    private static let glass: [String: String] = [
        "house.fill": "overview", "link": "link", "display": "display", "rectangle.on.rectangle": "phone", "gamecontroller.fill": "gamepad",
        "macwindow.on.rectangle": "apps", "square.grid.3x3.fill": "deck", "square.grid.2x2.fill": "deck", "doc.on.clipboard.fill": "clipboard",
        "bell.fill": "bell", "bell.badge.fill": "bell", "bell.and.waves.left.and.right.fill": "bell", "folder.fill": "folder",
        "folder.fill.badge.plus": "files", "bubble.left.and.bubble.right.fill": "message", "message.fill": "message", "list.bullet": "activity",
        "photo.fill.on.rectangle.fill": "photo", "photo.on.rectangle": "photo", "speaker.wave.2.fill": "audio", "video.fill": "camera",
        "play.fill": "play", "pause.fill": "pause", "forward.fill": "next", "music.note": "media", "gearshape.fill": "general", "info": "about",
        "mic.fill": "mic", "hand.point.up.left.fill": "cursor", "dot.radiowaves.forward": "air", "play.rectangle.on.rectangle.fill": "present",
        "lock.fill": "lock", "lock.open.fill": "lock", "moon.zzz.fill": "sleep", "moon.fill": "dnd", "clock.arrow.circlepath": "history",
        "hand.draw.fill": "flick", "puzzlepiece.extension.fill": "plugins", "airplayvideo": "airplay", "signature": "refresh", "square.stack.3d.up.fill": "shortcuts", "phone.fill": "call", "iphone": "phone", "iphone.gen2": "phone", "ipad": "phone", "desktopcomputer": "display", "laptopcomputer": "display",
        "server.rack": "display", "appletv": "remote", "checkmark.shield": "shield", "info.circle": "about", "dot.radiowaves.left.and.right": "bluetooth", "wifi": "link", "qrcode.viewfinder": "qr",
    ]
}

// A card's title row: the feature's icon, a title and an optional line under it.
struct CardHeader: View {
    let symbol: String
    let color: Color
    let title: String
    var detail: String? = nil
    var body: some View {
        HStack(spacing: 12) {
            FeatureIcon(symbol: symbol, color: color, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                if let d = detail { Text(d).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 0)
        }
    }
}

// A page: its cards on the dark background, a large title, one column (Home: `wide`, its cards side by side).
struct PageScroll<Content: View>: View {
    let title: String
    var wide = false
    @ViewBuilder var content: () -> Content
    var body: some View {
        GeometryReader { g in
            ScrollView {
                GlassGroup {
                    VStack(spacing: 16) {
                        content()
                    }.pageWidth(wide ? 1100 : 820).rise()
                }
            }
            .environment(\.pageWide, wide && g.size.width >= twoColumnsAt && !Orientation.upright)
            .environment(\.pageSingle, g.size.width < oneColumnBelow || Orientation.upright)
        }
        .background(Backdrop())
        .navigationTitle(title)
    }
}

// Something that needs a computer connected: says so in place of the page's controls.
struct NeedsComputer: View {
    @EnvironmentObject var core: Core
    var what: String
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "bolt.horizontal.circle").font(.title2).foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(core.state == "connecting" ? tr("Connecting…") : tr("Not connected")).font(.headline)
                Text(tr("Connect to a computer to use {what}.", ["what": what])).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
        }
        .glassCard()
    }
}

func osSymbol(_ os: String) -> String {
    switch os {
    case "mac": return "laptopcomputer"
    case "linux": return "server.rack"
    default: return "desktopcomputer"
    }
}

struct ToggleRow: View {
    var symbol: String? = nil // its icon, in `color`
    var color: Color = TDColor.accent
    let title: String
    var detail: String? = nil
    @Binding var on: Bool
    var body: some View {
        Toggle(isOn: $on) {
            HStack(spacing: 14) {
                if let s = symbol { FeatureIcon(symbol: s, color: color, size: 34) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                    if let d = detail { Text(d).font(.caption).foregroundStyle(.secondary) }
                }
            }
        }
    }
}

// A feature's picture, the computers' own (shared/ui/feature-art.js): one still of it, for a dark and a light page (Assets, Art).
struct ArtPicture: View {
    let scene: String
    var height: CGFloat = 170
    var body: some View {
        Image("art-" + scene).resizable().scaledToFit().frame(height: height).frame(maxWidth: .infinity).accessibilityHidden(true)
    }
}

// How something works, a numbered line each.
struct StepRow: View {
    let n: Int
    let text: String
    var body: some View {
        HStack(spacing: 14) {
            Text("\(n)").font(.footnote.weight(.bold)).foregroundStyle(TDColor.accent)
                .frame(width: 30, height: 30).background(TDColor.accent.opacity(0.16), in: Circle())
            Text(text).font(.subheadline)
            Spacer(minLength: 0)
        }
    }
}

// Something to do, as a card of its own: its icon, what it is, a line about it, and a sign at the end.
struct ActionCard: View {
    let symbol: String
    let color: Color
    let title: String
    var detail: String = ""
    var sign = "chevron.right"
    var tall = false // two side by side: the name under the icon, where it has the card's whole width
    var body: some View {
        Group {
            if tall {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        FeatureIcon(symbol: symbol, color: color, size: 44)
                        Spacer(minLength: 8)
                        mark
                    }
                    Text(title).font(.headline).lineLimit(1).minimumScaleFactor(0.75).foregroundStyle(TDColor.text)
                }
            } else { row }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard()
        .contentShape(Rectangle())
    }

    private var mark: some View {
        Image(systemName: sign).font(.system(size: 15, weight: .semibold)).foregroundStyle(.secondary)
    }

    private var row: some View {
        HStack(spacing: 14) {
            FeatureIcon(symbol: symbol, color: color, size: 44)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.headline).lineLimit(title.contains(" ") ? nil : 1).minimumScaleFactor(0.75).foregroundStyle(TDColor.text).multilineTextAlignment(.leading)
                if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading) }
            }
            Spacer(minLength: 8)
            mark
        }
    }
}

// The connected computer or phone, drawn, with something on its screen while it's connected.
struct DevicePicture: View {
    let phone: Bool
    let up: Bool
    let width: CGFloat
    var body: some View {
        let h = phone ? width * 1.72 : width * 0.65
        let r = min(width, h) * 0.18
        RoundedRectangle(cornerRadius: r, style: .continuous)
            .fill(up ? AnyShapeStyle(LinearGradient(colors: [Color(red: 0.23, green: 0.31, blue: 0.56), Color(red: 0.56, green: 0.37, blue: 0.69), Color(red: 0.85, green: 0.54, blue: 0.53)],
                                                    startPoint: .topLeading, endPoint: .bottomTrailing)) : AnyShapeStyle(Color(uiColor: .tertiarySystemFill)))
            .frame(width: width, height: h)
            .overlay(RoundedRectangle(cornerRadius: r, style: .continuous).strokeBorder(.black.opacity(0.8), lineWidth: max(2, min(width, h) * 0.05)))
            .accessibilityHidden(true)
    }
}

// Is the page wide enough for two columns (PageScroll measures it)?
private struct PageWideKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    var pageWide: Bool {
        get { self[PageWideKey.self] }
        set { self[PageWideKey.self] = newValue }
    }
}

// The window upright, or a narrow page: Home's cards are whole unless made half there.
private struct PageSingleKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    var pageSingle: Bool {
        get { self[PageSingleKey.self] }
        set { self[PageSingleKey.self] = newValue }
    }
}

// Home's cards stand side by side when the page is this wide and the window sideways. Every other page is one column.
let twoColumnsAt: CGFloat = 900
let oneColumnBelow: CGFloat = 560

// A page's two groups of cards, one under the other.
struct Columns<Left: View, Right: View>: View {
    @ViewBuilder var left: () -> Left
    @ViewBuilder var right: () -> Right

    var body: some View { VStack(spacing: 16) { left(); right() } }
}

extension View {
    // A page's content: centred, one column no wider than reads well (Home: 1100 pt, a 13-inch iPad
    // in landscape), with the gutters a wide screen wants.
    func pageWidth(_ most: CGFloat = 820) -> some View { modifier(PageWidth(most: most)) }

    // The pointer's lift on iPad (a trackpad or mouse); nothing elsewhere.
    func hoverLift() -> some View { self.hoverEffect(.lift) }
}

private struct PageWidth: ViewModifier {
    let most: CGFloat
    @Environment(\.horizontalSizeClass) private var width
    func body(content: Content) -> some View {
        content
            .frame(maxWidth: most)
            .padding(.horizontal, width == .regular ? 28 : 16)
            .padding(.top, width == .regular ? 8 : 0)
            .padding(.bottom, 30)
            .frame(maxWidth: .infinity)
    }
}
