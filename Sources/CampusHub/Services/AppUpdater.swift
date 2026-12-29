import AppKit
import Foundation
import Sparkle

/// アプリの自動更新（Mac 版）。Sparkle が Release の appcast.xml を見て、新しい版を裏でダウンロードする。
/// 準備ができたら画面の上に知らせ、「更新する」で入れ替えて開き直す。押さずに終了しても入れ替わる（Windows 版と同じ）。
/// 入れ替えに許可が要る場所にあるときは、Sparkle が画面を出して Mac の許可を求める。
/// 受け取ったものは、Info.plist の SUPublicEDKey と対になる鍵の署名で確かめる。出し方は scripts/publish_mac_update.sh。
/// 送るのは GitHub への普通の問い合わせだけで、ID・パスワード・読み取った内容は送らない。
@MainActor
@Observable
final class AppUpdater: NSObject, SPUUpdaterDelegate {
    /// 入れ替えの準備ができた新しい版
    private(set) var ready: String?
    /// 「あとで」を押した版（同じ版の表示は出さない）
    var hiddenVersion: String?

    @ObservationIgnored weak var store: AppStore?
    @ObservationIgnored private var replace: (() -> Void)?
    @ObservationIgnored private lazy var controller = SPUStandardUpdaterController(startingUpdater: false, updaterDelegate: self, userDriverDelegate: nil)

    /// Info.plist の版（scripts/build-app.sh が windows/package.json の version を入れる）
    static var currentVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "開発版"
    }

    /// .app として起動したときだけ（`swift run` の開発中は確認しない）
    static var isEnabled: Bool { Bundle.main.bundleURL.pathExtension == "app" }

    var showsBanner: Bool { ready != nil && hiddenVersion != ready }

    func start() {
        guard Self.isEnabled else { return }
        controller.startUpdater()
        // 3 時間ごと（Info.plist）に加えて、起動して 10 秒後にも確かめる（起動直後は読み込みを優先する）
        Task {
            try? await Task.sleep(for: .seconds(10))
            let updater = controller.updater
            if updater.automaticallyChecksForUpdates, !updater.sessionInProgress { updater.checkForUpdatesInBackground() }
        }
    }

    /// 自分で確かめる。結果は Sparkle の画面に出る。もう準備ができていれば、知らせを出し直す
    func check() {
        guard Self.isEnabled else {
            store?.toast = "開発中の起動（swift run）ではアップデートを確認しません"
            return
        }
        if ready != nil { hiddenVersion = nil } else { controller.checkForUpdates(nil) }
    }

    func install() { replace?() }

    func updater(_ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem, immediateInstallationBlock: @escaping () -> Void) -> Bool {
        replace = immediateInstallationBlock
        ready = item.displayVersionString
        store?.diag("アプリ", "新しいバージョン \(item.displayVersionString) の準備ができました")
        // 確かめる試験用：open … --args -installUpdateWhenReady YES
        if UserDefaults.standard.bool(forKey: "installUpdateWhenReady") { install() }
        return true
    }
}
