import SwiftUI
import MetalKit

/// Um agente em volta do cérebro. `live`: 1 o trabalho está com ele, 2 o resultado acabou de voltar.
struct Satellite: Equatable { let name: String; let on: Bool; let live: Int }

extension Snapshot {
    /// As mesmas regras de useSatellites em apps/web/app/views/command.tsx.
    var satellites: [Satellite] {
        let short = ["claude-code": "Claude Code", "codex": "Codex", "claude-app": "Claude", "claude-duet": "Duet", "chatgpt": "ChatGPT", "openai-dots": "Dots", "meta-muse": "Muse"]
        return agents.filter { $0.revokedAt == nil }.map { a in
            let mine = tasks.filter { $0.assignedAgent == a.slug }
            let working = mine.contains { ["running", "assigned"].contains($0.status) }, back = mine.contains { $0.status == "completed" && -$0.updatedAt.timeIntervalSinceNow < 25 }
            return Satellite(name: short[a.slug] ?? a.name, on: ["Conectado e testado", "Autenticado"].contains(a.connection ?? ""), live: working ? 1 : back ? 2 : 0)
        }
    }
}

/// O cérebro do painel web, com o mesmo desenho, em Metal.
struct Brain: UIViewRepresentable {
    let agents: [Satellite]
    let busy: Bool
    /// Ao escrever, o cérebro cresce e sobe: fica só o horizonte dele no topo, e cada tecla manda uma onda.
    var writing = false
    var beat = 0
    var running = true
    @Environment(\.accessibilityReduceMotion) private var still

    func makeCoordinator() -> Painter? { Painter(MTLCreateSystemDefaultDevice()) }
    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero, device: context.coordinator?.device)
        v.colorPixelFormat = .bgra8Unorm
        v.isOpaque = false; v.backgroundColor = .clear; v.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        v.isUserInteractionEnabled = false; v.accessibilityElementsHidden = true
        v.delegate = context.coordinator
        return v
    }
    func updateUIView(_ v: MTKView, context: Context) {
        guard let p = context.coordinator else { return }
        if p.busy != busy { p.busy = busy; p.waveAt = CACurrentMediaTime() } // uma onda a cada mudança de verdade
        if p.beat != beat { p.beat = beat; if writing { p.waveAt = CACurrentMediaTime() } }
        p.writing = writing; p.jump = still
        p.show(agents, in: v, names: !writing)
        v.enableSetNeedsDisplay = still; v.isPaused = still || !running
        if still { v.setNeedsDisplay() }
    }

    final class Painter: NSObject, MTKViewDelegate {
        private struct Point { var x, y, z, layer, s: Float }
        private struct Uniforms { var time, amp, freq, rot, aspect, scale, px, act, flow, wave, waveK, glow, soft, lift: Float }
        private struct Vertex { var x, y, t, live: Float }
        /// Pontos em cascas de uma esfera e ligações entre vizinhos da casca de fora: build() da web.
        private static let shape: (points: [Point], lines: [Point]) = {
            let n = 4800, golden = Double.pi * (3 - 5.0.squareRoot())
            var seed = 7
            func rnd() -> Double { seed = (seed * 16807) % 2147483647; return Double(seed) / 2147483647 }
            let points: [Point] = (0..<n).map { i in
                let y = 1 - Double(i) / Double(n - 1) * 2, rad = (1 - y * y).squareRoot(), t = golden * Double(i)
                let a = cos(t) * rad + (rnd() - 0.5) * 0.05, c = sin(t) * rad + (rnd() - 0.5) * 0.05, b = y + (rnd() - 0.5) * 0.05, len = (a * a + b * b + c * c).squareRoot()
                let layer = rnd() < 0.62 ? 0.82 + rnd() * 0.18 : pow(rnd(), 0.7) * 0.8
                return Point(x: Float(a / len), y: Float(b / len), z: Float(c / len), layer: Float(layer), s: Float(rnd()))
            }
            let outer = stride(from: 0, to: n, by: 3).filter { points[$0].layer > 0.9 }.prefix(700).map { $0 }
            var lines: [Point] = []
            for a in outer {
                var best = [-1, -1], dist: [Float] = [9, 9]
                for b in outer where b != a {
                    let p = points[a], q = points[b], d = (p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y) + (p.z - q.z) * (p.z - q.z)
                    if d < dist[0] { dist = [d, dist[0]]; best = [b, best[0]] } else if d < dist[1] { dist[1] = d; best[1] = b }
                }
                for b in best where b > a { lines += [points[a], points[b]] }
            }
            return (points, lines)
        }()

        let device: MTLDevice
        private let queue: MTLCommandQueue, points: MTLBuffer, lines: MTLBuffer
        private let pointPipe, linePipe, agentLinePipe, agentDotPipe, composePipe: MTLRenderPipelineState
        private var layer: MTLTexture?
        private var agents: [Satellite] = [], labels: [UILabel] = []
        private var last = CACurrentMediaTime(), time = Float.random(in: 0..<100), rot: Float = 0
        private var look: [Float] = [0.5, 0.5, 0.1, 2.2, 0.2] // act, speed, amp, freq, flow
        private var near: Float = 0 // 0: a esfera inteira; 1: o horizonte
        var busy = false, waveAt = -1e9, writing = false, jump = false, beat = 0

        /// Sem Metal não há esfera, e a conversa segue igual.
        init?(_ device: MTLDevice?) {
            guard let device, let queue = device.makeCommandQueue(), let lib = device.makeDefaultLibrary() else { return nil }
            func pipe(_ v: String, _ f: String, add: Bool = true) -> MTLRenderPipelineState? {
                let d = MTLRenderPipelineDescriptor(); d.vertexFunction = lib.makeFunction(name: v); d.fragmentFunction = lib.makeFunction(name: f)
                let c = d.colorAttachments[0]!; c.pixelFormat = .bgra8Unorm
                if add { c.isBlendingEnabled = true; c.sourceRGBBlendFactor = .sourceAlpha; c.sourceAlphaBlendFactor = .sourceAlpha; c.destinationRGBBlendFactor = .one; c.destinationAlphaBlendFactor = .one }
                return try? device.makeRenderPipelineState(descriptor: d)
            }
            let s = Self.shape, size = MemoryLayout<Point>.stride
            guard let a = pipe("brainPoint", "brainPointColor"), let b = pipe("brainLine", "brainLineColor"), let c = pipe("agentVertex", "agentLine"), let d = pipe("agentVertex", "agentDot"), let e = pipe("brainQuad", "brainCompose", add: false),
                  let p = device.makeBuffer(bytes: s.points, length: s.points.count * size), let l = device.makeBuffer(bytes: s.lines, length: s.lines.count * size) else { return nil }
            self.device = device; self.queue = queue; points = p; lines = l
            pointPipe = a; linePipe = b; agentLinePipe = c; agentDotPipe = d; composePipe = e
            super.init()
        }

        func show(_ list: [Satellite], in view: UIView, names: Bool) {
            if labels.count != list.count { labels.forEach { $0.removeFromSuperview() }; labels = list.map { _ in let l = UILabel(); l.font = .systemFont(ofSize: 11.5); view.addSubview(l); return l } }
            agents = list
            for (l, a) in zip(labels, list) {
                l.text = a.name; l.isHidden = !names; l.sizeToFit()
                l.textColor = UIColor(a.live > 0 ? Theme.cyan : a.on ? Theme.mute : Theme.mute.opacity(0.6))
            }
        }
        func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}
        func draw(in view: MTKView) {
            let w = Int(view.drawableSize.width), h = Int(view.drawableSize.height)
            guard w > 0, h > 0, let out = view.currentRenderPassDescriptor, let screen = view.currentDrawable, let commands = queue.makeCommandBuffer() else { return }
            if layer?.width != w || layer?.height != h {
                let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: w, height: h, mipmapped: false)
                d.usage = [.renderTarget, .shaderRead]; d.storageMode = .private; layer = device.makeTexture(descriptor: d)
            }
            let now = CACurrentMediaTime(), dt = Float(min(0.1, now - last)); last = now
            let goal: [Float] = busy ? [0.78, 0.6, 0.11, 2.4, 1] : [0.5, 0.5, 0.1, 2.2, 0.2], k = 1 - exp(-dt * 10)
            for i in look.indices { look[i] += (goal[i] - look[i]) * k }
            near += ((writing ? 1 : 0) - near) * (jump ? 1 : 1 - exp(-dt * 7))
            time += dt * look[1] * 2; rot += dt * (0.05 + look[1] * 0.12)

            let aspect = Float(w) / Float(h), scale = min(1, aspect) * 0.9 / 1.02 * (1 + near * 2.6), unit = Float(view.contentScaleFactor), px = max(1.2, min(3.4, Float(view.bounds.height) * 1.5 / 260)) * unit * (1 + near * 0.35)
            var u = Uniforms(time: time, amp: look[2], freq: look[3], rot: rot, aspect: aspect, scale: scale, px: px, act: look[0], flow: look[4], wave: Float(now - waveAt) * 0.9, waveK: 1, glow: 1, soft: 0, lift: near * 2.62)
            let pass = MTLRenderPassDescriptor(); pass.colorAttachments[0].texture = layer; pass.colorAttachments[0].loadAction = .clear; pass.colorAttachments[0].storeAction = .store; pass.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
            guard let e = commands.makeRenderCommandEncoder(descriptor: pass) else { return }
            func paint(_ p: MTLRenderPipelineState, _ kind: MTLPrimitiveType, _ count: Int) {
                e.setRenderPipelineState(p); e.setVertexBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1); e.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
                e.drawPrimitives(type: kind, vertexStart: 0, vertexCount: count)
            }
            e.setVertexBuffer(lines, offset: 0, index: 0); paint(linePipe, .line, Self.shape.lines.count)
            e.setVertexBuffer(points, offset: 0, index: 0); paint(pointPipe, .point, Self.shape.points.count)
            if near > 0.03 { // de perto a esfera ficaria rala: os mesmos pontos, girados, enchem o horizonte
                let kept = (u.rot, u.px); u.px = px * near
                for turn in 1...4 { u.rot = kept.0 + Float(turn) * 1.27; paint(pointPipe, .point, Self.shape.points.count) }
                (u.rot, u.px) = kept
            }
            u.glow = 4.2; u.soft = 1; paint(pointPipe, .point, 1400) // o brilho: os mesmos pontos, grandes e fracos

            var line: [Vertex] = [], dots: [Vertex] = []
            if near < 0.5 { for (i, s) in agents.enumerated() {
                let a = Float(i) / Float(agents.count) * 2 * .pi + time * 0.025, x = cos(a) * 1.42, z = sin(a) * 1.42, y = sin(a * 2 + 0.6) * 0.1 - 0.08
                let py = 0.95 * y - 0.31 * z, pz = 0.31 * y + 0.95 * z, f = 2.3 / (3.3 - pz) * scale, sx = x / aspect * f, sy = py * f
                for step in 0..<24 { for q in [Float(step) / 24, Float(step + 1) / 24] { line.append(Vertex(x: sx * (0.12 + 0.88 * q), y: sy * (0.12 + 0.88 * q), t: q, live: Float(s.live))) } }
                dots.append(Vertex(x: sx, y: sy, t: 1, live: s.on ? 1 : 0))
                let l = labels[i], size = view.bounds.size
                let left = CGFloat((sx + 1) / 2) * size.width + 10
                l.frame.origin = CGPoint(x: max(4, min(left, size.width - l.bounds.width - 4)), y: CGFloat((1 - sy) / 2) * size.height + 8)
                l.alpha = pz < -0.15 ? 0.22 : 1
            } }
            if !line.isEmpty, let lb = device.makeBuffer(bytes: line, length: line.count * MemoryLayout<Vertex>.stride) {
                u.glow = 7 * unit
                e.setVertexBuffer(lb, offset: 0, index: 0); paint(agentLinePipe, .line, line.count)
                e.setVertexBytes(dots, length: dots.count * MemoryLayout<Vertex>.stride, index: 0); paint(agentDotPipe, .point, dots.count)
            }
            e.endEncoding()
            if let c = commands.makeRenderCommandEncoder(descriptor: out) { c.setRenderPipelineState(composePipe); c.setFragmentTexture(layer, index: 0)
                var rim = SIMD4<Float>(Float(w) / 2, Float(h) / 2 * (1 - u.lift), 0.735 * scale * Float(h) / 2, near * (0.55 + 0.45 * exp(-Float(now - waveAt) * 3))); c.setFragmentBytes(&rim, length: 16, index: 0)
                 c.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3); c.endEncoding() }
            commands.present(screen); commands.commit()
        }
    }
}
