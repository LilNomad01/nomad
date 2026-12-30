// NOMAD para macOS: janela nativa (WebKit) para a sua interface, ícone na barra de menus e atalho ⌥⌘N.
// Compilado no próprio Mac por scripts/install-mac.sh (ou scripts/desktop-mac.sh). A câmera só liga no desbloqueio por rosto
// e o microfone só quando você toca no botão de voz. O controle do Mac (desktop.swift) só existe depois que você pareia,
// e a tela só é lida com a sua aprovação; parar: menu ⬡ ou ⌥⌘.
import Cocoa
import Carbon.HIToolbox
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: WKWebView!
    var statusItem: NSStatusItem!
    var hotKey: EventHotKeyRef?
    var stopKey: EventHotKeyRef?
    let desktop = Desktop()
    var desktopState: NSMenuItem!
    var launched = false
    // the global hotkey handler is a C function: it reaches the app through this, never through a captured variable
    static var current: AppDelegate?
    let home = URL(string: Bundle.main.object(forInfoDictionaryKey: "NOMADURL") as? String ?? "") ?? URL(string: "about:blank")!
    let backdrop = NSColor(srgbRed: 0.02, green: 0.02, blue: 0.024, alpha: 1)

    func applicationDidFinishLaunching(_ notification: Notification) {
        AppDelegate.current = self
        buildMenus()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "NOMAD"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = backdrop
        window.minSize = NSSize(width: 420, height: 620)
        window.isReleasedWhenClosed = false

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        // the page says "wake" when you send a request, so the engine does not wait for its next check
        configuration.userContentController.add(self, name: "nomad")
        // NOMAD Desktop: a página pergunta e recebe resposta (só a página do NOMAD; ver userContentController abaixo)
        desktop.delegate = self
        configuration.userContentController.add(self, name: "nomadDesktop")
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("nomad-main")
        reload()
        show()

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "⬡"
        statusItem.button?.toolTip = "NOMAD"
        let menu = NSMenu()
        menu.addItem(item("Abrir NOMAD  (⌥⌘N)", #selector(show), ""))
        menu.addItem(item("Recarregar", #selector(reload), ""))
        menu.addItem(.separator())
        desktopState = NSMenuItem(title: "", action: nil, keyEquivalent: "")
        desktopState.isEnabled = false
        menu.addItem(desktopState)
        menu.addItem(item("Interromper ação em andamento  (Esc Esc)", #selector(interruptDesktop), ""))
        menu.addItem(item("Parar controle do Mac  (⌥⌘.)", #selector(stopDesktop), ""))
        menu.addItem(item("Retomar controle do Mac", #selector(resumeDesktop), ""))
        menu.addItem(.separator())
        menu.addItem(item("Sair do NOMAD", #selector(quit), ""))
        statusItem.menu = menu

        registerHotKey()
        desktop.prepare() // PATH do shell de login (Node, Peekaboo fora do Homebrew padrão) e Esc duas vezes para interromper
        desktopChanged()
        startEngine()
    }

    func item(_ title: String, _ action: Selector, _ key: String) -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
        entry.target = self
        return entry
    }

    @objc func show() {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }
    @objc func reload() { web.load(URLRequest(url: home)) }
    @objc func quit() { NSApp.terminate(nil) }
    @objc func stopDesktop() { desktop.stop() }
    @objc func interruptDesktop() { desktop.interrupt(ids: nil); tellPageEvent("nomad-desktop-interrupt") }
    @objc func resumeDesktop() { desktop.resume() }

    // MARK: NOMAD Desktop: estado no menu, indicador no ícone e aviso para a página
    func desktopChanged() {
        guard let line = desktopState else { return }
        line.title = !desktop.paired ? "Controle do Mac: não pareado" : desktop.paused ? "Controle do Mac: parado" : "Controle do Mac: ativo"
        statusItem?.button?.toolTip = desktop.paused ? "NOMAD (controle do Mac parado)" : "NOMAD"
    }
    func desktopActivity(_ activity: DesktopActivity) {
        guard let button = statusItem?.button else { return }
        switch activity {
        case .idle: button.attributedTitle = NSAttributedString(string: "⬡")
        case .working: button.attributedTitle = NSAttributedString(string: "⬢", attributes: [.foregroundColor: NSColor.systemTeal])
        // lendo a tela: vermelho, enquanto durar
        case .screen: button.attributedTitle = NSAttributedString(string: "● ⬢", attributes: [.foregroundColor: NSColor.systemRed])
        }
    }
    // NOMAD Desktop: só a página principal do endereço do NOMAD, em https, fala com o controle do Mac.
    // Cada pergunta traz um id; a resposta volta para a página por window.__nomadDesktopReply([id, resposta, erro]).
    func desktopMessage(_ message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "https", origin.host == home.host,
              let body = message.body as? [String: Any], let id = body["id"] as? String else { return }
        desktop.handle(body) { [weak self] value, error in self?.replyToPage(id, value, error) }
    }
    func replyToPage(_ id: String, _ value: Any?, _ error: String?) {
        let packet: [Any] = [id, value ?? NSNull(), error ?? NSNull()]
        guard let data = try? JSONSerialization.data(withJSONObject: packet), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__nomadDesktopReply && window.__nomadDesktopReply(\(json))", completionHandler: nil)
    }
    func tellPageEvent(_ event: String) {
        web.evaluateJavaScript("dispatchEvent(new CustomEvent('\(event)'))", completionHandler: nil)
    }
    func tellPage(_ event: String, paused: Bool) {
        web.evaluateJavaScript("dispatchEvent(new CustomEvent('\(event)', { detail: { paused: \(paused) } }))", completionHandler: nil)
    }
    @objc func zoomIn() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
    @objc func zoomOut() { web.pageZoom = max(web.pageZoom - 0.1, 0.6) }
    @objc func zoomReset() { web.pageZoom = 1 }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        show()
        return false
    }

    // Without an Edit menu, copy and paste do not work inside a native web view.
    func buildMenus() {
        let bar = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let holder = NSMenuItem()
            let menu = NSMenu(title: title)
            holder.submenu = menu
            bar.addItem(holder)
            return menu
        }
        let app = submenu("NOMAD")
        app.addItem(NSMenuItem(title: "Ocultar NOMAD", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"))
        app.addItem(.separator())
        app.addItem(NSMenuItem(title: "Sair do NOMAD", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        let edit = submenu("Editar")
        edit.addItem(NSMenuItem(title: "Desfazer", action: Selector(("undo:")), keyEquivalent: "z"))
        edit.addItem(NSMenuItem(title: "Refazer", action: Selector(("redo:")), keyEquivalent: "Z"))
        edit.addItem(.separator())
        edit.addItem(NSMenuItem(title: "Recortar", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        edit.addItem(NSMenuItem(title: "Copiar", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        edit.addItem(NSMenuItem(title: "Colar", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        edit.addItem(NSMenuItem(title: "Selecionar tudo", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        let view = submenu("Visualizar")
        view.addItem(item("Recarregar", #selector(reload), "r"))
        view.addItem(item("Aumentar", #selector(zoomIn), "+"))
        view.addItem(item("Diminuir", #selector(zoomOut), "-"))
        view.addItem(item("Tamanho normal", #selector(zoomReset), "0"))
        view.addItem(NSMenuItem(title: "Tela cheia", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f"))
        let windows = submenu("Janela")
        windows.addItem(NSMenuItem(title: "Minimizar", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m"))
        windows.addItem(NSMenuItem(title: "Fechar", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
        NSApp.mainMenu = bar
    }

    // ⌥⌘N abre o NOMAD; ⌥⌘. para o controle do Mac na hora, de qualquer app
    func registerHotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            var key = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                              MemoryLayout<EventHotKeyID>.size, nil, &key)
            let pressed = key.id
            DispatchQueue.main.async { if pressed == 2 { AppDelegate.current?.desktop.stop() } else { AppDelegate.current?.show() } }
            return noErr
        }, 1, &spec, nil, nil)
        RegisterEventHotKey(UInt32(kVK_ANSI_N), UInt32(optionKey | cmdKey), EventHotKeyID(signature: OSType(0x4E4D_4144), id: 1),
                            GetApplicationEventTarget(), 0, &hotKey)
        RegisterEventHotKey(UInt32(kVK_ANSI_Period), UInt32(optionKey | cmdKey), EventHotKeyID(signature: OSType(0x4E4D_4144), id: 2),
                            GetApplicationEventTarget(), 0, &stopKey)
    }

    // Starts the background engine installed by the same script, or tells a resting one to look at the queue now.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "nomadDesktop" { desktopMessage(message); return }
        guard message.name == "nomad", message.body as? String == "wake", message.frameInfo.securityOrigin.host == home.host else { return }
        launchctl(["kill", "SIGUSR2", "gui/\(getuid())/com.nomad.worker"])
    }

    func startEngine() { launchctl(["kickstart", "gui/\(getuid())/com.nomad.worker"]) }
    func applicationDidBecomeActive(_ notification: Notification) {
        if launched { launchctl(["kill", "SIGUSR2", "gui/\(getuid())/com.nomad.worker"]) }
        launched = true
    }
    func launchctl(_ arguments: [String]) {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        task.arguments = arguments
        try? task.run()
    }

    // Anything outside the NOMAD address opens in the normal browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, let url = action.request.url, url.host != home.host {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.beginSheetModal(for: window) { response in completionHandler(response == .OK ? panel.urls : nil) }
    }

    // Camera and microphone only for the NOMAD page.
    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == home.host ? .grant : .deny) // camera (face unlock) and microphone (voice), only for the NOMAD page; macOS still asks you first
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        let page = """
        <meta charset="utf-8"><body style="background:#050506;color:#f4f5f7;font:16px -apple-system;display:grid;place-content:center;height:100vh;margin:0;text-align:center">
        <h2>Sem conexão com o NOMAD</h2><p style="color:#82a3ba">Confira a internet e tente de novo.</p>
        <p><a href="\(home.absoluteString)" style="color:#4fe3ff">Tentar de novo</a></p></body>
        """
        webView.loadHTMLString(page, baseURL: nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reload() }
}

let application = NSApplication.shared
let nomadDelegate = AppDelegate()
application.delegate = nomadDelegate
application.setActivationPolicy(.regular)
application.run()
