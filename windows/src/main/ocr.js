'use strict';
// 画面の切り抜きの文字を読む（Windows に入っている OCR：Windows.Media.Ocr。日本語）。
// 小さいモデルは画像の細かい文字（数字・選択肢）を読みまちがえやすいので、読んだ文を画像に添えて渡す。
// 記号（∫・²・√ など）は OCR がまちがえやすいので、AI には「記号は画像を正とする」と伝える（assist-prompts.js の ocrBlock）。
// Windows PowerShell 5.1（どの Windows にもある）で WinRT を呼ぶ。ネットにはつながない。Mac 版は Vision（Services/OCR.swift）。

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Wait-Op($op, [type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(); $task.Result }
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:CAMPUSHUB_OCR_FILE)) ([Windows.Storage.StorageFile])
$stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ja'))
if ($engine -eq $null) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if ($engine -eq $null) { exit 3 }
$result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$stream.Dispose()
foreach ($l in $result.Lines) { $l.Text }
`;

const CJK = '\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef';

/** OCR の文を整える：日本語の文字のあいだに入る空白を消す */
function tidy(text) {
  const between = new RegExp(`([${CJK}]) +(?=[${CJK}])`, 'g');
  return String(text ?? '').split(/\r?\n/)
    .map(l => l.replace(/([゠-ヿ]) ?- ?(?=[゠-ヿ])/g, '$1ー').replace(between, '$1').replace(/ +/g, ' ').trim())
    .filter(Boolean).join('\n');
}

/**
 * 画像（PNG か JPEG のバイト列）の文字を読む。読めない（OCR が無い・失敗）ときは ''。
 * 写真の切り抜きは数百 KB ほど。一時ファイルに書いて読み、すぐ消す
 */
async function recognize(buf, { timeout = 15000 } = {}) {
  if (process.platform !== 'win32' || !buf?.length) return '';
  const file = path.join(os.tmpdir(), `campushub-ocr-${process.pid}-${Date.now()}.${buf[0] === 0xff ? 'jpg' : 'png'}`);
  fs.writeFileSync(file, buf);
  try {
    const out = await new Promise(resolve => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
        { env: { ...process.env, CAMPUSHUB_OCR_FILE: file }, timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 4 << 20 },
        (err, stdout) => resolve(err ? '' : stdout));
    });
    return tidy(out);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/** data: URL（画像）から読む */
async function recognizeDataURL(url, opts) {
  const m = /^data:image\/(?:png|jpeg);base64,(.+)$/.exec(String(url ?? ''));
  return m ? recognize(Buffer.from(m[1], 'base64'), opts) : '';
}

module.exports = { recognize, recognizeDataURL, tidy };
