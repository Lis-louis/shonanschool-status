import Foundation
import Security

struct Credentials: Codable, Sendable, Equatable {
    var username: String
    var password: String
}

/// 画面の書き出し（Tests の SnapshotTests）の間は、本物のキーチェーンを読まない・書かない・消さない
enum KeychainGuard {
    static let off = ProcessInfo.processInfo.environment["CAMPUSHUB_SNAPSHOT"] != nil
}

/// ID・パスワードを macOS キーチェーンに保存する。
/// - このMacのロック解除中だけ読める（`WhenUnlockedThisDeviceOnly`：iCloud同期・バックアップ移行されない）
/// - 画面やログには出さない。使うのは公式ログインページの入力欄へ入れるときだけ
enum CredentialStore {
    private static let service = "local.campushub.credentials"

    private static func query(_ s: PortalService) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: s.rawValue]
    }

    @discardableResult
    static func save(_ c: Credentials, for s: PortalService) -> Bool {
        guard !KeychainGuard.off, let data = try? JSONEncoder().encode(c) else { return false }
        delete(s)
        var q = query(s)
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        q[kSecAttrLabel as String] = "キャンパスハブ（\(s.label)）"
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func read(_ s: PortalService) -> Credentials? {
        guard !KeychainGuard.off else { return nil }
        var q = query(s)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: data)
    }

    static func delete(_ s: PortalService) {
        guard !KeychainGuard.off else { return }
        SecItemDelete(query(s) as CFDictionary)
    }
}

/// 0.3.x までのメール連携が保存した Google の情報（クライアントシークレット・リフレッシュトークン）。消すためだけに残している。
enum LegacyGoogleSecrets {
    /// 残っていなければ true（もともと無い場合も含む）
    static func deleteAll() -> Bool {
        guard !KeychainGuard.off else { return true }
        let statuses = ["clientSecret", "refreshToken"].map { key in
            SecItemDelete([kSecClass as String: kSecClassGenericPassword,
                           kSecAttrService as String: "local.campushub.google",
                           kSecAttrAccount as String: key] as CFDictionary)
        }
        return statuses.allSatisfy { $0 == errSecSuccess || $0 == errSecItemNotFound }
    }
}
