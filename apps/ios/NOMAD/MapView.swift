import SwiftUI

/// O mapa neural: o que existe no NOMAD e como se liga, de /api/graph. Toque num ponto para ver o que é.
struct MapView: View {
    @EnvironmentObject var store: Store
    private struct Kind { let name: String; let tint: Color; let r: Double }
    private static let kinds: [String: Kind] = ["note": .init(name: "Notas", tint: Color(hex: 0xB3B3B3), r: 3.4), "agent": .init(name: "Agentes", tint: Theme.text, r: 6.5), "project": .init(name: "Projetos", tint: Theme.violet, r: 6), "conversation": .init(name: "Conversas", tint: Color(hex: 0xC4B5FD), r: 4.2),
        "task": .init(name: "Tarefas", tint: Theme.mute, r: 3.6), "result": .init(name: "Resultados", tint: Color(hex: 0x6EE7B7), r: 3.2), "memory": .init(name: "Memórias", tint: Color(hex: 0x93B4DC), r: 3.2), "file": .init(name: "Arquivos", tint: Color(hex: 0xB8C1CC), r: 3), "automation": .init(name: "Automações", tint: Color(hex: 0xE3C58F), r: 4),
        "decision": .init(name: "Decisões", tint: Color(hex: 0x86D4B2), r: 3.4), "approval": .init(name: "Aprovações", tint: Theme.amber, r: 4.4), "tag": .init(name: "Contextos", tint: Color(hex: 0x5D626C), r: 2.6), "message": .init(name: "Análises", tint: Color(hex: 0x7DD3FC), r: 3.4)]
    private static let modes = [("agents", "Agentes", ["agent", "task", "result", "project", "approval", "conversation", "message"]), ("knowledge", "Conhecimento", ["note", "tag", "project", "memory", "conversation", "file", "automation", "decision", "result"])]
    private static let facts = ["objetivo": "Objetivo", "estado": "Estado", "agente": "Agente", "erro": "Erro", "conteudo": "Conteúdo", "origem": "Origem", "pedido": "Pedido", "resposta": "Resposta", "resultado": "Resultado", "resumo": "Resumo", "papel": "Papel", "modo": "Como roda", "limitacoes": "Limitações"]

    @State private var graph = JSON(nil)
    @State private var mode = "agents"
    @State private var problem: String?
    @State private var nodes: [JSON] = []
    @State private var links: [(Int, Int)] = []
    @State private var spots: [CGPoint] = []
    @State private var reach = 300.0 // até onde vão os pontos: o mapa abre inteiro na tela
    @State private var chosen: Int?
    @State private var search = ""
    @State private var zoom = 1.0
    @State private var pan = CGSize.zero
    @GestureState private var pinch = 1.0
    @GestureState private var drag = CGSize.zero

    var body: some View {
        VStack(spacing: 0) {
            Picker("Modo", selection: $mode) { ForEach(Self.modes, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented).padding(.horizontal, 16).padding(.vertical, 10)
            GeometryReader { g in
                let k = zoom * pinch * Double(min(g.size.width, g.size.height)) / 2.15 / reach, dx = Double(g.size.width) / 2 + pan.width + drag.width, dy = Double(g.size.height) / 2 + pan.height + drag.height
                let at = { (i: Int) in CGPoint(x: dx + spots[i].x * k, y: dy + spots[i].y * k) }
                Canvas { context, size in
                    guard spots.count == nodes.count else { return }
                    let near = chosen.map { c in Set(links.filter { $0.0 == c || $0.1 == c }.flatMap { [$0.0, $0.1] } + [c]) }
                    var quiet = Path(), lit = Path()
                    for (a, b) in links { if a == chosen || b == chosen { lit.move(to: at(a)); lit.addLine(to: at(b)) } else { quiet.move(to: at(a)); quiet.addLine(to: at(b)) } }
                    context.stroke(quiet, with: .color(Theme.text.opacity(near == nil ? 0.1 : 0.04)), lineWidth: 0.7); context.stroke(lit, with: .color(Theme.cyan.opacity(0.6)), lineWidth: 1.2)
                    for i in nodes.indices {
                        let kind = Self.kinds[nodes[i].type.text], p = at(i), r = (kind?.r ?? 3) * max(0.55, min(1.6, k.squareRoot())), found = !search.isEmpty && nodes[i].label.text.localizedCaseInsensitiveContains(search)
                        guard p.x > -40, p.y > -40, p.x < size.width + 40, p.y < size.height + 40 else { continue }
                        let faded = (near.map { !$0.contains(i) } ?? false) || (!search.isEmpty && !found)
                        context.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)), with: .color((kind?.tint ?? Theme.mute).opacity(faded ? 0.18 : 1)))
                        if i == chosen || found || (near?.contains(i) ?? false) || (!faded && ["agent", "project"].contains(nodes[i].type.text)) {
                            context.draw(Text(nodes[i].label.text.prefix(28)).font(.caption2).foregroundStyle(faded ? Theme.mute : Theme.text), at: CGPoint(x: p.x, y: p.y + r + 9))
                        }
                    }
                }
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 6).updating($drag) { v, s, _ in s = v.translation }.onEnded { pan.width += $0.translation.width; pan.height += $0.translation.height })
                .simultaneousGesture(MagnifyGesture().updating($pinch) { v, s, _ in s = v.magnification }.onEnded { zoom = min(10, max(0.5, zoom * $0.magnification)) })
                .simultaneousGesture(SpatialTapGesture().onEnded { tap in
                    guard spots.count == nodes.count else { return }
                    let near = nodes.indices.map { ($0, hypot(at($0).x - tap.location.x, at($0).y - tap.location.y)) }.min { $0.1 < $1.1 }
                    chosen = near.flatMap { $0.1 < 26 ? $0.0 : nil }
                })
                .accessibilityLabel("Mapa com \(nodes.count) itens e \(links.count) ligações. A busca acima encontra um item.")
                .overlay { if let problem { ContentUnavailableView("O mapa não abriu", systemImage: "exclamationmark.triangle", description: Text(problem)) } else if nodes.isEmpty { if graph.some { Hint("Nada para mostrar neste modo ainda.") } else { ProgressView("Montando o mapa") } } }
            }
            if let c = chosen, nodes.indices.contains(c) { details(nodes[c], c).transition(.move(edge: .bottom)) } else { legend }
        }
        .background(Backdrop())
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar no mapa")
        .onSubmit(of: .search) { chosen = nodes.firstIndex { $0.label.text.localizedCaseInsensitiveContains(search) } }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { withAnimation { zoom = 1; pan = .zero; chosen = nil } } label: { Label("Centralizar", systemImage: "scope") } } }
        .task { do { graph = try await API.shared.json("/api/graph") } catch is CancellationError {} catch { problem = error.localizedDescription } }
        .task(id: "\(mode) \(graph.some)") { await build() }
    }
    private var legend: some View {
        Wrap(gap: 12) { ForEach(Self.modes.first { $0.0 == mode }?.2 ?? [], id: \.self) { k in if nodes.contains(where: { $0.type.str == k }) { HStack(spacing: 5) { Circle().fill(Self.kinds[k]!.tint).frame(width: 8, height: 8); Hint(Self.kinds[k]!.name) } } } }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
    }
    private func details(_ n: JSON, _ i: Int) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top) { VStack(alignment: .leading, spacing: 2) { Hint(Self.kinds[n.type.text]?.name ?? ""); Text(n.label.text).font(.headline) }; Spacer(); Button { chosen = nil } label: { Image(systemName: "xmark").frame(width: 44, height: 44) }.accessibilityLabel("Fechar") }
                ForEach(Self.facts.keys.sorted(), id: \.self) { k in if let v = n.meta[k].str { Row(Self.facts[k]!, k == "estado" ? Work.names[v] ?? v : v) } }
                let task = n.id.text.hasPrefix("task:") ? String(n.id.text.dropFirst(5)) : "", slug = n.id.text.hasPrefix("agent:") ? String(n.id.text.dropFirst(6)) : ""
                if store.snap?.tasks.contains(where: { $0.id == task }) == true { NavigationLink("Abrir tarefa") { TaskDetail(id: task) }.buttonStyle(Pill()) }
                if store.snap?.agents.contains(where: { $0.slug == slug }) == true { NavigationLink("Abrir agente") { AgentDetail(slug: slug) }.buttonStyle(Pill()) }
                let near = links.filter { $0.0 == i || $0.1 == i }.map { $0.0 == i ? $0.1 : $0.0 }
                Hint("Ligado a \(near.count)")
                ForEach(Array(Set(near)).sorted().prefix(20), id: \.self) { o in Button(nodes[o].label.text) { chosen = o }.frame(minHeight: 40).multilineTextAlignment(.leading) }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }.frame(maxHeight: 280).background(Theme.panel)
    }

    /// Escolhe o que aparece e solta os pontos: quem se liga se aproxima, todos se afastam um pouco. A conta roda fora da tela.
    private func build() async {
        guard graph.some else { return }
        let kinds = Set(Self.modes.first { $0.0 == mode }!.2)
        var count: [String: Int] = [:]
        // shortcut: até 90 itens por tipo, os mais novos; subir quando a conta deixar de ser todos contra todos
        var keep = graph.nodes.list.filter { kinds.contains($0.type.text) }.sorted { $0.at.text > $1.at.text }.filter { count[$0.type.text, default: 0] += 1; return count[$0.type.text]! <= 90 }
        func pairs() -> [(Int, Int)] { let at = Dictionary(keep.enumerated().map { ($1.id.text, $0) }) { a, _ in a }; return graph.edges.list.compactMap { e in at[e.s.text].flatMap { a in at[e.t.text].map { (a, $0) } } } }
        let linked = Set(pairs().flatMap { [$0.0, $0.1] }); keep = keep.enumerated().filter { linked.contains($0.offset) }.map(\.element)
        let edges = pairs(), n = keep.count
        chosen = nil; spots = []; nodes = keep; links = edges
        guard n > 0 else { return }
        var xs = (0..<n).map { i in 18 * Double(i).squareRoot() * cos(Double(i) * 2.4) }, ys = (0..<n).map { i in 18 * Double(i).squareRoot() * sin(Double(i) * 2.4) }
        for round in 0..<14 {
            let (x, y) = await Task.detached(priority: .userInitiated) { [xs, ys] in Self.settle(xs, ys, edges, heat: 1 - Double(round) / 14) }.value
            if Task.isCancelled { return }
            let mx = x.reduce(0, +) / Double(n), my = y.reduce(0, +) / Double(n)
            xs = x.map { $0 - mx }; ys = y.map { $0 - my }; spots = zip(xs, ys).map { CGPoint(x: $0, y: $1) }
            reach = max(60, zip(xs, ys).map { hypot($0, $1) }.max() ?? 300)
        }
    }
    private static func settle(_ x0: [Double], _ y0: [Double], _ edges: [(Int, Int)], heat: Double) -> ([Double], [Double]) {
        var x = x0, y = y0; let n = x.count
        var degree = [Double](repeating: 0, count: n); for (a, b) in edges { degree[a] += 1; degree[b] += 1 }
        for _ in 0..<8 {
            var fx = [Double](repeating: 0, count: n), fy = fx
            x.withUnsafeBufferPointer { x in y.withUnsafeBufferPointer { y in fx.withUnsafeMutableBufferPointer { fx in fy.withUnsafeMutableBufferPointer { fy in
                var i = 0
                while i < n {
                    var j = i + 1
                    while j < n { let dx = x[i] - x[j], dy = y[i] - y[j], f = 260 / (dx * dx + dy * dy + 30); fx[i] += dx * f; fy[i] += dy * f; fx[j] -= dx * f; fy[j] -= dy * f; j += 1 }
                    fx[i] -= x[i] * 0.1; fy[i] -= y[i] * 0.1; i += 1
                }
            } } } }
            for (a, b) in edges where a != b { let dx = x[b] - x[a], dy = y[b] - y[a], d = max(1, (dx * dx + dy * dy).squareRoot()), f = (d - 34) / d * 0.5; fx[a] += dx * f / degree[a]; fy[a] += dy * f / degree[a]; fx[b] -= dx * f / degree[b]; fy[b] -= dy * f / degree[b] }
            for i in 0..<n { let d = max(1, (fx[i] * fx[i] + fy[i] * fy[i]).squareRoot()), step = min(d, 22 * heat + 1) / d; x[i] += fx[i] * step; y[i] += fy[i] * step }
        }
        return (x, y)
    }
}
