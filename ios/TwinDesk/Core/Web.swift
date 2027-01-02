// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Android app's web pages (android/app/src/main/assets/web, bundled here as "web"): the
// computer's screen (viewer.html), the Remote (remote.html) and the computer's sound (audio.html).
// Each runs in a WKWebView with the same window.TD the Android WebHost gives them (send, move,
// ready, playing, haptic, tick, event, setPad, setLayout, pad), and gets messages through
// window.tdRecv(message). WebKit has WebRTC (iOS 14.3+), the Pencil as pointerType "pen", and
// pointer events for the touchpad and mouse, so the pages work as they are.
import Foundation
import WebKit
import UIKit
import SwiftUI

final class WebHost: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let page: String
    let over: Bool
    let picture: TdPicture? // drawn under the page, which is see-through then (viewer.js under)
    let view: WKWebView
    private weak var core: Core?
    private var ready = false
    private var queue: [JSON] = []
    private var motion: PhoneMotion?
    var onEvent: (String, JSON?) -> Void = { _, _ in }
    // Set: what the page sends goes here instead of to the computer (an app window, PcApps.swift, adds its wid).
    var outbound: ((JSON) -> Void)?

    private static let shim = """
    (() => {
      const post = (o) => window.webkit.messageHandlers.td.postMessage(o);
      window.TD = {
        send: (s) => post({ k: 'send', s: String(s) }),
        move: (kind, a, b, smooth) => post({ k: 'move', kind, a, b, smooth: !!smooth }),
        ready: () => post({ k: 'ready' }),
        playing: (w, h) => post({ k: 'playing', w, h }),
        haptic: () => post({ k: 'haptic' }),
        tick: () => post({ k: 'tick' }),
        event: (name) => post({ k: 'event', name: String(name) }),
        setPad: (id, code) => post({ k: 'setPad', id: String(id), code: String(code) }),
        setLayout: (json) => post({ k: 'setLayout', s: String(json) }),
        setOpacity: (v) => post({ k: 'setOpacity', v: Number(v) }),
        pad: (b, lx, ly, rx, ry, lt, rt) => post({ k: 'pad', b, lx, ly, rx, ry, lt, rt }),
        motion: (on) => post({ k: 'motion', on: !!on }),
      };
      const log = console.log.bind(console);
      console.log = (...a) => { try { post({ k: 'log', s: a.map(String).join(' ') }); } catch (e) {} log(...a); };
    })();
    """

    // As Android's WebHost has them, only where there's a picture under the page: they're how viewer.js knows.
    private static let pictureShim = """
    (() => {
      const post = (o) => window.webkit.messageHandlers.td.postMessage(o);
      window.TD.place = (x, y, zoom) => post({ k: 'place', x, y, zoom });
      window.TD.sound = (on) => post({ k: 'sound', on: !!on });
    })();
    """

    // dir: "web" (the Android app's pages) or "WebIOS" (this app's own: the camera).
    // over: shown over the computer's screen (the viewer's On-screen gamepad): see-through (TD.over).
    init(_ page: String, core: Core, dir: String = "web", over: Bool = false, picture: TdPicture? = nil) {
        self.over = over
        self.picture = picture
        self.page = page
        self.core = core
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.allowsPictureInPictureMediaPlayback = false
        let uc = WKUserContentController()
        uc.addUserScript(WKUserScript(source: Self.shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if over { uc.addUserScript(WKUserScript(source: "window.TD.over = () => true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        if picture != nil { uc.addUserScript(WKUserScript(source: Self.pictureShim, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        uc.addUserScript(WKUserScript(source: I18n.shared.webScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController = uc
        // The terminal has a bar of keys of its own over the keyboard: not WebKit's too.
        let at = CGRect(x: 0, y: 0, width: 10, height: 10)
        view = page == "term.html" ? BareWebView(frame: at, configuration: cfg) : WKWebView(frame: at, configuration: cfg)
        super.init()
        uc.add(WeakHandler(self), name: "td")
        view.isOpaque = false
        let clear = over || picture != nil // the page is black itself until a picture is under it
        view.backgroundColor = clear ? .clear : .black
        view.scrollView.backgroundColor = clear ? .clear : .black
        view.scrollView.isScrollEnabled = false
        view.scrollView.bounces = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.pinchGestureRecognizer?.isEnabled = false
        view.allowsLinkPreview = false
        view.navigationDelegate = self
        view.uiDelegate = self
        if #available(iOS 16.4, *) { view.isInspectable = true }
        if let dir = Bundle.main.url(forResource: dir, withExtension: nil) {
            view.loadFileURL(dir.appendingPathComponent(page), allowingReadAccessTo: dir)
        } else {
            NSLog("TwinDesk: the web pages aren't in the app")
        }
    }

    // A message to the page (any thread); queued until it says it's ready.
    func post(_ m: JSON) {
        DispatchQueue.main.async {
            if self.ready { self.deliver(m) } else { self.queue.append(m) }
        }
    }

    private func deliver(_ m: JSON) {
        guard let s = encodeJSON(m) else { return }
        view.evaluateJavaScript("window.tdRecv && window.tdRecv(\(s));", completionHandler: nil)
    }

    func js(_ s: String) { DispatchQueue.main.async { self.view.evaluateJavaScript(s, completionHandler: nil) } }

    func destroy() {
        motionOn(false)
        ready = false
        queue.removeAll()
        view.configuration.userContentController.removeScriptMessageHandler(forName: "td")
        view.stopLoading()
        view.loadHTMLString("", baseURL: nil)
        view.removeFromSuperview()
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let o = message.body as? [String: Any], let k = o["k"] as? String, let core = core else { return }
        switch k {
        case "send":
            if let s = o["s"] as? String, let m = decodeJSON(s) {
                if let out = outbound { out(m); return }
                if m.str("t") == "cam.state" { core.camera.pageStatus(m) }
                core.send(m)
            }
        case "move":
            let kind = (o["kind"] as? NSNumber)?.intValue ?? 0
            let a = (o["a"] as? NSNumber)?.doubleValue ?? 0
            let b = (o["b"] as? NSNumber)?.doubleValue ?? 0
            if let out = outbound { if kind == 2 { out(msg("in.mm", ["x": a, "y": b])) }; return }
            switch kind {
            case 0: core.send(msg("remote.mm", ["dx": a, "dy": b, "smooth": (o["smooth"] as? Bool) ?? false]))
            case 1: core.send(msg("remote.wh", ["dx": a, "dy": b]))
            default: core.send(msg("in.mm", ["x": a, "y": b]))
            }
        case "ready":
            ready = true
            for m in queue { deliver(m) }
            queue.removeAll()
            onEvent("ready", nil)
        case "playing":
            onEvent("playing", ["w": (o["w"] as? NSNumber)?.intValue ?? 0, "h": (o["h"] as? NSNumber)?.intValue ?? 0])
        case "haptic": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case "tick": UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.6)
        case "event": onEvent((o["name"] as? String) ?? "", nil)
        case "setPad": core.remote.setPad((o["id"] as? String) ?? "", (o["code"] as? String) ?? "")
        case "setLayout": core.remote.setLayout((o["s"] as? String) ?? "")
        case "setOpacity": core.remote.setOverOpacity((o["v"] as? NSNumber)?.intValue ?? 50)
        case "pad":
            let n = { (key: String) in (o[key] as? NSNumber)?.doubleValue ?? 0 }
            core.remote.pad(b: Int(n("b")), lx: n("lx"), ly: n("ly"), rx: n("rx"), ry: n("ry"), lt: n("lt"), rt: n("rt"))
        case "place": picture?.place(x: (o["x"] as? NSNumber)?.doubleValue ?? 0, y: (o["y"] as? NSNumber)?.doubleValue ?? 0, zoom: (o["zoom"] as? NSNumber)?.doubleValue ?? 1)
        case "sound": picture?.sound = (o["on"] as? Bool) ?? false
        case "motion": motionOn((o["on"] as? Bool) ?? false)
        case "log":
            NSLog("TwinDesk web(%@): %@", page, (o["s"] as? String) ?? "")
        default: break
        }
    }

    // The phone's turning, for remote.html (window.tdMotion: the air mouse, the presentation pointer): PhoneMotion, PluginPages.swift.
    private func motionOn(_ on: Bool) {
        if !on { motion?.stop(); motion = nil; return }
        guard motion == nil else { return }
        motion = PhoneMotion { [weak self] m in if let self = self, self.ready { self.view.evaluateJavaScript("window.tdMotion&&tdMotion(\(m))", completionHandler: nil) } }
    }

    // Links never open in here.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let u = action.request.url
        if u?.isFileURL == true || u?.scheme == "about" { return decisionHandler(.allow) }
        if let u = u { UIApplication.shared.open(u) }
        decisionHandler(.cancel)
    }

    // The page's own camera and microphone (the Camera page): granted, as iOS asked the person already.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    // The web content process went away (memory pressure): load the page again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        picture?.pageGone()
        webView.reload()
    }
}

// Without the arrows and Done WebKit puts over the keyboard.
private final class BareWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }
}

// WKUserContentController keeps its handlers strongly: this breaks the cycle.
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(uc, didReceive: message)
    }
}

// A web page as a SwiftUI view (the WKWebView itself, moved into this place).

struct WebPageView: UIViewRepresentable {
    let host: WebHost
    final class Place: UIView { weak var host: WebHost? }

    func makeUIView(context: Context) -> Place {
        let box = Place()
        fill(box)
        return box
    }
    // Closed and opened again at once, SwiftUI keeps the place and only gives it the new page.
    func updateUIView(_ v: Place, context: Context) { if v.host !== host { fill(v) } }

    private func fill(_ box: Place) {
        box.host = host
        for old in box.subviews { old.removeFromSuperview() }
        box.backgroundColor = host.over ? .clear : .black
        if let p = host.picture {
            p.view.removeFromSuperview()
            p.view.frame = box.bounds
            p.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            box.addSubview(p.view)
        }
        host.view.removeFromSuperview()
        host.view.alpha = 1
        host.view.isUserInteractionEnabled = true
        host.view.frame = box.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        box.addSubview(host.view)
    }
}

// A hidden page that only plays (the computer's sound): in the window, out of sight, so WebKit
// treats it as on screen and lets it play.
enum HiddenWeb {
    static func attach(_ h: WebHost) {
        DispatchQueue.main.async {
            guard h.view.window == nil,
                  let w = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else { return }
            h.view.removeFromSuperview()
            h.view.autoresizingMask = []
            h.view.frame = CGRect(x: -4, y: -4, width: 2, height: 2)
            h.view.alpha = 0.01
            h.view.isUserInteractionEnabled = false
            w.addSubview(h.view)
        }
    }
}
