<p align="center">
  <img src="packaging/AppIcon-1024.png" width="128" alt="キャンパスハブ アイコン">
</p>

<h1 align="center">キャンパスハブ — 湘南工科大学の Moodle・Campus Square を1つに</h1>

<p align="center">
  <a href="README.md">English</a> | <b>日本語</b>
</p>

<p align="center">
  Moodle の課題・締切、Campus Square の時間割・休講を、1つの画面にまとめる Mac / Windows アプリ。<br>
  見た目は「鈴」と同じ配色・部品で、鈴の画像を使っています。
</p>

---

## 特徴

- **1つの画面にまとめる**：今日の授業、やること（Moodle の未完了課題）、お知らせをホーム画面に表示
- **カレンダー**：毎週の時間割・Moodle の予定・締切を、月表示で日ごとに表示
- **自動ログイン**：保存した ID・パスワードを公式のログインページに入力するだけ。ログイン画面を自作・模倣しない
- **アプリ内ブラウザ**：教材のダウンロード、課題ファイルのアップロードに対応。大学のドメイン外のリンクは既定のブラウザで開く
- **それぞれの OS 向け**：Mac 版は SwiftUI、Windows 版は Electron（`windows/`）。画面と読み取り方は同じ
- **安全第一**：パスワードは OS の安全な保存場所（キーチェーン／DPAPI）だけに保存。読み取った内容はファイルに残さない
- **起動の演出**：起動すると lisorizon のロゴの演出が流れ、そのままアプリに入る（クリックで飛ばせる。**設定 → その他** で出さないようにもできる）
- **星と花びらの背景**：全画面の後ろで、起動の演出と同じ星と花びらが動く（ほかのアプリを使っている間は止まる）
- **AI で整理する**（AI を入れた人だけ）：大学メールの整理・フォームの回答確認・今日のタスク・課題の取りかかり方
- **昼／夜のテーマ**：OS の外観（ライト／ダーク）に合わせて鈴の画像と配色が切り替わる

## インストール

| お使いのパソコン | ダウンロード | 大きさ |
|---|---|---|
| Mac（macOS 14 以降、Apple シリコン・Intel） | [**CampusHub-0.16.0.pkg**](https://github.com/Lis-louis/shonanschool-status/releases/download/v0.16.0/CampusHub-0.16.0.pkg) | 約 7 MB |
| Windows 10・11（64ビット） | [**CampusHub-Setup-0.16.0.exe**](https://github.com/Lis-louis/shonanschool-status/releases/download/v0.16.0/CampusHub-Setup-0.16.0.exe) | 約 123 MB |

[変わった点を見る](https://github.com/Lis-louis/shonanschool-status/releases/latest) ・ [前の版を見る](https://github.com/Lis-louis/shonanschool-status/releases)

- **Mac**：最初に macOS に止められます。下の「[Mac 版の入れ方](#mac-版の入れ方)」のとおりに進めてください。自分でビルドもできます
- **Windows**：実行してセットアップの案内に従います（インストール先 → インストール）。自分のユーザー用に入るので管理者権限は不要です。デスクトップとスタートメニューにショートカットができます

アンインストール：Windows は **設定 → アプリ → インストールされているアプリ → キャンパスハブ → アンインストール**。macOS は「アプリケーション」の キャンパスハブ をゴミ箱へ。

> インストーラーはまだコード署名していないため、初回に SmartScreen が出ることがあります。そのときは **詳細情報 → 実行** をクリックしてください。

正しいファイルか確かめたいときは、Mac は `shasum -a 256 ファイル名`、Windows は PowerShell の `Get-FileHash ファイル名` の結果を、[リリースのページ](https://github.com/Lis-louis/shonanschool-status/releases/latest)の `SHA256SUMS.txt` と比べてください。

### Mac 版の入れ方

入れ方は 2 通りあります。どちらでも同じアプリが入ります。

#### 方法 A：インストーラーで入れる（かんたん）

1. [Releases（最新版）](https://github.com/Lis-louis/shonanschool-status/releases/latest) から `CampusHub-<バージョン>.pkg` をダウンロードして開く
2. Apple の署名がないので、警告が出て止まります。警告を閉じる（「ゴミ箱に入れる」は押さない）
3. **システム設定 → プライバシーとセキュリティ** を開き、下のほうの「**このまま開く**」を押す
4. 案内に従って進める。終わるとキャンパスハブが開きます

学校や会社が管理している Mac では、許可できないことがあります。うまく入らないときは方法 B を使ってください。

#### 方法 B：自分でビルドして入れる

ターミナルを使います。自分の Mac で作るので、警告は出ません。

1. **ターミナル** を開きます（Finder →「アプリケーション」→「ユーティリティ」→「ターミナル」）。
2. はじめてのときだけ、ビルドに使う道具を入れます。次を貼り付けて Return を押し、出てきた画面で「インストール」を押します（「already installed」と出たら、もう入っているので次へ）。
   ```sh
   xcode-select --install
   ```
3. 次の 3 行を貼り付けて Return を押します。ソースをホームフォルダの `shonanschool-status` に取ってきて、ビルドし、「アプリケーション」に入れます（数分かかります）。
   ```sh
   cd ~ && git clone https://github.com/Lis-louis/shonanschool-status.git
   cd ~/shonanschool-status
   ./scripts/build-app.sh --install
   ```
4. 「インストールしました: /Applications/キャンパスハブ.app」と出たら完了です。「アプリケーション」の **キャンパスハブ** を開いてください。

- `swift: command not found` や `xcrun: error` と出たときは、手順 2 をやり直してください。
- `git clone` で「already exists」と出たときは、もう取ってきてあります。手順 3 の 2 行目から実行してください。
- 入れたあとは `shonanschool-status` フォルダを消さないでください（アップデートのときに使います）。

### アップデート

#### Windows 版

Windows 版（0.3.0 以降）は自動でアップデートします。

1. 起動したとき（とその後 3 時間ごと）に、[Releases](https://github.com/Lis-louis/shonanschool-status/releases) に新しいバージョンがないか確認します
2. あれば裏でダウンロードし、画面の上に「**新しいバージョン x.y.z の準備ができました［再起動して更新］**」が出ます
3. **再起動して更新** を押すと、数秒でアプリが起動し直して新しいバージョンになります。押さずに終了しても、終了するときに更新されます

**設定 → アプリ → アップデートを確認**（またはメニューの **ファイル → アプリのアップデートを確認**）で、すぐに確認することもできます。

> 0.2.0 以前には自動アップデートがないため、一度だけ Releases から最新のインストーラーを入れ直してください（設定・ログイン情報はそのまま引き継がれます）。

#### Mac 版

Mac 版（0.16.0 以降）も自動でアップデートします。ターミナルは要りません。

1. 起動したとき（とその後 3 時間ごと）に、新しいバージョンがないか確認し、あれば裏でダウンロードします
2. 準備ができると、画面の上に「**新しいバージョン x.y.z の準備ができました［更新する］**」が出ます
3. **更新する** を押すと、入れ替えて開き直します（Mac の許可を求めることがあります）。押さずに終了しても、終了するときに更新されます

設定とログイン情報はそのまま引き継がれます。

> 0.15.0 までの版は自分では入れ替わりません。一度だけ、「[方法 A](#方法-aインストーラーで入れるかんたん)」と同じ手順で新しい `.pkg` を入れてください。

**設定 → アプリ → アップデートを確認**（またはメニューの **キャンパスハブ → アップデートを確認…**）で、すぐに確認することもできます。

## 動作環境

- Windows 10 / 11 の 64 ビット版（x64）
- macOS 14 Sonoma 以降
- ビルドする場合：Node.js の LTS 版（Windows 版）、Xcode 16 以降、または Command Line Tools（`xcode-select --install`。Swift 6 が入っているもの）（Mac 版）

## はじめての設定

1. **設定 → ログイン情報** で学籍番号とパスワードを保存し、**更新** を押す
2. 画面だけ確認したいときは **設定 → サンプルデータで表示を確認する**

## 画面

| 画面 | 内容 |
|---|---|
| ホーム | 今日の授業（押すと対応する Moodle のコースを開く。見つからないときは Moodle で科目名を検索）／**やること（まだできていないこと）**＝ Moodle の未完了課題（授業は週1回なので「あと7日」まで。受付開始前は出さない。来週が休講などで早めに出ている課題は出す）／お知らせ |
| カレンダー | 月表示。毎週の時間割・Moodle の予定・締切を日ごとに表示 |
| Moodle | **まとめ**：課題・締切、通知（提出済みの課題の通知は折りたたむ）、コース（進捗つき。もう受けていないコースは「非表示」で外せて、「非表示にしたコース」から戻せる）。**ブラウザ**：公式サイトをアプリ内で表示 |
| Campus Square | **まとめ**：曜日別の時間割（押すと対応する Moodle のコースを開く。見つからないときは Moodle で科目名を検索）、休講・補講の表、ポータルの各お知らせ。**ブラウザ**：公式サイト |
| 設定 | ログイン情報、自動ログイン、URL、表示項目、通知、サンプル表示、アプリのバージョンとアップデート確認、**接続の診断** |

### ショートカット

| 操作 | 内容 |
|---|---|
| Ctrl+R（Windows）／⌘R（Mac） | 更新 |
| Ctrl+1〜5（Windows）／⌘1〜5（Mac） | ホーム・カレンダー・Moodle・Campus Square・設定 に切り替え |
| `CampusHub.exe --section calendar`（Windows）<br>`open -a キャンパスハブ --args --section calendar`（Mac） | 指定の画面で開く（`home` / `calendar` / `moodle` / `campusSquare` / `settings`） |

## しくみ

1. **自動ログイン**：保存した ID・パスワードを、公式ログインページ（Moodle：`#username` / `#password`、Campus Square：`#userNameInput` / `#passwordInput`）の入力欄に入れてボタンを押します。
2. **まとめ表示**：画面に出さないブラウザでログイン後のページを開き、
   - Moodle：Moodle 自身のダッシュボードが使う AJAX サービス（`core_course_get_enrolled_courses_by_timeline_classification`、`core_calendar_get_action_events_by_timesort`、`message_popup_get_popup_notifications`）をログイン中のページから呼びます。
   - Campus Square：ポータルの各枠の文字、曜日が並ぶ表（時間割）、休講ページの表を読み取ります。
3. **アプリ内ブラウザ**：教材のダウンロード（ダウンロードフォルダ）、課題ファイルのアップロード、`_blank` リンクに対応。大学のドメイン外のリンクは既定のブラウザで開きます。

## ほかのアプリとつなぐ（API・0.7.0〜）

キャンパスハブが読んだ時間割（時限の時刻つき）・課題と締切・休講と補講・お知らせを、ほかのアプリが読めるようにする仕組みです（読むことと「読み直して」と頼むことだけ）。Mac 版と Windows 版で同じ形です。

- **既定はオフ**です。設定 ›「外のアプリとつなぐ（API）」でオンにします。
- オンにすると、**この端末の中（127.0.0.1）だけ**で受け付けます。別の端末から使うときだけ「同じ Wi-Fi の中のほかの端末からも」をオンにします。そのときも家の中の住所からしか受けず、インターネットからは届きません。
- **鍵（トークン）が必須**です。設定でアプリごとに作ります。鍵は作ったときに一度だけ表示され、残るのはハッシュだけです。取り消せます。
- ID・パスワードはどの道からも出しません。ブラウザのページからの問い合わせは断ります。

使い方は [API.md](API.md) にあります。

## AI に聞く

わからない問題を、**この PC の中で動く AI** に聞けます。Windows は [lisorizon-winX](https://github.com/Lis-louis/lisorizon-WinX)、Mac は [lisorizon-MLX](https://github.com/Lis-louis/lisorizon-MLX) を使います（下の説明は Windows 版。Mac 版のちがいは最後に）。

- **既定でオン**です（いらなければ、設定 ›「AI に聞く（lisorizon-winX）」で切れます）。使うには **lisorizon-winX のインストールが必要**です。
  「AI に聞く」の窓か設定の「lisorizon-winX を入れて使えるようにする」を押すと、足りないものを続けて入れます：lisorizon-winX（GitHub の最新の版を取り、GitHub が示す SHA-256 と合うかを確かめてから入れます。管理者の権限は要りません）と、
  返答用のモデル。画像を読める Gemma 4 の 3 つ（E2B 軽い・約 3.2 GB／E4B ふつう・約 4.8 GB／12B 賢い・約 6.9 GB）のうち、この PC のメモリで動くものだけを入れます
  （メモリ 8 GB の PC は E2B、16 GB は E2B と E4B、32 GB 以上は 3 つとも）。
- **聞くたびに、そのときの空きメモリで動くいちばん賢いモデル**を使います。作業中でメモリが少ないときは軽いモデルになり、
  メモリが足りずに断られたり降ろされたりしたら、1 つ軽いモデルで自動で聞き直します。lisorizon-winX にほかのモデルがあっても、この 3 つだけを使います。
  入れるとデスクトップとスタート メニューに lisorizon-winX のアイコンができ、ふつうのアプリとしても使えます。失敗したときは、同じボタンで入れ直せます。自分で入れるときは [Releases](https://github.com/Lis-louis/lisorizon-WinX/releases/latest) から。
- 聞き方は 2 つです。
  - **画面から**：問題をドラッグで囲むと、その部分を AI が読みます。Chrome の Google フォームなど、どのアプリでも使えます。**Ctrl+Shift+Space** でどの画面からでも始められます。
  - **このページから**：キャンパスハブのブラウザで開いている Moodle のページ（小テスト・課題の説明など）の文を読みます。一部を選んでから押すと、そこだけを読みます。
- モードは 2 つです。**答えだけ**（答えを短く）と、**解き方**（ポイント → ヒント → 解き方 → 答え。答えは「答えを見る」を押すまで隠れます）。
- 授業の名前が分かれば（ページから探すか、窓で選ぶ）、その授業に沿って答えるよう AI に伝えます。
- 送る先は、この PC の lisorizon-winX（127.0.0.1）だけです。問題や画面は PC の外に出ません。やりとりはファイルに保存せず、アプリを終了すると消えます。
- AI はまちがえることがあります。**授業や試験で AI を使ってよいかは、先生の指示に従ってください。**

**Mac 版**（lisorizon-MLX）：モード・指示・3 つのモデル（MLX の Gemma 4 E2B・E4B・12B）・メモリでの選び方は Windows 版と同じです。ちがうところ：

- lisorizon-MLX は **Apple シリコン（M1 など）・macOS 15 以上**の Mac で動きます。「lisorizon-MLX を入れて使えるようにする」は、GitHub の最新の ZIP を取り、SHA-256 を確かめてから「アプリケーション」に入れます（Launchpad からも開けます）。
- 近道は **⌃⇧Space（control＋shift＋スペース）**。範囲は macOS の「範囲を選んで撮る」で選びます。初めて使うときは「システム設定 → プライバシーとセキュリティ → 画面とシステムオーディオの収録」でキャンパスハブをオンにして、開き直してください。
- 窓は、サイドバーの「AI に聞く」・ブラウザの右上の ✨・設定から開けます。

## AI で整理する：メール・今日のタスク・フォームの回答確認（0.10.0〜）

AI（Windows は lisorizon-winX、Mac は lisorizon-MLX）を入れている人だけが使える機能です。AI が入っていないときは、これらの代わりに **AI を入れてもらう案内**を出します（言葉だけで仕分けるなどの代わりの表示はしません）。

- **大学メール**（サイドバーの「メール」・ホーム）：大学と Moodle から届いたメールを AI が本文まで読んで、「要対応・休講や授業の変更・試験・Moodle・行事・お知らせ・その他」に分け、**何のメールか・学生がすること・期限**をまとめます。
  要対応のメールは「やること」に、期限のあるものはカレンダーに入ります。督促・未提出の知らせには「督促・未完了？」の印が付きます。
- **フォームの回答確認**：Google フォームの「回答のコピー」メールがあれば、そのフォームの課題を「回答済み」にします。どのフォームへの回答か（フォームの ID）と、届いた日時で照らし合わせます（AI は使いません）。
  - Mac 版：**設定 → Google フォームの提出確認** をオンにすると、Mac の「メール」の受信箱から控えだけを読みます（0.15.0〜。はじめはオフ。AI も Gmail の連携も要りません）。はじめに macOS が「メール」を使う許可を聞きます。
  - Windows 版：下の Gmail の連携をすると確かめます（Mac 版も Gmail を使えます）。
  - 残すのは課題名・授業・回答した日時・どのフォームかだけで、回答の中身は残しません。
  - 控えが送られないフォームは分からないので、済んだら自分でチェックしてください。締切を過ぎたフォームは、14 日間「提出は未確認」として残ります。
- **今日のタスク**（ホームの一番上）：今日やるとよいことを 5 件まで出します。**順番はアプリが決め**（期限切れ・督促 → 24 時間以内 → 3 日以内 → もう出せるもの → そのほか → 締切の記載なし）、
  AI が時間割の空き時間を見て「次の空き時間に進めると…」などとひとこと添えます。
- **取りかかり方**：やることの行の「取りかかり方」を押すと、課題のページを開いて、AI が「何を出すか・手順・かかる時間の目安・気をつけること」を答えます（答えそのものは書きません）。

まちがいを防ぐために：期限は、AI が選んだ日付が**本文に書かれている日付と合うときだけ**使います。今日のタスクのひとことに AI が日付を書いたら捨てます。分類は決まったものだけを受け取ります。
メールの本文と AI の結果は PC のメモリの中だけで使い、ファイルに保存しません。AI に送る先は、この PC の lisorizon（127.0.0.1）だけです。AI は、AI に聞くの窓を使っているあいだは待ち、いちばん軽いモデルで裏で動きます。

### メール（Gmail）の連携手順

Google は、アプリに埋め込んだブラウザでのログインを認めていないため、Google 公式の OAuth（既定のブラウザでログイン）と Gmail API（読み取り専用）を使います。使う人がそれぞれ、最初に一度だけ次の準備をします。

1. [Google Cloud Console](https://console.cloud.google.com/) で新しいプロジェクトを作る（個人の Google アカウントで可）
2. 「API とサービス → ライブラリ」で **Gmail API** を有効にする
3. 「OAuth 同意画面」を作る（種類：外部、公開ステータス：テスト）。**テストユーザーに大学のメールアドレスを追加**する
4. 「認証情報 → 認証情報を作成 → OAuth クライアント ID」で、種類 **デスクトップアプリ** を作る
5. キャンパスハブの **設定 → メール（Gmail）** に、クライアント ID とシークレットを入れて保存（AI を入れたあとに出てきます）
6. **Google でログイン** → ブラウザで大学のアカウントを選び、読み取りを許可する

- 大学の管理者が外部アプリを制限している場合は、手順 6 で「アクセスがブロックされました」と出ます。その場合は大学（情報センター等）に確認してください。
- テストのままの OAuth 同意画面では、Google の決まりで 7 日ごとにログインし直しが必要になることがあります。
- 取得するのは件名・差出人・日時・冒頭の一部と、AI が読むための本文（大学・Moodle からのメールだけ）です。保存はしません。リフレッシュトークンとシークレットは ID・パスワードと同じ安全な保存場所に入ります。

## 安全とプライバシー

- ID・パスワードは OS の安全な保存場所にだけ保存します。コード・設定ファイル・ログには出しません。
  - Mac：キーチェーン（`WhenUnlockedThisDeviceOnly`：iCloud 同期・移行なし）
  - Windows：DPAPI で暗号化して `%APPDATA%\キャンパスハブ\secrets.json` に保存（Electron の safeStorage）
- 自動入力は「https で、設定したログインホストと完全一致するページ」だけ。ページのスクリプトから隔離された環境で入力します。
- 自動でボタンを押すのは 30 秒に 1 回まで（失敗を繰り返してアカウントがロックされないように）。
- 読み取った内容はメモリ上だけで、ファイルに保存しません。Cookie はこのアプリ専用の保存場所に残ります（**設定 → ログイン状態を消去** で削除）。
- 更新は手動（起動時と「更新」ボタン）だけで、大学のサーバーに負荷をかける定期取得はしません。
- アプリのアップデート確認は GitHub（github.com・api.github.com と、そのダウンロード用のホスト）にだけ接続し、送るのはふつうのダウンロードと同じ情報だけです（ID・パスワードや読み取った内容は送りません）。

> 自動ログインや画面の読み取りが大学の利用規約・情報ポリシーで認められているかは、各自で確認してください。

## ビルドと起動

### Windows（`windows/`）

[Node.js](https://nodejs.org/) の LTS 版が必要です。

```bat
cd windows
npm install
npm test             & rem 単体テスト
npm start            & rem インストールせずに起動
npm run dist:win     & rem インストーラーを作成
```

`npm run dist:win` で `dist\windows\CampusHub-Setup-<バージョン>.exe` ができます（自分の PC で試す用。配布は下の「[新しいバージョンの配り方](#新しいバージョンの配り方windows-版mac-版)」で自動で行います）。

### macOS

```sh
git clone https://github.com/Lis-louis/shonanschool-status.git
cd shonanschool-status

./scripts/build-app.sh --install   # /Applications/キャンパスハブ.app に入れる（Dock に固定するならこれ）
swift run                          # 開発用に起動
swift test                         # 単体テスト
```

### インストーラーの作成

| インストーラー | コマンド | できるもの |
|---|---|---|
| Windows `.exe` | `cd windows && npm run dist:win`（Windows で）<br>`./scripts/build-windows.sh`（Mac で） | `dist/windows/CampusHub-Setup-<バージョン>.exe` |

- Windows の `.exe` は Mac 上でも作れます（`./scripts/build-windows.sh --run` で画面の確認、`--test` でテストだけ）。
- Mac 版の `.pkg` は `./scripts/build-pkg.sh`（Mac で）で `dist/CampusHub-<バージョン>.pkg` にできます（Apple の署名なし）。

### 新しいバージョンの配り方（Windows 版・Mac 版）

バージョンは Windows 版と Mac 版で共通です（`windows/package.json` の `"version"`。Mac 版の `scripts/build-app.sh` もここから読みます）。

1. 直したいところを直す
2. `windows/package.json` の `"version"` を上げる（例：`0.3.6` → `0.3.7`）
3. main に push する

あとは GitHub Actions（`.github/workflows/release-windows.yml`）が、テスト → Windows 版インストーラーのビルド → [Releases](https://github.com/Lis-louis/shonanschool-status/releases) への公開（タグ `v<バージョン>`）まで自動で行います。Release に上がるのは `CampusHub-Setup-<バージョン>.exe`・`.exe.blockmap`・`latest.yml` です。

公開されると、インストール済みの Windows 版に「再起動して更新」が出ます。`.pkg` と Mac の更新用の ZIP も自動で同じ Release に入ります（`.github/workflows/release-mac.yml`）。そのあと `./scripts/publish_mac_update.sh` を動かすと、Mac 版にも更新が届きます。

- `version` を上げずに push したときは何もしません（同じバージョンの Release にファイルがそろっているため）。
- 進み具合は GitHub の **Actions** タブで見られます。手動で動かすときは Actions → 「Windows 版をリリース」→ **Run workflow**。途中で失敗したときも、これで足りないファイルを上げ直せます。
- Windows 版は `latest.yml`、Mac 版は Release のタグ（`v<バージョン>`）を見て新しいバージョンに気づくので、消さないでください。

## うまく読み込めないとき

**設定 → 接続の診断** か、次の診断ログに、どこで止まったか（開いたページのホスト名・パス、件数、エラー）が出ます。ID・パスワード・授業の内容は書きません。

- Mac：`~/Library/Logs/CampusHub/diagnostics.log`（メニューの **表示 → 診断ログのフォルダを開く**）
- Windows：`%APPDATA%\キャンパスハブ\logs\diagnostics.log`（メニューの **ファイル → 診断ログのフォルダを開く**）

## 設定する場所

| 項目 | 場所 |
|---|---|
| 大学ごとの初期値（URL・ログインフォームのセレクタ） | Mac：`Sources/CampusHub/Config/DefaultConfig.swift`<br>Windows：`windows/src/main/config.js`（同じ値。片方を変えたらもう片方も） |
| 自分のパソコンだけで変える | アプリの「設定」（Mac：UserDefaults、Windows：`%APPDATA%\キャンパスハブ\settings.json`） |
| ID・パスワード | アプリの **設定 → ログイン情報** |
| ページ内で動かすスクリプト | Mac：`Sources/CampusHub/Web/Scripts.swift`、Windows：`windows/src/main/scripts.js`（同じ内容） |
| 配色 | `Sources/CampusHub/Theme/Theme.swift`（鈴の `appearance.palette` と同じ値） |
| 画像 | `Sources/CampusHub/Resources/Appearance/`（鈴の `face_*.jpg`・`hero_*.jpg`。Windows 版も同じファイルを使う） |
| アプリアイコン | `icon/campus-hub.svg` を差し替えて `./scripts/make-icon.sh && ./scripts/build-app.sh --install` |

## プロジェクト構成

```
Sources/CampusHub/        Mac 版（SwiftUI）
├─ App.swift              起動・サイドバー・全体の配置
├─ Intro/                 起動の演出（鈴 AI と同じもの）
├─ Config/                大学ごとの初期値
├─ Models/                設定・データ型・URL 検証
├─ Services/              キーチェーン、通知、日付の読み取り、サンプルデータ
├─ Store/                 状態管理・読み込みの流れ
├─ Theme/                 鈴テーマ（色・カード・顔・背景）
├─ Web/                   自動ログイン、裏で動く WebView、アプリ内ブラウザ、ページ内スクリプト
├─ Views/                 各画面
└─ Resources/Appearance/  鈴の画像
Tests/CampusHubTests/     URL 検証・Moodle 応答の解析・時間割などのテスト
windows/                  Windows 版（Electron）
├─ src/main/              ログイン・読み取り・保存（メインプロセス）
├─ src/renderer/          画面
├─ src/preload.js         画面とメインプロセスの橋渡し
└─ test/                  単体テスト（npm test）
icon/                     アプリアイコンの元画像（SVG）
packaging/                Mac 用のアイコン（.icns・PNG）
scripts/                  Mac 版 .app / Windows 版 .exe のビルドスクリプト
.github/workflows/        Windows 版を Releases に公開する GitHub Actions
```

## 開発状況

| 項目 | 状態 |
|---|---|
| Mac 版（SwiftUI） | 完成（インストーラーか各自ビルド。新しいバージョンのお知らせあり） |
| Windows 版（Electron） | 完成（インストーラー・自動アップデートあり） |
| Moodle・Campus Square の自動ログインと読み取り | 完成 |
| 大学メール（Gmail）の連携 | 0.10.0 で AI を使う人向けに戻した（AI が整理・フォームの回答確認・今日のタスク） |
| Mac 版インストーラー（.pkg）の配布 | あり（Apple の署名なし。0.6.1 から再開） |

### 確認した値

| 項目 | 値 | 状態 |
|---|---|---|
| Moodle | `https://moodle2026.shonan-it.ac.jp` | 確認済み（ログインフォームも確認） |
| Campus Square | `https://portal.shonan-it.ac.jp/campusweb/` | 確認済み（ログインフォームも確認） |
| 時間割 | `campussquare.do?_flowId=RSW0001000-flow` | 確認済み（ポータルのメニュー「履修登録・登録状況照会」） |
| 休講・補講 | `_flowId=KHW0001100-flow` | 確認済み（ページ名「休講補講参照」。一覧形式・今日から5週間で読み取る） |
| 成績 | `SIW0001200-flow` | 確認済み（ポータルのメニュー「履修成績照会」） |
| シラバス | `https://syllabus.shonan-it.ac.jp/` | 確認済み（大学の公式サイトのシラバス検索） |
| 出席管理 | `https://syusseki.shonan-it.ac.jp/campusaa/` | ログインページのリンクより |

開くページが違う場合：Campus Square の「ブラウザ」で正しいページを開き、右上の「…」→「このページを『時間割』に設定」。

### 既知の制限

- Windows 版の締切の通知は、アプリを起動している間だけ Windows の通知センターに出る
- 大学がサイトの作りを変えると、読み取りがうまくいかなくなることがある（**設定 → 接続の診断** で確認）

## 不具合と要望

[Issues](https://github.com/Lis-louis/shonanschool-status/issues/new/choose) から知らせてください。**だれでも見られるので、学籍番号、ID、パスワード、成績、個人の情報（画面の写真に写ったものも）は書かないでください。** 安全にかかわる不具合は、[SECURITY](SECURITY.md) の方法で知らせてください。

## ライセンス

このリポジトリは、プログラムとキャラクターでライセンスが分かれています。

| 対象 | ライセンス |
|---|---|
| プログラム（`Sources/`、`Tests/`、`windows/`、`scripts/` など） | [MIT License](LICENSE) |
| **lisorizon のロゴ**（`Sources/CampusHub/Resources/Appearance/lisorizon_logo.png`） | MIT License の対象外。転載・再配布・流用はできません（[ガイドライン](CHARACTER_GUIDELINES.md#7-lisorizon-のロゴ)） |
| キャラクター「鈴」（名前・デザイン・`Sources/CampusHub/Resources/Appearance/` の画像・鈴の絵が入ったアイコン） | [キャラクター利用ガイドライン](CHARACTER_GUIDELINES.md) |

鈴のファンアートは、クレジット表記をすれば非営利で自由に描いて公開できます。
次のことは禁止しています。

- 公序良俗に反する使用
- 無断転載・再配布
- 商用利用
- AI の学習への利用

改造版のアプリを配布するときは、鈴の画像とアイコン、lisorizon のロゴをすべて削除してください（公式版ではなくなるため）。

```
キャラクター「鈴」© Lis-louis
```
