// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The feature pages: Receive screen (and its full-screen viewer), Share screen, Remote (and its
// full-screen pad), Notifications, Audio, Media, AirPlay & SMB, Shortcuts, About.
import SwiftUI
import Photos
import AVKit
import UIKit

// ---- Receive screen ----

struct ReceiveScreenView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        PageScroll(title: tr("Receive screen")) {
            if !core.connected { NeedsComputer(what: tr("its screen")) }
            Columns {
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "display", color: Page.receive.color, title: tr("{name}’s screen", ["name": core.host?.name ?? tr("The computer")]),
                               detail: statusLine)
                    Button { ui.cover = .viewer } label: { Label(tr("Show It Here"), systemImage: "play.rectangle.fill").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                    Text(tr("Mirror shows the computer’s screen. Extend uses this {device} as a second display, sized to fit. Switch modes from the bar at the top (tap the handle).", ["device": Device.word]))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()

                // The same setting as Share screen › Resolution on the computer (pair.sync "res"): either side changes both.
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "aspectratio.fill", color: TDColor.accent, title: tr("Resolution"))
                    Picker(tr("Resolution"), selection: Binding<Int>(get: { _ = core.tick; return Int(core.sync.value("res")) ?? 1080 },
                                                                       set: { core.sync.setValue("res", $0 as Any) })) {
                        Text("720p").tag(720)
                        Text("1080p").tag(1080)
                        Text("1440p").tag(1440)
                        Text("4K").tag(2160)
                        Text(tr("Full")).tag(0)
                    }
                    .pickerStyle(.segmented)
                    Text(tr("The same as Share screen › Resolution on {name}", ["name": core.host?.name ?? tr("the computer")]))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()

                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "hand.tap.fill", color: .orange, title: tr("Touch"))
                    Picker(tr("Touch"), selection: Binding(get: { core.screen.touchpad }, set: { core.screen.setOpt("screen.touchpad", $0) })) {
                        Text(tr("Touch screen")).tag(false)
                        Text(tr("Touchpad")).tag(true)
                    }
                    .pickerStyle(.segmented)
                    Text(core.screen.touchpad
                         ? tr("Slide to move the pointer, tap to click, touch and hold to right-click, and scroll with two fingers.")
                         : tr("The pointer follows your finger: tap to click, drag to drag, touch and hold to right-click, and scroll with two fingers."))
                        .font(.caption).foregroundStyle(.secondary)
                    Divider()
                    ToggleRow(symbol: "pencil.tip", color: Color(red: 0.37, green: 0.36, blue: 0.9), title: tr("Apple Pencil as a pen"), detail: tr("Pressure, tilt and eraser, as a drawing tablet on the computer. When off, Apple Pencil acts as a mouse"), on: opt("screen.pen", true))
                    Divider()
                    ToggleRow(symbol: "scribble.variable", color: Color(red: 0.19, green: 0.69, blue: 0.78), title: tr("Fast writing"), detail: tr("Lines reach the computer a little sooner but can lose points along the way. Leave off for smooth drawing and handwriting"), on: opt("screen.penFast", false))
                    Divider()
                    ToggleRow(symbol: "speaker.wave.2.fill", color: Page.audio.color, title: tr("Play the computer’s sound"), detail: tr("Along with the screen"), on: opt("screen.sound", false))
                    Divider()
                    ToggleRow(symbol: "film.fill", color: Color(red: 0.69, green: 0.32, blue: 0.87), title: tr("Smooth"), detail: tr("Smoother playback with about one frame of added delay"), on: opt("screen.smooth", false))
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "gamecontroller.fill", color: Page.remote.color, title: tr("Gamepad"))
                    ToggleRow(title: tr("On-screen gamepad"), detail: tr("Your Remote gamepad, with its layout and keys, over the computer’s screen"),
                              on: Binding(get: { _ = core.tick; return core.remote.overScreen }, set: { core.remote.setOverScreen($0) }))
                    if core.remote.overScreen {
                        Divider()
                        HStack {
                            Text(tr("Opacity"))
                            Slider(value: Binding<Double>(get: { _ = core.tick; return Double(core.remote.overOpacity) }, set: { core.remote.setOverOpacity(Int($0)) }), in: 10...100, step: 5)
                                .accessibilityLabel(tr("Opacity"))
                            Text(verbatim: "\(core.remote.overOpacity)%").font(.caption).foregroundStyle(.secondary).monospacedDigit()
                        }
                    }
                }
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 10) {
                    CardHeader(symbol: "keyboard", color: Color(white: 0.45), title: tr("Keyboard and mouse"))
                    Text(tr("A keyboard, mouse or trackpad connected to this {device} controls the computer while its screen is shown. The Keyboard button in the bar opens the on-screen keyboard.", ["device": Device.word]))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
                VStack(alignment: .leading, spacing: 10) {
                    CardHeader(symbol: "cable.connector", color: TDColor.good, title: tr("Best over USB"))
                    Text(tr("When connected by USB, the screen is sent over the cable instead of Wi-Fi."))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }

    private var statusLine: String {
        guard core.connected else { return tr("Not connected") }
        if core.screen.viewing { return tr("Showing on this {device}", ["device": Device.word]) }
        if core.screen.sharing { return core.screen.mode == "extend" ? tr("Sharing (Extend)") : tr("Sharing (Mirror)") }
        return core.screen.remote ? tr("Starts when opened") : tr("Start sharing on the computer")
    }

    private func opt(_ k: String, _ def: Bool) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.store.flag(k, def) }, set: { core.screen.setOpt(k, $0) })
    }
}

// The computer's screen, full screen, with a small bar (tap the handle at the top).
struct ViewerScreen: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @State private var host: WebHost?
    @State private var bar = true
    @State private var keyboard = false
    @State private var seenOn = false
    @State private var hide: DispatchWorkItem?
    // As the computers' phone windows and Android's side rail: Auto-rotate (off: held the way it is
    // now) and Screenshot (the picture, into Photos).
    @AppStorage("viewer.autoRotate") private var autoRotate = true
    @State private var note: String?
    // The On-screen gamepad (Receive screen's switch): the Remote's page over the picture, made only while it shows.
    @State private var pad: WebHost?

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            if let h = host { WebPageView(host: h).ignoresSafeArea() }
            if let p = pad { WebPageView(host: p).ignoresSafeArea() }
            if let n = note {
                Text(n).font(.subheadline).foregroundStyle(.white).padding(.horizontal, 14).padding(.vertical, 8)
                    .background(.black.opacity(0.7), in: Capsule()).padding(.top, 80).transition(.opacity)
            }
            KeyProxyView(on: $keyboard, screen: core.screen).frame(width: 1, height: 1).opacity(0.01)
            Capsule().fill(Color.white.opacity(0.35)).frame(width: 72, height: 6).padding(.top, 6)
                .padding(.horizontal, 30).padding(.bottom, 14).contentShape(Rectangle())
                .onTapGesture { bar.toggle(); autoHide() }
            if bar { barView.padding(.top, 26).transition(.opacity) }
        }
        .statusBarHidden(true)
        .persistentSystemOverlays(.hidden)
        .animation(.easeInOut(duration: 0.2), value: bar)
        .onAppear {
            let h = host ?? WebHost("viewer.html", core: core, picture: TdPicture.there ? TdPicture() : nil)
            host = h
            core.screen.attach(h)
            if !autoRotate { Orientation.lockAsNow() }
            if core.remote.overScreen { showPad(true) }
            autoHide()
        }
        .onDisappear {
            let turned = pad != nil
            if let p = pad { core.remote.detach(p); p.destroy() }
            pad = nil
            if let h = host { core.screen.detach(h); h.destroy() }
            host = nil
            if turned || !autoRotate { Orientation.free() }
        }
        .onChange(of: core.tick) { _ in
            if core.screen.sharing { seenOn = true }
            else if seenOn && core.screen.autoOpened && core.screen.state != nil { close() }
            if !core.connected { close() }
        }
    }

    // The gamepad is held sideways; without it the screen turns as Auto-rotate says.
    private func showPad(_ on: Bool) {
        if on {
            guard pad == nil else { return }
            let p = WebHost("remote.html", core: core, over: true)
            p.onEvent = { ev, _ in
                switch ev {
                case "close": showPad(false)
                case "padReset": core.remote.resetPad()
                default: break
                }
            }
            pad = p
            core.remote.attach(p, mode: "gamepad")
            Orientation.landscape()
        } else if let p = pad {
            core.remote.detach(p)
            p.destroy()
            pad = nil
            if autoRotate { Orientation.free() } else { Orientation.lockAsNow() }
        }
    }

    private var barView: some View {
        let s = core.screen
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Text(core.host?.name ?? tr("Computer")).font(.subheadline.weight(.semibold)).padding(.leading, 6)
                Text(core.link.wired ? "USB" : core.link.viaBle ? tr("Bluetooth") : "Wi-Fi").font(.caption2.weight(.semibold))
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background((core.link.wired ? TDColor.good.opacity(0.35) : Color.white.opacity(0.18)), in: RoundedRectangle(cornerRadius: 6))
                if core.unlock.canUnlockHost {
                    barButton(tr("Unlock"), icon: "lock.open", selected: true) { core.unlock.want() }
                }
                if s.remote {
                    ForEach(["mirror", "extend"].filter { s.modes.contains($0) }, id: \.self) { m in
                        barButton(m == "mirror" ? tr("Mirror") : tr("Extend"), selected: s.sharing && s.mode == m) { s.pick(m) }
                    }
                    if s.sharing { barButton(tr("Stop")) { s.control(share: false) } }
                }
                barButton(s.touchpad ? tr("Touchpad") : tr("Touch"), icon: s.touchpad ? "rectangle.and.hand.point.up.left" : "hand.point.up") {
                    s.setOpt("screen.touchpad", !s.touchpad)
                }
                barButton(tr("Keyboard"), icon: "keyboard", selected: keyboard) { keyboard.toggle() }
                if core.remote.overScreen {
                    barButton(tr("Gamepad"), icon: "gamecontroller", selected: pad != nil) { showPad(pad == nil) }
                }
                barButton(tr("Auto-rotate"), icon: autoRotate ? "arrow.triangle.2.circlepath" : "lock.rotation", selected: autoRotate) {
                    autoRotate.toggle()
                    if pad != nil { Orientation.landscape() } else if autoRotate { Orientation.free() } else { Orientation.lockAsNow() }
                }
                barButton(tr("Screenshot"), icon: "camera.viewfinder") { shot() }
                barButton(tr("Close"), icon: "xmark") { s.end(); close() }
            }
            .padding(.horizontal, 6).padding(.vertical, 5)
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(.ultraThinMaterial, in: Capsule())
        .environment(\.colorScheme, .dark)
        .padding(.horizontal, 12)
        .frame(maxWidth: 720)
    }

    private func barButton(_ title: String, icon: String? = nil, selected: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button { run(); autoHide() } label: {
            Group {
                if let i = icon { Label(title, systemImage: i) } else { Text(title) }
            }
            .font(.subheadline)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(selected ? TDColor.accent.opacity(0.6) : Color.clear, in: Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.white)
    }

    private func autoHide() {
        hide?.cancel()
        let w = DispatchWorkItem { bar = false }
        hide = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: w)
    }

    private func close() { if ui.cover == .viewer { ui.cover = nil } }

    // The picture as the page shows it: the video drawn into a canvas there (a snapshot of the web
    // view leaves a video black), into Photos.
    private func shot() {
        guard let h = host else { return }
        if let p = h.picture, p.showing { // the page has none then
            guard let img = p.shot() else { return show(tr("Couldn’t take the screenshot")) }
            return save(img)
        }
        let js = """
        const v = document.getElementById('video');
        if (!v || !v.videoWidth) return '';
        const c = document.createElement('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0);
        return c.toDataURL('image/png');
        """
        h.view.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
            guard case .success(let any) = r, let url = any as? String, let comma = url.firstIndex(of: ","),
                  let data = Data(base64Encoded: String(url[url.index(after: comma)...])), let img = UIImage(data: data) else {
                return show(tr("Couldn’t take the screenshot"))
            }
            save(img)
        }
    }

    private func save(_ img: UIImage) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { st in
            guard st == .authorized || st == .limited else { return DispatchQueue.main.async { show(tr("Allow TwinDesk to add photos in Settings")) } }
            PHPhotoLibrary.shared().performChanges({ PHAssetChangeRequest.creationRequestForAsset(from: img) }) { ok, _ in
                DispatchQueue.main.async { show(ok ? tr("Screenshot saved in Photos") : tr("Couldn’t take the screenshot")) }
            }
        }
    }

    private func show(_ text: String) {
        withAnimation { note = text }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { withAnimation { if note == text { note = nil } } }
    }
}

// The on-screen keyboard for the viewer (KeyProxy takes what's typed).
struct KeyProxyView: UIViewRepresentable {
    @Binding var on: Bool
    let screen: Screen

    func makeUIView(context: Context) -> KeyProxy {
        let v = KeyProxy()
        let s = screen
        v.onText = { [weak s] t in s?.typeText(t) }
        v.onKey = { [weak s] c, down, mods in s?.key(c, down, mods: mods) }
        return v
    }

    func updateUIView(_ v: KeyProxy, context: Context) {
        DispatchQueue.main.async {
            if on && !v.isFirstResponder { v.becomeFirstResponder() }
            else if !on && v.isFirstResponder { v.resignFirstResponder() }
        }
    }
}

// ---- Share screen ----

struct ShareScreenView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Share screen")) {
            if !core.connected { NeedsComputer(what: tr("Share Screen")) }
            Columns {
                ShareScreenCard()
                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("How it works")).font(.headline)
                    Text(tr("Like presenting in a video call: this {device}’s entire screen appears in a window on {name} until you stop sharing (the red indicator at the top, or Control Center).", ["device": Device.word, "name": core.host?.name ?? tr("the computer")]))
                        .font(.subheadline).foregroundStyle(.secondary)
                    Text(tr("iOS asks each time. Select TwinDesk, then tap Start Broadcast.")).font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "airplayvideo", color: Page.airplay.color, title: tr("Or Screen Mirroring"), detail: tr("Using AirPlay from Control Center"))
                    Text(tr("If Share Screen doesn’t start, use AirPlay instead. Show screen on {name} turns on its AirPlay receiver. Then:", ["name": core.host?.name ?? tr("the computer")]))
                        .font(.caption).foregroundStyle(.secondary)
                    MirrorGuide(target: core.mirror.airplayName)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
                if core.connected && core.host?.os == "mac" { // only a Mac takes the screen over the cable
                    VStack(alignment: .leading, spacing: 10) {
                        CardHeader(symbol: "cable.connector", color: TDColor.good, title: tr("Over USB with a Mac"), detail: tr("Starts automatically"))
                        Text(tr("When connected to a Mac by USB, the {device} window on the Mac shows this screen at 60 frames per second without Share Screen. Tap Trust when this {device} asks.", ["device": Device.word]))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .glassCard()
                }
            }
        }
    }
}

// ---- Remote ----

struct RemoteView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @State private var settings = false // the gear: the touchpad's and the controller's, with Back (as Clipboard's)

    var body: some View {
        PageScroll(title: settings ? tr("{page} settings", ["page": tr("Remote")]) : tr("Remote")) {
            if settings {
                HStack {
                    Button { withAnimation(.easeInOut(duration: 0.2)) { settings = false } } label: { Label(tr("Back"), systemImage: "chevron.left") }
                        .buttonStyle(.borderless)
                    Spacer()
                }
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "hand.point.up.left.fill", color: Page.remote.color, title: tr("Touchpad"))
                    HStack {
                        Text(tr("Speed"))
                        Slider(value: Binding(get: { core.remote.speed }, set: { core.remote.setSpeed($0) }), in: 0.3...3)
                    }
                    Divider()
                    ToggleRow(symbol: "hand.tap.fill", color: .orange, title: tr("Tap to click"), detail: tr("A quick tap performs a left click"), on: Binding(get: { _ = core.tick; return core.remote.tapClick }, set: { core.remote.setTapClick($0) }))
                    Divider()
                    ToggleRow(symbol: "arrow.up.arrow.down", color: Color(red: 0.19, green: 0.69, blue: 0.78), title: tr("Reverse touchpad scrolling"), detail: tr("Scroll the other way: fingers down scroll down, as a mouse wheel"), on: Binding(get: { _ = core.tick; return core.remote.flipScroll }, set: { core.remote.setFlipScroll($0) }))
                    Divider()
                    ToggleRow(symbol: "cursorarrow.motionlines", color: Color(red: 0.37, green: 0.36, blue: 0.9), title: tr("Smooth pointer"), detail: tr("Smoother pointer movement with about one frame of added delay"), on: Binding(get: { _ = core.tick; return core.remote.smooth }, set: { core.remote.setSmooth($0) }))
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "gamecontroller", color: Color(red: 0.2, green: 0.7, blue: 0.4), title: tr("Game controller"),
                               detail: core.remote.controllerName.map { tr("{name} connected", ["name": $0]) } ?? tr("Pair a controller in Settings › Bluetooth"))
                    ToggleRow(title: tr("Use on the computer"), detail: tr("An Xbox, PlayStation or MFi controller connected to this {device} works on the computer, as a controller when Real gamepad is on there, otherwise as the gamepad’s keys", ["device": Device.word]),
                              on: Binding(get: { _ = core.tick; return core.remote.controllerOn }, set: { core.remote.setControllerOn($0) }))
                }
                .glassCard()
            } else {
                if !core.connected { NeedsComputer(what: tr("the Remote")) }
                way("hand.point.up.left.fill", Page.remote.color, tr("Touchpad and keyboard"), tr("Control the pointer, click, scroll and type on {name}", ["name": core.host?.name ?? tr("the computer")]), "pad", tr("Open Touchpad"))
                way("gamecontroller.fill", Page.remote.color, tr("Gamepad"), tr("Sticks and buttons mapped to the computer’s keys, or a virtual controller on Windows and Linux (Remote › Real gamepad)"), "gamepad", tr("Open Gamepad"))
                way("mic.fill", Color(red: 1, green: 0.27, blue: 0.4), tr("Voice typing"), tr("Speak with Dictation (the keyboard’s microphone): each word is typed on {name} as it appears, and fixes are typed there too", ["name": core.host?.name ?? tr("the computer")]), "voice", tr("Open Voice typing"))
                way("dot.radiowaves.forward", Color(red: 0.19, green: 0.69, blue: 0.78), tr("Air mouse"), tr("Hold the screen and point the {device}: the pointer follows as you turn it. Tap to click, hold Left click to drag, and slide the strip to scroll.", ["device": Device.word]), "air", tr("Open Air mouse"))
                way("play.rectangle.on.rectangle.fill", .orange, tr("Presentation"), tr("A slide clicker for PowerPoint, Keynote, Google Slides and PDFs: Next and Previous, Start, Black screen, and Hold to point, which moves the pointer as you turn the {device}.", ["device": Device.word]), "present", tr("Open Presentation"))
                Text(tr("To customize the layout, use Edit in the gamepad to move, resize, hide or add controls, and Keys to assign what each one presses."))
                    .font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6)
                if let a = core.remote.allowed, !a, !core.remote.why.isEmpty {
                    Label(core.remote.why, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(TDColor.warn).glassCard()
                }
            }
        }
        .toolbar {
            if !settings {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { withAnimation(.easeInOut(duration: 0.2)) { settings = true } } label: { Image(systemName: "gearshape") }.accessibilityLabel(tr("Settings"))
                }
            }
        }
    }

    // One way to control the computer: the whole card opens it.
    private func way(_ symbol: String, _ color: Color, _ title: String, _ detail: String, _ mode: String, _ label: String) -> some View {
        Button { ui.cover = .remote(mode) } label: { ActionCard(symbol: symbol, color: color, title: title, detail: detail) }
            .buttonStyle(PressScale()).hoverLift()
            .disabled(!core.connected).opacity(core.connected ? 1 : 0.55)
            .accessibilityLabel(label)
    }
}

// The Remote page itself, full screen.
struct RemoteScreen: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    let mode: String
    @State private var host: WebHost?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            // Voice typing keeps inside the safe area and above the keyboard (its box and keys in
            // sight while Dictation listens); the touchpad and gamepad take the whole screen.
            if let h = host {
                if mode == "voice" { WebPageView(host: h) } else { WebPageView(host: h).ignoresSafeArea() }
            }
        }
        .statusBarHidden(mode != "voice")
        .persistentSystemOverlays(mode == "voice" ? .automatic : .hidden)
        .onAppear {
            let h = host ?? WebHost("remote.html", core: core)
            host = h
            h.onEvent = { ev, _ in
                switch ev {
                case "close": ui.cover = nil
                case "rotate": Orientation.toggle()
                case "unlock": core.unlock.want()
                case "padReset": core.remote.resetPad()
                default: break
                }
            }
            core.remote.attach(h, mode: mode)
            if mode == "gamepad" { Orientation.landscape() }
            Awake.hold("remote", true)
        }
        .onDisappear {
            if let h = host { core.remote.detach(h); h.destroy() }
            host = nil
            Orientation.free()
            Awake.hold("remote", false)
        }
    }
}

// The screen kept on while any of these asks for it (the viewer, the camera, the Remote, the Deck
// and its page): one closing no longer lets the phone sleep under another still open.
enum Awake {
    private static var by = Set<String>()
    static func hold(_ who: String, _ on: Bool) {
        if on { by.insert(who) } else { by.remove(who) }
        UIApplication.shared.isIdleTimerDisabled = !by.isEmpty
    }
}

// The window held sideways (the gamepad, the touchpad's Rotate) and back.
enum Orientation {
    private static var scene: UIWindowScene? { UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first }

    static func landscape() { request(.landscape) }
    static func portrait() { request(.portrait) }
    static func free() { request(Device.isPad ? .all : .allButUpsideDown) }
    // Held the way it is now (the viewer's Auto-rotate off).
    static func lockAsNow() { request(scene?.interfaceOrientation.isLandscape == true ? .landscape : .portrait) }
    // The window's size as it is now: the full Deck waits on it to turn before drawing its tiles.
    static var size: CGSize { scene?.keyWindow?.bounds.size ?? scene?.coordinateSpace.bounds.size ?? .zero }
    // Taller than wide: the window's own shape (Split View, Stage Manager), which the keyboard doesn't change.
    static var upright: Bool { let s = size; return s.height > s.width }
    // The app's allowed orientations (AppDelegate): what was last asked for.
    static private(set) var mask: UIInterfaceOrientationMask = Device.isPad ? .all : .allButUpsideDown
    static func toggle() {
        let land = scene?.interfaceOrientation.isLandscape == true
        request(land ? .portrait : .landscape)
    }

    // The allowed orientations change first (AppDelegate reads `mask`, every controller up the
    // chain, the full-screen Deck's included, is told), then the window turns and is laid out again
    // at its new size: with Portrait Orientation Lock on, a turn alone left the page drawn at the old
    // size, scaled, or cut in half.
    private static func request(_ want: UIInterfaceOrientationMask) {
        mask = want
        guard let s = scene else { return }
        if #available(iOS 16.0, *) {
            for w in s.windows { controllers(w).forEach { $0.setNeedsUpdateOfSupportedInterfaceOrientations() } }
            s.requestGeometryUpdate(.iOS(interfaceOrientations: want)) { _ in }
        }
        relayout()
    }

    // Back in the app (Portrait Orientation Lock may have turned it upright meanwhile): as asked again.
    static func reapply() {
        if mask != (Device.isPad ? .all : .allButUpsideDown) { request(mask) } else { relayout() }
    }

    private static func controllers(_ w: UIWindow) -> [UIViewController] {
        var out: [UIViewController] = [], vc = w.rootViewController
        while let v = vc { out.append(v); out.append(contentsOf: v.children); vc = v.presentedViewController }
        return out
    }

    // The window and each page on it sized to the scene as it is now, during and after the turn.
    private static func relayout() {
        for delay in [0.05, 0.35, 0.8] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                guard let s = scene else { return }
                let b = s.coordinateSpace.bounds
                for w in s.windows where !w.isHidden {
                    if w.frame.size != b.size { w.frame = b }
                    for vc in controllers(w) where vc.presentingViewController != nil || vc === w.rootViewController {
                        if let v = vc.view, vc.modalPresentationStyle == .fullScreen || vc.modalPresentationStyle == .overFullScreen || vc === w.rootViewController,
                           v.frame.size != w.bounds.size { v.frame = w.bounds }
                        vc.view?.setNeedsLayout()
                    }
                    w.layoutIfNeeded()
                }
            }
        }
    }
}

// ---- Notifications ----

struct NotificationsView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        let _ = core.tick
        let name = core.host?.name ?? tr("the computer")
        // As on the computers (Feed.swift): Share (iOS lets no app read others' notifications: off) and
        // Receive, the computer's notifications shown here, the gear for the rest.
        let items = core.history.notifs().sorted { $0.at > $1.at }.map { e in
            FeedItem(id: e.id, out: false, from: e.app.isEmpty ? name : e.app, title: e.title, text: e.text, at: e.at) {
                core.clip.write([e.title, e.text].filter { !$0.isEmpty }.joined(separator: "\n"))
            }
        }
        FeedPage(title: tr("Notifications"),
                 share: (tr("Share"), tr("Not available on iOS")), shareOn: .constant(false), shareEnabled: false,
                 receive: (tr("Receive"), tr("From {name}", ["name": name])),
                 receiveOn: Binding(get: { _ = core.tick; return core.sync.get("notifs", "in") }, set: { core.sync.set("notifs", "in", $0) }),
                 items: items, empty: tr("No notifications yet. Notifications from {name} show here.", ["name": name]),
                 onClear: { core.history.clear("notifs") }, onAll: { ui.history = "notifs" }) {
            EmptyView()
        } settings: {
            VStack(alignment: .leading, spacing: 12) {
                if core.connected {
                    ToggleRow(title: tr("Task alerts"), detail: tr("Alerts when tasks on {name} finish.", ["name": name]),
                              on: Binding(get: { _ = core.tick; return core.taskAlerts.enabled(core.link.host) }, set: { core.taskAlerts.setEnabled($0) }))
                }
                Button(tr("Notification Settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                    .secondaryButton()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .glassCard()
            SectionTitle(text: tr("History"))
            HistoryCard(what: "notifs")
        }
    }
}

// ---- Audio ----

struct AudioView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Audio")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "speaker.wave.2.fill", color: Page.audio.color, title: tr("The computer’s sound here"),
                               detail: core.sound.playing ? tr("Playing") : nil)
                    ToggleRow(title: tr("Play {name}’s sound on this {device}", ["name": core.host?.name ?? tr("the computer"), "device": Device.word]), detail: tr("Turns on Send this computer’s sound on the computer too"),
                              on: Binding(get: { _ = core.tick; return core.sound.on }, set: { core.sound.set($0) }))
                }
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "airplayaudio", color: Page.airplay.color, title: tr("This {device}’s sound on the computer", ["device": Device.word]),
                               detail: tr("Via AirPlay: TwinDesk on the computer acts as an AirPlay receiver"))
                    HStack {
                        RoutePicker().frame(width: 44, height: 44)
                        Text(tr("Select {name} here, in Control Center or from any app’s AirPlay button.", ["name": core.host?.name ?? tr("the computer")])).font(.caption).foregroundStyle(.secondary)
                    }
                    Text(tr("While Share Screen is on, app audio is included with the screen.")).font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "mic.fill", color: Page.audio.color, title: tr("Microphone"),
                               detail: core.mic.running ? tr("Live on {name}", ["name": core.host?.name ?? tr("the computer")]) : nil)
                    ToggleRow(title: tr("Use this {device}’s microphone on {name}", ["device": Device.word, "name": core.host?.name ?? tr("the computer")]),
                              detail: micDetail,
                              on: Binding(get: { _ = core.tick; return core.sync.get("mic", "out") }, set: { core.sync.set("mic", "out", $0) }))
                        .disabled(!core.connected)
                }
                .glassCard()
            }
        }
    }
}

extension AudioView {
    private var micDetail: String {
        if core.mic.running { return tr("Calls and recordings on {name} hear this {device}. TwinDesk keeps it on in the background (the orange dot)", ["name": core.host?.name ?? tr("the computer"), "device": Device.word]) }
        switch core.host?.os {
        case "linux": return tr("Apps there pick “TwinDesk Microphone”")
        default: return tr("Apps there pick it through a virtual audio cable (BlackHole on a Mac, VB-CABLE on Windows)")
        }
    }
}

// iOS's AirPlay button.
struct RoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.tintColor = .white
        v.activeTintColor = UIColor(TDColor.accent)
        v.prioritizesVideoDevices = false
        return v
    }
    func updateUIView(_ v: AVRoutePickerView, context: Context) {}
}

// ---- Media ----

struct MediaView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Media")) {
            if !core.connected { NeedsComputer(what: tr("its media")) }
            Columns {
                VStack(spacing: 16) {
                    Artwork(image: core.media.art, size: core.media.art == nil ? 96 : 180)
                    VStack(spacing: 4) {
                        Text(core.media.now?.title ?? tr("Nothing playing")).font(.title3.bold()).multilineTextAlignment(.center)
                        Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    HStack(spacing: 44) {
                        Button { core.media.ctl("prev") } label: { Image(systemName: "backward.fill").font(.title) }
                        Button { core.media.ctl("toggle") } label: { Image(systemName: core.media.now?.playing == true ? "pause.fill" : "play.fill").font(.system(size: 44)) }
                        Button { core.media.ctl("next") } label: { Image(systemName: "forward.fill").font(.title) }
                    }
                    .buttonStyle(.plain)
                    .disabled(!core.connected)
                    if core.dev.can.contains(.volume) {
                        HStack(spacing: 10) {
                            Image(systemName: "speaker.fill").foregroundStyle(.secondary)
                            Slider(value: Binding(get: { core.dev.volume ?? 0.5 }, set: { core.dev.setVolume($0) }), in: 0...1)
                            Image(systemName: "speaker.wave.3.fill").foregroundStyle(.secondary)
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    ToggleRow(title: tr("On the Lock Screen"), detail: tr("Media playing on the computer, with controls in Control Center and on the Lock Screen. This {device}’s own audio pauses while it’s shown, as iOS shows one app at a time.", ["device": Device.word]),
                              on: Binding(get: { _ = core.tick; return core.media.lockScreen }, set: { core.media.setLockScreen($0) }))
                    Text(tr("On a Mac: any app in its Now Playing, YouTube in a browser too. Windows: any app in its media controls. Linux: any MPRIS player.")).font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()
            }
        }
        .onAppear { core.media.page(true) }
        .onDisappear { core.media.page(false) }
    }

    private var subtitle: String {
        guard let n = core.media.now else { return tr("On {name}", ["name": core.host?.name ?? tr("the computer")]) }
        return [n.artist, n.album, n.app].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

// ---- AirPlay & SMB ----

struct AirPlayView: View {
    @EnvironmentObject var core: Core
    @State private var copied = false

    var body: some View {
        PageScroll(title: tr("AirPlay & SMB")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "airplayvideo", color: Page.airplay.color, title: tr("AirPlay to the computer"),
                               detail: tr("TwinDesk on the computer acts as an AirPlay receiver. No extra app is required"))
                    step(1, tr("Turn on AirPlay in TwinDesk’s AirPlay & SMB page on {name}.", ["name": core.host?.name ?? tr("the computer")]))
                    step(2, tr("To mirror this screen, open Control Center, tap Screen Mirroring and select {name}.", ["name": core.host?.name ?? tr("the computer")]))
                    step(3, tr("For a video or audio only, tap AirPlay in the app (Photos, Safari, Music, YouTube) and select the computer."))
                    HStack {
                        RoutePicker().frame(width: 44, height: 44)
                        Text(tr("Audio only")).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "externaldrive.connected.to.line.below.fill", color: TDColor.accent, title: tr("The computer’s folder in Files"),
                               detail: core.smb.offer != nil ? tr("Shared over SMB") : tr("Not shared"))
                    if let o = core.smb.offer {
                        info(tr("Server"), core.smb.url?.absoluteString ?? "smb://\(o.address)/\(o.share)")
                        info(tr("Name"), o.user)
                        HStack {
                            info(tr("Password"), String(repeating: "•", count: min(12, o.password.count)))
                            Spacer()
                            Button(copied ? tr("Copied") : tr("Copy")) { core.clip.write(o.password); copied = true }.secondaryButton().controlSize(.small)
                        }
                        Button { core.smb.connectInFiles() } label: { Label(tr("Connect in Files"), systemImage: "folder.badge.plus").frame(maxWidth: .infinity) }
                            .primaryButton()
                        Text(tr("Files opens Connect to Server with the address filled in. Choose Connect, then Registered User, enter the name above and paste the password. The folder then appears under Shared in Files and in every app’s file picker."))
                            .font(.caption).foregroundStyle(.secondary)
                    } else {
                        Text(tr("Turn on Share a folder in the AirPlay & SMB page of TwinDesk on {name}. Its address, user name and password then appear here.", ["name": core.host?.name ?? tr("the computer")]))
                            .font(.caption).foregroundStyle(.secondary)
                        Text(tr("Other SMB shares can be added the same way: Files › ··· › Connect to Server.")).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .glassCard()
            }
        }
    }

    private func step(_ n: Int, _ t: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text("\(n)").font(.caption.bold()).frame(width: 22, height: 22).background(Page.airplay.color.opacity(0.3), in: Circle())
            Text(t).font(.subheadline)
        }
    }

    private func info(_ k: String, _ v: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(k).font(.caption2).foregroundStyle(.secondary)
            Text(v).font(.subheadline.monospaced()).textSelection(.enabled)
        }
    }
}

// ---- Shortcuts ----

struct ShortcutsView: View {
    var body: some View {
        PageScroll(title: tr("Shortcuts")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "square.stack.3d.up.fill", color: Page.shortcuts.color, title: tr("TwinDesk’s actions"),
                               detail: tr("In the Shortcuts app, and for Siri, Back Tap and the Action button"))
                    ForEach(Self.actions.indices, id: \.self) { i in
                        let a = Self.actions[i]
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: a.2).frame(width: 24).foregroundStyle(Page.shortcuts.color)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(a.0).font(.subheadline.weight(.semibold))
                                Text(a.1).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button(tr("Open Shortcuts")) { if let u = URL(string: "shortcuts://") { UIApplication.shared.open(u) } }.secondaryButton()
                }
                .glassCard()
            } right: {
                if !Device.isPad { BackTapCard() } // iPads have no Back Tap
                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("Share sheet")).font(.headline)
                    Text(tr("Send to Computer is available in the Share sheet of every app, for photos, files, links and text."))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }

    static let actions: [(String, String, String)] = [
        (tr("Send Clipboard to Computer"), tr("Copies this device’s clipboard to the computer"), "doc.on.clipboard"),
        (tr("Send Clipboard in Background"), tr("The same without opening TwinDesk, after Get Clipboard in a shortcut"), "doc.on.clipboard.fill"),
        (tr("Send Files to Computer"), tr("Sends photos or files to the computer’s Downloads folder"), "square.and.arrow.up"),
        (tr("Save Files Copied on Computer"), tr("Saves files copied on the computer (⌃⌥C) to Files › TwinDesk"), "square.and.arrow.down"),
        (tr("Show Computer’s Screen"), tr("Opens the computer’s screen in full screen"), "display"),
        (tr("Play or Pause on Computer"), tr("Toggles media playback on the computer"), "playpause"),
        (tr("Lock Computer"), tr("Locks the computer’s screen"), "lock"),
        (tr("Connect to Computer"), tr("Connects to the last computer"), "link"),
    ]
}

// Double-tap the back to send what's copied. iOS lets no app turn Back Tap on or see whether it is, so this
// says where it is, then proves it: a test line to copy, and what came of the double-tap.
struct BackTapCard: View {
    @EnvironmentObject var core: Core
    @State private var testedAt: Date?

    var body: some View {
        let _ = core.tick
        let run = ClipRun.last.flatMap { r in testedAt.map { r.at >= $0 } == true ? r : nil }
        VStack(alignment: .leading, spacing: 12) {
            CardHeader(symbol: "hand.tap.fill", color: Page.shortcuts.color, title: tr("Back Tap"),
                       detail: tr("Copy, double-tap the back of the {device}, and it’s on the computer", ["device": Device.word]))
            Text(tr("Settings › Accessibility › Touch › Back Tap › Double Tap › Send Clipboard to Computer. Copy something, then double-tap the back of the {device} to send it.", ["device": Device.word]))
                .font(.caption).foregroundStyle(.secondary)
            Text(tr("To send without opening TwinDesk: in Shortcuts, make a shortcut with Get Clipboard, then Send Clipboard in Background, and choose that one under Double Tap."))
                .font(.caption).foregroundStyle(.secondary)
            if let r = run {
                Label(r.ok ? tr("Back Tap works. {result}", ["result": r.said]) : r.said, systemImage: r.ok ? "checkmark.circle.fill" : "exclamationmark.circle")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(r.ok ? Color.green : Color.orange)
            } else if testedAt != nil {
                HStack(spacing: 8) {
                    ProgressView()
                    Text(tr("Now double-tap the back, near the camera")).font(.subheadline)
                }
            }
            Button(tr("Copy a test line")) {
                UIPasteboard.general.string = tr("Sent with a double-tap from my {device}", ["device": Device.word])
                testedAt = Date()
            }
            .secondaryButton()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard()
    }
}

// ---- About ----

struct AboutView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.openURL) private var openURL
    @State private var copied = false

    private static let portfolio = URL(string: "https://inukaasith.com")!
    private static let github = URL(string: "https://github.com/InukaAsith/TwinDesk")!
    private static let releases = URL(string: "https://github.com/InukaAsith/TwinDesk/releases")!
    private static let issues = URL(string: "https://github.com/InukaAsith/TwinDesk/issues")!
    private static let licence = URL(string: "https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE")!

    private var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
    private var build: String { Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "" }

    var body: some View {
        PageScroll(title: tr("About")) {
            Columns {
                hero
                DenseCard(title: tr("This version")) {
                    DenseRow(symbol: "sparkles", title: tr("What’s new"), hint: tr("TwinDesk {version}", ["version": version]), divider: false) {
                        Button(tr("Show")) { ui.news = true }.secondaryButton()
                    }
                    DenseRow(symbol: "play.circle", title: tr("Intro")) { Button(tr("Play")) { ui.intro = true }.secondaryButton() }
                }
                DenseCard(title: tr("Made by")) {
                    DenseRow(symbol: "person.crop.circle", title: "Inuka Asith", hint: tr("Designed and built TwinDesk · inukaasith.com"), divider: false) {
                        Button(tr("Portfolio")) { openURL(Self.portfolio) }.secondaryButton()
                    }
                    DenseRow(symbol: "chevron.left.forwardslash.chevron.right", title: tr("Source code"), hint: "github.com/InukaAsith/TwinDesk") {
                        Button("GitHub") { openURL(Self.github) }.secondaryButton()
                    }
                    DenseRow(symbol: "arrow.down.circle", title: tr("All releases"), hint: tr("TwinDesk for macOS, Windows and Linux")) {
                        Button(tr("Releases")) { openURL(Self.releases) }.secondaryButton()
                    }
                    DenseRow(symbol: "ladybug", title: tr("Report a problem"), hint: tr("Issues on GitHub")) {
                        Button(tr("Report")) { openURL(Self.issues) }.secondaryButton()
                    }
                }
            } right: {
                DenseCard(title: tr("This {device}", ["device": Device.word])) {
                    fact("iphone", tr("Name"), UIDevice.current.name, first: true)
                    fact("cpu", tr("Model"), Self.model)
                    fact("gearshape", tr("System"), tr("{systemName} {systemVersion}", ["systemName": UIDevice.current.systemName, "systemVersion": UIDevice.current.systemVersion]))
                    DenseRow(symbol: "number", title: tr("TwinDesk ID"), hint: String(core.store.deviceId.prefix(16))) {
                        Button(copied ? tr("Copied") : tr("Copy")) { core.clip.write(core.store.deviceId); copied = true }.secondaryButton()
                    }
                }
                DenseCard(title: tr("Updates")) {
                    let u = core.updates
                    DenseRow(symbol: "arrow.triangle.2.circlepath", title: "TwinDesk", hint: updateHint, divider: false,
                             stacked: u.available || (core.signer.mine && !core.signer.newer.isEmpty)) {
                        ButtonRow(spacing: 8) {
                            // Installed by a computer's TwinDesk: it installs the new version over this one.
                            let s = core.signer
                            if s.mine && !s.newer.isEmpty {
                                if s.running { ProgressView() }
                                else { Button(tr("Install now")) { s.update() }.primaryButton().disabled(!s.canUpdate) }
                            }
                            if u.available { Button(tr("Download")) { u.open() }.secondaryButton() }
                            if u.checking { ProgressView() } else { Button(tr("Check now")) { u.checkNow() }.secondaryButton() }
                        }
                    }
                    if core.signer.mine && !core.signer.newer.isEmpty {
                        Text(core.signer.canUpdate ? tr("Install now: {computer} signs TwinDesk {version} and installs it over this one. The app closes for a moment; your data stays.", ["computer": core.host?.name ?? tr("the computer"), "version": core.signer.newer])
                             : tr("Install now needs App refresh on and this {device} connected to the computer that installed TwinDesk.", ["device": Device.word]))
                            .font(.footnote).foregroundStyle(.secondary).padding(.vertical, 6)
                    }
                    Divider().overlay(TDColor.line)
                    ToggleRow(title: tr("Check automatically"), detail: tr("Looks for new releases on GitHub every few hours"),
                              on: Binding(get: { _ = core.tick; return core.updates.auto }, set: { core.updates.auto = $0 }))
                        .font(.subheadline).padding(.vertical, 9)
                }
                DenseCard(title: tr("This app")) {
                    fact("app.badge", tr("Version"), version, first: true)
                    fact("hammer", tr("Build"), build)
                    if let h = core.host, core.connected { fact(osSymbol(h.os), tr("Connected to"), "\(h.name) · \(osName(h.os))") }
                }
                DenseCard(title: tr("Licence")) {
                    DenseRow(symbol: "doc.text", title: tr("GNU General Public License v3"), hint: tr("Free and open source. Copyright © 2026 inukaasith"), divider: false) {
                        Button(tr("Read")) { openURL(Self.licence) }.secondaryButton()
                    }
                    DenseRow(symbol: "heart", title: tr("Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰")) { EmptyView() }
                }
            }
        }
    }

    private var updateHint: String {
        _ = core.tick
        let u = core.updates
        if u.checking { return tr("Checking…") }
        if !u.error.isEmpty { return tr("Couldn’t check: {error}", ["error": u.error]) }
        if u.available { return tr("{latest} is available. You have {current}. ", ["latest": u.latest, "current": u.current]) + (u.download != nil ? tr("Download {name}", ["name": u.download!.lastPathComponent]) : tr("Opens the release page")) }
        if u.noReleases { return tr("Version {current}. No releases are available yet.", ["current": u.current]) }
        if let at = u.checkedAt { return tr("Up to date · checked {time}", ["time": DateFormatter.localizedString(from: at, dateStyle: .none, timeStyle: .short)]) }
        return tr("Version {current}", ["current": u.current])
    }

    private var hero: some View {
        VStack(spacing: 10) {
            Image("Mark").resizable().frame(width: 104, height: 104).clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .shadow(color: TDColor.accent.opacity(0.35), radius: 18, y: 6)
            Text(tr("TwinDesk for iOS")).font(.largeTitle.bold()).multilineTextAlignment(.center)
            Text(tr("Version {version} ({build})", ["version": version, "build": build])).font(.subheadline).foregroundStyle(.secondary)
            Text(tr("All your computers and phones as one desk"))
                .font(.subheadline).multilineTextAlignment(.center).foregroundStyle(.secondary)
            Text(tr("by inukaasith")).font(.footnote.weight(.semibold)).foregroundStyle(TDColor.accent)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .glassCard(tint: TDColor.accent)
    }

    private func fact(_ symbol: String, _ title: String, _ value: String, first: Bool = false) -> some View {
        DenseRow(symbol: symbol, title: title, divider: !first) {
            Text(value).font(.subheadline).foregroundStyle(.secondary).lineLimit(1).textSelection(.enabled)
        }
    }

    private func osName(_ os: String) -> String { os == "mac" ? "macOS" : os == "linux" ? "Linux" : "Windows" }

    // The hardware's own name (iPad14,3), as Settings › General › About lists it.
    private static let model: String = {
        var u = utsname()
        uname(&u)
        let id = withUnsafeBytes(of: &u.machine) { raw in String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self) }
        return tr("{model} · {id}", ["model": Store.models[id] ?? UIDevice.current.model, "id": id])
    }()
}
