import SwiftUI

/// 設定：Google フォームの提出確認（Mac の「メール」から控えを読む）
struct FormReceiptCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p

    var body: some View {
        @Bindable var store = store
        Card(title: "Google フォームの提出確認", symbol: "checkmark.rectangle.stack") {
            Toggle("Mac の「メール」から控えを読んで、回答済みか確かめる", isOn: $store.prefs.appleMailReceipts)
                .onChange(of: store.prefs.appleMailReceipts) { _, on in if on { Task { await store.formCheck.run() } } }
            Text("""
            読むのは、受信箱にある Google フォームの「回答のコピー」のメールだけです。残すのは課題名・授業・回答した日時・どのフォームかだけで、\
            回答の中身は残しません。メールを送ったり消したりもしません。控えの届かないフォームは「提出は未確認」のままになります。
            """)
            .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
            if store.prefs.appleMailReceipts, let m = store.formCheck.message {
                Text(m).font(.caption).foregroundStyle(store.formCheck.failed ? p.alert : p.subtle).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
