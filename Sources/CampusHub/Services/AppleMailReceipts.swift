import Foundation

/// Mac の「メール」の受信箱から、Google フォームの「回答のコピー」だけを読む（AppleScript）。
/// - 読むだけ。送る・消す・印を付ける操作は作らない
/// - 取り出すのはフォームの ID・題名・届いた日時だけ。回答の中身はその場で捨てる（保存も記録もしない）
/// - はじめて動かすと、macOS が「“メール”を制御する許可」を聞く
enum AppleMailReceipts {
    enum Problem: LocalizedError, Equatable {
        case notAllowed, timeout, failed
        var errorDescription: String? {
            switch self {
            case .notAllowed: "「メール」を読む許可がありません。システム設定 › プライバシーとセキュリティ › オートメーション で、キャンパスハブの「メール」をオンにしてください。"
            case .timeout: "「メール」の返事がなかったのでやめました。「メール」を開いてから、もう一度「更新」を押してください。"
            case .failed: "「メール」から控えを読めませんでした。「メール」を開いてから、もう一度「更新」を押してください。"
            }
        }
    }

    static let sender = "forms-receipts-noreply@google.com"
    static let days = 45
    static let FS = "\u{1F}", RS = "\u{1E}"

    static let script = """
    on run argv
        set sinceDays to (item 1 of argv) as integer
        set who to item 2 of argv
        set FS to (ASCII character 31)
        set RS to (ASCII character 30)
        set nowDate to (current date)
        set cutoff to nowDate - (sinceDays * days)
        set out to ""
        set okCount to 0
        tell application "Mail"
            with timeout of 100 seconds
                repeat with mb in (mailboxes of inbox)
                    try
                        set found to (messages of mb whose date received > cutoff and sender contains who)
                        set okCount to okCount + 1
                        repeat with m in found
                            set ago to (nowDate - (date received of m)) as integer
                            set out to out & (subject of m) & FS & (ago as text) & FS & (source of m) & RS
                        end repeat
                    end try
                end repeat
            end timeout
        end tell
        if okCount is 0 then error "no mailbox"
        return out
    end run
    """

    static func fetch(days: Int = Self.days) async throws -> [FormReceipt] {
        let now = Date.now
        return parse(try await run(args: [String(days), sender]), now: now)
    }

    static func parse(_ raw: String, now: Date) -> [FormReceipt] {
        raw.components(separatedBy: RS).compactMap { rec in
            let f = rec.components(separatedBy: FS)
            guard f.count >= 3, let ago = Double(f[1].trimmingCharacters(in: .whitespaces)) else { return nil }
            return FormReceipt(formID: formID(inSource: f[2...].joined(separator: FS)), title: title(f[0]), date: now.addingTimeInterval(-ago))
        }
    }

    /// 「フォームにご記入いただきありがとうございます: 第11回課題」→「第11回課題」
    static func title(_ subject: String) -> String {
        let s = subject.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let r = s.range(of: #"^[^:：]{4,60}[:：]\s*"#, options: .regularExpression) else { return s }
        return String(s[r.upperBound...])
    }

    /// 本文の中の、回答したフォームの ID。2 種類以上あれば決めない
    static func formID(inText text: String) -> String? {
        let ids = Set(text.matches(of: /https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]+)\/view(?:form|score)/).map { String($0.1) })
        return ids.count == 1 ? ids.first : nil
    }

    static func formID(inSource source: String) -> String? {
        let s = source.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        // quoted-printable：行の継ぎ目と「=3D」を戻す（URL は ASCII なのでこれで足りる）
        let qp = s.replacingOccurrences(of: "=\n", with: "").replacingOccurrences(of: "=3D", with: "=")
        // base64 の部品：見出しのあとの空行から、次の区切りまで
        var text = qp
        let re = /(?i:content-transfer-encoding:\s*base64)[^\n]*\n(?:[^\n]+\n)*\n([A-Za-z0-9+\/=\n]+)/
        for m in s.matches(of: re) {
            if let d = Data(base64Encoded: String(m.1), options: .ignoreUnknownCharacters) { text += "\n" + String(decoding: d, as: UTF8.self) }
        }
        return formID(inText: text)
    }

    /// osascript を別のプロセスで動かす（出力は動いている間に読み続ける）
    private static func run(args: [String], timeout: TimeInterval = 120) async throws -> String {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<String, Error>) in
            DispatchQueue.global(qos: .utility).async {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
                p.arguments = ["-e", script] + args
                let output = Pipe(), errors = Pipe()
                p.standardOutput = output; p.standardError = errors
                do { try p.run() } catch { cont.resume(throwing: Problem.failed); return }
                let killer = DispatchWorkItem { if p.isRunning { p.terminate() } }
                DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: killer)
                let data = output.fileHandleForReading.readDataToEndOfFile()
                let err = String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
                p.waitUntilExit()
                killer.cancel()
                if p.terminationStatus == 0 { cont.resume(returning: String(decoding: data, as: UTF8.self)) }
                else if err.contains("-1743") { cont.resume(throwing: Problem.notAllowed) }
                else if p.terminationReason == .uncaughtSignal || err.contains("-1712") { cont.resume(throwing: Problem.timeout) }
                else { cont.resume(throwing: Problem.failed) }
            }
        }
    }
}
