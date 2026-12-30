import Foundation
import UIKit
import UserNotifications
import BackgroundTasks

/// Avisos no próprio aparelho. O iOS decide de quanto em quanto tempo o app pode olhar em segundo plano; não é um push
/// na hora (isso pede a conta paga de desenvolvedor da Apple).
enum Notifier {
    static let task = "com.viniciusgullo.nomad.olhar"
    private static let seenKey = "approvals-seen"

    static func ask() async { _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) }
    static func badge(_ n: Int) { UNUserNotificationCenter.current().setBadgeCount(n) { _ in } }
    static func clear() {
        badge(0)
        UserDefaults.standard.removeObject(forKey: seenKey)
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }
    static func schedule() {
        let r = BGAppRefreshTaskRequest(identifier: task)
        r.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(r)
    }
    static func seen(_ list: [Approval]) { UserDefaults.standard.set(list.map(\.id), forKey: seenKey) }

    static func check() async {
        schedule()
        guard !API.shared.cookies.isEmpty, let s = try? await API.shared.get(Snapshot.self, "/api/state") else { return }
        let before = Set(UserDefaults.standard.stringArray(forKey: seenKey) ?? [])
        for a in s.approvals where !before.contains(a.id) {
            let c = UNMutableNotificationContent()
            c.title = "NOMAD precisa do seu sim"
            c.body = "Abra para ver o que é e decidir." // o conteúdo não aparece na tela bloqueada
            c.sound = .default
            c.userInfo = ["go": "approvals"]
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: a.id, content: c, trigger: nil))
        }
        seen(s.approvals)
        badge(s.approvals.count)
    }
}
