// インストーラーの左下に出す絵を作る（620×418。左の余白にアイコンだけ）。 引数: アイコンの PNG, 出力先
import AppKit
let a = CommandLine.arguments
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1240, pixelsHigh: 836, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                           isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
rep.size = NSSize(width: 620, height: 418)
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let box = NSRect(x: 30, y: 28, width: 118, height: 118)
NSBezierPath(roundedRect: box, xRadius: 26, yRadius: 26).addClip()   // アイコンは四角なので角を丸める
NSImage(contentsOfFile: a[1])!.draw(in: box)
NSGraphicsContext.current?.flushGraphics()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[2]))
