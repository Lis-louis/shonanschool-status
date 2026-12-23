import SwiftUI

struct SettingsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    @State private var confirmReset = false
    @State private var confirmClear = false

    var body: some View {
        @Bindable var store = store
        Page(title: "設定", subtitle: "ログイン・表示・AI・アプリ", allowsTwo: false) {
            Picker("設定の種類", selection: $store.settingsTab) {
                ForEach(SettingsTab.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented).labelsHidden()

            switch store.settingsTab {
            case .login:
                Card(title: "ログイン情報", symbol: "person.badge.key") {
                    CredentialEditor(service: .moodle, title: store.prefs.sameCredentials ? "Moodle / Campus Square 共通" : "Moodle")
                    Toggle("Campus Squareも同じID・パスワードを使う", isOn: $store.prefs.sameCredentials)
                    if !store.prefs.sameCredentials {
                        Divider()
                        CredentialEditor(service: .campus, title: "Campus Square")
                    }
                    Text("""
                    ID・パスワードはこのMacのキーチェーンにだけ保存されます（iCloud同期なし）。\
                    使うのは、設定した大学の公式ログインページ（\(store.config.trustedDomain)）の入力欄に入れるときだけです。
                    """)
                    .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
                }
                .tourAnchor("login")

                Card(title: "ログインの動き", symbol: "wand.and.stars") {
                    Toggle("自動でログインする", isOn: $store.prefs.autoLogin)
                    Toggle("大学のページに鈴テーマの配色を重ねる（再起動で反映）", isOn: $store.prefs.themeOfficialPages)
                    Button("ログイン状態を消去（ログアウト）", role: .destructive) { confirmClear = true }
                        .buttonStyle(PrimaryButtonStyle(destructive: true))
                }

                Card(title: "使い方の案内", symbol: "safari") {
                    Text("はじめて使うときの案内（押しながら使い方を覚えられます）を、もう一度見られます。新しい版が出たときは、増えた機能を紹介します。")
                        .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
                    Toggle("新しい版で増えた機能を紹介する", isOn: $store.prefs.showWhatsNew)
                    Button { store.tour.start(full: true) } label: { Label("使い方の案内をもう一度見る", systemImage: "safari") }
                        .buttonStyle(PrimaryButtonStyle())
                }
            case .display:
                Card(title: "ホームに表示するもの", symbol: "square.grid.2x2") {
                    Toggle("今日のタスク（AI）", isOn: $store.prefs.showToday)
                    Toggle("今日の授業", isOn: $store.prefs.showTodayClasses)
                    Toggle("出席登録", isOn: $store.prefs.showAttendance)
                    Toggle("課題・締切", isOn: $store.prefs.showDeadlines)
                    Toggle("お知らせ", isOn: $store.prefs.showNotices)
                    Toggle("大学メール（AI）", isOn: $store.prefs.showMail)
                    Picker("締切の表示期間", selection: $store.prefs.deadlineWindowDays) {
                        Text("7日").tag(7); Text("14日").tag(14); Text("30日").tag(30)
                    }
                }

                Card(title: "通知", symbol: "bell.badge") {
                    Toggle("締切の通知", isOn: $store.prefs.notificationsEnabled).disabled(!DeadlineNotifier.isAvailable)
                    Picker("通知のタイミング", selection: $store.prefs.notifyHoursBefore) {
                        Text("1時間前").tag(1); Text("3時間前").tag(3); Text("12時間前").tag(12)
                        Text("24時間前").tag(24); Text("48時間前").tag(48)
                    }
                    .disabled(!store.prefs.notificationsEnabled)
                    if !DeadlineNotifier.isAvailable {
                        Text("通知は .app として起動したときだけ使えます（scripts/build-app.sh）。").font(.caption).foregroundStyle(p.subtle)
                    }
                }

                Card(title: "その他", symbol: "theatermasks") {
                    Toggle("起動の演出を出す", isOn: $store.prefs.showIntro)
                    Toggle("サンプルデータで表示を確認する", isOn: $store.prefs.useSampleData)
                }
            case .ai:
                AISettingsCard()

                FormReceiptCard()

                GmailSettingsCard()
            case .app:
                Card(title: "アプリ", symbol: "sparkles") {
                    HStack {
                        Text("バージョン \(AppUpdater.currentVersion)").frame(maxWidth: .infinity, alignment: .leading)
                        Button { Task { await store.updater.check(manual: true) } } label: {
                            Label("アップデートを確認", systemImage: "arrow.clockwise")
                        }
                        .buttonStyle(SoftButtonStyle())
                        .disabled(store.updater.state == .checking)
                    }
                    Text("新しいバージョンが出ると画面の上に知らせます。「インストーラーを開く」からダウンロードして入れるか、自分でビルドしている場合は、ターミナルで git pull と ./scripts/build-app.sh --install を実行すると更新できます（「自分で更新」で手順が開きます）。設定とログイン情報はそのまま引き継がれます。")
                        .font(.caption).foregroundStyle(p.subtle)
                }

                Card(title: "大学・URL", symbol: "building.columns") {
                    Field(title: "大学名", text: $store.config.universityName, isURL: false)
                    Field(title: "大学のドメイン（自動入力・アプリ内表示を許可）", text: $store.config.trustedDomain, isURL: false)
                    Field(title: "Moodle", text: $store.config.moodleBaseURL)
                    Field(title: "Campus Square ログイン", text: $store.config.campusSquare.login)
                    Field(title: "Campus Square ポータル", text: $store.config.campusSquare.portal)
                    Field(title: "時間割", text: $store.config.campusSquare.timetable)
                    Field(title: "休講・補講", text: $store.config.campusSquare.cancellations)
                    Field(title: "成績", text: $store.config.campusSquare.grades)
                    Field(title: "シラバス", text: $store.config.campusSquare.syllabus)
                    Field(title: "出席管理", text: $store.config.campusSquare.attendance)
                    Text("開くページが違う場合は、Campus Squareの「ブラウザ」で正しいページを開き、右上の「…」から設定できます。")
                        .font(.caption).foregroundStyle(p.subtle)
                    Button("URLを初期値に戻す") { confirmReset = true }.buttonStyle(SoftButtonStyle())
                }

                APISettingsCard()

                DiagnosticsCard()
            }
        }
        .toggleStyle(SwitchRowStyle())
        .tint(p.accent)
        .confirmationDialog("URLを初期値に戻しますか？", isPresented: $confirmReset) {
            Button("初期値に戻す", role: .destructive) { store.resetConfig() }
        }
        .confirmationDialog("Moodle・Campus Squareのログイン状態を消去しますか？（保存したID・パスワードは残ります）", isPresented: $confirmClear) {
            Button("消去する", role: .destructive) { Task { await store.clearSessions() } }
        }
    }
}

private struct Field: View {
    @Environment(\.palette) private var p
    var title: String
    @Binding var text: String
    var isURL = true

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(.caption, design: .rounded).weight(.semibold)).foregroundStyle(p.subtle)
            TextField(title, text: $text, prompt: Text(isURL ? "https://…" : ""))
                .autocorrectionDisabled()
                .softField()
            if isURL {
                let url = SafeURL.https(text)
                if url == nil {
                    Text("https:// で始まる正しいURLを入力してください").font(.caption).foregroundStyle(p.alert)
                } else if SafeURL.isPlaceholder(url) {
                    Text("仮の値です。大学の公式URLに置き換えてください。").font(.caption).foregroundStyle(p.warn)
                }
            }
        }
    }
}

private struct CredentialEditor: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var service: PortalService
    var title: String
    @State private var username = ""
    @State private var password = ""
    @State private var error: String?
    @State private var confirmDelete = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.ink)
                Spacer()
                if let saved = store.savedUsername[service] ?? nil {
                    Chip(text: "保存済み：\(saved)", symbol: "checkmark.seal.fill", color: p.ok)
                    Button("削除") { confirmDelete = true }.buttonStyle(SoftButtonStyle())
                } else {
                    Chip(text: "未保存", color: p.subtle)
                }
            }
            TextField("学籍番号（ユーザー名）", text: $username).autocorrectionDisabled().textContentType(.username).softField()
            SecureField("パスワード", text: $password).textContentType(.password).softField()
                .onSubmit(save)
            HStack {
                Button("キーチェーンに保存", action: save).buttonStyle(PrimaryButtonStyle())
                    .disabled(username.isEmpty || password.isEmpty)
                if let error { Text(error).font(.caption).foregroundStyle(p.alert) }
            }
        }
        .confirmationDialog("保存した「\(title)」のID・パスワードを削除しますか？（自動ログインができなくなります）", isPresented: $confirmDelete) {
            Button("削除する", role: .destructive) { store.deleteCredentials(for: service) }
        }
    }

    private func save() {
        error = store.saveCredentials(username: username, password: password, for: service)
        if error == nil { password = ""; username = "" }
    }
}

private struct DiagnosticsCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    @State private var expanded = false

    var body: some View {
        let entries = store.diagnostics.suffix(expanded ? 200 : 25)
        Card(title: "接続の診断", symbol: "stethoscope", trailing: "\(store.diagnostics.count)件") {
            Text("うまく読み込めないときは、ここに「どこで止まったか」が出ます。ID・パスワードは記録しません。")
                .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
            if entries.isEmpty {
                StatusMessage(kind: .info, message: "まだ記録はありません。「更新」を押してください。")
            }
            ForEach(Array(entries)) { e in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: e.ok ? "checkmark.circle" : "xmark.octagon.fill").foregroundStyle(e.ok ? p.ok : p.alert).font(.caption)
                    Text(e.time.formatted(.dateTime.hour().minute().second())).font(.caption2.monospacedDigit()).foregroundStyle(p.subtle)
                    Text(e.service).font(.caption.bold()).foregroundStyle(p.accent)
                    Text(e.message).font(.caption).foregroundStyle(e.ok ? p.ink : p.alert).textSelection(.enabled)
                }
            }
            HStack {
                Button(expanded ? "最近のものだけ" : "すべて表示") { expanded.toggle() }.buttonStyle(SoftButtonStyle())
                Button("コピー") {
                    let text = store.diagnostics.map { "\($0.time.formatted(.dateTime.hour().minute().second())) [\($0.service)] \($0.ok ? "OK" : "NG") \($0.message)" }
                        .joined(separator: "\n")
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                    store.toast = "診断ログをコピーしました"
                }.buttonStyle(SoftButtonStyle())
            }
        }
    }
}


/// 外のアプリ向けの API（LocalAPI.swift）。鍵は作ったときに一度だけ見せる
private struct APISettingsCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    @State private var newName = ""
    @State private var shown: (name: String, token: String)?
    @State private var revoke: LocalAPI.Token?

    var body: some View {
        @Bindable var store = store
        Card(title: "外のアプリとつなぐ（API）", symbol: "point.3.connected.trianglepath.dotted") {
            Toggle("API を使う", isOn: $store.prefs.apiEnabled)
            Toggle("同じ Wi-Fi の中のほかの端末からも使えるようにする", isOn: $store.prefs.apiLAN).disabled(!store.prefs.apiEnabled)
            HStack {
                Text("ポート")
                TextField("ポート", value: $store.prefs.apiPort, format: .number.grouping(.never)).frame(width: 90)
            }
            .disabled(!store.prefs.apiEnabled)
            if let err = store.apiServer.lastError {
                Text(err).font(.caption).foregroundStyle(.orange)
            } else if let r = store.apiServer.running {
                Text("動いています：\(r.lan ? "この Mac と、同じ Wi-Fi の中の端末" : "この Mac の中だけ")（http://\(r.lan ? "この Mac のアドレス" : "127.0.0.1"):\(r.port)/v1/）")
                    .font(.caption).foregroundStyle(p.subtle)
            }
            Text("""
            同じ Mac（広げても同じ Wi-Fi の中）のアプリが、キャンパスハブの読んだ時間割・課題・休講・お知らせを読めるようにします。\
            インターネットからは届きません。使うには下で作る「鍵」が要ります。ID・パスワードは渡しません。使い方は API.md にあります。
            """)
            .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)

            Divider()
            Text("鍵").font(.system(.subheadline, design: .rounded).weight(.semibold))
            let _ = store.apiTokensRevision
            ForEach(store.apiTokens) { t in
                HStack {
                    Image(systemName: "key").foregroundStyle(p.subtle)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.name)
                        Text("作った日 \(t.created.formatted(date: .abbreviated, time: .omitted))・最後に使った \(t.lastUsed.map { $0.formatted(date: .abbreviated, time: .shortened) } ?? "まだ")")
                            .font(.caption).foregroundStyle(p.subtle)
                    }
                    Spacer()
                    Button("取り消す", role: .destructive) { revoke = t }.buttonStyle(.borderless)
                }
            }
            HStack {
                TextField("つなぐアプリの名前（例：personal-suzu）", text: $newName)
                Button("鍵を作る") {
                    let name = newName.trimmingCharacters(in: .whitespaces)
                    shown = (name.isEmpty ? "名前なし" : name, store.issueAPIToken(name: name))
                    newName = ""
                }
                .buttonStyle(SoftButtonStyle())
            }
            if let s = shown {
                VStack(alignment: .leading, spacing: 6) {
                    Text("「\(s.name)」の鍵（この画面を離れると、もう見られません）").font(.caption.weight(.semibold))
                    Text(s.token).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
                    HStack {
                        Button("写す") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s.token, forType: .string) }
                            .buttonStyle(SoftButtonStyle())
                        Button("閉じる") { shown = nil }.buttonStyle(.borderless)
                    }
                }
                .padding(10)
                .background(p.accent.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            }

            Divider()
            Text("時限の時刻（時間割に時刻が書かれていないとき、API で使います）").font(.system(.subheadline, design: .rounded).weight(.semibold))
            ForEach(1...7, id: \.self) { n in
                HStack {
                    Text("\(n) 限").frame(width: 44, alignment: .leading)
                    // 空の欄に「09:00-10:30」と薄く出すと、どの時限もその時刻に見えるので「未設定」にする
                    TextField("", text: Binding(
                        get: { store.prefs.periodTimes[String(n)] ?? "" },
                        set: { v in
                            let t = v.trimmingCharacters(in: .whitespaces)
                            if t.isEmpty { store.prefs.periodTimes.removeValue(forKey: String(n)) } else { store.prefs.periodTimes[String(n)] = t }
                        }), prompt: Text("未設定（例 09:00-10:30）"))
                    .frame(width: 200)
                }
            }
        }
        .confirmationDialog("「\(revoke?.name ?? "")」の鍵を取り消しますか？このアプリはもう読めなくなります。", isPresented: Binding(get: { revoke != nil }, set: { if !$0 { revoke = nil } })) {
            Button("取り消す", role: .destructive) { if let t = revoke { store.revokeAPIToken(t.id) }; revoke = nil }
        }
    }
}
