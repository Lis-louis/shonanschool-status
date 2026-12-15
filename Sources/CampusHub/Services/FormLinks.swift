import Foundation

/// フォームの URL → ID。短い URL（forms.gle）は転送先だけを見る（フォームのページは開かない）
enum FormLinks {
    static func resolve(_ url: URL) async -> String? {
        if let id = FormMatch.formID(url.absoluteString) { return id }
        guard url.scheme == "https", url.host()?.lowercased() == "forms.gle" else { return nil }
        let d = Redirect()
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpShouldHandleCookies = false
        let s = URLSession(configuration: .ephemeral, delegate: d, delegateQueue: nil)
        defer { s.finishTasksAndInvalidate() }
        guard let (_, res) = try? await s.data(for: req) else { return nil }
        let to = (res as? HTTPURLResponse)?.value(forHTTPHeaderField: "Location") ?? res.url?.absoluteString ?? ""
        return FormMatch.formID(to)
    }

    /// 転送には付いていかない（行き先は答えの Location で分かる）
    private final class Redirect: NSObject, URLSessionTaskDelegate, Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }
}
