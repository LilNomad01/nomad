import Foundation
import SwiftUI
import LocalAuthentication
import UIKit

@MainActor
final class Store: ObservableObject {
    static let shared = Store()
    enum Phase { case starting, login, ready }
    @Published var phase: Phase = .starting
    @Published var snap: Snapshot?
    @Published var raw = JSON(nil) // o mesmo retrato, com o que as seções usam
    var query = "" // busca na memória
    @Published var error: String?
    @Published var locked: Bool
    @Published var sending: [Draft] = []
    @Published var tab = Tab.chat { didSet { if !lost { error = nil } } }
    private var lost = false // o erro atual é de leitura; só esse some sozinho quando a leitura volta
    @Published var section = Place.projects // a seção aberta na aba Painel
    @Published var sidebar = false
    @Published var calling = false
    @Published var wantsCall = false
    var askUnlock = false // só ao voltar do segundo plano: cancelar o Face ID não abre o pedido de novo
    @Published var deciding: Set<String> = []
    @AppStorage("faceid") var faceID = true

    enum Tab: Hashable { case chat, approvals, tasks, panel, more }
    struct Draft: Identifiable { let id = UUID().uuidString.lowercased(); let text: String; let image: Data?; var failed: String? }

    private var follower: Task<Void, Never>?
    private var loading = false, again = false

    /// O simulador do Xcode não tem rosto nem código seu; num iPhone de verdade a trava vale sempre.
    #if targetEnvironment(simulator)
    static let canLock = false
    #else
    static let canLock = true
    #endif
    init() { locked = Self.canLock && (UserDefaults.standard.object(forKey: "faceid") as? Bool ?? true) }

    // MARK: sessão
    func start() async {
        guard !API.shared.cookies.isEmpty else { phase = .login; locked = false; return }
        phase = .ready
        await load()
    }
    func login(email: String, password: String) async throws {
        try await API.shared.login(email: email, password: password)
        SavedLogin.save(email, password)
        locked = false
        error = nil
        phase = .ready
        await load()
        follow()
    }
    /// Entra com o que o Face ID libera. Devolve sem erro se a pessoa cancelar.
    func loginWithFace() async throws {
        let c = LAContext()
        c.localizedFallbackTitle = "" // sem rosto, o caminho é digitar a senha do NOMAD
        do { try await c.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "Entrar no NOMAD") }
        catch let e as LAError where [.userCancel, .systemCancel, .appCancel].contains(e.code) { return }
        catch { throw APIError(message: "O Face ID não confirmou. Entre com a senha.") }
        guard let (email, password) = SavedLogin.read(c) else { SavedLogin.forget(); throw APIError(message: "O Face ID deste iPhone mudou. Entre com a senha uma vez.") }
        do { try await login(email: email, password: password) }
        catch let e as APIError where e.message == "Credenciais inválidas." { // o servidor responde 400 para tudo; só o texto separa senha errada de falha dele
            SavedLogin.forget(); throw APIError(message: "A senha guardada não vale mais. Entre com a senha nova.")
        }
    }
    func logout() async {
        await API.shared.logout()
        end()
    }
    private func end() {
        follower?.cancel(); follower = nil
        for c in API.shared.cookies { HTTPCookieStorage.shared.deleteCookie(c) }
        WebScreen.forget()
        Notifier.clear()
        snap = nil; raw = JSON(nil); query = ""; section = .projects; sending = []; calling = false; locked = false; sidebar = false
        phase = .login
    }

    // MARK: trava com Face ID (só neste aparelho; o login continua sendo o do servidor)
    func unlock() async {
        guard locked else { return }
        let c = LAContext()
        c.localizedCancelTitle = "Cancelar"
        guard c.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { locked = false; return } // aparelho sem código
        if (try? await c.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Abrir o NOMAD")) == true { locked = false }
    }
    func lockIfWanted() { if Self.canLock, faceID, phase == .ready { locked = true; askUnlock = true } }

    // MARK: dados
    func load() async {
        // várias mudanças juntas viram uma leitura só, e nenhuma se perde
        if loading { again = true; return }
        loading = true
        defer { loading = false }
        repeat {
            again = false
            do {
                let (s, all) = try await API.shared.state(query)
                guard phase == .ready else { return }
                snap = s; raw = all
                if lost { error = nil; lost = false }
                Notifier.badge(s.approvals.count)
                Notifier.seen(s.approvals)
            } catch is CancellationError { return }
            catch let e as APIError where e.status == 401 { end(); error = "Sua sessão terminou. Entre de novo."; return }
            catch { self.error = error.localizedDescription; lost = true }
        } while again
    }
    func follow() {
        guard phase == .ready, follower == nil else { return }
        follower = Task { [weak self] in
            var wait: UInt64 = 1
            while !Task.isCancelled {
                do {
                    try await API.shared.follow { await self?.load() }
                    wait = 1
                } catch {
                    if Task.isCancelled { return }
                    await self?.load()
                    wait = min(wait * 2, 20)
                }
                try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
            }
        }
    }
    func pause() { follower?.cancel(); follower = nil }

    // MARK: ações
    func send(_ text: String, image: Data? = nil) {
        let d = Draft(text: text, image: image)
        sending.append(d)
        Task { await deliver(d) }
    }
    func retry(_ d: Draft) {
        guard let i = sending.firstIndex(where: { $0.id == d.id }) else { return }
        sending[i].failed = nil
        Task { await deliver(d) }
    }
    private func deliver(_ d: Draft) async {
        do {
            _ = try await API.shared.send(d.text, voice: false, nonce: d.id, image: d.image)
            await load()
            sending.removeAll { $0.id == d.id }
        } catch {
            if let i = sending.firstIndex(where: { $0.id == d.id }) { sending[i].failed = error.localizedDescription }
        }
    }
    func decide(_ a: Approval, _ yes: Bool) async {
        guard deciding.insert(a.id).inserted else { return }
        defer { deciding.remove(a.id) }
        let done = await act(["type": "approval", "id": a.id, "approve": yes, "via": "panel"]) != nil
        UINotificationFeedbackGenerator().notificationOccurred(!done ? .error : yes ? .success : .warning)
    }
    /// Devolve o que o servidor respondeu, ou nil se ele recusou; o motivo fica em `error`.
    @discardableResult
    func act(_ body: [String: Any]) async -> JSON? {
        error = nil
        do { let out = try await API.shared.action(body); await load(); return out }
        catch { let why = error.localizedDescription; await load(); self.error = why; lost = false; return nil }
    }
    func open(_ s: Place) { section = s; tab = .panel }
    func agentName(_ slug: String) -> String { ["nomad-core", "orchestrator", "nomad"].contains(slug) ? "NOMAD" : slug == "user" ? "Você" : snap?.agents.first { $0.slug == slug }?.name ?? slug }

    var openRequests: [Request] { (snap?.requests ?? []).filter { ["pending", "thinking", "failed"].contains($0.status) }.prefix(3).reversed() }
}

/// E-mail e senha no Keychain, só neste iPhone (nem backup, nem iCloud). O próprio iOS só entrega com o rosto cadastrado
/// hoje: se alguém cadastrar outro rosto, o que foi guardado deixa de valer.
enum SavedLogin {
    private static let item: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "nomad.login"]

    static var exists: Bool {
        let quiet = LAContext(); quiet.interactionNotAllowed = true
        let s = SecItemCopyMatching(item.merging([kSecUseAuthenticationContext: quiet]) { $1 } as CFDictionary, nil)
        return s == errSecSuccess || s == errSecInteractionNotAllowed
    }
    static func save(_ email: String, _ password: String) {
        forget()
        guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil),
              let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .biometryCurrentSet, nil),
              let data = try? JSONEncoder().encode([email, password]) else { return }
        SecItemAdd(item.merging([kSecAttrAccessControl: access, kSecValueData: data]) { $1 } as CFDictionary, nil)
    }
    static func read(_ unlocked: LAContext) -> (String, String)? {
        var out: CFTypeRef?
        guard SecItemCopyMatching(item.merging([kSecReturnData: true, kSecUseAuthenticationContext: unlocked]) { $1 } as CFDictionary, &out) == errSecSuccess,
              let d = out as? Data, let v = try? JSONDecoder().decode([String].self, from: d), v.count == 2 else { return nil }
        return (v[0], v[1])
    }
    static func forget() { SecItemDelete(item as CFDictionary) }
}
