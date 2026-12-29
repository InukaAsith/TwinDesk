// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins: the list of the pages the computer's plugins have for this phone, and one of them full screen in a web view
// that has only its own files (Core/PluginPages.swift). Android: PluginPages.kt.
import SwiftUI
import WebKit

struct PluginsView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        let _ = core.tick
        let pages = core.pluginPages.pages
        let name = (core.connected ? core.host?.name : pages.first.map { core.pluginPages.savedFrom($0.id) }) ?? ""
        PageScroll(title: tr("Plugins")) {
            if !core.connected && pages.isEmpty { NeedsComputer(what: tr("Plugins")) }
            else {
                Text(core.connected ? tr("From the plugins on {name}. They run there.", ["name": name]) : tr("{name} isn’t connected. These open as they were, read-only.", ["name": name])).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                ForEach(pages) { p in
                    Button { ui.cover = .plugin(p.id) } label: {
                        HStack(spacing: 14) {
                            PluginIcon(page: p)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.title).font(.headline).foregroundStyle(.primary).lineLimit(1)
                                if !p.desc.isEmpty { Text(p.desc).font(.subheadline).foregroundStyle(.secondary).lineLimit(2).multilineTextAlignment(.leading) }
                            }
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }.contentShape(Rectangle())
                    }.buttonStyle(.plain).glassCard()
                }
                if core.connected && core.link.viaBle { Text(tr("They open while this phone and {name} are on Wi-Fi.", ["name": name])).font(.footnote).foregroundStyle(.secondary) }
            }
        }
    }
}

// The plugin's own drawing, on 64 × 64, in white on its colour.
struct PluginIcon: View {
    let page: PluginPages.Page
    var size: CGFloat = 44
    var body: some View {
        let sign = size * 26 / 44
        ZStack {
            RoundedRectangle(cornerRadius: size * 12 / 44, style: .continuous).fill(Color(uiColor: Accent.color(page.color)))
            if page.line.isEmpty && page.fill.isEmpty { Image(systemName: "puzzlepiece.extension.fill").foregroundColor(.white) }
            else {
                ZStack {
                    SvgShape(d: page.line).stroke(Color.white, style: StrokeStyle(lineWidth: 4.5 * sign / 64, lineCap: .round, lineJoin: .round))
                    SvgShape(d: page.fill).fill(Color.white)
                }.frame(width: sign, height: sign)
            }
        }.frame(width: size, height: size).accessibilityHidden(true)
    }
}

// An SVG path of a 64 × 64 drawing.
struct SvgShape: Shape {
    let d: String
    func path(in r: CGRect) -> Path { SvgShape.parse(d).applying(CGAffineTransform(translationX: r.minX, y: r.minY).scaledBy(x: r.width / 64, y: r.height / 64)) }

    static func parse(_ d: String) -> Path {
        var path = Path(), s = Array(d.utf8)[...]
        var at = CGPoint.zero, start = CGPoint.zero, ctl: CGPoint?, was: UInt8 = 0
        func ch(_ c: Character) -> UInt8 { c.asciiValue ?? 0 }
        func gap() { while let c = s.first, c == 32 || c == 44 || (9...13).contains(c) { s = s.dropFirst() } }
        func num() -> CGFloat? {
            gap()
            var t = "", dot = false, exp = false
            while let c = s.first {
                let digit = (48...57).contains(c)
                if digit { }
                else if (c == 43 || c == 45) && (t.isEmpty || t.hasSuffix("e")) { }
                else if c == 46 && !dot && !exp { dot = true }
                else if (c == 101 || c == 69) && !exp && !t.isEmpty { exp = true; t += "e"; s = s.dropFirst(); continue }
                else { break }
                t.unicodeScalars.append(Unicode.Scalar(c)); s = s.dropFirst()
            }
            return Double(t).flatMap { $0.isFinite ? CGFloat($0) : nil }
        }
        func flag() -> Bool? { gap(); guard let c = s.first, c == 48 || c == 49 else { return nil }; s = s.dropFirst(); return c == 49 }
        var cmd: UInt8 = 0
        while true {
            gap()
            guard let c = s.first else { break }
            let letter = (65...90).contains(c) || (97...122).contains(c)
            if letter { cmd = c; s = s.dropFirst() } else if cmd == 0 { return path }
            let rel = cmd >= 97, up = rel ? cmd - 32 : cmd
            func pt() -> CGPoint? { guard let x = num(), let y = num() else { return nil }; return rel ? CGPoint(x: at.x + x, y: at.y + y) : CGPoint(x: x, y: y) }
            let mirror = { (of: [UInt8]) -> CGPoint in if let k = ctl, of.contains(was) { return CGPoint(x: 2 * at.x - k.x, y: 2 * at.y - k.y) }; return at }
            var next: CGPoint?
            switch up {
            case ch("M"):
                guard let p = pt() else { return path }
                path.move(to: p); at = p; start = p; cmd = rel ? ch("l") : ch("L")
            case ch("L"):
                guard let p = pt() else { return path }
                path.addLine(to: p); at = p
            case ch("H"):
                guard let x = num() else { return path }
                at.x = rel ? at.x + x : x; path.addLine(to: at)
            case ch("V"):
                guard let y = num() else { return path }
                at.y = rel ? at.y + y : y; path.addLine(to: at)
            case ch("C"):
                guard let a = pt(), let b = pt(), let p = pt() else { return path }
                path.addCurve(to: p, control1: a, control2: b); next = b; at = p
            case ch("S"):
                let a = mirror([ch("C"), ch("S")])
                guard let b = pt(), let p = pt() else { return path }
                path.addCurve(to: p, control1: a, control2: b); next = b; at = p
            case ch("Q"):
                guard let a = pt(), let p = pt() else { return path }
                path.addQuadCurve(to: p, control: a); next = a; at = p
            case ch("T"):
                let a = mirror([ch("Q"), ch("T")])
                guard let p = pt() else { return path }
                path.addQuadCurve(to: p, control: a); next = a; at = p
            case ch("A"):
                guard let rx = num(), let ry = num(), let turn = num(), let large = flag(), let sweep = flag(), let p = pt() else { return path }
                arc(&path, at, p, abs(rx), abs(ry), turn * .pi / 180, large, sweep); at = p
            case ch("Z"):
                path.closeSubpath(); at = start; cmd = 0
            default: return path
            }
            ctl = next; was = up
        }
        return path
    }

    // An elliptical arc as curves (SVG 1.1, F.6).
    private static func arc(_ path: inout Path, _ a: CGPoint, _ b: CGPoint, _ rx0: CGFloat, _ ry0: CGFloat, _ phi: CGFloat, _ large: Bool, _ sweep: Bool) {
        guard a != b else { return }
        guard rx0 > 0, ry0 > 0 else { path.addLine(to: b); return }
        let c = cos(phi), s = sin(phi), dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2
        let x = c * dx + s * dy, y = -s * dx + c * dy
        let k = max(1, sqrt(x * x / (rx0 * rx0) + y * y / (ry0 * ry0))), rx = rx0 * k, ry = ry0 * k
        let den = rx * rx * y * y + ry * ry * x * x
        let f = (large == sweep ? -1 : 1) * sqrt(max(0, (rx * rx * ry * ry - den) / den))
        let cx = f * rx * y / ry, cy = -f * ry * x / rx
        let mid = CGPoint(x: c * cx - s * cy + (a.x + b.x) / 2, y: s * cx + c * cy + (a.y + b.y) / 2)
        let t0 = atan2((y - cy) / ry, (x - cx) / rx)
        var dt = atan2((-y - cy) / ry, (-x - cx) / rx) - t0
        if sweep && dt < 0 { dt += 2 * .pi } else if !sweep && dt > 0 { dt -= 2 * .pi }
        let n = max(1, Int(ceil(abs(dt) / (.pi / 2) - 0.001))), step = dt / CGFloat(n), h = 4 / 3 * tan(step / 4)
        let on = { (u: CGFloat, v: CGFloat) in CGPoint(x: mid.x + c * rx * u - s * ry * v, y: mid.y + s * rx * u + c * ry * v) }
        for i in 0..<n {
            let p = t0 + step * CGFloat(i), q = p + step
            path.addCurve(to: i == n - 1 ? b : on(cos(q), sin(q)), control1: on(cos(p) - h * sin(p), sin(p) + h * cos(p)), control2: on(cos(q) + h * sin(q), sin(q) - h * cos(q)))
        }
    }
}

// ---- one page, full screen ----

struct PluginScreen: View {
    let id: String
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    @State private var web: PluginWeb?
    @State private var at = 0.0
    @State private var why = ""
    @State private var away = false

    var body: some View {
        let _ = core.tick
        let page = core.pluginPages.pages.first { $0.id == id }
        VStack(spacing: 0) {
            // Back: in the page first (TwinDesk.phone.onBack), then out of it.
            ZStack {
                Text(page?.title ?? web?.page.title ?? "").font(.headline).lineLimit(1).padding(.horizontal, 60)
                HStack {
                    Button { if let w = web { w.goBack { if !$0 { close() } } } else { close() } } label: {
                        Image(systemName: "chevron.backward").font(.system(size: 18, weight: .semibold)).frame(width: 48, height: 44).contentShape(Rectangle())
                    }.accessibilityLabel(tr("Back"))
                    Spacer()
                    Button { close() } label: { Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).frame(width: 48, height: 44).contentShape(Rectangle()) }.accessibilityLabel(tr("Close"))
                }
            }.frame(height: 44)
            // Opened without its computer: said above it, until that one is back.
            if away { Text(tr("As it was on {name}. Read-only until it’s connected.", ["name": core.pluginPages.savedFrom(id)])).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(.horizontal, 16).padding(.bottom, 8) }
            ZStack {
                if let w = web { PluginWebView(view: w.view).id(w.page.ver) }
                if page == nil || web == nil {
                    VStack(spacing: 14) {
                        Text(words(page)).multilineTextAlignment(.center)
                        if page != nil && why.isEmpty { ProgressView(value: min(1, max(0, at))).frame(maxWidth: 200) }
                        if page != nil && !why.isEmpty { Button(tr("Try again")) { load(page) } }
                    }.glassCard().padding(32)
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(TDColor.bg.ignoresSafeArea())
        .onAppear { load(page) }
        // Gone for a moment (the network changed), the page stays; back in a new version, it opens anew.
        .onChange(of: page) { load($0) }
        .onChange(of: core.connected) { _ in load(core.pluginPages.pages.first { $0.id == id }) }
        .onChange(of: phase) { p in if p == .active { web?.back(); away = web?.away ?? false } else if p == .background { web?.hide() } }
        .onDisappear { web?.destroy(); web = nil; Orientation.free() }
    }

    private func close() { ui.cover = nil }

    private func words(_ page: PluginPages.Page?) -> String {
        let name = core.host?.name ?? ""
        guard let page = page else { return core.connected ? tr("This plugin is off on {name}.", ["name": name]) : tr("Waiting for the computer…") }
        switch why {
        case "": return tr("Opening {name}…", ["name": page.title])
        case "wifi": return tr("It opens while this phone and {name} are on Wi-Fi.", ["name": name])
        case "not allowed": return tr("{name} doesn’t allow this phone to use it.", ["name": name])
        default: return tr("It couldn’t be opened. Try again.")
        }
    }

    private func load(_ page: PluginPages.Page?) {
        guard let page = page else { return }
        why = ""
        if let w = web, w.page.ver == page.ver { w.back(); away = w.away; return }
        core.pluginPages.fetch(page, { at = $0 }) { e in
            guard ui.cover == .plugin(id) else { return }
            if !e.isEmpty { why = e; return }
            if web?.page.ver == page.ver { return }
            web?.destroy()
            web = PluginWeb(page, core: core, dark: scheme == .dark) { close() }
            away = web?.away ?? false
        }
    }
}

private struct PluginWebView: UIViewRepresentable {
    let view: WKWebView
    func makeUIView(context: Context) -> WKWebView { view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

// One plugin's page in a web view.
final class PluginWeb: NSObject, WKScriptMessageHandler, WKURLSchemeHandler, WKNavigationDelegate, WKUIDelegate {
    private static let scheme = "tdplugin"
    let page: PluginPages.Page
    let view: WKWebView
    private weak var core: Core?
    private let dir: URL
    private let close: () -> Void
    private let start: URL
    private(set) var away: Bool // opened from what this phone kept; ends as the computer is back
    private var gone = false, shown = false, awake = false
    private var motion: PhoneMotion?

    init(_ page: PluginPages.Page, core: Core, dark: Bool, close: @escaping () -> Void) {
        self.page = page
        self.core = core
        self.close = close
        away = !core.connected
        dir = core.pluginPages.dir(page)
        start = URL(string: "\(Self.scheme)://\(page.id)/")!.appendingPathComponent(page.html)
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.allowsInlineMediaPlayback = true
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = false
        // android/app/src/main/assets/web/plugin-bridge.js, told how the app looks.
        var hue = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
        TDColor.uiAccent.getRed(&hue.0, green: &hue.1, blue: &hue.2, alpha: &hue.3)
        let hex = [hue.0, hue.1, hue.2].map { String(format: "%02x", Int((min(1, max(0, $0)) * 255).rounded())) }.joined()
        let look = encodeJSON(["dark": dark, "accent": "#" + hex, "os": "ios", "name": UIDevice.current.model, "away": away, "can": Array(page.uses)]) ?? "{}"
        let bridge = Bundle.main.url(forResource: "web", withExtension: nil).flatMap { try? String(contentsOf: $0.appendingPathComponent("plugin-bridge.js"), encoding: .utf8) } ?? ""
        cfg.userContentController.addUserScript(WKUserScript(source: "window.__tdLook=\(look);\n\(bridge)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let files = WeakFiles()
        cfg.setURLSchemeHandler(files, forURLScheme: Self.scheme)
        view = WKWebView(frame: .zero, configuration: cfg)
        super.init()
        files.target = self
        cfg.userContentController.add(WeakHandler(self), name: "TDPlugin")
        view.isOpaque = false
        view.backgroundColor = dark ? UIColor(white: 18 / 255, alpha: 1) : .white
        view.scrollView.backgroundColor = view.backgroundColor
        view.scrollView.bounces = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsLinkPreview = false
        view.allowsBackForwardNavigationGestures = false
        view.navigationDelegate = self
        view.uiDelegate = self
        // Nothing of a network, whatever the page tries; without that rule it doesn't open.
        let rules = "[" + ["^http", "^ws", "^ftp"].map { "{\"trigger\":{\"url-filter\":\"\($0)\"},\"action\":{\"type\":\"block\"}}" }.joined(separator: ",") + "]"
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "plugin-pages", encodedContentRuleList: rules) { [weak self] list, e in
            guard let self = self, !self.gone else { return }
            guard let list = list else { NSLog("TwinDesk: plugin pages: %@", e?.localizedDescription ?? ""); self.close(); return }
            self.view.configuration.userContentController.add(list)
            self.view.load(URLRequest(url: self.start))
        }
    }

    // ---- its files ----

    static let types = ["html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css", "json": "application/json", "svg": "image/svg+xml",
                                "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif", "woff2": "font/woff2", "woff": "font/woff",
                                "ttf": "font/ttf", "txt": "text/plain", "md": "text/plain"]

    // Every request of the page ends here: its own files, or nothing.
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let u = task.request.url else { task.didFailWithError(URLError(.badURL)); return }
        let f = String(u.path.drop { $0 == "/" })
        guard !gone, u.host == page.id, page.files.contains(where: { $0.path == f }), let data = try? Data(contentsOf: dir.appendingPathComponent(f)) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let type = Self.types[(f as NSString).pathExtension.lowercased()] ?? "application/octet-stream"
        let text = type.hasPrefix("text/") || type.hasSuffix("json") || type.hasSuffix("xml")
        let own = "'self' \(Self.scheme):"
        let head = ["Content-Type": text ? type + "; charset=utf-8" : type, "Content-Length": "\(data.count)", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "default-src \(own) blob: data:; script-src \(own); style-src \(own) 'unsafe-inline'; connect-src \(own) blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"]
        guard let r = HTTPURLResponse(url: u, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: head) else { task.didFailWithError(URLError(.badServerResponse)); return }
        task.didReceive(r)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    // It stays on its page.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        done(a.request.url == start && a.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler done: @escaping (WKPermissionDecision) -> Void) { done(.deny) }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { close() }

    // ---- what it asks ----

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !gone, message.frameInfo.isMainFrame, let o = message.body as? [String: Any], let op = o["op"] as? String else { return }
        let i = (o["i"] as? NSNumber)?.intValue ?? 0, a = decodeJSON((o["a"] as? String) ?? "") ?? [:]
        if op == "@ready" { back(); return }
        if op.hasPrefix("@") { own(i, op, a); return }
        if away { js(i, tr("Read-only until {name} is connected.", ["name": core?.pluginPages.savedFrom(page.id) ?? ""]), NSNull()); return }
        core?.pluginPages.ask(msg(PluginPages.t, ["k": "call", "p": page.id, "op": String(op.prefix(60)), "a": a])) { [weak self] r in
            var e = ""
            if r["e"] != nil {
                e = r.str("e", max: 300)
                if e == "wifi" { e = tr("This works while both devices are on Wi-Fi.") }
                else if ["disconnected", "no answer", "off", ""].contains(e) { e = tr("The computer didn’t answer.") }
            }
            self?.js(i, e, r["d"] ?? NSNull())
        }
    }

    // The phone's own things. What its manifest doesn't name is refused.
    private func own(_ i: Int, _ op: String, _ a: JSON) {
        let need = ["@copy": "clipboard", "@paste": "clipboard", "@share": "share", "@open": "open", "@voice": "voice", "@motion": "motion"][op] ?? ""
        if !need.isEmpty && !page.uses.contains(need) { return js(i, need == "voice" ? "Use the keyboard’s microphone." : "phone.uses: \(need)", NSNull()) }
        // Kept for when the computer is away: also as the page goes off the screen.
        if op == "@kept" { core?.pluginPages.kept(page.id, a.str("key", max: 200)) { [weak self] v in self?.js(i, "", ["v": v]) }; return }
        if op == "@keep" {
            guard page.away, !away else { return js(i, page.away ? "not kept" : "phone.away", NSNull()) }
            core?.pluginPages.keep(page.id, a.str("key", max: 200), a.str("v", max: .max)) { [weak self] ok in self?.js(i, ok ? "" : "not kept", true) }
            return
        }
        guard shown, let core = core else { return js(i, "not on the screen", NSNull()) }
        switch op {
        case "@haptic":
            switch a.str("kind") {
            case "heavy": UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            case "good": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "bad": UINotificationFeedbackGenerator().notificationOccurred(.error)
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
        case "@awake": awake = a.bool("on"); UIApplication.shared.isIdleTimerDisabled = awake
        case "@turn":
            switch a.str("how") { case "portrait": Orientation.portrait(); case "landscape": Orientation.landscape(); default: Orientation.free() }
        case "@copy": UIPasteboard.general.string = a.str("text", max: 400_000)
        case "@paste": return js(i, "", ["text": String((UIPasteboard.general.string ?? "").prefix(400_000))])
        case "@share":
            let s = UIActivityViewController(activityItems: [a.str("text", max: 100_000)], applicationActivities: nil)
            s.setValue(a.str("title", max: 200), forKey: "subject")
            s.popoverPresentationController?.sourceView = view
            s.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: 0, width: 1, height: 1)
            var top = view.window?.rootViewController
            while let t = top?.presentedViewController { top = t }
            top?.present(s, animated: true)
        case "@open":
            guard let u = URL(string: a.str("url", max: 2000)), u.scheme?.lowercased() == "https", u.host?.isEmpty == false else { return js(i, "an https address", NSNull()) }
            UIApplication.shared.open(u)
        case "@motion":
            motion?.stop(); motion = nil
            if a.bool("on") { motion = PhoneMotion { [weak self] m in self?.run("__td(-2,'',\(m))") } }
        case "@get": return js(i, "", ["v": core.pluginPages.get(page.id, a.str("key", max: 100))])
        case "@set": if !core.pluginPages.set(page.id, a.str("key", max: 101), a.str("v", max: .max)) { return js(i, "full", NSNull()) }
        case "@close": js(i, "", true); close(); return
        default: return js(i, "no \(op)", NSNull())
        }
        js(i, "", true)
    }

    // ---- to the page ----

    private static func json(_ v: Any) -> String { (try? JSONSerialization.data(withJSONObject: v, options: .fragmentsAllowed)).flatMap { String(data: $0, encoding: .utf8) } ?? "null" }
    private func run(_ s: String) { DispatchQueue.main.async { if !self.gone { self.view.evaluateJavaScript(s, completionHandler: nil) } } }
    private func js(_ i: Int, _ e: String, _ v: Any) { run("window.__td&&__td(\(i),\(Self.json(e)),\(Self.json(v)))") }

    // The page's own way back, or false: then it closes.
    func goBack(_ done: @escaping (Bool) -> Void) {
        if gone { done(false); return }
        view.evaluateJavaScript("!!(window.__td&&__td.back())") { r, _ in done((r as? Bool) ?? false) }
    }

    // Its state comes only while it is on the screen.
    func back() {
        guard !gone else { return }
        shown = true
        if awake { UIApplication.shared.isIdleTimerDisabled = true }
        if away, core?.connected != true {
            core?.pluginPages.savedState(page.id) { [weak self] s in if self?.away == true { self?.js(-1, "", s) } }
            return
        }
        if away { away = false; js(-3, "", false) }
        core?.pluginPages.show(page.id) { [weak self] s in self?.js(-1, "", s) }
    }
    func hide() {
        shown = false
        motion?.stop(); motion = nil
        if awake { UIApplication.shared.isIdleTimerDisabled = false }
        core?.pluginPages.hide(page.id)
    }
    func destroy() {
        guard !gone else { return }
        hide()
        gone = true
        view.configuration.userContentController.removeScriptMessageHandler(forName: "TDPlugin")
        view.stopLoading()
        view.removeFromSuperview()
    }
}

// The configuration keeps its handlers: not the page with them.
private final class WeakFiles: NSObject, WKURLSchemeHandler {
    weak var target: WKURLSchemeHandler?
    func webView(_ w: WKWebView, start t: WKURLSchemeTask) { if let x = target { x.webView(w, start: t) } else { t.didFailWithError(URLError(.cancelled)) } }
    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) { target?.webView(w, stop: t) }
}
