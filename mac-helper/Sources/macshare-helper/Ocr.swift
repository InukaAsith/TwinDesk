// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Text on a picture for the plugins (shared/plugin-ocr.js, capability `screen`): the Mac's Vision, the same
// command and shape as the Windows helper's (windows-helper/src/Ocr.cs).
//   ocr {path, lang?} -> {language, width, height, lines: [{text, x, y, w, h, words: [{text, x, y, w, h}]}]}
// path: a PNG the plugin host wrote (and deletes); boxes in that picture's pixels, from its top left.
import Cocoa
import Vision

enum Ocr {
  static func read(_ msg: [String: Any], id: Any?) {
    DispatchQueue.global(qos: .userInitiated).async {
      guard let path = msg["path"] as? String, let img = NSImage(contentsOfFile: path),
            let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { replyError(id, "no picture"); return }
      let req = VNRecognizeTextRequest()
      req.recognitionLevel = .accurate
      req.usesLanguageCorrection = true
      if let lang = msg["lang"] as? String, !lang.isEmpty { req.recognitionLanguages = [lang] }
      else { req.automaticallyDetectsLanguage = true }
      do { try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req]) } catch { replyError(id, "OCR: \(error.localizedDescription)"); return }
      let W = CGFloat(cg.width), H = CGFloat(cg.height)
      // Vision's boxes are 0–1 from the bottom left: the picture's pixels from the top left.
      let box = { (r: CGRect) -> [String: Any] in
        ["x": Int((r.minX * W).rounded()), "y": Int(((1 - r.maxY) * H).rounded()), "w": Int((r.width * W).rounded()), "h": Int((r.height * H).rounded())]
      }
      var lines: [[String: Any]] = []
      for obs in req.results ?? [] {
        guard let cand = obs.topCandidates(1).first else { continue }
        var line = box(obs.boundingBox)
        line["text"] = cand.string
        var words: [[String: Any]] = []
        var start = cand.string.startIndex
        for part in cand.string.split(separator: " ", omittingEmptySubsequences: true) {
          guard let r = cand.string.range(of: part, range: start..<cand.string.endIndex) else { continue }
          start = r.upperBound
          if let b = try? cand.boundingBox(for: r) { var w = box(b.boundingBox); w["text"] = String(part); words.append(w) }
        }
        line["words"] = words
        lines.append(line)
      }
      reply(id, ["language": (req.recognitionLanguages.first ?? "auto"), "width": cg.width, "height": cg.height, "lines": lines])
    }
  }
}
