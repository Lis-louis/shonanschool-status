<p align="center">
  <img src="packaging/AppIcon-1024.png" width="128" alt="CampusHub icon">
</p>

<h1 align="center">CampusHub — Moodle and Campus Square in one place</h1>

<p align="center">
  <b>English</b> | <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  A Mac / Windows app for Shonan Institute of Technology that brings Moodle assignments and deadlines,<br>
  and the Campus Square timetable and cancellations together on one screen.<br>
  It shares its colors and components with "Suzu" and uses Suzu's artwork.
</p>

---

## Features

- **Everything on one screen**: today's classes, your to-dos (unfinished Moodle assignments), and announcements on the Home screen.
- **Calendar**: a month view showing your weekly timetable, Moodle events, and deadlines, day by day.
- **Automatic sign-in**: fills your saved ID and password into the official sign-in pages. It never builds or imitates a sign-in page of its own.
- **In-app browser**: download course materials and upload assignment files. Links outside the university's domain open in your default browser.
- **Built for each OS**: SwiftUI on Mac, Electron on Windows (`windows/`). Same screens, same way of reading pages.
- **Safety first**: passwords are stored only in the OS's secure storage (Keychain / DPAPI). Nothing read from the sites is written to disk.
- **Stars and petals background**: the same stars and petals as the startup animation drift behind every screen (paused while you use another app).
- **Startup animation**: the lisorizon logo animation plays at launch and leads straight into the app (click to skip; can be turned off in Settings).
- **Day / night theme**: Suzu's artwork and the colors follow your OS's light / dark appearance.

## Install

| Your computer | Download | Size |
|---|---|---|
| Mac (macOS 14 or later, Apple silicon or Intel) | [**CampusHub-0.16.0.pkg**](https://github.com/Lis-louis/shonanschool-status/releases/download/v0.16.0/CampusHub-0.16.0.pkg) | about 7 MB |
| Windows 10 or 11, 64-bit | [**CampusHub-Setup-0.16.0.exe**](https://github.com/Lis-louis/shonanschool-status/releases/download/v0.16.0/CampusHub-Setup-0.16.0.exe) | about 123 MB |

[What's new](https://github.com/Lis-louis/shonanschool-status/releases/latest) · [Earlier versions](https://github.com/Lis-louis/shonanschool-status/releases)

- **Mac**: macOS blocks the installer at first. Follow "[Installing on a Mac](#installing-on-a-mac)". You can also build it yourself.
- **Windows**: run it and follow the setup (install location → Install). It installs for the current user, so no administrator rights are needed, and creates desktop and Start menu shortcuts.

To uninstall: on Windows, use **Settings → Apps → Installed apps → キャンパスハブ → Uninstall**. On macOS, move キャンパスハブ from Applications to the Trash.

> The installer is not code-signed yet, so SmartScreen may warn you the first time. Click **More info → Run anyway**.

To check that your download is intact, compare the result of `shasum -a 256 <file>` (Mac) or `Get-FileHash <file>` (Windows PowerShell) with `SHA256SUMS.txt` on the [release page](https://github.com/Lis-louis/shonanschool-status/releases/latest).

### Installing on a Mac

There are two ways. Both install the same app.

#### Option A: use the installer (easy)

1. Download `CampusHub-<version>.pkg` from [Releases (latest)](https://github.com/Lis-louis/shonanschool-status/releases/latest) and open it
2. It has no Apple signature, so macOS shows a warning and stops. Close the warning (do not move it to the Trash)
3. Open **System Settings → Privacy & Security** and click **Open Anyway** near the bottom
4. Follow the installer. CampusHub opens when it finishes

Macs managed by a school or company may not allow this. If it does not work, use option B.

#### Option B: build it yourself

This uses Terminal. You build it on your own Mac, so there is no warning.

1. Open **Terminal** (Finder → Applications → Utilities → Terminal).
2. First time only, install the build tools. Paste this, press Return, and click "Install" in the window that appears (if it says "already installed", you already have them).
   ```sh
   xcode-select --install
   ```
3. Paste these three lines and press Return. They download the source into `shonanschool-status` in your home folder, build it, and put it in Applications (takes a few minutes).
   ```sh
   cd ~ && git clone https://github.com/Lis-louis/shonanschool-status.git
   cd ~/shonanschool-status
   ./scripts/build-app.sh --install
   ```
4. When it says "インストールしました: /Applications/キャンパスハブ.app", you're done. Open **キャンパスハブ** from Applications.

- If you see `swift: command not found` or `xcrun: error`, redo step 2.
- If `git clone` says "already exists", you already have the source; start from the second line of step 3.
- Keep the `shonanschool-status` folder after installing; you need it to update.

### Updates

#### Windows

The Windows version (0.3.0 and later) updates itself.

1. At launch (and every 3 hours after that) it checks [Releases](https://github.com/Lis-louis/shonanschool-status/releases) for a newer version
2. If there is one, it downloads it in the background and shows "**New version x.y.z is ready [Restart to update]**" at the top of the window
3. Click **Restart to update** and the app relaunches on the new version within a few seconds. If you just quit instead, the update is applied as the app closes

To check right away, use **Settings → App → Check for updates** (or the menu **File → Check for app updates**).

> Versions 0.2.0 and earlier have no automatic updates, so install the latest installer from Releases once by hand (your settings and sign-in details carry over).

#### macOS

The Mac version (0.16.0 and later) also updates itself. You don't need Terminal.

1. It checks for a new version at launch and every 3 hours after that, and downloads it in the background.
2. When it is ready, a message with an **更新する** (Update) button appears at the top of the window.
3. Click it to replace the app and open it again (your Mac may ask for permission). If you just quit instead, the update is installed when you quit.

Your settings and sign-in details carry over.

> Versions up to 0.15.0 don't replace themselves. Install the new `.pkg` once, as in option A.

To check right away, use **Settings → App → Check for updates** (or the menu **キャンパスハブ → アップデートを確認…**).

## Requirements

- Windows 10 / 11, 64-bit (x64)
- macOS 14 Sonoma or later
- To build: Node.js LTS (Windows version), Xcode 16 or later, or the Command Line Tools (`xcode-select --install`, with Swift 6) (Mac version)

## First-time setup

1. Save your student ID and password in **Settings → Sign-in**, then press **Refresh**.
2. To just look at the screens, use **Settings → Show sample data**.

## Screens

| Screen | What it shows |
|---|---|
| Home | Today's classes (click one to open its Moodle course, or search Moodle for it if no course matches) / **To-dos** = unfinished Moodle assignments (only what is due within 7 days, since classes are weekly; nothing that has not opened yet; work posted early because next week's class is cancelled is still shown) / announcements |
| Calendar | Month view of the weekly timetable, Moodle events, and deadlines |
| Moodle | **Summary**: assignments and deadlines, notifications (those about work you have already submitted are folded away), courses (with progress; hide courses you no longer take with "Hide" and bring them back from "Hidden courses"). **Browser**: the official site inside the app |
| Campus Square | **Summary**: timetable by weekday, cancellations / make-up classes, portal announcements. **Browser**: the official site |
| Settings | Sign-in, automatic sign-in, URLs, what to show, notifications, sample data, app version and update check, **connection diagnostics** |

### Shortcuts

| Action | Result |
|---|---|
| Ctrl+R (Windows) / ⌘R (Mac) | Refresh |
| Ctrl+1–5 (Windows) / ⌘1–5 (Mac) | Switch to Home, Calendar, Moodle, Campus Square, Settings |
| `CampusHub.exe --section calendar` (Windows)<br>`open -a キャンパスハブ --args --section calendar` (Mac) | Open on a given screen (`home` / `calendar` / `moodle` / `campusSquare` / `settings`) |

## How it works

1. **Automatic sign-in**: types your saved ID and password into the fields of the official sign-in pages (Moodle: `#username` / `#password`, Campus Square: `#userNameInput` / `#passwordInput`) and presses the button.
2. **Summaries**: opens the signed-in pages in a browser that is never shown, then
   - Moodle: calls the AJAX services that Moodle's own dashboard uses (`core_course_get_enrolled_courses_by_timeline_classification`, `core_calendar_get_action_events_by_timesort`, `message_popup_get_popup_notifications`) from the signed-in page.
   - Campus Square: reads the text in each portal panel, the weekday table (timetable), and the table on the cancellations page.
3. **In-app browser**: supports downloading materials (to your Downloads folder), uploading assignment files, and `_blank` links. Links outside the university's domain open in your default browser.

## API for other apps (0.7.0+)

Other apps can read what CampusHub has loaded — the timetable with period times, assignments and deadlines, cancellations and make-up classes, and notices — through a small read-only HTTP API (plus a "reload" request). Both the Mac and Windows versions serve the same paths and JSON.

- **Off by default.** Turn it on in Settings → "Connect other apps (API)".
- When on, it listens **only on this device (127.0.0.1)**. An optional switch opens it to other devices on the same Wi-Fi; even then it accepts only private (home-network) addresses. It is never reachable from the internet.
- **A token is required.** Create one per app in Settings; it is shown once, and only its SHA-256 hash is kept. Tokens can be revoked.
- IDs and passwords are never exposed. Requests from web pages (with an `Origin` header) are refused.

See [API.md](API.md) (Japanese) for the endpoints: `GET /v1/status`, `/v1/timetable`, `/v1/deadlines`, `/v1/changes`, `/v1/notices`, and `POST /v1/refresh`.

## Ask AI

Ask a local AI running on your own computer about a question you are stuck on: [lisorizon-winX](https://github.com/Lis-louis/lisorizon-WinX) on Windows, [lisorizon-MLX](https://github.com/Lis-louis/lisorizon-MLX) on Mac (Apple silicon, macOS 15+). The Mac version works the same way (same modes, prompts and three Gemma 4 models chosen by memory); its shortcut is ⌃⇧Space, region selection uses macOS's own screenshot selection (needs the Screen Recording permission), and setup installs lisorizon-MLX into Applications.

- **On by default** (turn it off in Settings → "AI に聞く（lisorizon-winX）"). It needs lisorizon-winX: one button in the AI window or Settings installs what is missing: lisorizon-winX (latest GitHub release, checked against the SHA-256 GitHub publishes; no admin rights) and the answer models: of three image-capable Gemma 4 models (E2B light, E4B medium, 12B smart), only those this PC's memory can run.
- Each question uses the smartest installed model that fits the memory free at that moment; if lisorizon-winX turns it away or unloads it for lack of memory, it asks again with the next smaller one.
- **From the screen**: drag around a question in any app (e.g. a Google Form in Chrome). **Ctrl+Shift+Space** starts this from anywhere. **From this page**: reads the text of the page open in CampusHub's in-app browser (or just the selected part).
- Two modes: **Answer only**, and **How to solve** (key point → hint → steps → answer, with the answer hidden until clicked).
- Everything goes only to lisorizon-winX on 127.0.0.1; nothing leaves the PC, and the conversation is not saved. AI can be wrong — follow your instructor's rules on using AI.

## AI organizer: mail, today's tasks, form answer check (0.10.0+)

These features are only for people who have the local AI installed (lisorizon-winX on Windows, lisorizon-MLX on Mac). Without it, the app shows **an invitation to install the AI** instead (no keyword-only fallback).

- **University mail** (sidebar "Mail" and Home): the AI reads mail from the university and Moodle, sorts it (action needed / class changes / exams / Moodle / events / notices / other) and writes **what it is, what to do, and the deadline**. Action items go to "To do"; dated ones go to the calendar.
- **Form answer check**: a Google Forms "copy of your response" mail marks that form assignment as answered (exact title match, otherwise the AI matches them; only receipts near the deadline count).
- **Today's tasks** (top of Home): up to 5 items. **The app decides the order** (overdue → within 24 h → within 3 days → can submit now → other → no deadline); the AI adds a short tip using your free time from the timetable.
- **How to start**: the "How to start" button on a to-do opens the assignment page and asks the AI for what to submit, the steps, a time estimate and cautions (not the answer).

Safety: a deadline picked by the AI is used only when the same date is written in the mail. Tips containing dates are dropped. Mail bodies and AI results stay in memory and are never saved; the AI runs only on this PC (127.0.0.1).

### Mail (Gmail) setup

Each user creates their own Google Cloud OAuth client once: create a project, enable the **Gmail API**, create the OAuth consent screen (External, Testing) and **add your university address as a test user**, create an OAuth client ID of type **Desktop app**, then enter the client ID and secret in **Settings → Mail (Gmail)** and press **Sign in with Google**. Access is read-only (gmail.readonly).

## Safety and privacy

- Your ID and password are stored only in the OS's secure storage, never in code, settings files, or logs.
  - Mac: Keychain (`WhenUnlockedThisDeviceOnly`: no iCloud sync or migration)
  - Windows: encrypted with DPAPI in `%APPDATA%\キャンパスハブ\secrets.json` (Electron safeStorage)
- Automatic sign-in only fills pages that are https and whose host exactly matches the configured sign-in host. Filling runs in an environment isolated from the page's own scripts.
- The sign-in button is pressed automatically at most once every 30 seconds, so repeated failures can't lock your account.
- What the app reads stays in memory and is never saved to disk. Cookies stay in the app's own storage (delete them with **Settings → Clear sign-in state**).
- Data is refreshed only by hand (at launch and with the Refresh button). The app never polls the university's servers in the background.
- The app update check connects only to GitHub (github.com, api.github.com, and GitHub's download host) and sends nothing beyond what an ordinary download does (never your ID, password, or anything the app has read).

> Check for yourself whether your university's terms of use and information policies allow automatic sign-in and reading pages this way.

## Build and run

### Windows (`windows/`)

Requires the LTS version of [Node.js](https://nodejs.org/).

```bat
cd windows
npm install
npm test             & rem unit tests
npm start            & rem launch without installing
npm run dist:win     & rem build the installer
```

`npm run dist:win` creates `dist\windows\CampusHub-Setup-<version>.exe` (for trying it on your own PC; releases are published automatically, see [Publishing a new version](#publishing-a-new-version-windows-and-macos) below).

### macOS

```sh
git clone https://github.com/Lis-louis/shonanschool-status.git
cd shonanschool-status

./scripts/build-app.sh --install   # installs /Applications/キャンパスハブ.app (use this to keep it in the Dock)
swift run                          # launch for development
swift test                         # unit tests
```

### Building the installers

| Installer | Command | Output |
|---|---|---|
| Windows `.exe` | `cd windows && npm run dist:win` (on Windows)<br>`./scripts/build-windows.sh` (on a Mac) | `dist/windows/CampusHub-Setup-<version>.exe` |

- The Windows `.exe` can also be built on a Mac (`./scripts/build-windows.sh --run` to preview the screens, `--test` to run the tests only).
- `./scripts/build-pkg.sh` (on a Mac) builds the Mac installer, `dist/CampusHub-<version>.pkg` (no Apple signature).

### Publishing a new version (Windows and macOS)

Windows and Mac share one version number: `"version"` in `windows/package.json` (the Mac script `scripts/build-app.sh` reads it from there too).

1. Make your changes
2. Bump `"version"` in `windows/package.json` (e.g. `0.3.6` → `0.3.7`)
3. Push to main

GitHub Actions (`.github/workflows/release-windows.yml`) then runs the tests, builds the Windows installer, and publishes it to [Releases](https://github.com/Lis-louis/shonanschool-status/releases) (tag `v<version>`): `CampusHub-Setup-<version>.exe`, `.exe.blockmap`, and `latest.yml`.

Once it is published, installed Windows copies show "Restart to update". The `.pkg` and the ZIP used for Mac updates are added to the same Release automatically (`.github/workflows/release-mac.yml`). Then run `./scripts/publish_mac_update.sh` to deliver the update to installed Mac copies.

- Pushing without bumping `version` does nothing (the Release for that version already has its files).
- Follow progress in the **Actions** tab on GitHub. To run it by hand: Actions → "Windows 版をリリース" → **Run workflow**. This also re-uploads any missing files after a failed run.
- Windows finds new versions through `latest.yml`, and the Mac version through the Release tag (`v<version>`), so don't delete them.

## Troubleshooting

**Settings → Connection diagnostics** and the diagnostics log show where loading stopped (host and path of the opened page, item counts, errors). Your ID, password, and class contents are never written there.

- Mac: `~/Library/Logs/CampusHub/diagnostics.log` (menu **View → Open diagnostics log folder** / **表示 → 診断ログのフォルダを開く**)
- Windows: `%APPDATA%\キャンパスハブ\logs\diagnostics.log` (menu **File → Open diagnostics log folder**)

## Where things are configured

| Item | Location |
|---|---|
| Per-university defaults (URLs, sign-in form selectors) | Mac: `Sources/CampusHub/Config/DefaultConfig.swift`<br>Windows: `windows/src/main/config.js` (same values; change both together) |
| Changes for your own computer only | The app's Settings (Mac: UserDefaults, Windows: `%APPDATA%\キャンパスハブ\settings.json`) |
| ID and password | **Settings → Sign-in** in the app |
| Scripts that run inside pages | Mac: `Sources/CampusHub/Web/Scripts.swift`, Windows: `windows/src/main/scripts.js` (same content) |
| Colors | `Sources/CampusHub/Theme/Theme.swift` (same values as Suzu's `appearance.palette`) |
| Images | `Sources/CampusHub/Resources/Appearance/` (Suzu's `face_*.jpg` and `hero_*.jpg`; the Windows version uses the same files) |
| App icon | Replace `icon/campus-hub.svg`, then run `./scripts/make-icon.sh && ./scripts/build-app.sh --install` |

## Project structure

```
Sources/CampusHub/        Mac version (SwiftUI)
├─ App.swift              launch, sidebar, overall layout
├─ Intro/                 startup animation (same as Suzu AI)
├─ Config/                per-university defaults
├─ Models/                settings, data types, URL validation
├─ Services/              Keychain, notifications, date reading, sample data
├─ Store/                 state and loading flow
├─ Theme/                 Suzu theme (colors, cards, faces, background)
├─ Web/                   automatic sign-in, hidden WebView, in-app browser, page scripts
├─ Views/                 screens
└─ Resources/Appearance/  Suzu's artwork
Tests/CampusHubTests/     tests for URL validation, Moodle response parsing, timetable, etc.
windows/                  Windows version (Electron)
├─ src/main/              sign-in, reading, storage (main process)
├─ src/renderer/          screens
├─ src/preload.js         bridge between the screens and the main process
└─ test/                  unit tests (npm test)
icon/                     app icon source (SVG)
packaging/                Mac icons (.icns, PNG)
scripts/                  build scripts for the Mac .app and Windows .exe
.github/workflows/        GitHub Actions that publish the Windows version to Releases
```

## Status

| Item | Status |
|---|---|
| Mac version (SwiftUI) | Done (installer or build it yourself; notifies you of new versions) |
| Windows version (Electron) | Done (installer and automatic updates) |
| Moodle / Campus Square sign-in and reading | Done |
| University mail (Gmail) connection | Back in 0.10.0 for people using the local AI (AI sorting, form answer check, today's tasks) |
| Distributing the Mac installer (.pkg) | Yes (no Apple signature; resumed in 0.6.1) |

### Confirmed values

| Item | Value | Status |
|---|---|---|
| Moodle | `https://moodle2026.shonan-it.ac.jp` | Confirmed (sign-in form too) |
| Campus Square | `https://portal.shonan-it.ac.jp/campusweb/` | Confirmed (sign-in form too) |
| Timetable | `campussquare.do?_flowId=RSW0001000-flow` | Confirmed (portal menu "履修登録・登録状況照会") |
| Cancellations / make-up classes | `_flowId=KHW0001100-flow` | Confirmed (page "休講補講参照"; read in list format for the next 5 weeks) |
| Grades | `SIW0001200-flow` | Confirmed (portal menu) |
| Syllabus | `https://syllabus.shonan-it.ac.jp/` | Confirmed (the university's public syllabus search) |
| Attendance | `https://syusseki.shonan-it.ac.jp/campusaa/` | From a link on the sign-in page |

If a link opens the wrong page: open the correct page in Campus Square's **Browser**, then use **…** at the top right → "このページを『時間割』に設定" (set this page as the timetable).

### Known limitations

- On Windows, deadline notifications appear in the notification center only while the app is running.
- If the university changes its sites, reading may stop working (check **Settings → Connection diagnostics**).
- The app is shown in Japanese only.

## Problems and requests

Please use [Issues](https://github.com/Lis-louis/shonanschool-status/issues/new/choose). **Anyone can read them, so do not include your student number, ID, password, grades, or personal information (check your screenshots too).** Report security problems as described in [SECURITY](SECURITY.md).

## License

Code and character are licensed separately.

| What | License |
|---|---|
| Code (`Sources/`, `Tests/`, `windows/`, `scripts/`, etc.) | [MIT License](LICENSE) |
| **The lisorizon logo** (`Sources/CampusHub/Resources/Appearance/lisorizon_logo.png`) | Not covered by the MIT License; reposting, redistribution and reuse are not allowed ([guidelines](CHARACTER_GUIDELINES.en.md#7-the-lisorizon-logo)) |
| The character Suzu (name, design, images in `Sources/CampusHub/Resources/Appearance/`, icons containing her artwork) | [Character Usage Guidelines](CHARACTER_GUIDELINES.en.md) |

You may draw and share non-commercial fan art of Suzu, with credit.
The following are not allowed:

- Uses that go against public decency
- Reposting or redistributing the images
- Commercial use
- Using Suzu for AI training

If you distribute a modified version of the app, remove all of Suzu's images and icons and the lisorizon logo (it is no longer the official version).

```
Character "Suzu" © Lis-louis
```
