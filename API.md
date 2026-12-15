# キャンパスハブの API（0.7.0〜）

ほかのアプリが、キャンパスハブが読んだ **時間割・課題と締切・休講と補講・お知らせ** を読めるようにする仕組みです。
Mac 版と Windows 版で、道（URL）も JSON の形も同じです。

- **既定はオフ**です。設定 ›「外のアプリとつなぐ（API）」でオンにします。
- オンにすると、**この端末の中（127.0.0.1）だけ**で受け付けます。
  別の端末から使うときだけ「同じ Wi-Fi の中のほかの端末からも使えるようにする」をオンにします。
  そのときも、家の中の住所（192.168.x.x・10.x.x.x・172.16〜31.x.x・169.254.x.x・IPv6 の fe80::／fc00::/7）からしか受けません。**インターネットからは届きません。**
- **鍵（トークン）が必須**です。設定でアプリごとに名前をつけて作ります。鍵は作ったときに一度だけ表示され、キャンパスハブには鍵のハッシュ（SHA-256）だけが残ります。要らなくなった鍵は「取り消す」で使えなくなります。
- できるのは **読むことと「読み直して」と頼むことだけ** です。大学への提出などの操作はしません。ID・パスワードはどの道からも出しません。
- ブラウザのページからの問い合わせ（`Origin` の頭がつくもの）は断ります。ほかのサイトが裏で読むのを防ぐためです。

## つなぎ方

```
http://127.0.0.1:47321/v1/…        （ポートは設定で変えられます）
Authorization: Bearer chk_…         （設定で作った鍵）
```

```sh
curl -H "Authorization: Bearer chk_xxxxxxxx" http://127.0.0.1:47321/v1/timetable
```

答えはすべて JSON（UTF-8）です。日時は ISO 8601（UTC、例 `2026-12-08T14:59:00Z`）、時刻は `HH:MM` です。

| 状態 | 意味 |
|---|---|
| 200 | 成功 |
| 202 | 読み直しを受け付けた（`/v1/refresh`） |
| 401 | 鍵が無い・違う・取り消された |
| 403 | ブラウザのページからの問い合わせ |
| 404 | 無い道（答えに使える道の一覧 `paths` が入る） |
| 405 | その道でその方法（GET／POST）は使えない |

まだ大学から読み込めていないもの（ログイン前など）は、`"available": false` と空の一覧を返します。

## 道

### `GET /v1/status`

```json
{ "app": "campushub", "version": "0.7.0", "apiVersion": 1, "university": "湘南工科大学",
  "lastUpdated": "2026-12-08T00:10:00Z", "refreshing": false,
  "moodle": { "state": "loaded" }, "campus": { "state": "notConfigured", "message": "…" }, "sample": false }
```

`state` は `idle`・`loading`・`loaded`・`notConfigured`・`failed` のどれかです。

### `GET /v1/timetable`

```json
{ "available": true, "days": ["月","火","水","木","金"],
  "periods": [ { "label": "1限", "number": 1, "start": "09:00", "end": "10:30" } ],
  "classes": [ { "day": "月", "weekday": 1, "period": "1限", "periodNumber": 1, "start": "09:00", "end": "10:30",
                 "title": "微分積分学", "code": "B31N04K1", "details": ["3号館301"] } ] }
```

- `weekday` は 0＝日曜 … 6＝土曜です。
- 時間割の見出しに時刻が書かれていればその時刻を使います。書かれていなければ、設定の「時限の時刻」を使います。どちらも無ければ `null` です。**大学の正式な時刻と合っているか、設定で確かめてください。**
- 空きのコマは `classes` に入りません。

### `GET /v1/deadlines`（`?include_done=1` で「完了」にしたものも）

```json
{ "available": true,
  "items": [ { "id": "123", "title": "レポート1", "course": "情報科学概論", "due": "2026-12-10T14:59:00Z",
               "url": "https://…", "needsAction": true, "module": "assign", "status": "notSubmitted", "formURL": null, "done": false, "submittedAt": null } ],
  "forms": [ { "id": "…", "title": "…", "course": "…", "url": "…", "formURL": "…", "recent": true, "done": false,
               "status": "formReceipt", "submittedAt": "2026-12-12T06:59:00Z" } ] }
```

- `items` は締切の早い順です。`status` は `submitted`・`notSubmitted`・`unknown` などの提出の状態です（`submittedAI`＝AI がページを読んで提出済みと判断・`draft`＝下書きのまま未提出。0.13.0 から）。
- `done` は、キャンパスハブの画面で「完了」にしたかどうかです。
- `forms` は、締切の書かれていない外部フォームの課題です。
- `submittedAt` は、フォームの控えメールが届いた日時です（`status` が `formReceipt` のとき。ほかは `null`）。`form` は「控えが見つからない」で、未提出と決まったわけではありません。締切を過ぎたフォームも 14 日間は `items` に残ります。

### `GET /v1/changes`（休講・補講・教室変更）

```json
{ "available": true, "note": "今日から5週間のあいだに予定されている変更です。…",
  "items": [ { "date": "2026-12-19", "dateText": "12/19(土)", "period": "1限", "periodNumber": 1, "code": "X1",
               "course": "社会連携講座", "kind": "補講", "room": "4312講義室", "detail": "この日だけの授業（教室：4312講義室）" } ],
  "header": ["日付","時限", "…"], "rows": [["…"]] }
```

どれも「その日の 1 回だけ」の変更です。`header`・`rows` は読んだ表そのままです（一覧の形でない表のときは `items` が空になります）。

### `GET /v1/notices`

```json
{ "moodle": [ { "id": 1, "subject": "…", "time": "2026-12-07T03:00:00Z", "read": false, "url": "…", "status": "unknown" } ],
  "moodleUnread": 3,
  "portal": [ { "title": "お知らせ", "lines": ["…"] } ] }
```

### `POST /v1/refresh`

大学から読み直します。終わるのを待たずに `202` を返します。もう読み直している途中なら `"started": false` です。
終わったかどうかは `/v1/status` の `refreshing` と `lastUpdated` で分かります。

## 作る人へ

- 鍵はキーチェーン（Mac）・資格情報マネージャー（Windows）など、安全な場所に置いてください。
- 何度も問い合わせる必要はありません。キャンパスハブが大学を読み直すのは「更新」か `/v1/refresh` のときだけです。
- 0.7.0 で `apiVersion` は 1 です。形を変えるときは数を上げ、古い形の道もしばらく残します。

## 作りの場所

- Mac 版：`Sources/CampusHub/Services/LocalAPI.swift`（試験 `Tests/CampusHubTests` の `LocalAPITests`）、設定は `SettingsView.swift` の `APISettingsCard`
- Windows 版：`windows/src/main/api.js`（試験 `windows/test/api.test.js`）、設定は `windows/src/renderer/app.js` の `apiCard`
