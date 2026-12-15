---
paths:
  - "windows/src/main/assist*.js"
  - "windows/src/main/winx.js"
  - "windows/src/main/calc.js"
  - "windows/src/main/ocr.js"
  - "windows/src/preload-ai.js"
  - "windows/src/renderer/ai.*"
  - "windows/src/renderer/aimd.js"
  - "windows/src/renderer/capture.*"
  - "Sources/CampusHub/Services/{LocalAI,AssistPrompts,AssistTools,Calc,OCR}.swift"
  - "Sources/CampusHub/Store/Assist.swift"
  - "Sources/CampusHub/Views/AssistView.swift"
  - "Tests/CampusHubTests/Assist*.swift"
  - "windows/test/assist*.js"
  - "windows/test/tools.test.js"
  - "shared/math-cases.json"
  - "bench/ai/**"
---

# AI に聞く（指示・モデル選び・精度）

## AI に聞く（Windows 版・2026-12-08／Mac 版・2026-12-08）

- 依頼：課題でわからない問題を AI に聞く支援ツール。使う AI は lisorizon-winX（Windows）／lisorizon-MLX（Mac）だけ（この PC の中だけ。外の AI は使わない、と利用者が決めた）。Windows から作り、Mac はそのあと。
- 決めたこと（利用者に確かめた）：設定でオン・オフ（既定はオフ）／モードは「答えだけ」と「解き方」（ヒントで導いて最後に答え）の 2 つ／
  Moodle の情報ではなく画面を渡す（Gemini の画面検索のように）／ほかの学生にも配るので、lisorizon のインストールを頼み、キャンパスハブからも入れられるように／授業に沿った説明は、できれば。
- 作り：`windows/src/main/assist.js`（窓・画面の範囲選び・やりとり）、`winx.js`（lisorizon-winX を探す・起こす `--serve --hidden`・入れる・モデルを取る・ストリーム）、
  `assist-prompts.js`（モードごとの指示・メッセージの組み立て・コース名の推定）、`renderer/ai.html`・`ai.js`・`ai.css`・`aimd.js`（答えの表示。解き方では「【答え】」の行を折りたたむ）、
  `renderer/capture.html`・`capture.js`（範囲を選ぶ全画面の窓）、`preload-ai.js`。試験は `windows/test/assist.test.js`。
- 画面から：`desktopCapturer` でカーソルのある画面を撮り、全画面の窓でドラッグ → 切り抜いて長い辺 1600px までの JPEG を `image_url` で送る。Ctrl+Shift+Space（`globalShortcut`）でどこからでも。
  このページから：アプリ内ブラウザ（表示中か最後に表示したもの）の `#region-main` の innerText（選んだ部分があればそれだけ、選んだ選択肢に［選択中］の印）。文が 200 字未満なら見えている部分を画像で送る。
- Google フォームは大学のドメインではないので、アプリ内ブラウザでは開かず既定のブラウザで開く（今まで通り）。そのため Google フォームは「画面から」で聞く。
- lisorizon-winX：API は既定でオフだが `--serve` で起こせば始まる。鍵なし（`require_key` が既定のオフ）でモデルの取得（`/api/v1/models/pull`）もできる。鍵が要る設定だと断られるので、そのときは lisorizon-winX の画面で入れるよう案内する。
- 2026-12-08 に実機（Windows・lisorizon-winX 0.1.3・gemma-4-E2B）で確認：止まっている lisorizon-winX を自動で起こして答える／画面の範囲を選んで聞く（画像つき）。
- 0.8.1：既定でオン（利用者の指示。0.8.0 でオフのまま保存した人も `aiDefaultApplied` で一度だけオン）。ただし勝手には入れず、使うときに
  「lisorizon-winX を入れて使えるようにする」（`Assist.setupAll`：lisorizon-winX → モデル）を押してもらう。lisorizon-winX が無いときの Ctrl+Shift+Space は、範囲を選ばせずに案内の窓を開く。
- **返答専用の 3 つのモデル（0.8.2）**：作業中でメモリが足りず lisorizon-winX にモデルを降ろされることが多いため、利用者の指示で、空きメモリに合わせて切り替える（利用者に確かめた）。
  - 3 つ＝画像を読める Gemma 4 の E2B（軽い）・E4B（ふつう）・12B（賢い）（`WinX.TIERS`。need は lisorizon-winX のおすすめの表と同じ、モデル＋画像の部品＋16k 字句の会話のメモリ）。
  - 入れるのは PC のメモリで動くものだけ（`tiersFor`：全メモリ 12 GB 以上で E4B、24 GB 以上で 12B）。
  - 聞くたびに `modelOrder`：今の空き（`os.freemem`）＋読み込み済みの 3 つの分で、need＋2 GB（lisorizon-winX が読み込む条件）に収まるいちばん賢いものから軽い順。
    `isMemoryError`（memory_low・model_cooldown など）なら次の軽いモデルで聞き直し、答えの上に「メモリが足りないため、… で聞き直しました」。
  - 学生がほかのモデルを入れていても使わない。lisorizon-winX が止まっているときは、モデルのフォルダから入っているものを調べる（`modelsOnDisk`）。
  - 2026-12-08 に実機（31 GB・空き 25 GB）で 12B が選ばれて答えることを確認。**未確認**：メモリが足りないときに軽いモデルで聞き直すところ（このPCでは起こせなかった）、3 つを続けて入れるところ。
- **0.8.0 の不具合（友だちの PC で入らなかった）**：lisorizon-winX のインストーラー（Tauri の NSIS・currentUser）の既定の入れ先は `%LOCALAPPDATA%\lisorizon-winX`（設定・モデルと同じフォルダ）なのに、
  `%LOCALAPPDATA%\Programs\lisorizon-winX` だけを見ていたため「入れ終わりましたが、見つかりません」になった。0.8.1 でレジストリの InstallLocation（HKCU の Uninstall\lisorizon-winX）・既定の場所・Programs・running.json の順に見る（`WinX.exePath`）。
  開発機は前に入れ先を選んだため Programs にあり、気づかなかった。生成された installer.nsi（`C:\lzw\release\nsis\x64\`）で確かめた：/S でもスタート メニューとデスクトップのショートカットを作る（/NS なら作らない）。
- 入れたあと（キャンパスハブが入れたときだけ）、ショートカットが無ければ念のため作る（`WinX.ensureShortcuts`）。
- **未確認**：0.8.1 で、まだ入っていない PC での「lisorizon-winX を入れて使えるようにする」（0.8.0 は友だちの PC で失敗）／「おすすめのモデルを入れる」／「このページから」を Moodle の小テストで／解き方モードの画面での見た目／Google フォームの実物で答えの正しさ。
- **Mac 版（lisorizon-MLX・0.9.0）**：Windows 版と同じモード・同じ指示・同じ 3 段とメモリの選び方。**指示の文を変えるときは両方**（`assist-prompts.js` ⇔ `Services/AssistPrompts.swift`。文が同じことは node で確かめた）。
  - 作り：`Services/LocalAI.swift`（winx.js にあたる：`tiers`・`tiersFor`・`modelOrder`・`isMemoryError`・`modelsOnDisk`・`start`・`pull`・`chat`・`install`）、`Services/AssistPrompts.swift`（指示と `AnswerFormat`＝【答え】を折りたたむ）、
    `Store/Assist.swift`（assist.js にあたる。窓は NSWindow＋NSHostingView、近道は Carbon の `RegisterEventHotKey` で ⌃⇧Space）、`Views/AssistView.swift`（窓・`AISetupBox`・設定の `AISettingsCard`）。試験は `Tests/CampusHubTests/AssistTests.swift`。
  - lisorizon-MLX：bundle ID `com.lisorizon.mlx`。起こすのは lisorizon の CLI と同じ（動いていれば分散通知 `com.lisorizon.mlx.serve`、止まっていれば `open -g -j -b com.lisorizon.mlx --args -serve YES -hidden YES`）。
    入れるのは GitHub の最新の `lisorizon-MLX-<版>.zip`（`digest` の SHA-256 を確かめる）→ ditto で開く → `/Applications`（書けなければ `~/Applications`）→ lsregister。Apple シリコン・macOS 15 以上だけ（`unsupportedReason`）。
  - モデルの ID はフォルダ名（`gemma-4-e2b-it-4bit`・`gemma-4-e4b-it-4bit`・`gemma-4-12B-it-4bit`、取るのは `mlx-community/…`）。need（3.7／5.7／11.6 GB）は**推定**（MLX の README に表が無いため、重さ＋会話の分）。空きメモリは vm_statistics の free＋inactive＋purgeable＋speculative。
  - 画面から：macOS の `screencapture -i`（範囲を選ぶ）で撮る。画面収録の許可が無ければ `CGRequestScreenCaptureAccess` を出して、許可の場所を案内する。このページから：`callAsyncJavaScript` で Windows 版と同じ `pageScript`、文が 200 字未満なら `takeSnapshot`。
  - Swift の toolchain がこの Windows の PC に無いため、`.github/workflows/check-mac.yml`（Swift を変えた push で `swift build`・`swift test`、エラーは注釈に出す）で確かめた（a53128c で合格）。
  - 2026-12-09 に Mac の実機（M6・24 GB・lisorizon-MLX 0.6.0）で確認：AI の窓／⌘V で貼った画像で聞く／解き方の答えのストリーム・「答えを見る」・箇条書き／続けて聞くボタンが出る／12B が memory_low で E4B に聞き直す。
  - **未確認（Mac の実機）**：設定のカード・サイドバーの「AI に聞く」・ブラウザの ✨／lisorizon-MLX を入れる（まだ入っていない Mac で）・モデルを取る／⌃⇧Space と画面収録の許可の流れ／窓に画像をドラッグ／続けて聞くボタンを押したあと／答えが空で終わったときの聞き直し（`empty_answer`）の画面。
- **使いやすさ（2026-12-09・両方の版）**：
  - 答えの下に「もっとくわしく」「ヒントだけ」「別の解き方」（`AssistPrompts.followUps` ⇔ `assist-prompts.js` の `FOLLOW_UPS`。文が同じことは node の試験で確かめる）。
  - 解き方の答えは、次の見出し・次の「**ポイント**」・次の【答え】まで隠す（前は【答え】の行だけで、続きの行が見えていた）。箇条書き・コードも整える。Mac `AnswerFormat.blocks` ⇔ `aimd.js`。
  - 実機の Gemma 4 は指示に反して `$x$`・`\text{H}_2` などを書くので、表示で普通の文字にする（`plainMath`・`tex`。両方で同じ例の試験）。
  - 答えが空のまま終わった（途中でモデルを降ろされた）ときも、軽いモデルで聞き直す（code `empty_answer`、`retryNote`）。実機で 12B が途中で降ろされて「答えが返ってきませんでした」で止まっていた。
  - Mac だけ：⌘V で貼った画像・窓に落とした画像で聞く（`Assist.askImage`・`pastedImage`）、待ち時間「モデルを読み込んでいます…（N 秒）」（`AssistEntry.waitingText`）、「表示」メニューの「AI に聞く」（⌘⇧A）。
  - Windows の試験は、この Mac の Node（`/Volumes/suzudeta/dev/devtools/node/bin/node`）で `node --test windows/test/*.test.js`。
- **0.9.2（2026-12-09・保守）**：
  - Mac：更新の知らせをページの上に並べる（`safeAreaInset` で重ねていたため、スクロールした中身が下にもぐって隠れていた）。時限の時刻の空欄は「未設定（例 …）」。
  - AI に聞く（両方）：答えが空のときは `finish_reason` で分ける（`LocalAI.emptyAnswer(finish:)` ⇔ `WinX.emptyAnswer`）。途中で切れた＝軽いモデルで聞き直す／`length`＝聞き直さず「よく考えてから答える」をオフにするよう伝える。
    `$…$` の中に日本語があれば数式にしない（お金の $）、コード（`…`）の中は変えない。番号つきの手順は AI の番号のまま（Mac `.list(start:)`／Windows `<ol start>`）。
  - 時間割が月〜金だけなのは、大学の時間割の表に土曜の列が無いため（不具合ではない）。

## AI に聞くの精度（2026-12-10）

- 依頼：AI の答えの精度を上げたい。lisorizon 側にスキルを足しているので、それを使ってもよい。Mac と Windows のやり方のちがいも確かめる。
- 測り方：`bench/ai`（問題 24 問・採点・`render.ps1` で問題を画像に）。アプリと同じ指示（assist-prompts.js）で、lisorizon-winX・lisorizon-MLX のどちらにも使える
  （`node bench/ai/run.js --models <モデル> [--tools] [--mode explain] [--image|--ocr] [--system 指示.txt] [--out 結果.json]`、`--rescore` で数え直し）。送る先は 127.0.0.1 だけ。
- 入れたもの（両方の版）：
  - **計算の道具** `calc`（Windows `calc.js`／Mac `Services/Calc.swift`。eval・NSExpression は使わない、同じ例で同じ答え）。AI は式を立て、計算はアプリ。
    lisorizon の `tools` で呼ばれたとき・文で `calc(式)` と書いたとき・式だけを答えにしたとき（`bareExprs`）のどれも計算して返す（`assist-tools.js`／`AssistTools.swift`）。指示の先頭に `TOOL_LINE`。
  - **計算の確かめ**：答えの中の「式 = 数」を計算し直し、まちがっていれば正しい結果を返して答え直してもらう（`wrongEquations`。丸め・「約」は許す。三角関数は度・ラジアンの取りちがえがあるので確かめない）。
  - **画面の切り抜きに OCR の文を添える**（Windows `ocr.js`：Windows PowerShell 5.1 から Windows.Media.Ocr（日本語）、1 枚 6 秒ほど／Mac `Services/OCR.swift`：Vision）。記号は OCR がまちがえるので「画像を正とする」と伝える。
  - 答えの下に「計算はアプリで正確に行いました（N 回）」。
- 結果（Windows・CPU で動く lisorizon-winX 0.1.8、答えだけ、24 問）：
  E4B 46% → 道具 58% → 式だけの答えも計算 67%／12B 50% → 道具 63%／E2B 道具 58%。選ぶ問題（知識）はもとから 7/7 で、伸びたのは計算。
  「途中の考え方を書いてから【答え】」の指示（bench/ai/answer-work.txt）は E4B で 50% に下がった（道具を呼ばずに自分で計算する）ので入れていない。
  ただし **12B では 92%（22/24・1 問 30 秒）**、E2B では 63%（道具だけは 58%）。**次の作業（Mac 側で続ける）**：モデルごとに指示を変える案
  （12B のときだけ考え方つき・答えだけモードでは考え方を折りたたむ）を、計算の確かめ（wrongEquations）入りでもう一度測ってから決める。
  計算の確かめを入れた版・解き方モード・画像だけ／画像＋OCR は、まだ測っていない（Windows で途中まで）。「よく考えてから答える」は正しくなるが CPU では 1 問 40〜100 秒。
- lisorizon のスキル（2026-12-10 に確かめた）：lisorizon-winX の windows-port ブランチ（36f4bff・未リリース）に、Claude の Agent Skills と同じ形の SKILL.md（`%LOCALAPPDATA%\lisorizon-winX\skills`）。
  使うのは lisorizon のアプリと CLI の会話（`use_skill`・`/名前`）だけで、**API（/v1/chat/completions）には出てこない**。lisorizon-MLX にはまだ無い。
  そのため、キャンパスハブの精度の工夫はアプリの中（指示・道具・OCR）で行い、スキルには頼っていない。
- Mac と Windows のちがい：OCR（Vision ⇔ Windows.Media.Ocr）／埋め込み（`/v1/embeddings` は MLX だけ）／道具の呼び出し（winX は Gemma 4 で呼べることを確かめた。MLX は未確認）／lisorizon-winX は GPU が無い PC では CPU で動く。
- **未確認**：Mac の実機（MLX で道具が呼ばれるか・Vision の OCR・答えの表示）、Windows のアプリの画面で「計算はアプリで…」が出ること。

## AI に聞く：微分・積分・線形代数の計算とスキル（2026-12-15）

- 依頼：「いろいろな関数 第3回レポート」（微分係数・定積分の 10 問）のような数学、微分積分・線形代数を解けるように。解説もしっかり。スキルや Python の計算スキルを作ってほしい。
- **Python は使わない**（判断）：学生の PC に Python・SymPy は無い（この PC にも SymPy は無い）／AI が書いたプログラムをその場で動かすのは危ない（画面やページの文からの指示で何でも動かせてしまう）。
  代わりに計算の道具 `calc` を広げた（Windows `calc.js` ⇔ Mac `Services/Calc.swift`、同じ規則・同じ答え）。式は木にしてから計算する（eval は使わない）。
  - 微分は記号のまま：`diff(式, x)`＝導関数の式（calc でそのまま読める形）、`diff(式, x, a)`＝微分係数、`diff(diff(式, x), x)`＝2 階。積・商・合成関数・べき（x^x も）・三角・指数対数・逆三角。
  - 数値：`integrate(式, x, a, b)`（二重指数型。端で ∞ になる 1/√x も。とがった点は区間を半分ずつ 6 回まで。範囲の中で NaN なら断る）、`limit(式, x, a)`（inf も。左右がちがえば断る）、`sigma`、`solve(式, x[, 下, 上])`（既定 −100〜100、符号の変わるところ）。
  - 行列：`[[1,2],[3,4]]`・ベクトル `[1,2,3]`、det inv transpose trace rank rref linsolve eig（Durand–Kerner、重根は平均）charpoly dot cross norm eye。
  - 答えが分数・根号・π・e・ln・(a ± b√k)/q で書けそうなら「0.833333333333（= 5/6）」と添える（`nice`）。行列の成分は分数で。
  - 底の無い log は calc では常用対数のまま（前からの決まり）。微分積分の log は自然対数なので、スキルで「ln と書く」と伝える。
- スキル（`assist-skills.js` ⇔ `AssistPrompts.swift` の `AssistSkills`）：微分・積分・線形代数・関数・方程式。学生の質問の文・ページの文・OCR の文から分野を選び（最大 3 つ）、
  calc の書き方と使い方を指示に足す。解き方モードでは説明のしかた（公式の名前、外側・内側、置換の表、F(上端) − F(下端) を省かない、行の操作を 1 つずつ、calc の値と合うか確かめる）も足す。道具を渡すときだけ。
  lisorizon のスキル（SKILL.md）は API に出てこないので使っていない（前と同じ）。
- 試験：同じ例 `shared/math-cases.json`（レポートの 10 問を含む）を `tools.test.js` と Mac の `CalcTests.sharedMathCases` の両方で読む。スキルの文・道具の説明・TOOL_LINE が両方で同じことも `tools.test.js` で確かめる。
  `bench/ai/questions.json` に calculus（レポートの 10 問）と linalg（4 問）を足した。
- **未確認**：Mac の `swift build`・`swift test`（この PC に Swift が無い → check-mac で）／アプリの画面で実際に聞くこと（両方）／MLX で道具が呼ばれるか。

