// O cursor do N.O.M.A.D. na tela: mostra o que o NOMAD Pilot está fazendo de verdade, nada mais.
// Desenhado só a partir dos eventos que o executor imprime para ações reais (desktop-pilot.mjs → "@@NOMAD {...}").
// Uma janela transparente por cima de tudo, que deixa passar todos os cliques (nunca bloqueia você), com um cursor
// próprio (anel ciano + "N.O.M.A.D."), movimento suave até o elemento, destaque discreto do alvo e o que está
// acontecendo (lendo, clicando, digitando). Some sozinho quando o Pilot fica ocioso. Esc duas vezes ou o menu ⬡ param tudo.
import Cocoa
import QuartzCore

final class NomadCursor {
    private var panel: NSPanel?
    private let ring = CAShapeLayer(), dot = CAShapeLayer(), pill = CALayer(), text = CATextLayer(), target = CAShapeLayer(), ripple = CAShapeLayer()
    private let cursorGroup = CALayer()
    private var hideWork: DispatchWorkItem?
    private var app = ""
    private let cyan = NSColor(srgbRed: 0.31, green: 0.89, blue: 1.0, alpha: 1)
    private let ink = NSColor(srgbRed: 0.02, green: 0.02, blue: 0.03, alpha: 0.86)

    /// Um evento do executor: start, look, click, type, act, retry, end. rect em pontos globais (origem no topo).
    func handle(_ event: [String: Any]) {
        let kind = event["kind"] as? String ?? ""
        let label = (event["label"] as? String).map { String($0.prefix(48)) } ?? ""
        let rect = (event["rect"] as? [NSNumber]).flatMap { $0.count == 4 ? CGRect(x: $0[0].doubleValue, y: $0[1].doubleValue, width: $0[2].doubleValue, height: $0[3].doubleValue) : nil }
        switch kind {
        case "start":
            app = event["app"] as? String ?? ""
            show()
            say("N.O.M.A.D. · \(app)")
        case "look": show(); say("N.O.M.A.D. · lendo \(app)"); pulse()
        case "click": show(); moveTo(rect); say(label.isEmpty ? "N.O.M.A.D. · clicando" : "N.O.M.A.D. · clicando em \(label)"); click()
        case "type": show(); moveTo(rect); say(label.isEmpty ? "N.O.M.A.D. · digitando" : "N.O.M.A.D. · digitando em \(label)")
        case "act": show(); moveTo(rect); say(label.isEmpty ? "N.O.M.A.D. · agindo" : "N.O.M.A.D. · \(label)")
        case "guide": show(); moveTo(rect); say(label.isEmpty ? "N.O.M.A.D. · é aqui" : "N.O.M.A.D. · clique em \(label)")
        case "retry": show(); say("N.O.M.A.D. · tentando de outro jeito")
        case "end": scheduleHide(after: 1.4); return
        default: return
        }
        scheduleHide(after: 6) // ocioso: some sozinho
    }
    /// Interrompido (Esc Esc, menu, "para tudo"): some na hora.
    func stopNow() { hideWork?.cancel(); fade(out: true) }

    private func ensurePanel() -> NSPanel {
        if let p = panel { return p }
        let frame = NSScreen.screens.reduce(NSRect.zero) { $0.union($1.frame) }
        let p = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        p.ignoresMouseEvents = true // todos os cliques passam: o cursor nunca bloqueia você
        p.level = .statusBar
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.isReleasedWhenClosed = false
        let view = NSView(frame: NSRect(origin: .zero, size: frame.size))
        view.wantsLayer = true
        p.contentView = view
        guard let root = view.layer else { panel = p; return p }

        target.fillColor = cyan.withAlphaComponent(0.08).cgColor
        target.strokeColor = cyan.withAlphaComponent(0.85).cgColor
        target.lineWidth = 1.5
        target.shadowColor = cyan.cgColor; target.shadowRadius = 8; target.shadowOpacity = 0.6; target.shadowOffset = .zero
        target.opacity = 0
        root.addSublayer(target)

        ring.path = CGPath(ellipseIn: CGRect(x: -11, y: -11, width: 22, height: 22), transform: nil)
        ring.fillColor = cyan.withAlphaComponent(0.14).cgColor
        ring.strokeColor = cyan.cgColor
        ring.lineWidth = 2
        ring.shadowColor = cyan.cgColor; ring.shadowRadius = 6; ring.shadowOpacity = 0.8; ring.shadowOffset = .zero
        dot.path = CGPath(ellipseIn: CGRect(x: -3, y: -3, width: 6, height: 6), transform: nil)
        dot.fillColor = NSColor.white.cgColor
        ripple.path = ring.path
        ripple.fillColor = NSColor.clear.cgColor
        ripple.strokeColor = cyan.cgColor
        ripple.lineWidth = 1.5
        ripple.opacity = 0

        pill.backgroundColor = ink.cgColor
        pill.cornerRadius = 9
        pill.borderColor = cyan.withAlphaComponent(0.55).cgColor
        pill.borderWidth = 1
        text.fontSize = 11.5
        text.font = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
        text.foregroundColor = NSColor.white.cgColor
        text.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
        text.alignmentMode = .left
        pill.addSublayer(text)

        cursorGroup.addSublayer(ripple)
        cursorGroup.addSublayer(ring)
        cursorGroup.addSublayer(dot)
        cursorGroup.addSublayer(pill)
        cursorGroup.opacity = 0
        let start = NSEvent.mouseLocation
        cursorGroup.position = CGPoint(x: start.x - frame.minX, y: start.y - frame.minY)
        root.addSublayer(cursorGroup)
        panel = p
        return p
    }

    private func show() {
        let p = ensurePanel()
        if !p.isVisible { p.orderFrontRegardless() }
        hideWork?.cancel()
        fade(out: false)
    }
    private func fade(out: Bool) {
        CATransaction.begin(); CATransaction.setAnimationDuration(out ? 0.35 : 0.2)
        cursorGroup.opacity = out ? 0 : 1
        if out { target.opacity = 0 }
        CATransaction.commit()
        if out { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in if self?.cursorGroup.opacity == 0 { self?.panel?.orderOut(nil) } } }
    }
    private func scheduleHide(after seconds: Double) {
        hideWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.fade(out: true) }
        hideWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: w)
    }
    /// Pontos globais do Peekaboo (origem no topo da tela principal) → coordenadas desta janela (origem embaixo).
    private func local(_ r: CGRect) -> CGRect? {
        guard let p = panel, let primary = NSScreen.screens.first else { return nil }
        let flippedY = primary.frame.maxY - r.origin.y - r.height
        return CGRect(x: r.origin.x - p.frame.minX, y: flippedY - p.frame.minY, width: r.width, height: r.height)
    }
    private func moveTo(_ rect: CGRect?) {
        guard let rect = rect, rect.width > 0, rect.height > 0, let r = local(rect) else { return }
        let center = CGPoint(x: r.midX, y: r.midY)
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.45)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1))
        cursorGroup.position = center
        target.path = CGPath(roundedRect: r.insetBy(dx: -4, dy: -4), cornerWidth: 7, cornerHeight: 7, transform: nil)
        target.opacity = 1
        CATransaction.commit()
    }
    private func say(_ s: String) {
        let font = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
        let width = (s as NSString).size(withAttributes: [.font: font]).width + 20
        CATransaction.begin(); CATransaction.setDisableActions(true)
        text.string = s
        pill.frame = CGRect(x: 16, y: -30, width: width, height: 20)
        text.frame = CGRect(x: 10, y: 3, width: width - 16, height: 15)
        CATransaction.commit()
    }
    private func pulse() {
        let a = CABasicAnimation(keyPath: "transform.scale")
        a.fromValue = 1; a.toValue = 1.25; a.duration = 0.5; a.autoreverses = true; a.repeatCount = 2
        ring.add(a, forKey: "pulse")
    }
    private func click() {
        let grow = CABasicAnimation(keyPath: "transform.scale"); grow.fromValue = 1; grow.toValue = 2.4
        let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 0.9; fade.toValue = 0
        let g = CAAnimationGroup(); g.animations = [grow, fade]; g.duration = 0.5; g.beginTime = CACurrentMediaTime() + 0.4
        ripple.add(g, forKey: "click")
    }
}
