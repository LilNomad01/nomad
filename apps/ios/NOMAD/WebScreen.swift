import SwiftUI
import WebKit

/// O Laboratório 3D da web, com a mesma sessão e sem o menu e o cabeçalho dela.
struct WebScreen: UIViewRepresentable {
    enum Event { case ready, signedOut, failed(String) }
    var parts = false // a lista de peças aberta
    let on: (Event) -> Void
    /// Toca no botão do laboratório no menu escondido e avisa quando ele abriu.
    private static let script = """
    (() => {
      try { localStorage.setItem('nomad-active', String(Date.now())) } catch {} // abrir aqui já é uso: sem isso a trava de 15 min da página encerra a sessão
      const css = document.createElement('style')
      css.textContent = 'nav[aria-label="Seções"], .shell > main > header { display: none !important } input, textarea, select { font-size: 16px !important }' // abaixo de 16 o iOS dá zoom ao tocar
        // no iPhone: comandos em uma linha que rola, lista de peças só quando pedida, modelo livre no meio
        + ' .lab-top { flex-wrap: nowrap !important; overflow-x: auto; pointer-events: auto !important; touch-action: pan-x; padding-right: 24px !important; scrollbar-width: none } .lab-top::-webkit-scrollbar { display: none } .lab-top > * { flex: none } .lab-top select { width: 140px !important; max-width: 140px } .lab-sep, .lab-credit { display: none !important }'
        + ' .lab-btn, .lab-seg button { min-height: 44px; display: inline-flex !important; align-items: center }'
        + ' .lab-tree, .lab-side { left: 8px !important; right: 8px !important; width: auto !important; bottom: 84px !important; max-height: 42% !important; background: rgba(4, 7, 9, .92) !important } .lab-tree li button { min-height: 44px }'
        + ' html:not(.pecas) .lab-tree { display: none !important } html.pecas .lab-side, html.pecas .lab-say { display: none !important }'
        + ' .lab-tag { font-size: 11px !important } .lab-say { max-height: 64px !important }'
      document.documentElement.append(css)
      let last = ''
      // na vista explodida só ficam os nomes que não se cobrem; ao girar, outros aparecem
      setInterval(() => {
        const kept = []
        for (const tag of document.querySelectorAll('.lab-labels .lab-tag')) {
          const r = tag.getBoundingClientRect(), free = r.width && r.left > 4 && r.right < innerWidth - 4 && r.top > 68 && r.bottom < innerHeight - 90 && !kept.some((k) => r.left < k.right + 6 && r.right > k.left - 6 && r.top < k.bottom + 5 && r.bottom > k.top - 5)
          if (free) kept.push(r)
          tag.style.visibility = free ? '' : 'hidden'
        }
      }, 250)
      const post = (m) => webkit.messageHandlers.nomad.postMessage(m)
      const sync = () => {
        const all = [...document.querySelectorAll('nav[aria-label="Seções"] button.nav')], here = all.find((b) => b.ariaCurrent === 'page')?.title
        if (!here) { if (last !== '-' && document.querySelector('input[type=password]')) { last = '-'; post({ login: true }) } return }
        document.querySelector('.pc-panel [aria-label="Fechar a visualização"]')?.click() // o computador tem a tela dele no app
        if (here === last) return
        if (here !== 'Laboratório 3D') return all.find((b) => b.title === 'Laboratório 3D')?.click()
        last = here; post({ ready: true })
      }
      new MutationObserver(sync).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current'] })
    })()
    """

    static func forget() { WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {} }
    func makeCoordinator() -> Guide { Guide(on) }
    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.add(context.coordinator, name: "nomad")
        c.userContentController.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: c)
        web.isOpaque = false
        web.backgroundColor = UIColor(Theme.bg)
        web.scrollView.backgroundColor = UIColor(Theme.bg)
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        let jar = c.websiteDataStore.httpCookieStore, all = API.shared.cookies, group = DispatchGroup()
        for cookie in all { group.enter(); jar.setCookie(cookie) { group.leave() } }
        group.notify(queue: .main) { web.load(URLRequest(url: API.shared.home, timeoutInterval: 30)) }
        return web
    }
    func updateUIView(_ web: WKWebView, context: Context) { context.coordinator.on = on; web.evaluateJavaScript("document.documentElement.classList.toggle('pecas', \(parts))") }
    static func dismantleUIView(_ web: WKWebView, coordinator: Guide) { web.configuration.userContentController.removeScriptMessageHandler(forName: "nomad") }

    final class Guide: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var on: (Event) -> Void
        init(_ on: @escaping (Event) -> Void) { self.on = on }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == API.shared.home.host, let body = message.body as? [String: Any] else { return }
            if body["login"] != nil { on(.signedOut) } else if body["ready"] != nil { on(.ready) }
        }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
        private func fail(_ error: Error) {
            let e = error as NSError
            if e.code != NSURLErrorCancelled, e.domain != "WebKitErrorDomain" { on(.failed(error.localizedDescription)) } // link aberto fora do app não é falha
        }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if action.targetFrame?.isMainFrame != false, let url = action.request.url, url.host != API.shared.home.host {
                if url.scheme == "https" { UIApplication.shared.open(url) }
                return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
            return nil
        }
        // microfone e câmera só para a página do NOMAD; o iOS ainda pergunta a você
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(origin.host == API.shared.home.host ? .prompt : .deny)
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { on(.failed("A tela parou de responder.")) }
    }
}

struct LabPage: View {
    @EnvironmentObject private var store: Store
    @Environment(\.scenePhase) private var scene
    @State private var ready = false
    @State private var parts = false
    @State private var problem: String?
    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            if let problem {
                ContentUnavailableView { Label("Não abriu", systemImage: "exclamationmark.triangle") } description: { Text(problem) } actions: {
                    Button("Tentar de novo") { ready = false; self.problem = nil }.buttonStyle(PrimaryButton()).frame(width: 220)
                }
            } else {
                // em segundo plano a página fecha: parada por 15 min, ela encerraria a sessão do app inteiro
                if scene != .background {
                    WebScreen(parts: parts) { event in
                        switch event {
                        case .ready: ready = true
                        case .failed(let why): problem = why
                        case .signedOut: Task { await store.load(); if store.phase == .ready { problem = "A página não reconheceu a sua sessão." } } // sessão vencida: o app volta para o login
                        }
                    }.opacity(ready ? 1 : 0).accessibilityHidden(!ready)
                }
                if !ready { ProgressView("Abrindo o laboratório") }
            }
        }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { parts.toggle() } label: { Label(parts ? "Fechar as peças" : "Ver as peças", systemImage: parts ? "xmark" : "list.bullet.indent") }.disabled(!ready) } }
        .onChange(of: scene) { if scene == .background { ready = false } }
    }
}

/// O player oficial do YouTube.
struct VideoSheet: View {
    let video: Video
    @Environment(\.openURL) private var openURL
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(video.title).font(.headline).padding(.top, 24)
            Player(id: video.id).aspectRatio(16 / 9, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 14))
            Button("Abrir no YouTube") { if let u = URL(string: "https://www.youtube.com/watch?v=\(video.id)") { openURL(u) } }.buttonStyle(QuietButton())
            Spacer()
        }.padding(16).background(Backdrop()).presentationDetents([.medium, .large])
    }
    private struct Player: UIViewRepresentable {
        let id: String
        func makeUIView(context: Context) -> WKWebView {
            let c = WKWebViewConfiguration()
            c.allowsInlineMediaPlayback = true
            c.mediaTypesRequiringUserActionForPlayback = []
            c.websiteDataStore = .nonPersistent() // o YouTube nunca vê a sessão do NOMAD
            let web = WKWebView(frame: .zero, configuration: c)
            web.isOpaque = false
            web.backgroundColor = .black
            web.scrollView.isScrollEnabled = false
            web.loadHTMLString("""
            <meta name="viewport" content="width=device-width"><meta name="referrer" content="strict-origin-when-cross-origin">
            <body style="margin:0;background:#000"><iframe style="border:0;width:100vw;height:100vh" allow="autoplay; encrypted-media; fullscreen" allowfullscreen
            src="https://www.youtube-nocookie.com/embed/\(id)?autoplay=1&playsinline=1&rel=0"></iframe></body>
            """, baseURL: API.shared.home)
            return web
        }
        func updateUIView(_ web: WKWebView, context: Context) {}
    }
}
