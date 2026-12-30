import SwiftUI
import WebKit

/// O computador na nuvem: a tela ao vivo, o que ele está fazendo e os seus controles.
struct ComputerView: View {
    @EnvironmentObject var store: Store
    @Environment(\.scenePhase) private var scene
    @State private var chosen = ""
    @State private var screen: URL?
    @State private var problem: String?
    @State private var busy = false
    @State private var full = false
    @State private var steps: [String] = []
    @State private var order = ""
    @StateObject private var keys = Keys()

    private var c: JSON? { let all = store.raw.computers.list; return all.first { $0.session_id.text == chosen } ?? all.first }
    private var id: String { c?.session_id.text ?? "" }
    private var mine: Bool { c?.status.str == "owner" }
    private var ready: Bool { c != nil && c?.status.str != "starting" }

    var body: some View {
        Screen {
            if let c {
                let all = store.raw.computers.list
                if all.count > 1 { Chips(all: all.enumerated().map { ($1.session_id.text, "Computador \($0 + 1)") }, chosen: $chosen) }
                Text(c.goal.text).font(.headline)
                ZStack {
                    RoundedRectangle(cornerRadius: 14).fill(.black)
                    if let screen, scene == .active, !full { LiveScreen(url: screen, keys: keys) }
                    else { VStack(spacing: 10) { ProgressView(); Hint(c.status.str == "starting" ? "Ligando o computador" : "Conectando à tela") } }
                }
                .aspectRatio(16 / 10, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(mine ? Theme.amber : Theme.line))
                .accessibilityLabel("Tela do computador na nuvem")
                HStack(spacing: 8) {
                    Circle().fill(mine ? Theme.amber : Theme.cyan).frame(width: 8, height: 8)
                    Text(mine ? "Você está no controle" : c.activity.str ?? "Pronto").font(.subheadline)
                }.accessibilityElement(children: .combine)
                if let problem { Text(problem).font(.footnote).foregroundStyle(Theme.red); Button("Tentar de novo") { Task { await watch() } }.buttonStyle(Pill()) }
                Wrap {
                    Button(mine ? "Devolver ao NOMAD" : "Assumir o controle") { run(mine ? "giveback" : "takeover") }.buttonStyle(Pill(tint: Theme.cyan, filled: true)).disabled(!ready)
                    Button { full = true } label: { Label("Tela cheia", systemImage: "arrow.up.left.and.arrow.down.right") }.buttonStyle(Pill()).disabled(screen == nil)
                    if let r = store.snap?.requests.first(where: { $0.status == "thinking" && $0.id == c.request_id.str }), !mine {
                        Button("Parar") { Task { await store.act(["type": "request.cancel", "id": r.id]) } }.buttonStyle(Pill())
                    }
                    Ask(label: "Desligar", question: "Desligar o computador? O que estiver aberto nele se perde.") { run("stop") }
                }.disabled(busy)
                HStack(alignment: .bottom, spacing: 8) {
                    Field(mine ? "Escreva no computador" : "Diga o que ele deve fazer", $order).autocorrectionDisabled(mine).textInputAutocapitalization(mine ? .never : .sentences).id(mine)
                    Button { if mine { keys.type(order) } else { store.send(order) }; order = "" } label: { Image(systemName: "arrow.up").font(.body.weight(.bold)).foregroundStyle(Theme.bg).frame(width: 44, height: 44).background(Theme.cyan, in: Circle()) }
                        .accessibilityLabel("Enviar").disabled(order.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if mine {
                    Wrap { Button("Enter") { keys.press("Enter") }.buttonStyle(Pill()); Button("Apagar") { keys.press("Backspace") }.buttonStyle(Pill()); Button("Esc") { keys.press("Escape") }.buttonStyle(Pill()) }
                    Hint("Toque na tela para clicar. O texto vai para onde está o cursor, sem acentos.")
                }
                if let last = store.snap?.chat.last { Card { Hint(last.mine ? "Você" : "NOMAD"); Text(Rich.inline(last.content)).lineLimit(6) } }
                if steps.count > 1 { Title("O que já foi feito"); ForEach(Array(steps.dropLast().reversed().enumerated()), id: \.offset) { Hint($1) } }
            } else {
                ContentUnavailableView {
                    Label("Nenhum computador ligado", systemImage: "display")
                } description: { Text("Peça na conversa, por exemplo: abra o YouTube no computador da nuvem. A tela aparece aqui ao vivo.") } actions: {
                    Button("Ir para a Conversa") { store.tab = .chat }.buttonStyle(Pill(tint: Theme.cyan, filled: true))
                }.padding(.top, 60)
            }
        }
        // o endereço muda com quem controla: assistir ou mexer
        .task(id: "\(id) \(ready) \(mine) \(scene == .active)") {
            screen = nil
            guard ready, scene == .active else { return }
            await watch()
            // o servidor para as imagens 90 s depois do último sinal de quem assiste
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(30)); if !Task.isCancelled { _ = try? await API.shared.computer(id, "still") } }
        }
        .onChange(of: c?.activity.str, initial: true) { if let a = c?.activity.str, a != steps.last { steps = (steps + [a]).suffix(30) } }
        .onChange(of: id) { steps = [] }
        .onDisappear { let id = id; if !id.isEmpty { Task { _ = try? await API.shared.computer(id, "unwatch") } } }
        .fullScreenCover(isPresented: $full) {
            ZStack(alignment: .topTrailing) {
                Color.black.ignoresSafeArea()
                if let screen { LiveScreen(url: screen, keys: nil) }
                Button { full = false } label: { Image(systemName: "xmark").frame(width: 44, height: 44).background(Theme.surface, in: Circle()) }.accessibilityLabel("Fechar a tela cheia").padding()
            }.foregroundStyle(Theme.text)
        }
    }
    private func watch() async {
        problem = nil
        do {
            let out = try await API.shared.computer(id, mine ? "takeover" : "watch")
            guard !Task.isCancelled else { return }
            if let u = URL(string: out.url.text, relativeTo: API.shared.home)?.absoluteURL, u.scheme == "https" { screen = u } else { problem = "A tela não veio num endereço seguro." }
        } catch is CancellationError {} catch { if !Task.isCancelled { problem = error.localizedDescription } }
    }
    private func run(_ op: String) {
        busy = true; problem = nil
        Task {
            do { _ = try await API.shared.computer(id, op) } catch { problem = error.localizedDescription }
            await store.load(); busy = false
        }
    }
}

/// Só as imagens do computador, direto do provedor: sem a sessão do NOMAD e sem sair daquele endereço.
struct LiveScreen: UIViewRepresentable {
    let url: URL
    let keys: Keys?
    func makeCoordinator() -> Guard { Guard(url.host) }
    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent(); c.allowsInlineMediaPlayback = true
        c.userContentController.addUserScript(WKUserScript(source: "const s = document.createElement('style'); s.textContent = '#toolbar { display: none !important }'; document.head.append(s)", injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: c)
        keys?.web = web
        web.isOpaque = false; web.backgroundColor = .black; web.scrollView.backgroundColor = .black
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = context.coordinator
        web.load(URLRequest(url: url))
        return web
    }
    func updateUIView(_ web: WKWebView, context: Context) { if context.coordinator.shown != url { context.coordinator.shown = url; context.coordinator.host = url.host; web.load(URLRequest(url: url)) } }
    final class Guard: NSObject, WKNavigationDelegate {
        var host: String?, shown: URL?
        init(_ host: String?) { self.host = host }
        func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(a.targetFrame?.isMainFrame == false || a.request.url?.host == host ? .allow : .cancel)
        }
    }
}

/// O computador só entende teclas de um teclado americano: cada letra vira a tecla dela.
final class Keys: ObservableObject {
    weak var web: WKWebView?
    private static let marks: [Character: (String, Bool)] = {
        var m: [Character: (String, Bool)] = [" ": ("Space", false), "\n": ("Enter", false)]
        for (code, plain, shifted) in [("Minus", "-", "_"), ("Equal", "=", "+"), ("BracketLeft", "[", "{"), ("BracketRight", "]", "}"), ("Backslash", "\\", "|"), ("Semicolon", ";", ":"), ("Quote", "'", "\""), ("Backquote", "`", "~"), ("Comma", ",", "<"), ("Period", ".", ">"), ("Slash", "/", "?")] { m[Character(plain)] = (code, false); m[Character(shifted)] = (code, true) }
        for (i, c) in ")!@#$%^&*(".enumerated() { m[Character("\(i)")] = ("Digit\(i)", false); m[c] = ("Digit\(i)", true) }
        for c in "abcdefghijklmnopqrstuvwxyz" { let k = "Key" + c.uppercased(); m[c] = (k, false); m[Character(c.uppercased())] = (k, true) }
        return m
    }()
    func type(_ text: String) {
        let plain = text.folding(options: .diacriticInsensitive, locale: nil).replacingOccurrences(of: "[“”]", with: "\"", options: .regularExpression).replacingOccurrences(of: "[‘’]", with: "'", options: .regularExpression)
        send(plain.compactMap { Self.marks[$0] })
    }
    func press(_ code: String) { send([(code, false)]) }
    private func send(_ list: [(String, Bool)]) {
        web?.callAsyncJavaScript("""
            const to = document.querySelector('#video:not([hidden])') ?? document.querySelector('#screen'), fire = (type, code, shiftKey) => to.dispatchEvent(new KeyboardEvent(type, { code, shiftKey, bubbles: true, cancelable: true }))
            for (const [code, shift] of keys) {
              if (shift) fire('keydown', 'ShiftLeft', true)
              fire('keydown', code, shift); fire('keyup', code, shift)
              if (shift) fire('keyup', 'ShiftLeft', false)
              await new Promise((ok) => setTimeout(ok, 12))
            }
            """, arguments: ["keys": list.map { [$0.0, $0.1] as [Any] }], in: nil, in: .page)
    }
}
