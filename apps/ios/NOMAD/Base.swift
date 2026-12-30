import SwiftUI

/// O resto do retrato do servidor, lido campo a campo: o que faltar vira vazio, nunca derruba a tela.
@dynamicMemberLookup
struct JSON {
    let raw: Any?
    init(_ raw: Any?) { self.raw = raw is NSNull ? nil : raw }
    subscript(dynamicMember key: String) -> JSON { self[key] }
    subscript(key: String) -> JSON { JSON((raw as? [String: Any])?[key]) }
    var list: [JSON] { (raw as? [Any])?.map(JSON.init) ?? [] }
    var str: String? { (raw as? String).flatMap { $0.isEmpty ? nil : $0 } }
    var text: String { str ?? "" }
    var num: Double? { (raw as? NSNumber)?.doubleValue }
    var int: Int { Int(num ?? 0) }
    var on: Bool { raw as? Bool ?? false }
    var some: Bool { raw != nil }
    var date: Date? { str.flatMap(API.date) }
    var strings: [String] { raw as? [String] ?? [] }
    /// Legível, para detalhes de registro.
    var pretty: String { raw.flatMap { JSONSerialization.isValidJSONObject($0) ? try? JSONSerialization.data(withJSONObject: $0, options: [.prettyPrinted, .withoutEscapingSlashes, .sortedKeys]) : nil }.flatMap { String(data: $0, encoding: .utf8) } ?? "" }
}

func when(_ d: Date?) -> String { d.map { $0.formatted(.dateTime.day(.twoDigits).month(.twoDigits).hour().minute().locale(Locale(identifier: "pt_BR"))) } ?? "nunca" }
func span(_ seconds: Double) -> String {
    let s = Int(max(0, seconds))
    return s < 60 ? "\(s) s" : s < 3600 ? "\(s / 60) min" : s < 172_800 ? "\(s / 3600) h \(s % 3600 / 60) min" : "\(s / 86_400) dias"
}
func ago(_ d: Date?) -> String { d.map { "há " + span(-$0.timeIntervalSinceNow) } ?? "nunca" }
func bytes(_ n: Double) -> String { Int64(n).formatted(.byteCount(style: .file)) }

/// Enquanto nada foi lido: carregando, ou o motivo e um jeito de tentar. Nunca "vazio".
struct Waiting: View {
    @EnvironmentObject private var store: Store
    @State private var trying = false
    var body: some View {
        Group {
            if let e = store.error, !trying {
                ContentUnavailableView { Label("Não carregou", systemImage: "wifi.exclamationmark") } description: { Text(e) } actions: {
                    Button("Tentar de novo") { Task { trying = true; await store.load(); trying = false } }.buttonStyle(Pill(tint: Theme.cyan, filled: true))
                }
            } else { ProgressView("Carregando") }
        }.frame(maxWidth: .infinity).padding(.top, 60)
    }
}

/// Uma tela de seção: rola, atualiza puxando e mostra o erro da última ação.
struct Screen<Content: View>: View {
    @EnvironmentObject private var store: Store
    @ViewBuilder var content: Content
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                if store.snap == nil { Waiting() } else {
                    if let e = store.error { Text(e).font(.footnote).foregroundStyle(Theme.amber) }
                    content
                }
            }.padding(16)
        }
        .refreshable { await store.load() }.scrollDismissesKeyboard(.interactively).background(Backdrop())
    }
}

struct Pill: ButtonStyle {
    var tint: Color = Theme.text
    var filled = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(minHeight: 44)
            .foregroundStyle(filled ? Theme.bg : tint).background(filled ? tint : Theme.surface, in: Capsule()).overlay(Capsule().stroke(filled ? .clear : Theme.line))
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.7 : 1)
    }
}
struct Tag: View {
    let text: String
    var tint: Color?
    /// As cores de tone() em apps/web/app/ui.tsx.
    static func color(_ t: String) -> Color {
        func has(_ words: String...) -> Bool { words.contains { t.contains($0) } }
        return has("Executando", "Interpretando", "Delegada") ? Theme.cyan : has("Conectado", "Disponível", "periódica", "Concluíd", "Pronto", "Ligado") ? Theme.green : has("aprovação", "utenticação", "Autenticado", "recente", "loquead") ? Theme.amber : has("Erro", "Falh") ? Theme.red : Theme.mute
    }
    var body: some View {
        let c = tint ?? Self.color(text)
        Text(text).font(.caption.weight(.medium)).foregroundStyle(c).padding(.horizontal, 9).padding(.vertical, 4).background(c.opacity(0.12), in: Capsule())
    }
}
struct Hint: View { let text: String; init(_ t: String) { text = t }; var body: some View { Text(text).font(.footnote).foregroundStyle(Theme.mute) } }
struct Title: View { let text: String; init(_ t: String) { text = t }; var body: some View { Text(text).font(.title3.weight(.semibold)).padding(.top, 8).accessibilityAddTraits(.isHeader) } }
struct Row: View {
    let name: String, value: String
    init(_ n: String, _ v: String) { name = n; value = v }
    var body: some View { VStack(alignment: .leading, spacing: 2) { Hint(name); Text(value).textSelection(.enabled) }.accessibilityElement(children: .combine) }
}
struct Field: View {
    let name: String
    @Binding var text: String
    var lines = 1
    init(_ n: String, _ t: Binding<String>, lines: Int = 1) { name = n; _text = t; self.lines = lines }
    var body: some View {
        TextField(name, text: $text, axis: .vertical).lineLimit(lines...max(lines, 8)).padding(.horizontal, 14).padding(.vertical, 12)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line))
    }
}
/// Filtros em linha: tocar de novo desliga.
struct Chips: View {
    let all: [(id: String, name: String)]
    @Binding var chosen: String
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) { ForEach(all, id: \.id) { c in Button(c.name) { chosen = chosen == c.id ? "" : c.id }.buttonStyle(Pill(tint: chosen == c.id ? Theme.cyan : Theme.text)).accessibilityAddTraits(chosen == c.id ? .isSelected : []) } }
        }
    }
}
/// Um botão que pergunta antes do que não tem volta.
struct Ask: View {
    let label: String, question: String
    let run: () -> Void
    @State private var asking = false
    var body: some View {
        Button(label) { asking = true }.buttonStyle(Pill(tint: Theme.red)).confirmationDialog(question, isPresented: $asking, titleVisibility: .visible) { Button(label, role: .destructive, action: run); Button("Voltar", role: .cancel) {} }
    }
}
/// Botões que quebram de linha quando não cabem.
struct Wrap: Layout {
    var gap: CGFloat = 8
    private func rows(_ width: CGFloat, _ views: Subviews) -> (spots: [CGPoint], size: CGSize) {
        var x: CGFloat = 0, y: CGFloat = 0, tall: CGFloat = 0, wide: CGFloat = 0, spots: [CGPoint] = []
        for v in views {
            let s = v.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0, x + s.width > width { x = 0; y += tall + gap; tall = 0 }
            spots.append(CGPoint(x: x, y: y)); x += s.width + gap; tall = max(tall, s.height); wide = max(wide, x - gap)
        }
        return (spots, CGSize(width: wide, height: y + tall))
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { rows(proposal.width ?? .infinity, subviews).size }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (v, p) in zip(subviews, rows(b.width, subviews).spots) { v.place(at: CGPoint(x: b.minX + p.x, y: b.minY + p.y), proposal: ProposedViewSize(width: b.width, height: nil)) }
    }
}
