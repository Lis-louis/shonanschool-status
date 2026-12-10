import AppKit
import Vision

/// 画面の切り抜きの文字を読む（macOS の Vision。日本語と英語）。Windows 版 windows/src/main/ocr.js にあたる。
/// 小さいモデルは画像の細かい文字（数字・選択肢）を読みまちがえやすいので、読んだ文を画像に添えて渡す
/// （記号は OCR がまちがえやすいので、AI には「記号は画像を正とする」と伝える：AssistPrompts.ocrBlock）。Mac の中だけで動く。
enum OCR {
    /// 画像の文字を、行ごとに読む。読めない・失敗したときは ""
    static func recognize(_ image: NSImage) async -> String {
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return "" }
        return await withCheckedContinuation { (cont: CheckedContinuation<String, Never>) in
            DispatchQueue.global(qos: .userInitiated).async {
                let req = VNRecognizeTextRequest()
                req.recognitionLevel = .accurate
                req.recognitionLanguages = ["ja-JP", "en-US"]
                req.usesLanguageCorrection = true
                do {
                    try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
                    // 上から下、左から右の順に並べる（Vision の座標は左下が原点）
                    let lines = (req.results ?? [])
                        .sorted { a, b in
                            Swift.abs(a.boundingBox.midY - b.boundingBox.midY) > 0.01 ? a.boundingBox.midY > b.boundingBox.midY : a.boundingBox.minX < b.boundingBox.minX
                        }
                        .compactMap { $0.topCandidates(1).first?.string }
                    cont.resume(returning: lines.joined(separator: "\n"))
                } catch {
                    cont.resume(returning: "")
                }
            }
        }
    }

    /// data: URL（JPEG・PNG）から読む
    static func recognize(dataURL: String) async -> String {
        guard let comma = dataURL.firstIndex(of: ","), dataURL.hasPrefix("data:image/"),
              let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])),
              let img = NSImage(data: data) else { return "" }
        return await recognize(img)
    }
}
