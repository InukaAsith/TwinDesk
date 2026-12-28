// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's animation for flicked files, on this iPhone (docs/flick.md): the page the computers draw it with, in a see-through web
// view that reaches nothing but the page's own files. Made for one flick and gone with it (FlickShow, Core/Flick.swift).
// The same as Android's FlickScene.kt. With no scene: TwinDesk's own light (web/flick.html, the computers' page), which glows and bends
// the screen at the edge, under a plugin's animation or beside the files drawn here. It has a still of TwinDesk's own window to bend
// (FlickStill), which stays in that page and goes with it; a plugin's page never has it.
import SwiftUI
import WebKit

final class FlickScene: NSObject, WKScriptMessageHandler, WKURLSchemeHandler, WKNavigationDelegate {
    private static let scheme = "tdflick"
    private static let own = ["flick.html", "flick-page.js"]
    private static let sharp: CGFloat = 1.5 // of its pixels to the screen's points: sharp enough, and light
    private(set) var view: WKWebView!
    private let page: PluginPages.Page? // nil: TwinDesk's own light
    private let data: Any
    private let dir: URL?
    private let host: String
    private let done: () -> Void
    private let start: URL
    private var gone = false, ready = false, begun = false
    private(set) var dead = false // its page was taken away by iOS while it waited (TwinDesk in the background)
    private var early: [JSON] = []
    private var size = CGSize(width: 1, height: 1)
    private var side = "left"
    private var land: JSON = [:]

    init(_ core: Core, _ s: PluginPages.Scene?, _ done: @escaping () -> Void) {
        page = s?.page
        data = s?.data ?? NSNull()
        dir = s.map { core.pluginPages.dir($0.page) }
        host = s?.page.id ?? "own"
        self.done = done
        start = URL(string: "\(Self.scheme)://\(host)/")!.appendingPathComponent(s?.page.html ?? "flick.html")
        super.init()
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        let bridge = Bundle.main.url(forResource: "web", withExtension: nil).flatMap { try? String(contentsOf: $0.appendingPathComponent("flick-bridge.js"), encoding: .utf8) } ?? ""
        cfg.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let hold = Weak(self)
        cfg.setURLSchemeHandler(hold, forURLScheme: Self.scheme)
        cfg.userContentController.add(hold, name: "TDFlick")
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.isOpaque = false
        v.backgroundColor = .clear
        v.scrollView.backgroundColor = .clear
        v.scrollView.contentInsetAdjustmentBehavior = .never
        v.isUserInteractionEnabled = false
        v.accessibilityElementsHidden = true
        v.navigationDelegate = self
        view = v
        // Nothing of a network, whatever the page tries.
        let rules = "[" + ["^http", "^ws", "^ftp"].map { "{\"trigger\":{\"url-filter\":\"\($0)\"},\"action\":{\"type\":\"block\"}}" }.joined(separator: ",") + "]"
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "plugin-pages", encodedContentRuleList: rules) { [weak self] list, _ in
            guard let self = self, !self.gone else { return }
            guard let list = list else { self.done(); return }
            self.view.configuration.userContentController.add(list)
            self.view.load(URLRequest(url: self.start))
        }
    }

    func begin(side: String, at: CGFloat, leaving: Bool, count: Int, files: [JSON], light: UIColor? = nil) {
        let b = (UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.bounds ?? UIScreen.main.bounds).size
        begun = true
        size = CGSize(width: b.width * Self.sharp, height: b.height * Self.sharp)
        self.side = side
        let across = side == "left" || side == "right", deep = min(520, (across ? size.width : size.height) * 0.36), p = place(at)
        let dx: CGFloat = side == "left" ? 1 : side == "right" ? -1 : 0, dy: CGFloat = side == "top" ? 1 : side == "bottom" ? -1 : 0
        let keep = { (v: CGFloat, m: CGFloat) -> CGFloat in max(min(120, m / 2), min(max(m - 120, m / 2), v)) }
        land = ["x": Double(across ? p.x + dx * deep : keep(p.x, size.width)), "y": Double(across ? keep(p.y, size.height) : p.y + dy * deep)]
        var m: JSON = ["do": "hold", "data": data, "leaving": leaving, "drag": false, "flick": true, "side": side, "at": Double(at), "x": Double(p.x), "y": Double(p.y),
             "dx": Double(dx), "dy": Double(dy), "width": Double(size.width), "height": Double(size.height), "land": land, "count": count, "files": page == nil ? [JSON]() : Self.pics(files)]
        if page == nil { m["light"] = Self.hex(light ?? .white) }
        say(m)
    }
    private static func hex(_ c: UIColor) -> String {
        var r: CGFloat = 1, g: CGFloat = 1, b: CGFloat = 1
        c.getRed(&r, green: &g, blue: &b, alpha: nil)
        let n = { (v: CGFloat) in Int((min(1, max(0, v)) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", n(r), n(g), n(b))
    }
    func still(_ jpeg: String) { if page == nil { say(["do": "screen", "screen": jpeg]) } }
    func move(_ at: CGFloat) { let p = place(at); say(["do": "at", "at": Double(at), "x": Double(p.x), "y": Double(p.y)]) }
    func go(_ at: CGFloat) { let p = place(at); say(["do": "go", "drag": false, "land": land, "x": Double(p.x), "y": Double(p.y)]) }
    func off() { say(["do": "off"]) }
    func pictures(_ files: [JSON]) { say(["do": "pics", "files": Self.pics(files)]) }
    func destroy() {
        gone = true
        view.stopLoading()
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.removeFromSuperview()
    }

    private func place(_ at: CGFloat) -> CGPoint {
        CGPoint(x: side == "left" ? 0 : side == "right" ? size.width : at * size.width, y: side == "top" ? 0 : side == "bottom" ? size.height : at * size.height)
    }
    private static func pics(_ l: [JSON]) -> [JSON] {
        l.prefix(3).map { f in
            let t = f.str("thumb", max: 64 * 1024)
            return ["name": f.str("name", max: 200), "dir": f.bool("dir"), "thumb": t.isEmpty ? "" : "data:image/jpeg;base64," + t]
        }
    }
    private func say(_ m: JSON) { if gone { return }; if ready { run(m) } else { early.append(m) } }
    private func run(_ m: JSON) { if !gone, let s = encodeJSON(m) { view.evaluateJavaScript("window.__flick&&__flick(\(s))") } }

    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        ready = true
        for m in early { run(m) }
        early = []
    }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        done(a.request.url == start && a.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { dead = true; if !gone, begun { done() } }
    func userContentController(_ uc: WKUserContentController, didReceive m: WKScriptMessage) { if !gone { done() } } // it's over

    func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
        let f = String((task.request.url?.path ?? "").drop { $0 == "/" })
        let at: URL? = page == nil ? (Self.own.contains(f) ? Bundle.main.url(forResource: "web", withExtension: nil)?.appendingPathComponent(f) : nil)
            : page!.files.contains(where: { $0.path == f }) ? dir?.appendingPathComponent(f) : nil
        guard !gone, let u = task.request.url, u.host == host, let from = at, var d = try? Data(contentsOf: from) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        if f == (page?.html ?? "flick.html"), var h = String(data: d, encoding: .utf8) { // as wide as the screen, not as a computer's page
            if page == nil { h = h.replacingOccurrences(of: "<meta http-equiv=\"Content-Security-Policy\"[^>]*>", with: "", options: .regularExpression) } // the header below says it, for this scheme
            let meta = "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            if let r = h.range(of: "<head[^>]*>", options: [.regularExpression, .caseInsensitive]) { h.insert(contentsOf: meta, at: r.upperBound) } else { h = meta + h }
            d = Data(h.utf8)
        }
        let type = PluginWeb.types[(f as NSString).pathExtension.lowercased()] ?? "application/octet-stream", own = "'self' \(Self.scheme):"
        let head = ["Content-Type": type.hasPrefix("text/") ? type + "; charset=utf-8" : type, "Content-Length": "\(d.count)", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "default-src \(own) blob: data:; script-src \(own); style-src \(own) 'unsafe-inline'; connect-src \(own) blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"]
        guard let r = HTTPURLResponse(url: u, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: head) else { task.didFailWithError(URLError(.badServerResponse)); return }
        task.didReceive(r)
        task.didReceive(d)
        task.didFinish()
    }
    func webView(_ w: WKWebView, stop task: WKURLSchemeTask) {}

    // The web view's configuration keeps its handlers: this one doesn't keep the scene.
    private final class Weak: NSObject, WKURLSchemeHandler, WKScriptMessageHandler {
        weak var to: FlickScene?
        init(_ to: FlickScene) { self.to = to }
        func webView(_ w: WKWebView, start t: WKURLSchemeTask) { if let x = to { x.webView(w, start: t) } else { t.didFailWithError(URLError(.cancelled)) } }
        func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {}
        func userContentController(_ uc: WKUserContentController, didReceive m: WKScriptMessage) { to?.userContentController(uc, didReceive: m) }
    }
}

struct FlickSceneView: UIViewRepresentable {
    let scene: FlickScene
    func makeUIView(context: Context) -> WKWebView { scene.view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

// What TwinDesk's window shows, for the light to bend: taken as files are lifted (before the pile is on it) or as some come in, kept
// in memory for that flick and nowhere else.
enum FlickStill {
    static func take(_ then: @escaping (String) -> Void) {
        guard !UIAccessibility.isReduceMotionEnabled, UIApplication.shared.applicationState == .active,
              let w = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first, w.bounds.width > 8, w.bounds.height > 8 else { return }
        let f = UIGraphicsImageRendererFormat()
        f.opaque = true
        f.scale = min(1.5, 1100 / max(w.bounds.width, w.bounds.height))
        let img = UIGraphicsImageRenderer(size: w.bounds.size, format: f).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: false) }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let d = img.jpegData(compressionQuality: 0.8) else { return }
            let s = "data:image/jpeg;base64," + d.base64EncodedString()
            DispatchQueue.main.async { then(s) }
        }
    }
}
