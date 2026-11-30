// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera › Take a photo and Camera › Scan document, asked by the computer (cam.capture; the
// computer's shared/phonephoto.js, Android's CaptureActivity.kt). A photo goes back as a JPEG, a
// scan as one PDF made from the system's document camera (VisionKit: edges found, straightened,
// cleaned up). Both go as an ordinary Send (Files.send). Back/Cancel tells the computer
// cam.capture {on: false}; the computer ending it closes the camera here.
// Announced to the computer as 'capture' in phone.info caps (older apps don't answer cam.capture).
// Nothing is loaded or kept until the computer asks.
import Foundation
import UIKit
import PDFKit
#if canImport(VisionKit) && !targetEnvironment(macCatalyst)
import VisionKit
#endif

final class Capture: Feature, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    static let T = "cam.capture"
    private weak var shown: UIViewController?
    private var pendingScan: Bool? // asked while the app wasn't on screen: opened when it is
    private var observer: NSObjectProtocol?

    static var canPhoto: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }
    static var canScan: Bool {
        #if canImport(VisionKit) && !targetEnvironment(macCatalyst)
        return VNDocumentCameraViewController.isSupported
        #else
        return false
        #endif
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Capture.T else { return false }
        let on = m.bool("on"), scan = m.str("mode", max: 10) == "scan"
        DispatchQueue.main.async { on ? self.open(scan: scan) : self.close(tell: false) }
        return true
    }

    override func onClosed() { DispatchQueue.main.async { self.close(tell: false) } }

    private func open(scan: Bool) {
        close(tell: false) // a new ask replaces the camera that was open
        guard UIApplication.shared.applicationState == .active, let top = Capture.top() else {
            // In the background iOS shows no camera: it opens when TwinDesk is opened (the computer waits up to 5 min).
            pendingScan = scan
            if observer == nil {
                observer = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                    guard let self = self, let s = self.pendingScan else { return }
                    self.pendingScan = nil
                    self.open(scan: s)
                }
            }
            Notifier.shared.fromComputer(id: "td.capture", app: "TwinDesk", title: scan ? tr("Scan document") : tr("Take a photo"),
                                         body: tr("Open TwinDesk to use the camera"), computer: core.link.host?.name ?? "Computer")
            return
        }
        pendingScan = nil
        let vc: UIViewController
        #if canImport(VisionKit) && !targetEnvironment(macCatalyst)
        if scan && Capture.canScan {
            let d = VNDocumentCameraViewController()
            d.delegate = self
            vc = d
        } else if Capture.canPhoto {
            vc = picker()
        } else { tell(); return }
        #else
        guard Capture.canPhoto else { tell(); return }
        vc = picker()
        #endif
        vc.modalPresentationStyle = .fullScreen
        shown = vc
        top.present(vc, animated: true)
    }

    private func picker() -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = .camera
        p.cameraCaptureMode = .photo
        p.delegate = self
        return p
    }

    // tell: the computer hears that the camera closed without a photo (Cancel here).
    private func close(tell send: Bool) {
        pendingScan = nil
        if let vc = shown { vc.presentingViewController?.dismiss(animated: true) }
        shown = nil
        if send { tell() }
    }

    private func tell() { if core.connected { core.send(msg(Capture.T, ["on": false])) } }

    private static func top() -> UIViewController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        guard var vc = (windows.first { $0.isKeyWindow } ?? windows.first)?.rootViewController else { return nil }
        while let p = vc.presentedViewController { vc = p }
        return vc
    }

    private static func stamp() -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyyMMdd_HHmmss"
        return f.string(from: Date())
    }

    // Written where Files.send reads it from; the temporary folder is the app's own.
    private func sendFile(_ data: Data, name: String) {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try data.write(to: url, options: .atomic)
            core.files.send([url])
        } catch { tell() }
    }

    // MARK: photo
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        shown = nil
        picker.presentingViewController?.dismiss(animated: true)
        guard let img = info[.originalImage] as? UIImage, let data = img.jpegData(compressionQuality: 0.9) else { tell(); return }
        sendFile(data, name: "TwinDesk_Photo_\(Capture.stamp()).jpg")
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { close(tell: true) }
}

#if canImport(VisionKit) && !targetEnvironment(macCatalyst)
extension Capture: VNDocumentCameraViewControllerDelegate {
    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        shown = nil
        controller.presentingViewController?.dismiss(animated: true)
        guard scan.pageCount > 0 else { tell(); return }
        // The PDF is made off the main thread: pages are full-size pictures.
        DispatchQueue.global(qos: .userInitiated).async {
            let pdf = PDFDocument()
            for i in 0..<min(scan.pageCount, 60) {
                if let page = PDFPage(image: scan.imageOfPage(at: i)) { pdf.insert(page, at: pdf.pageCount) }
            }
            let data = pdf.dataRepresentation()
            DispatchQueue.main.async {
                guard let data = data else { self.tell(); return }
                self.sendFile(data, name: "TwinDesk_Scan_\(Capture.stamp()).pdf")
            }
        }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { close(tell: true) }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) { close(tell: true) }
}
#endif
