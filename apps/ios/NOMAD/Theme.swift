import SwiftUI

/// As mesmas cores da interface web (apps/web/app/globals.css).
enum Theme {
    static let bg = Color(hex: 0x050506), panel = Color(hex: 0x101114), surface = Color(hex: 0x191B20)
    static let text = Color(hex: 0xF4F5F7), mute = Color(hex: 0x8B909A), line = Color(hex: 0xF4F5F7).opacity(0.09)
    static let cyan = Color(hex: 0x72DFFF), green = Color(hex: 0x34D399), amber = Color(hex: 0xF5B454), red = Color(hex: 0xF87171)
    static let violet = Color(hex: 0xA78BFA)
}

extension Color {
    init(hex: UInt32) {
        self.init(.sRGB, red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255, opacity: 1)
    }
}

/// O fundo da interface: preto com uma luz suave de cima.
struct Backdrop: View {
    var body: some View {
        ZStack {
            Theme.bg
            RadialGradient(colors: [Theme.cyan.opacity(0.09), .clear], center: UnitPoint(x: 0.62, y: -0.1), startRadius: 0, endRadius: 460)
            RadialGradient(colors: [Theme.violet.opacity(0.06), .clear], center: UnitPoint(x: -0.1, y: 1.1), startRadius: 0, endRadius: 420)
        }
        .ignoresSafeArea()
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Theme.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.line))
    }
}

struct PrimaryButton: ButtonStyle {
    var tint: Color = Theme.text
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(Theme.bg)
            .background(tint, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.75 : 1)
    }
}

struct QuietButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(Theme.text)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line))
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.7 : 1)
    }
}

/// O núcleo: a mesma esfera de pontos da web, desenhada nativamente. Só se agita com o que acontece de verdade
/// (ouvindo, pensando, falando); `level` é o volume real do microfone ou da voz.
struct CoreOrb: View {
    enum Mood { case idle, listening, thinking, speaking, alert }
    var mood: Mood
    var level: Double = 0
    @Environment(\.accessibilityReduceMotion) private var still

    private static let points: [(x: Double, y: Double, z: Double, r: Double, s: Double)] = {
        let n = 620, golden = Double.pi * (3 - 5.0.squareRoot())
        var seed: UInt64 = 7
        func rnd() -> Double { seed = (seed &* 16807) % 2147483647; return Double(seed) / 2147483647 }
        return (0..<n).map { i in
            let y = 1 - Double(i) / Double(n - 1) * 2, rad = (1 - y * y).squareRoot(), t = golden * Double(i)
            let shell = rnd() < 0.7 ? 0.84 + rnd() * 0.16 : 0.35 + rnd() * 0.45
            return (cos(t) * rad, y, sin(t) * rad, shell, rnd())
        }
    }()

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { timeline in
            Canvas { context, size in draw(context, size, timeline.date.timeIntervalSinceReferenceDate) }
        }
        .accessibilityHidden(true)
    }

    private func draw(_ context: GraphicsContext, _ size: CGSize, _ time: Double) {
        let act: Double
        switch mood { case .idle: act = 0.15; case .listening: act = 0.6; case .thinking: act = 0.85; case .speaking: act = 0.95; case .alert: act = 0.7 }
        let speed: Double = mood == .thinking ? 0.55 : 0.16
        let tint = mood == .alert ? Theme.amber : Theme.cyan
        let radius = Double(min(size.width, size.height)) * 0.39 * (1 + level * 0.12 + 0.015 * sin(time * 1.3))
        let cx = Double(size.width) / 2, cy = Double(size.height) / 2
        let a = time.truncatingRemainder(dividingBy: 10_000) * speed, ca = cos(a), sa = sin(a)
        let glow = CGRect(x: cx - radius * 1.25, y: cy - radius * 1.25, width: radius * 2.5, height: radius * 2.5)
        context.fill(Path(ellipseIn: glow), with: .radialGradient(Gradient(colors: [tint.opacity(0.10 + act * 0.10 + level * 0.15), .clear]),
                                                                  center: CGPoint(x: cx, y: cy), startRadius: 0, endRadius: radius * 1.25))
        for p in Self.points {
            let x = p.x * ca + p.z * sa, z = p.z * ca - p.x * sa
            let wave = 1 + (0.03 + act * 0.05 + level * 0.18) * sin(p.y * 5 + time * 2 + p.s * 6)
            let r = radius * p.r * wave, depth = (z + 1) / 2
            let d = 0.9 + 1.7 * depth * (0.5 + p.s) + level * 1.2
            let twinkle = 0.55 + 0.45 * sin(time * (0.6 + p.s * 1.7) + p.s * 40)
            let dot = CGRect(x: cx + x * r - d / 2, y: cy + p.y * r - d / 2, width: d, height: d)
            context.fill(Path(ellipseIn: dot), with: .color((p.s < act ? tint : Theme.text).opacity((0.12 + 0.75 * depth) * twinkle)))
        }
    }
}
