import AppKit
import SwiftUI

/// 「AI に聞く」の窓（Windows 版 renderer/ai.html と同じ形）
struct AssistView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var scheme
    @State private var dropping = false

    var body: some View {
        @Bindable var store = store
        @Bindable var a = store.assist
        let p = scheme == .dark ? Palette.night : Palette.day
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                AISetupBox(compact: true)
                HStack(spacing: 8) {
                    Picker("モード", selection: $store.prefs.aiMode) {
                        ForEach(AssistMode.allCases, id: \.self) { Text($0.title).tag($0.rawValue) }
                    }
                    .pickerStyle(.segmented).labelsHidden().frame(width: 190)
                    Spacer()
                    Toggle(isOn: $store.prefs.aiPinned) { Image(systemName: store.prefs.aiPinned ? "pin.fill" : "pin") }
                        .toggleStyle(.button).help("ほかのアプリの上に出す")
                }
                Picker("授業", selection: $a.course) {
                    Text("自動（ページから探す）").tag("")
                    Text("指定しない").tag("-")
                    ForEach(courses, id: \.id) { Text($0.fullName).tag($0.fullName) }
                }
                .help("授業を選ぶと、その授業で習う考え方や用語に沿って答えます")
            }
            .padding(12)
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if a.history.isEmpty { intro }
                        ForEach(a.history) { EntryView(entry: $0, isLast: $0.id == a.history.last?.id) }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(12)
                }
                .onChange(of: a.history.last?.content) { proxy.scrollTo("end", anchor: .bottom) }
                .onChange(of: a.history.count) { proxy.scrollTo("end", anchor: .bottom) }
            }
            Divider()
            footer
        }
        .environment(\.palette, p)
        .foregroundStyle(p.ink)
        .background(p.background)
        .font(.system(.body, design: .rounded))
        .frame(minWidth: 340, minHeight: 420)
        .overlay {
            if dropping {
                RoundedRectangle(cornerRadius: 16).strokeBorder(p.accent, style: StrokeStyle(lineWidth: 3, dash: [8, 6]))
                    .background(p.background.opacity(0.85), in: RoundedRectangle(cornerRadius: 16))
                    .overlay { Label("ここに画像を落とすと聞けます", systemImage: "photo.badge.plus").font(.system(.title3, design: .rounded).weight(.semibold)) }
                    .padding(8).allowsHitTesting(false)
            }
        }
        .onDrop(of: [.image, .fileURL], isTargeted: $dropping, perform: drop)
    }

    /// 窓に落とした画像（画像ファイル・ブラウザの画像）で聞く
    private func drop(_ providers: [NSItemProvider]) -> Bool {
        guard let pr = providers.first else { return false }
        let a = store.assist
        if pr.canLoadObject(ofClass: NSImage.self) {
            _ = pr.loadObject(ofClass: NSImage.self) { obj, _ in
                guard let img = obj as? NSImage else { return }
                Task { @MainActor in if a.askImage(img, text: a.draft) { a.draft = "" } }
            }
            return true
        }
        _ = pr.loadObject(ofClass: NSURL.self) { obj, _ in
            guard let u = obj as? URL, let img = NSImage(contentsOf: u) else { return }
            Task { @MainActor in if a.askImage(img, text: a.draft) { a.draft = "" } }
        }
        return true
    }

    private var courses: [Course] {
        (store.moodle.value?.courses ?? []).filter { !store.hiddenCourseIDs.contains($0.id) }
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("わからない問題を、この Mac の中の AI に聞けます。").font(.system(.callout, design: .rounded).weight(.semibold))
            Text("・「画面から」：問題のところを囲むと、その部分を読みます（Safari や Chrome の Google フォームも）。どの画面からでも \(Assist.shortcutLabel) で始められます。")
            Text("・画像で聞く：写した画面（⌃⌘⇧4 など）を ⌘V で貼るか、画像をこの窓にドラッグします。")
            Text("・「このページから」：キャンパスハブのブラウザで開いている Moodle などのページを読みます。一部を選んでから押すと、そこだけ読みます。")
            Text("・「解き方」モードでは、ヒントと解き方のあとに答えを出します。答えは「答えを見る」を押すまで隠れます。")
            Text("AI はまちがえることがあります。授業や試験で AI を使ってよいかは、先生の指示に従ってください。送った画面や文は、この Mac の外には出ません。")
                .foregroundStyle(.secondary)
        }
        .font(.system(.caption, design: .rounded))
        .fixedSize(horizontal: false, vertical: true)
    }

    private var footer: some View {
        @Bindable var store = store
        @Bindable var a = store.assist
        return VStack(alignment: .leading, spacing: 8) {
            TextField("質問（書かなくても大丈夫）", text: $a.draft, axis: .vertical)
                .lineLimit(1...5)
                .modifier(SoftFieldStyle())
                .onSubmit(sendText)
            HStack(spacing: 6) {
                Button { a.askScreen(take()) } label: { Label("画面から", systemImage: "viewfinder") }
                    .buttonStyle(SoftButtonStyle()).disabled(a.busy)
                    .help("問題のところを囲んで聞く（\(Assist.shortcutLabel)）")
                Button { a.askPage(take()) } label: { Label("このページから", systemImage: "doc.text.magnifyingglass") }
                    .buttonStyle(SoftButtonStyle()).disabled(a.busy)
                Spacer()
                if a.busy {
                    Button { a.cancel() } label: { Label("止める", systemImage: "stop.fill") }.buttonStyle(PrimaryButtonStyle(destructive: true))
                } else {
                    Button(action: sendText) { Label("送る", systemImage: "paperplane.fill") }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(a.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            HStack(spacing: 8) {
                Toggle("よく考えてから答える", isOn: $store.prefs.aiThink).toggleStyle(.switch).controlSize(.mini)
                Spacer()
                if let m = a.nextModel { Text("モデル：\(LocalAI.title(of: m))").foregroundStyle(.secondary).lineLimit(1).fixedSize() }
                Button { a.reset() } label: { Label("新しい質問", systemImage: "plus") }
                    .buttonStyle(.borderless).disabled(a.history.isEmpty)
            }
            .font(.system(.caption, design: .rounded))
        }
        .padding(12)
    }

    private func take() -> String {
        defer { store.assist.draft = "" }
        return store.assist.draft
    }

    private func sendText() {
        let t = take()
        guard !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        store.assist.send(AssistTurn(text: t))
    }
}

/// やりとりの 1 つ
private struct EntryView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var entry: AssistEntry
    var isLast = false

    var body: some View {
        switch entry.role {
        case .user: user
        case .assistant: answer
        }
    }

    private var user: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if let d = entry.thumb, let img = NSImage(data: d) {
                Image(nsImage: img).resizable().scaledToFit().frame(maxWidth: 220, maxHeight: 160)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            if let page = entry.turn.page {
                Chip(text: "\(page.selected ? "選んだ部分" : "ページ「\(page.title.isEmpty ? page.host : page.title)」")（\(page.text.count) 字）", symbol: "doc.text")
            }
            if !entry.turn.text.isEmpty {
                Text(entry.turn.text).textSelection(.enabled)
            }
            if let c = entry.course { Chip(text: c, symbol: "book.closed", color: p.subtle) }
        }
        .padding(10)
        .background(p.tint, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private var answer: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "sparkles").foregroundStyle(p.accent)
                Text(entry.mode.title + (entry.model.map { "・\($0)" } ?? "")).font(.caption).foregroundStyle(p.subtle)
                Spacer()
                if entry.done, !entry.content.isEmpty {
                    Button {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(entry.content, forType: .string)
                    } label: { Image(systemName: "doc.on.doc") }.buttonStyle(.borderless).help("答えをコピー")
                }
            }
            if let n = entry.note { Text(n).font(.caption).foregroundStyle(p.warn) }
            if entry.content.isEmpty, !entry.done {
                TimelineView(.periodic(from: entry.started, by: 1)) { ctx in
                    HStack(spacing: 6) {
                        ProgressView().controlSize(.small)
                        Text(entry.waitingText(seconds: max(0, Int(ctx.date.timeIntervalSince(entry.started)))))
                            .font(.caption).foregroundStyle(p.subtle).monospacedDigit()
                    }
                }
            }
            AnswerBlocks(blocks: AnswerFormat.blocks(entry.content, explain: entry.mode == .explain), streaming: !entry.done)
            // 計算の道具で計算したもの（AI は式を立て、計算はアプリが正確に行った）
            if !entry.calcs.isEmpty {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(entry.calcs.enumerated()), id: \.offset) { _, c in
                            Text(c).font(.caption.monospaced()).textSelection(.enabled)
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                } label: {
                    Label("計算はアプリで正確に行いました（\(entry.calcs.count) 回）", systemImage: "checklist").font(.caption).foregroundStyle(p.subtle)
                }
            }
            // 最後の答えが終わっていて失敗していなければ、文字を打たずに続けて聞けるボタン
            if isLast, entry.done, !entry.content.isEmpty, entry.error == nil, !store.assist.busy {
                HStack(spacing: 6) {
                    ForEach(AssistPrompts.followUps, id: \.label) { f in
                        Button(f.label) { store.assist.send(AssistTurn(text: f.text)) }
                            .buttonStyle(SoftButtonStyle()).controlSize(.small)
                    }
                }
                .padding(.top, 2)
            }
            if let e = entry.error {
                Label(e, systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(p.alert)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(10)
        .background(p.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(p.line))
    }

}

/// 答えのかたまりを描く（答えの中も同じ描き方）
private struct AnswerBlocks: View {
    @Environment(\.palette) private var p
    var blocks: [AnswerFormat.Block]
    var streaming = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { i, b in
                switch b {
                case .heading(let t): Text(md(t)).font(.system(.headline, design: .rounded))
                case .text(let t): Text(md(t)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                case .answerLine(let t):
                    (Text("答え　").bold().foregroundStyle(p.accent) + Text(md(t))).textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                case .list(let ordered, let start, let items):
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(Array(items.enumerated()), id: \.offset) { n, item in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(ordered ? "\(start + n)." : "・").foregroundStyle(p.subtle).monospacedDigit()
                                Text(md(item)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                case .code(let t):
                    Text(t).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.tint.opacity(0.7), in: RoundedRectangle(cornerRadius: 8))
                case .answer(let t):
                    DisclosureGroup {
                        // 書いている途中の答えも、開くまでは見えない
                        AnswerBlocks(blocks: AnswerFormat.blocks(t, explain: false))
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 4)
                    } label: {
                        Text(streaming && i == blocks.count - 1 ? "答えを見る（書いています…）" : "答えを見る").fontWeight(.semibold)
                    }
                    .padding(8)
                    .background(p.tint.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
                }
            }
        }
    }

    /// **太字** などだけを読む（リンクは開かない）
    private func md(_ s: String) -> AttributedString {
        let s = AnswerFormat.plainMath(s)
        var a = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
        for r in a.runs where r.link != nil { a[r.range].link = nil }
        return a
    }
}

/// lisorizon-MLX とモデルを入れる案内（AI の窓と設定の両方で使う）
struct AISetupBox: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var compact: Bool
    @State private var confirm = false

    var body: some View {
        let a = store.assist
        let have = a.tiers.contains { $0.installed }
        Group {
            if let why = a.unsupported {
                message(why, symbol: "exclamationmark.triangle", color: p.warn)
            } else if let t = a.task, t.error == nil {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(progressText(t)).font(.callout)
                    if let n = t.percent { Text(verbatim: "\(n)%").font(.callout.monospacedDigit()).foregroundStyle(p.subtle) }
                }
            } else if let e = a.task?.error {
                VStack(alignment: .leading, spacing: 6) {
                    message(e, symbol: "exclamationmark.triangle", color: p.alert)
                    HStack {
                        Button("もう一度") { a.task = nil; confirm = true }.buttonStyle(SoftButtonStyle())
                        if a.installed { Button("lisorizon-MLX を開く") { a.openMLX() }.buttonStyle(SoftButtonStyle()) }
                        Button("閉じる") { a.task = nil }.buttonStyle(.borderless)
                    }
                }
            } else if !a.installed {
                VStack(alignment: .leading, spacing: 6) {
                    message("AI を使うには、lisorizon-MLX（この Mac の中で動く AI）のインストールをお願いします。ボタン 1 つで、lisorizon-MLX と、この Mac のメモリに合う返答用のモデルを入れます。", symbol: "sparkles", color: p.accent)
                    HStack {
                        Button("lisorizon-MLX を入れて使えるようにする") { confirm = true }.buttonStyle(PrimaryButtonStyle())
                        Button("配布ページ") { NSWorkspace.shared.open(LocalAI.releasesPage) }.buttonStyle(.borderless)
                    }
                }
            } else if !have {
                VStack(alignment: .leading, spacing: 6) {
                    message("返答に使うモデルがまだありません。この Mac のメモリに合うものを入れてください。", symbol: "shippingbox", color: p.accent)
                    Button("モデルを入れる") { confirm = true }.buttonStyle(PrimaryButtonStyle())
                }
            } else if !a.missingTiers.isEmpty, a.checked {
                Button("残りのモデルを入れる（\(a.missingTiers.map(\.title).joined(separator: "・"))）") { confirm = true }
                    .buttonStyle(SoftButtonStyle()).controlSize(.small)
            }
        }
        .alert(confirmTitle, isPresented: $confirm) {
            Button("入れる") { Task { await a.setupAll() } }
            Button("やめる", role: .cancel) {}
        } message: { Text(confirmMessage) }
    }

    private func message(_ s: String, symbol: String, color: Color) -> some View {
        Label { Text(s).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: symbol).foregroundStyle(color) }
            .font(.system(compact ? .callout : .body, design: .rounded))
    }

    private func progressText(_ t: Assist.Job) -> String {
        switch t.kind {
        case .install: t.phase == "install" ? "lisorizon-MLX を「アプリケーション」に入れています…" : "lisorizon-MLX を取ってきています…"
        case .start: "lisorizon-MLX を起こしています…"
        case .pull: "モデル \(t.model) を取ってきています…（大きいので、しばらくかかります）"
        }
    }

    private var confirmTitle: String {
        store.assist.installed ? "返答用のモデルを入れますか？" : "lisorizon-MLX を入れますか？"
    }

    private var confirmMessage: String {
        let a = store.assist
        let gb = a.missingTiers.reduce(0.0) { $0 + $1.gb }
        let models = a.missingTiers.map { "\($0.title)（\($0.label)・約 \(String(format: "%.1f", $0.gb)) GB）" }.joined(separator: "、")
        var s = a.installed ? "" : "GitHub から lisorizon-MLX を取ってきて、「アプリケーション」に入れます。そのあと、"
        s += models.isEmpty ? "lisorizon-MLX を起こします。" : "この Mac のメモリで動く返答用のモデル \(models) を、軽い順に取ってきます（合わせて約 \(String(format: "%.1f", gb)) GB）。最初の 1 つが入れば、残りを取っているあいだも聞けます。"
        return s
    }
}

/// 設定の「AI に聞く」
struct AISettingsCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p

    var body: some View {
        @Bindable var store = store
        let a = store.assist
        Card(title: "AI に聞く（lisorizon-MLX）", symbol: "sparkles") {
            Toggle("AI に聞くを使う", isOn: $store.prefs.aiEnabled)
            Text("課題のわからない問題を、この Mac の中で動く AI（lisorizon-MLX）に聞けます。画面の範囲を囲むか、キャンパスハブのブラウザのページを読んで聞きます。送った画面や文は、この Mac の外には出ません。やりとりは保存せず、アプリを終了すると消えます。")
                .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
            if store.prefs.aiEnabled {
                AISetupBox(compact: false)
                Text(statusText).font(.caption).foregroundStyle(p.subtle)
                VStack(alignment: .leading, spacing: 4) {
                    Text("返答用のモデル（聞くたびに、空いているメモリで動くいちばん賢いものを使います）")
                        .font(.system(.subheadline, design: .rounded).weight(.semibold))
                    ForEach(a.tiers) { t in
                        HStack(spacing: 8) {
                            Text("\(t.tier.title)（\(t.tier.label)・約 \(String(format: "%.1f", t.tier.gb)) GB）")
                            Spacer()
                            if t.installed { Chip(text: t.loaded ? "読み込み中" : "入っている", symbol: "checkmark", color: p.mint) }
                            else if t.wanted { Chip(text: "まだ入れていない", color: p.warn) }
                            else { Chip(text: "この Mac のメモリでは使わない", color: p.subtle) }
                        }
                        .font(.callout)
                    }
                }
                Picker("モード", selection: $store.prefs.aiMode) {
                    Text("答えだけ").tag(AssistMode.answer.rawValue)
                    Text("解き方（ヒント → 解き方 → 答え）").tag(AssistMode.explain.rawValue)
                }
                Toggle("よく考えてから答える（少し時間がかかります）", isOn: $store.prefs.aiThink)
                Toggle("AI の窓をほかのアプリの上に出す", isOn: $store.prefs.aiPinned)
                Text(a.shortcutOK == false
                     ? "どの画面からでも聞く近道（\(Assist.shortcutLabel)）は、ほかのアプリが使っているため使えません。窓の「画面から」を使ってください。"
                     : "どの画面からでも \(Assist.shortcutLabel) で、問題のところを囲んで聞けます。初めて使うときは、画面収録の許可が要ります。")
                    .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button { a.open() } label: { Label("AI に聞く を開く", systemImage: "sparkles") }.buttonStyle(PrimaryButtonStyle())
                    if a.installed { Button("lisorizon-MLX を開く") { a.openMLX() }.buttonStyle(SoftButtonStyle()) }
                }
                Text("AI はまちがえることがあります。授業や試験で AI を使ってよいかは、先生の指示に従ってください。")
                    .font(.caption).foregroundStyle(p.subtle).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var statusText: String {
        let a = store.assist
        if !a.checked { return "lisorizon-MLX を確かめています…" }
        if a.running { return "lisorizon-MLX：動いています" + (a.version.map { "（\($0)）" } ?? "") }
        if a.installed { return "lisorizon-MLX：止まっています（聞くときに、窓を出さずに起こします）" }
        return "lisorizon-MLX：入っていません"
    }
}
