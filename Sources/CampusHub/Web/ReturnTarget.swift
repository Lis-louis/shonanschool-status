import Foundation

/// ログインが切れているときに押したリンクへ、ログインのあとで戻るための覚え書き（Windows 版 return-target.js と同じ）。
/// キャンパススクエアは、未ログインで各ページを直接開くと「認証エラー」→ ポータルのログイン画面に移し、
/// ログイン後はポータルのトップに出る（押したページには戻らない。2026-12-14 確認）。
struct ReturnTarget {
    /// 押してからこの時間のうちにログイン画面が出たら、そのリンクのためのログインとみなす
    static let loginWithin: TimeInterval = 60
    /// 手で入力する人のために待つ時間
    static let expires: TimeInterval = 300

    let url: URL
    let at: Date
    private var sawLogin = false
    private var done = false

    init(url: URL, at: Date = .now) { self.url = url; self.at = at }

    /// 目的のページに着いているか（ポータルのトップはクエリの有無を区別しない）
    func isAt(_ page: URL?) -> Bool {
        guard let page, let a = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let b = URLComponents(url: page, resolvingAgainstBaseURL: false) else { return false }
        func path(_ c: URLComponents) -> String {
            var s = c.path
            while s.hasSuffix("/") { s.removeLast() }
            return s
        }
        guard a.host?.lowercased() == b.host?.lowercased(), path(a) == path(b) else { return false }
        if a.path.hasSuffix("/portal.do") { return true }
        // キャンパススクエアは、開けると URL を _flowExecutionKey だけの形に書き換える（2026-12-14 確認）
        let names = Set((b.queryItems ?? []).map(\.name))
        if a.path.hasSuffix("/campussquare.do"), !names.contains("_flowId"), names.contains("_flowExecutionKey") { return true }
        return (a.queryItems ?? []).allSatisfy { q in b.queryItems?.contains { $0.name == q.name && $0.value == q.value } ?? false }
    }

    /// ページを読み終わるたびに呼ぶ。開き直すページがあれば返す（一度だけ）
    mutating func step(page: URL?, title: String, isLogin: Bool, now: Date = .now) -> URL? {
        if done { return nil }
        if now.timeIntervalSince(at) > (sawLogin ? Self.expires : Self.loginWithin) { done = true; return nil }
        if isLogin { sawLogin = true; return nil }
        if title.contains("認証エラー") { return nil } // このあとログイン画面に移る
        if isAt(page) { done = true; return nil }
        guard sawLogin else { return nil }
        done = true
        return page?.host()?.lowercased() == url.host()?.lowercased() ? url : nil
    }
}
