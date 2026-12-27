// 앱 아이콘 생성: swift tools/make-icon.swift  (노트 한 장 + 음성 파형)
// iOS/iPadOS 는 꽉 찬 정사각형(시스템이 모서리를 깎음), macOS 는 여백이 있는 둥근 사각형.
import AppKit

let out = "App/Assets.xcassets/AppIcon.appiconset"
let space = CGColorSpace(name: CGColorSpace.sRGB)!
func color(_ hex: Int, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: space, components: [CGFloat(hex >> 16 & 255) / 255, CGFloat(hex >> 8 & 255) / 255, CGFloat(hex & 255) / 255, a])!
}

func draw(_ c: CGContext) {   // 1024 좌표계, 원점은 왼쪽 아래
    let bg = CGGradient(colorsSpace: space, colors: [color(0x4F7BFF), color(0x2A2F9E)] as CFArray, locations: [0, 1])!
    c.drawLinearGradient(bg, start: CGPoint(x: 0, y: 1024), end: CGPoint(x: 1024, y: 0), options: [])
    // 노트: 오른쪽 위 모서리가 접힌 종이
    let l: CGFloat = 232, r: CGFloat = 792, b: CGFloat = 172, t: CGFloat = 852, fold: CGFloat = 150, rad: CGFloat = 64
    let page = CGMutablePath()
    page.move(to: CGPoint(x: l + rad, y: t))
    page.addLine(to: CGPoint(x: r - fold, y: t))
    page.addLine(to: CGPoint(x: r, y: t - fold))
    page.addArc(tangent1End: CGPoint(x: r, y: b), tangent2End: CGPoint(x: l, y: b), radius: rad)
    page.addArc(tangent1End: CGPoint(x: l, y: b), tangent2End: CGPoint(x: l, y: t), radius: rad)
    page.addArc(tangent1End: CGPoint(x: l, y: t), tangent2End: CGPoint(x: r, y: t), radius: rad)
    page.closeSubpath()
    c.saveGState()
    c.setShadow(offset: CGSize(width: 0, height: -16), blur: 48, color: color(0x0A0E50, 0.45))
    c.addPath(page); c.setFillColor(color(0xFFFFFF)); c.fillPath()
    c.restoreGState()
    let flap = CGMutablePath()
    flap.move(to: CGPoint(x: r - fold, y: t))
    flap.addLine(to: CGPoint(x: r, y: t - fold))
    flap.addLine(to: CGPoint(x: r - fold + 40, y: t - fold))
    flap.addArc(tangent1End: CGPoint(x: r - fold, y: t - fold), tangent2End: CGPoint(x: r - fold, y: t), radius: 40)
    flap.closeSubpath()
    c.addPath(flap); c.setFillColor(color(0xB9C8FF)); c.fillPath()
    // 파형 막대
    let heights: [CGFloat] = [130, 270, 400, 210, 310, 130]
    let w: CGFloat = 46, gap: CGFloat = 32, cy: CGFloat = 462
    var x = 512 - (CGFloat(heights.count) * w + CGFloat(heights.count - 1) * gap) / 2
    for (i, h) in heights.enumerated() {
        c.addPath(CGPath(roundedRect: CGRect(x: x, y: cy - h / 2, width: w, height: h), cornerWidth: w / 2, cornerHeight: w / 2, transform: nil))
        c.setFillColor(color(i == 2 ? 0xFF7A45 : 0x3552D8)); c.fillPath()
        x += w + gap
    }
}

func render(_ px: Int, mac: Bool, _ name: String) {
    let info = mac ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast   // iOS 아이콘은 투명도 금지
    let c = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info.rawValue)!
    c.scaleBy(x: CGFloat(px) / 1024, y: CGFloat(px) / 1024)
    if mac {
        c.addPath(CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824), cornerWidth: 185, cornerHeight: 185, transform: nil)); c.clip()
        c.translateBy(x: 100, y: 100); c.scaleBy(x: 824 / 1024, y: 824 / 1024)
    }
    draw(c)
    try! NSBitmapImageRep(cgImage: c.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(out)/\(name)"))
}

var images: [[String: String]] = [["idiom": "universal", "platform": "ios", "size": "1024x1024", "filename": "ios-1024.png"]]
render(1024, mac: false, "ios-1024.png")
for px in [16, 32, 64, 128, 256, 512, 1024] { render(px, mac: true, "mac-\(px).png") }
for pt in [16, 32, 128, 256, 512] {
    for s in [1, 2] { images.append(["idiom": "mac", "size": "\(pt)x\(pt)", "scale": "\(s)x", "filename": "mac-\(pt * s).png"]) }
}
let json: [String: Any] = ["images": images, "info": ["author": "xcode", "version": 1]]
try! JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys]).write(to: URL(fileURLWithPath: "\(out)/Contents.json"))
