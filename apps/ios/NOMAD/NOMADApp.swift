import SwiftUI
import AppIntents
import UserNotifications

@main
struct NOMADApp: App {
    @UIApplicationDelegateAdaptor(Delegate.self) private var delegate
    @StateObject private var store = Store.shared
    @Environment(\.scenePhase) private var scene

    var body: some Scene {
        WindowGroup {
            Root()
                .environmentObject(store)
                .preferredColorScheme(.dark)
                .tint(Theme.cyan)
                .foregroundStyle(Theme.text)
                .task { await store.start(); if store.phase == .ready { store.follow(); await store.unlock() } }
                .onChange(of: scene) { _, now in
                    switch now {
                    case .active:
                        guard store.phase == .ready else { break }
                        store.follow()
                        Task { if store.askUnlock { store.askUnlock = false; await store.unlock() } }
                        Task { await store.load() }
                    case .background: store.calling = false; store.pause(); store.lockIfWanted(); Notifier.schedule()
                    default: break
                    }
                }
        }
        .backgroundTask(.appRefresh(Notifier.task)) { await Notifier.check() }
    }
}

final class Delegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        DispatchQueue.main.async { Store.shared.tab = .approvals; done() }
    }
}

struct Root: View {
    @EnvironmentObject var store: Store
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.scenePhase) private var scene
    var body: some View {
        ZStack {
            switch store.phase {
            case .starting: Backdrop()
            case .login: LoginView()
            case .ready:
                if store.locked { LockView() } else {
                    TabView(selection: $store.tab) {
                        ChatView().tabItem { Label("Conversa", systemImage: "bubble.left.fill") }.tag(Store.Tab.chat)
                        ApprovalsView().tabItem { Label("Aprovações", systemImage: "checkmark.shield.fill") }.badge(store.snap?.approvals.count ?? 0).tag(Store.Tab.approvals)
                        TasksView().tabItem { Label("Tarefas", systemImage: "list.bullet") }.tag(Store.Tab.tasks)
                        PanelView().tabItem { Label("Painel", systemImage: "square.grid.2x2.fill") }.tag(Store.Tab.panel)
                        MoreView().tabItem { Label("Mais", systemImage: "ellipsis") }.tag(Store.Tab.more)
                    }
                    .accessibilityHidden(store.sidebar)
                    .overlay {
                        ZStack(alignment: .leading) {
                            if store.sidebar {
                                Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { store.sidebar = false }.accessibilityHidden(true).transition(.opacity)
                                Sidebar().transition(still ? .opacity : .move(edge: .leading))
                            }
                        }.animation(.easeOut(duration: 0.22), value: store.sidebar)
                    }
                    .fullScreenCover(isPresented: $store.calling) { CallView().environmentObject(store).preferredColorScheme(.dark).foregroundStyle(Theme.text) }
                    .onAppear { if store.wantsCall { store.wantsCall = false; store.calling = true } }
                    .onChange(of: store.wantsCall) { if store.wantsCall { store.wantsCall = false; store.calling = true } }
                }
            }
            if scene != .active, store.phase == .ready, store.faceID { Backdrop() } // a conversa não aparece no seletor de apps
        }
    }
}

/// "E aí Siri, falar com o NOMAD", Atalhos e botão de Ação.
struct TalkIntent: AppIntent {
    static let title: LocalizedStringResource = "Falar com o NOMAD"
    static let description = IntentDescription("Abre o NOMAD já ouvindo.")
    static let openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult { Store.shared.wantsCall = true; return .result() }
}
struct Shortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: TalkIntent(), phrases: ["Falar com o \(.applicationName)", "Abrir o \(.applicationName)"], shortTitle: "Falar com o NOMAD", systemImageName: "waveform")
    }
}
