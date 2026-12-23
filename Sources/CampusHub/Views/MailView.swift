import SwiftUI

// AI（lisorizon-MLX）を使う人向けの画面：メール・今日のタスク・AI を入れてもらう案内・Gmail の設定。
// Windows 版 renderer/app.js の mailView・todayCard・aiInvite・gmailSettings と同じ内容。

/// メール（AI を使えるときだけ）
struct MailPage: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    @State private var filter: MailCategory?
    @State private var schoolOnly = true

    var body: some View {
        let smart = store.smart
        Page(title: "メール", subtitle: "大学のGmailを AI が読んで整理") {
            SampleBanner()
            if !smart.ready {
                AIInviteCard(what: "メールの整理")
            } else {
                if smart.working {
                    StatusMessage(kind: .loading, message: "AI がメールを読んでいます…（のこり \(smart.pending)通）")
                } else if let e = smart.workError {
                    StatusMessage(kind: .error, message: "AI がメールを読めませんでした：\(e)", retry: true)
                }
                switch smart.mailView {
                case .loading: StatusMessage(kind: .loading, message: "メールから読み込み中…")
                case .failed(let m): StatusMessage(kind: .error, message: m, retry: true)
                case .notConfigured(let m): guide(m)
                case .loaded(let snap): content(snap)
                }
            }
        }
    }

    private func guide(_ message: String) -> some View {
        Card(title: "Gmailとの連携", symbol: "envelope.badge") {
            StatusMessage(kind: .notConfigured, message: message)
            Text("大学メールは Google Workspace（Gmail）です。Google公式のログイン（ブラウザ）で読み取り専用の許可を出すと、メールを取得し、AI が内容ごとに整理します。")
                .font(.caption).foregroundStyle(p.subtle)
            HStack {
                Button("設定を開く") { store.openSettings(.ai) }.buttonStyle(PrimaryButtonStyle())
                Button("Gmailを開く") { NSWorkspace.shared.open(URL(string: MailConfig.webURL)!) }.buttonStyle(SoftButtonStyle())
            }
        }
    }

    @ViewBuilder private func content(_ snap: MailSnapshot) -> some View {
        let school = snap.messages.filter(\.isFromSchool)
        let counts = Dictionary(grouping: snap.messages.compactMap { $0.ai?.category }, by: { $0 }).mapValues(\.count)
        let overdueN = snap.messages.filter { $0.ai?.overdue == true }.count
        let mailTodos = store.todos().filter { $0.source == .mail }
        let items = snap.messages.filter { m in
            (filter == nil || m.ai?.category == filter) && (!schoolOnly || m.isFromSchool || m.ai?.category == .moodle)
        }
        Columns {
        Card(title: "学校から届いていること", symbol: "sparkles", trailing: snap.email) {
            HStack {
                stat(school.count, "大学から", p.accent)
                stat(school.filter(\.unread).count, "うち未読", p.accent)
                stat(counts[.action] ?? 0, "要対応", (counts[.action] ?? 0) > 0 ? p.alert : p.accent)
                stat(overdueN, "督促・未完了", overdueN > 0 ? p.alert : p.accent)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    chip(nil, "すべて", snap.messages.count)
                    ForEach(MailCategory.allCases.filter { counts[$0] != nil }, id: \.self) { c in chip(c, c.label, counts[c] ?? 0) }
                }
            }
        }
        Card(title: "メールで見つけたやること", symbol: "checklist", trailing: "\(mailTodos.count)件") {
            if mailTodos.isEmpty { StatusMessage(kind: .info, message: "メールで見つけたやることはありません。") }
            ForEach(mailTodos) { TodoRow(item: $0) }
        }
        } right: {
        Card(title: filter?.label ?? "メール一覧", symbol: filter?.symbol ?? "tray", trailing: "\(items.count)通") {
            Toggle("大学・Moodleからのメールだけ", isOn: $schoolOnly).toggleStyle(SwitchRowStyle()).tint(p.accent)
            if items.isEmpty { StatusMessage(kind: .info, message: "該当するメールはありません。") }
            ForEach(items.prefix(80)) { MailRow(mail: $0) }
            Text("検索条件：\(store.config.mail.searchQuery)").font(.caption2).foregroundStyle(p.subtle)
        }
        }
    }

    private func stat(_ v: Int, _ label: String, _ color: Color) -> some View {
        VStack(spacing: 2) {
            Text(verbatim: "\(v)").font(.system(size: 24, weight: .bold, design: .rounded)).foregroundStyle(color)
            Text(label).font(.caption).foregroundStyle(p.subtle)
        }.frame(maxWidth: .infinity)
    }

    private func chip(_ c: MailCategory?, _ label: String, _ n: Int) -> some View {
        let on = filter == c
        let color = c == .action ? p.alert : p.accent
        return Button { filter = c } label: {
            Text(verbatim: "\(label) \(n)").font(.system(.caption, design: .rounded).weight(.bold))
                .padding(.horizontal, 10).padding(.vertical, 5)
                .foregroundStyle(on ? .white : color)
                .background(on ? color : color.opacity(0.13), in: Capsule())
        }.buttonStyle(.plain)
    }
}

/// メールの 1 行（押すと開いて、Gmail で開くボタンと分類の理由を出す）
struct MailRow: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var mail: MailMessage
    @State private var open = false

    var body: some View {
        let a = mail.ai
        let cat = a?.category
        let color: Color = cat == .action ? p.alert : cat == .classChange ? p.warn : p.accent2
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: cat?.symbol ?? "sparkles").foregroundStyle(color).frame(width: 18)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(mail.subject).font(.system(.callout, design: .rounded).weight(mail.unread ? .bold : .regular))
                            .lineLimit(open ? nil : 1).foregroundStyle(p.ink).multilineTextAlignment(.leading)
                        Spacer()
                        Text(mail.date.formatted(.dateTime.month().day().locale(jaLocale))).font(.caption).foregroundStyle(p.subtle)
                    }
                    HStack(spacing: 6) {
                        Text(mail.from).font(.caption).foregroundStyle(p.subtle).lineLimit(1)
                        if mail.unread { Chip(text: "未読", color: p.accent) }
                        if a?.overdue == true { Chip(text: "督促・未完了？", color: p.alert) }
                        if let d = a?.due { Chip(text: "期限 " + d.formatted(.dateTime.month().day().locale(jaLocale)), color: p.alert) }
                        if a == nil { Chip(text: "AI が読んでいます", color: p.subtle) }
                        else if a?.failed == true { Chip(text: "AI が読めませんでした", color: p.subtle) }
                    }
                    if let s = a?.summary, !s.isEmpty {
                        Label(s, systemImage: "sparkles").font(.caption).foregroundStyle(p.accent)
                    } else if !open {
                        Text(mail.snippet).font(.caption).foregroundStyle(p.subtle).lineLimit(1)
                    }
                    if let t = a?.todo, !t.isEmpty {
                        Label(t, systemImage: "checklist").font(.caption.weight(.bold)).foregroundStyle(p.alert)
                    }
                }
                Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2).foregroundStyle(p.subtle).padding(.top, 4)
            }
            .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "押すと閉じます" : "押すと中身を開きます")
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    Text(mail.snippet).font(.caption).foregroundStyle(p.subtle).textSelection(.enabled)
                    Text("分類：\(cat?.label ?? "AI が読んでいます")（AI が本文を読んで付けました。まちがえることがあります）")
                        .font(.caption2).foregroundStyle(p.accent)
                    Button("Gmailで開く") { if let u = store.gmailURL(for: mail) { NSWorkspace.shared.open(u) } }
                        .buttonStyle(SoftButtonStyle())
                }
                .padding(.leading, 28)
            }
        }
        .padding(8)
        .background(cat == .action ? p.alert.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// 今日のタスク：順番はアプリが決め（TodayPlan）、AI がひとこと添える
struct TodayCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p

    var body: some View {
        let now = Date.now
        let items = TodayPlan.pick(store.todos(now: now, thisWeek: true), now: now)
        let t = store.smart.today
        let fresh = t.key == TodayPlan.key(items, now: now)
        let slots = TodayPlan.slots(store.campus.value?.timetable, periodTimes: store.prefs.periodTimes, now: now)
        Card(title: "今日の優先タスク", symbol: "sparkles", tint: items.contains { ($0.tier ?? 9) <= 1 } ? p.alert : nil, trailing: "\(items.count)件") {
            if store.moodle.isLoading {
                StatusMessage(kind: .loading, message: "Moodleから読み込み中…")
            } else if items.isEmpty {
                StatusMessage(kind: .info, message: "今日やるとよいことは見つかっていません。ゆっくり休んでね。")
            } else {
                Text("急ぐ順に並べています（期限切れ・24 時間以内 → 3 日以内 → もう出せるもの → そのほか）。").font(.caption).foregroundStyle(p.subtle)
                if fresh && !t.summary.isEmpty {
                    Label(t.summary, systemImage: "sparkles").font(.system(.callout, design: .rounded).weight(.bold)).foregroundStyle(p.accent)
                        .padding(.horizontal, 10).padding(.vertical, 6)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.accent.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                } else if t.loading || !fresh {
                    HStack(spacing: 6) { ProgressView().controlSize(.small); Text("AI がひとことを考えています…").font(.caption).foregroundStyle(p.subtle) }
                }
                if !slots.isEmpty {
                    Label("今日の空き時間：" + slots.map { "\($0.start.formatted(.dateTime.hour().minute().locale(jaLocale)))〜\($0.end.formatted(.dateTime.hour().minute().locale(jaLocale)))" }.joined(separator: "、"),
                          systemImage: "clock").font(.caption).foregroundStyle(p.subtle)
                }
                ForEach(Array(items.enumerated()), id: \.element.id) { i, x in TodoRow(item: x, tip: fresh ? t.tips[x.id] : nil, rank: i + 1) }
                if fresh, let e = t.error {
                    Text("AI のひとことを作れませんでした（\(e)）。順番はアプリが決めています。").font(.caption).foregroundStyle(p.subtle)
                }
            }
            Button { store.smart.makeToday(force: true) } label: { Label("ひとことを作り直す", systemImage: "arrow.clockwise") }
                .buttonStyle(SoftButtonStyle()).disabled(t.loading)
        }
        .tourAnchor("today")
    }
}

/// AI を使えないとき：メール・今日のタスクの代わりに、lisorizon-MLX を入れてもらう案内
struct AIInviteCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var what: String

    var body: some View {
        Card(title: "\(what)（AI）", symbol: "sparkles") {
            Text("\(what)は、この Mac の中で動く AI（lisorizon-MLX）が読んで作ります。lisorizon-MLX と返答用のモデルを入れると使えます（無料。問題やメールは Mac の外に出ません）。")
                .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
            if store.prefs.aiEnabled {
                AISetupBox(compact: true)
            } else {
                Button("AI に聞くをオンにする") { store.prefs.aiEnabled = true }.buttonStyle(PrimaryButtonStyle())
            }
            Button("くわしく（設定）") { store.openSettings(.ai) }.buttonStyle(SoftButtonStyle())
        }
    }
}

/// メール（Gmail）の連携。AI を使えるときだけ設定できる
struct GmailSettingsCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    @State private var clientID = ""
    @State private var secret = ""
    @State private var error: String?
    @State private var editing = false
    @State private var confirmSignOut = false

    var body: some View {
        @Bindable var store = store
        let s = store.smart
        Card(title: "メール（Gmail）", symbol: "envelope.badge") {
            if !s.ready {
                Text("大学メールの整理・フォームの回答確認・今日のタスクは、AI（lisorizon-MLX）を入れると使えます。上の「AI に聞く」から入れてください。")
                    .font(.caption).foregroundStyle(p.subtle)
            } else {
                HStack {
                    Text("状態").font(.caption).foregroundStyle(p.subtle)
                    Spacer()
                    if s.googleSignedIn { Chip(text: "連携中", symbol: "checkmark.seal.fill", color: p.ok) }
                    else if s.googleClientReady { Chip(text: "ログイン待ち", color: p.warn) }
                    else { Chip(text: "未設定", color: p.subtle) }
                }
                TextField("大学のメールアドレス（ログイン時の候補）", text: $store.config.mail.address).textFieldStyle(.roundedBorder)
                if !s.googleClientReady || editing {
                    Text("① Google Cloud で OAuth クライアント（種類：デスクトップアプリ）を作り、IDとシークレットを入れてください。作り方は README の「メール（Gmail）の連携手順」にあります。")
                        .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
                    TextField("クライアントID（….apps.googleusercontent.com）", text: $clientID).textFieldStyle(.roundedBorder)
                    SecureField("クライアントシークレット", text: $secret).textFieldStyle(.roundedBorder)
                    HStack {
                        Button("保存") {
                            error = s.saveClient(id: clientID, secret: secret)
                            if error == nil { clientID = ""; secret = ""; editing = false }
                        }.buttonStyle(PrimaryButtonStyle()).disabled(clientID.isEmpty || secret.isEmpty)
                        Button("Google Cloud を開く") { NSWorkspace.shared.open(URL(string: "https://console.cloud.google.com/apis/credentials")!) }
                            .buttonStyle(SoftButtonStyle())
                        Button("作り方（README）") { NSWorkspace.shared.open(Self.readme) }.buttonStyle(SoftButtonStyle())
                    }
                    if let error { Text(error).font(.caption).foregroundStyle(p.alert) }
                } else {
                    HStack {
                        Text("クライアントID").font(.caption).foregroundStyle(p.subtle)
                        Text(store.config.mail.googleClientID).font(.caption2).lineLimit(1).truncationMode(.middle)
                        Spacer()
                        Button("変更") { editing = true }.buttonStyle(SoftButtonStyle())
                    }
                }
                HStack {
                    if s.googleSignedIn {
                        Button("連携を解除") { confirmSignOut = true }.buttonStyle(SoftButtonStyle())
                    } else if s.googleBusy {
                        ProgressView().controlSize(.small)
                        Text("ブラウザでログインしてください…（5 分で時間切れになります）").font(.caption)
                    } else {
                        Button("② Googleでログイン") { Task { await s.signIn() } }.buttonStyle(PrimaryButtonStyle()).disabled(!s.googleClientReady)
                    }
                }
                TextField("取得するメールの条件（Gmailの検索と同じ書き方）", text: $store.config.mail.searchQuery).textFieldStyle(.roundedBorder)
                Text("読み取り専用（gmail.readonly）です。大学・Moodle からのメールは、AI（lisorizon-MLX）が本文を読んで「何のメールか・すること・期限」をまとめます。Google フォームの「回答のコピー」メールで、フォームの課題を「回答済み」にします。本文と AI の結果はこの Mac のメモリの中だけで使い、保存しません。ログインはGoogleの公式ページ（既定のブラウザ）で行い、アプリはGoogleのパスワードを扱いません。")
                    .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
            }
        }
        .confirmationDialog("Gmail との連携を解除しますか？（もう一度読むには、Google でログインし直します）", isPresented: $confirmSignOut) {
            Button("連携を解除", role: .destructive) { Task { await s.signOut() } }
        }
    }

    static let readme = URL(string: "https://github.com/Lis-louis/shonanschool-status/blob/main/README.ja.md#%E3%83%A1%E3%83%BC%E3%83%ABgmail%E3%81%AE%E9%80%A3%E6%90%BA%E6%89%8B%E9%A0%86")!
}
