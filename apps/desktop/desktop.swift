// NOMAD Desktop dentro do app nativo: o controle físico do Mac. O cérebro continua na nuvem.
// A página do NOMAD (só a do endereço do NOMAD) entrega comandos assinados pelo servidor; este arquivo confere o
// pareamento, mostra no ícone da barra de menus quando algo está rodando (vermelho quando a tela está sendo lida)
// e entrega cada comando ao executor (desktop-executor.mjs), que confere a assinatura e assina a resposta.
// Não abre porta nenhuma, não tem terminal e para tudo na hora pelo menu, por ⌥⌘. ou por Esc duas vezes (como no Freefall, MIT).
// O próprio app lê as permissões do macOS (sem pedir nada sozinho), acha o Node e o Peekaboo fora do PATH do Dock e,
// com a sua confirmação, instala o Peekaboo: nada de Terminal a cada abertura.
import Cocoa
import Security
import ApplicationServices
import CoreGraphics

final class Desktop {
    static let service = "com.nomad.desktop"
    weak var delegate: AppDelegate?
    private let lock = NSLock()
    private var running: Process?
    private var runningId: String?
    private var lastRunEnd = Date.distantPast
    private var lastEsc = Date.distantPast
    private var escMonitors: [Any] = []
    private var installing = false
    let cursor = NomadCursor() // o cursor do N.O.M.A.D. na tela, só com as ações reais do executor
    private let work = DispatchQueue(label: "com.nomad.desktop.run") // um comando por vez, na ordem

    // MARK: estado guardado no próprio Mac

    var paused: Bool {
        get { UserDefaults.standard.bool(forKey: "desktopPaused") }
        set { UserDefaults.standard.set(newValue, forKey: "desktopPaused"); delegate?.desktopChanged() }
    }
    var deviceId: String? {
        get { UserDefaults.standard.string(forKey: "desktopDeviceId") }
        set { UserDefaults.standard.set(newValue, forKey: "desktopDeviceId"); delegate?.desktopChanged() }
    }
    var paired: Bool { deviceId != nil && readSecret() != nil }

    private var keychainBase: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: Desktop.service, kSecAttrAccount as String: "device-secret"]
    }
    func readSecret() -> Data? {
        var query = keychainBase
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }
    private func saveSecret(_ data: Data) -> Bool {
        SecItemDelete(keychainBase as CFDictionary)
        var add = keychainBase
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
    private func forget() {
        SecItemDelete(keychainBase as CFDictionary)
        deviceId = nil
    }

    // MARK: onde estão as ferramentas (um app aberto pelo Dock não recebe o PATH do Terminal)

    private let home = NSHomeDirectory()
    /// O PATH do seu shell de login, lido uma vez ao abrir o app (comando fixo, sem nada vindo de fora) e guardado.
    func prepare() {
        DispatchQueue.global(qos: .utility).async {
            let shell = ProcessInfo.processInfo.environment["SHELL"].flatMap { ["/bin/zsh", "/bin/bash"].contains($0) ? $0 : nil } ?? "/bin/zsh"
            // the last line: a profile may print a banner before it
            if let out = self.capture(shell, ["-l", "-c", "printf '\\n%s' \"$PATH\""], timeout: 6),
               let path = out.split(separator: "\n").last.map(String.init), path.hasPrefix("/") {
                UserDefaults.standard.set(String(path.prefix(4000)), forKey: "loginPath")
            }
        }
        startEscWatch()
    }
    private var searchDirs: [String] {
        let login = (UserDefaults.standard.string(forKey: "loginPath") ?? "").split(separator: ":").map(String.init)
        let fixed = ["/opt/homebrew/bin", "/usr/local/bin", home + "/.homebrew/bin", home + "/homebrew/bin", home + "/.nomad-tools/bin",
                     home + "/.local/bin", home + "/.npm-global/bin", home + "/.volta/bin", home + "/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        var seen = Set<String>(), out: [String] = []
        for d in login + fixed where d.hasPrefix("/") && !seen.contains(d) { seen.insert(d); out.append(d) }
        return out
    }
    private func find(_ name: String) -> String? {
        searchDirs.map { $0 + "/" + name }.first { FileManager.default.isExecutableFile(atPath: $0) }
    }
    private var nodePath: String? {
        if let saved = UserDefaults.standard.string(forKey: "nodePath"), FileManager.default.isExecutableFile(atPath: saved) { return saved }
        if let found = find("node") { UserDefaults.standard.set(found, forKey: "nodePath"); return found }
        // nvm/fnm keep node per version, outside any fixed folder
        for base in [home + "/.nvm/versions/node", home + "/.local/share/fnm/node-versions"] {
            let versions = ((try? FileManager.default.contentsOfDirectory(atPath: base)) ?? []).sorted().reversed()
            for v in versions {
                for p in [base + "/" + v + "/bin/node", base + "/" + v + "/installation/bin/node"] where FileManager.default.isExecutableFile(atPath: p) { return p }
            }
        }
        return nil
    }
    private var peekabooPath: String? { find("peekaboo") }
    private var executorPath: String? { Bundle.main.path(forResource: "desktop-executor", ofType: "mjs") }
    private var projectRoots: [String] {
        UserDefaults.standard.stringArray(forKey: "projectRoots") ?? [NSHomeDirectory() + "/NOMAD-projetos"]
    }
    private var childEnvironment: [String: String] {
        var env: [String: String] = ["HOME": home, "LANG": "en_US.UTF-8", "PATH": searchDirs.joined(separator: ":"), "NOMAD_PATH": searchDirs.joined(separator: ":")]
        if let pb = peekabooPath { env["NOMAD_PEEKABOO"] = pb }
        if let user = ProcessInfo.processInfo.environment["USER"] { env["USER"] = user }
        return env
    }

    // MARK: permissões do macOS, lidas pelo próprio app (não pelo Terminal) e sem abrir nenhum pedido

    func nativeState() -> [String: Any] {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        var out: [String: Any] = [
            "accessibility": AXIsProcessTrusted(),
            "screen_recording": CGPreflightScreenCaptureAccess(),
            "app_path": Bundle.main.bundlePath,
            "macos": "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)",
            "peekaboo_supported": v.majorVersion >= 15,
            "esc_stop": !escMonitors.isEmpty,
            "installing": installing,
        ]
        out["node"] = nodePath.map { $0 as Any } ?? NSNull()
        out["executor"] = executorPath != nil
        out["peekaboo"] = peekabooPath.map { $0 as Any } ?? NSNull()
        if nodePath == nil { out["problem"] = "Node não encontrado neste Mac (instale o Node 22+ em nodejs.org ou pelo Homebrew)." }
        else if executorPath == nil { out["problem"] = "O executor não está dentro do app: rode bash scripts/desktop-mac.sh uma vez." }
        return out
    }
    /// A consulta de Automação pode bloquear (a Apple pede para nunca chamá-la na thread principal): com limite de tempo.
    private func automationWithin(_ seconds: Double, _ bundleId: String) -> String {
        var answer = "sem resposta do macOS"
        let done = DispatchSemaphore(value: 0)
        let box = NSLock()
        DispatchQueue.global(qos: .utility).async {
            let a = self.automation(bundleId)
            box.lock(); answer = a; box.unlock()
            done.signal()
        }
        _ = done.wait(timeout: .now() + seconds)
        box.lock(); defer { box.unlock() }
        return answer
    }
    /// Automação (Apple Events) para um app, sem perguntar: o macOS pergunta na primeira vez que o comando rodar.
    private func automation(_ bundleId: String) -> String {
        let target = NSAppleEventDescriptor(bundleIdentifier: bundleId)
        guard let desc = target.aeDesc else { return "sem dado" }
        let status = AEDeterminePermissionToAutomateTarget(desc, typeWildCard, typeWildCard, false)
        switch status {
        case 0: return "automação liberada"
        case OSStatus(errAEEventNotPermitted): return "automação negada (Ajustes → Privacidade → Automação → NOMAD)"
        case -1744: return "o macOS vai perguntar no primeiro uso"
        case OSStatus(procNotFound): return "app fechado agora"
        default: return "estado \(status)"
        }
    }
    /// Só abre o pedido do próprio macOS ou a tela certa dos Ajustes; quem liga a chave é você.
    private func askPermission(_ kind: String) -> [String: Any] {
        switch kind {
        case "accessibility":
            // "AXTrustedCheckOptionPrompt" is the value of kAXTrustedCheckOptionPrompt (written out: the constant's Swift type changed between SDKs)
            let ok = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
            if !ok { openSettings("Privacy_Accessibility") }
            return ["ok": ok]
        case "screen":
            let ok = CGRequestScreenCaptureAccess()
            if !ok { openSettings("Privacy_ScreenCapture") }
            return ["ok": ok]
        case "automation": openSettings("Privacy_Automation"); return ["ok": true]
        default: return ["error": "Permissão desconhecida."]
        }
    }
    private func openSettings(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") { NSWorkspace.shared.open(url) }
    }

    // MARK: mensagens da página (só da página do NOMAD; conferido em main.swift)

    func handle(_ body: Any, reply: @escaping (Any?, String?) -> Void) {
        guard let message = body as? [String: Any], let type = message["type"] as? String else { reply(nil, "Mensagem inválida."); return }
        switch type {
        case "status":
            var out: [String: Any] = ["paired": paired, "paused": paused, "ready": nodePath != nil && executorPath != nil]
            out["device_id"] = deviceId.map { $0 as Any } ?? NSNull()
            if nodePath == nil { out["problem"] = "Node não encontrado neste Mac (instale o Node 22+)." }
            guard message["info"] as? Bool == true else { reply(out, nil); return }
            var native = nativeState() // só leituras rápidas aqui, na thread principal
            let base = out // a copy: nothing is mutated across threads
            let node = nodePath, executor = executorPath
            let env = childEnvironment
            // tudo que pode demorar fica fora da thread principal: a Automação (o macOS pode segurar a resposta) e o executor
            DispatchQueue.global(qos: .userInitiated).async {
                native["automation_note"] = "Spotify/Música: " + self.automationWithin(2, "com.spotify.client")
                var detail: Any = NSNull()
                if let node = node, let executor = executor {
                    detail = self.execute(node: node, executor: executor, input: ["mode": "info"], timeout: 20, env: env, track: false)?["info"] ?? NSNull()
                }
                DispatchQueue.main.async {
                    var full = base
                    full["native"] = native
                    full["info"] = detail
                    reply(full, nil)
                }
            }
        case "pair": pair(reply)
        case "paired":
            guard let id = message["device_id"] as? String, readSecret() != nil else { reply(nil, "Sem segredo no Mac."); return }
            deviceId = id
            paused = false
            reply(["ok": true], nil)
        case "unpair": forget(); reply(["ok": true], nil)
        case "run": run(payload: message["payload"] as? String, sig: message["sig"] as? String, reply: reply)
        case "stop": stop(notifyPage: false); reply(["ok": true], nil) // o painel já avisou o servidor
        case "resume": paused = false; reply(["ok": true], nil)
        case "interrupt": reply(["ok": true, "killed": interrupt(ids: message["ids"] as? [String])], nil)
        case "permission": reply(askPermission(message["kind"] as? String ?? ""), nil)
        case "install": installPeekaboo(reply)
        default: reply(nil, "Tipo desconhecido.")
        }
    }

    /// O dono confirma aqui, no próprio Mac. O segredo nasce aqui e fica no Keychain; o servidor guarda a cópia selada.
    private func pair(_ reply: @escaping (Any?, String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = "Deixar o NOMAD controlar este Mac?"
        alert.informativeText = """
        O NOMAD poderá abrir e alternar apps, organizar janelas, mudar o volume, rodar atalhos “NOMAD …” e abrir projetos das pastas liberadas.
        Ler a tela, clicar e digitar só acontecem com a sua aprovação a cada vez (ou liberadas por poucos minutos).
        Para parar na hora: Esc duas vezes, menu ⬡ → Parar controle do Mac, ou ⌥⌘. em qualquer app.
        """
        alert.addButton(withTitle: "Permitir")
        alert.addButton(withTitle: "Cancelar")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { reply(["error": "Pareamento cancelado no Mac."], nil); return }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess, saveSecret(Data(bytes)) else {
            reply(["error": "Não consegui guardar a chave no Keychain."], nil); return
        }
        reply(["secret": Data(bytes).base64EncodedString(), "name": Host.current().localizedName ?? "Mac"], nil)
    }

    private func run(payload: String?, sig: String?, reply: @escaping (Any?, String?) -> Void) {
        guard let payload = payload, let sig = sig, let secret = readSecret() else { reply(["error": "Este Mac não está pareado."], nil); return }
        guard let node = nodePath, let executor = executorPath else { reply(["error": "Executor do NOMAD Desktop não encontrado (Node 22+ e bash scripts/desktop-mac.sh uma vez)."], nil); return }
        // só para o ícone e para interromper; quem decide o que roda é o executor, depois de conferir a assinatura
        let command = (try? JSONSerialization.jsonObject(with: Data(payload.utf8))) as? [String: Any]
        let action = command?["action"] as? String ?? ""
        let id = command?["id"] as? String
        let readsScreen = action == "screen_capture" || action == "ui_elements"
        let input: [String: Any] = ["mode": "run", "secret": secret.base64EncodedString(), "payload": payload, "sig": sig,
                                    "paused": paused, "projectRoots": projectRoots]
        let env = childEnvironment
        delegate?.desktopActivity(readsScreen ? .screen : .working)
        work.async {
            self.lock.lock(); self.runningId = id; self.lock.unlock()
            // o Pilot faz vários passos e confere cada um: mais tempo, e o Esc duas vezes continua parando na hora
            let out = self.execute(node: node, executor: executor, input: input, timeout: action == "pilot" ? 120 : 45, env: env, track: true)
            self.lock.lock(); self.runningId = nil; self.lastRunEnd = Date(); self.lock.unlock()
            DispatchQueue.main.async {
                self.delegate?.desktopActivity(.idle)
                reply(out ?? ["error": "O executor não respondeu."], nil)
            }
        }
    }

    /// Roda o executor com a entrada em stdin (nunca em argumentos) e lê uma linha de JSON.
    private func execute(node: String, executor: String, input: [String: Any], timeout: TimeInterval, env: [String: String], track: Bool) -> [String: Any]? {
        guard let data = try? JSONSerialization.data(withJSONObject: input) else { return nil }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [executor]
        process.environment = env
        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = stderr
        // eventos do Pilot ("@@NOMAD {...}", uma linha cada) → o cursor na tela; o resto do stderr é descartado
        var pending = Data()
        stderr.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil; return }
            pending.append(chunk)
            if pending.count > 1_000_000 { pending.removeAll() }
            while let nl = pending.firstIndex(of: 0x0A) {
                let line = String(data: pending[pending.startIndex..<nl], encoding: .utf8) ?? ""
                pending.removeSubrange(pending.startIndex...nl)
                guard line.hasPrefix("@@NOMAD "), let json = line.dropFirst(8).data(using: .utf8),
                      let event = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any] else { continue }
                DispatchQueue.main.async { self?.cursor.handle(event) }
            }
        }
        do { try process.run() } catch { return ["error": "Não consegui iniciar o executor: \(error.localizedDescription)"] }
        if track { lock.lock(); running = process; lock.unlock() }
        let watchdog = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: watchdog)
        stdin.fileHandleForWriting.write(data)
        stdin.fileHandleForWriting.closeFile()
        let output = stdout.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        watchdog.cancel()
        stderr.fileHandleForReading.readabilityHandler = nil
        if track { lock.lock(); running = nil; lock.unlock() }
        if process.terminationReason == .uncaughtSignal { return ["error": "Interrompido."] }
        return (try? JSONSerialization.jsonObject(with: output)) as? [String: Any]
    }
    /// Lê a saída de um programa fixo (PATH do shell de login, instalador), com limite de tempo.
    private func capture(_ path: String, _ args: [String], timeout: TimeInterval, env: [String: String]? = nil) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        if let env = env { process.environment = env }
        let out = Pipe()
        process.standardOutput = out
        process.standardError = out
        process.standardInput = FileHandle.nullDevice
        do { try process.run() } catch { return nil }
        let watchdog = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: watchdog)
        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        watchdog.cancel()
        let text = String(data: data, encoding: .utf8) ?? ""
        return process.terminationStatus == 0 ? text : (text.isEmpty ? nil : "ERRO \(process.terminationStatus): " + text)
    }

    // MARK: instalador do Peekaboo (com a sua confirmação aqui no Mac; Homebrew, ou npm se não houver Homebrew)

    private func installPeekaboo(_ reply: @escaping (Any?, String?) -> Void) {
        if let pb = peekabooPath { reply(["ok": true, "path": pb, "text": "O Peekaboo já está instalado em \(pb)."], nil); return }
        guard ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 15 else {
            reply(["ok": false, "text": "O Peekaboo pede macOS 15 ou mais novo. Sem ele, abrir apps, volume, música e projetos continuam funcionando."], nil); return
        }
        guard !installing else { reply(["ok": false, "text": "A instalação já está em andamento."], nil); return }
        let brew = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].first { FileManager.default.isExecutableFile(atPath: $0) } ?? find("brew")
        let npm = nodePath.map { URL(fileURLWithPath: $0).deletingLastPathComponent().appendingPathComponent("npm").path }.flatMap { FileManager.default.isExecutableFile(atPath: $0) ? $0 : nil }
        guard brew != nil || npm != nil else { reply(["ok": false, "text": "Não achei o Homebrew nem o npm neste Mac para instalar o Peekaboo."], nil); return }
        let how = brew != nil ? "pelo Homebrew (brew install openclaw/tap/peekaboo)" : "pelo npm, só para o NOMAD (~/.nomad-tools)"
        let alert = NSAlert()
        alert.messageText = "Instalar o Peekaboo?"
        alert.informativeText = "Gratuito (MIT). Usado só para janelas, cliques, digitação e captura de tela, que pedem a sua aprovação a cada vez. Instalação \(how)."
        alert.addButton(withTitle: "Instalar")
        alert.addButton(withTitle: "Cancelar")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { reply(["ok": false, "text": "Instalação cancelada no Mac."], nil); return }
        installing = true
        var env = childEnvironment
        env["HOMEBREW_NO_ENV_HINTS"] = "1"
        env["NONINTERACTIVE"] = "1"
        let (bin, args): (String, [String]) = brew != nil ? (brew!, ["install", "openclaw/tap/peekaboo"])
            : (npm!, ["install", "-g", "--prefix", home + "/.nomad-tools", "@steipete/peekaboo"])
        DispatchQueue.global(qos: .userInitiated).async {
            let log = self.capture(bin, args, timeout: 900, env: env) ?? ""
            DispatchQueue.main.async {
                self.installing = false
                if let pb = self.peekabooPath { reply(["ok": true, "path": pb, "text": "Peekaboo instalado em \(pb)."], nil) }
                else { reply(["ok": false, "text": "A instalação não terminou: " + String(log.suffix(600))], nil) }
            }
        }
    }

    // MARK: parar

    /// Parar agora: o que está rodando é interrompido e nada mais roda até você retomar.
    func stop(notifyPage: Bool = true) {
        paused = true
        lock.lock(); running?.terminate(); lock.unlock()
        cursor.stopNow()
        delegate?.desktopActivity(.idle)
        if notifyPage { delegate?.tellPage("nomad-desktop-paused", paused: true) }
    }
    func resume() {
        paused = false
        delegate?.tellPage("nomad-desktop-paused", paused: false)
    }
    /// Interromper: mata a ação em andamento (só se for uma das indicadas, quando vierem ids) e o controle continua ligado.
    @discardableResult func interrupt(ids: [String]?) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let process = running, process.isRunning else { return false }
        if let ids = ids, !ids.isEmpty, !(runningId.map { ids.contains($0) } ?? false) { return false }
        process.terminate()
        DispatchQueue.main.async { self.cursor.stopNow() }
        return true
    }
    /// Esc duas vezes em 1 s, enquanto o NOMAD age (ou logo depois), interrompe tudo. Só escuta; não bloqueia nem muda a tecla.
    /// Precisa da Acessibilidade (a mesma que o controle já usa); sem ela o macOS não entrega a tecla e nada acontece.
    private func startEscWatch() {
        guard escMonitors.isEmpty else { return }
        let onKey: (NSEvent) -> Void = { [weak self] event in
            guard event.keyCode == 53, let self = self else { return }
            self.lock.lock()
            let acting = self.running != nil || Date().timeIntervalSince(self.lastRunEnd) < 5
            self.lock.unlock()
            guard acting else { return }
            let now = Date()
            if now.timeIntervalSince(self.lastEsc) <= 1.0 {
                self.lastEsc = .distantPast
                self.interrupt(ids: nil)
                self.delegate?.tellPageEvent("nomad-desktop-interrupt")
            } else { self.lastEsc = now }
        }
        if let global = NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: onKey) { escMonitors.append(global) }
        if let local = NSEvent.addLocalMonitorForEvents(matching: .keyDown, handler: { event in onKey(event); return event }) { escMonitors.append(local) }
    }
}

enum DesktopActivity { case idle, working, screen }
