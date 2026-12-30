import Foundation

/// Só o que o app usa do retrato que o servidor já entrega em /api/state. Tudo que pode faltar é opcional: uma versão
/// nova do servidor não derruba o app.
struct Snapshot: Decodable {
    var chat: [Line] = []
    var requests: [Request] = []
    var tasks: [Work] = []
    var approvals: [Approval] = []
    var agents: [Agent] = []
    var computers: [Computer] = []

    enum CodingKeys: String, CodingKey { case chat, requests, tasks, approvals, agents, computers }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        chat = try c.decode(Lossy<Line>.self, forKey: .chat).items
        requests = (try? c.decode(Lossy<Request>.self, forKey: .requests).items) ?? []
        tasks = (try? c.decode(Lossy<Work>.self, forKey: .tasks).items) ?? []
        // aprovação que não dá para ler precisa aparecer como erro, nunca sumir
        approvals = try c.decode([Approval].self, forKey: .approvals)
        agents = (try? c.decode(Lossy<Agent>.self, forKey: .agents).items) ?? []
        computers = (try? c.decode(Lossy<Computer>.self, forKey: .computers).items) ?? []
    }
}

/// Uma linha que não dá para ler é pulada, sem perder as outras.
struct Lossy<T: Decodable>: Decodable {
    var items: [T] = []
    private struct Skip: Decodable {}
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        while !c.isAtEnd { if let v = try? c.decode(T.self) { items.append(v) } else { _ = try c.decode(Skip.self) } }
    }
}

struct Line: Decodable, Identifiable, Equatable {
    let id: String
    let role: String
    let content: String
    let channel: String?
    let requestId: String?
    let createdAt: Date
    let attachments: [String]?
    var mine: Bool { role == "user" }
    /// "Abri “título” no painel: https://www.youtube.com/watch?v=ID"
    var video: Video? {
        guard let m = content.firstMatch(of: #/^Abri “(.+?)” no painel: https://www\.youtube\.com/watch\?v=([\w\-]{11})/#) else { return nil }
        return Video(id: String(m.2), title: String(m.1))
    }
}
struct Video: Identifiable, Equatable { let id: String; let title: String }

struct Request: Decodable, Identifiable {
    let id: String
    let status: String
    let error: String?
    let claimedBy: String?
    let createdAt: Date
}

struct Work: Decodable, Identifiable {
    let id: String
    let objective: String
    let status: String
    let assignedAgent: String?
    let result: String?
    let error: String?
    let updatedAt: Date
    static let names = ["queued": "Na fila", "assigned": "Delegada", "running": "Executando", "waiting_approval": "Aguardando aprovação",
                        "blocked": "Bloqueada", "completed": "Concluída", "failed": "Falhou", "cancelled": "Cancelada"]
    var label: String { Self.names[status] ?? status }
    var open: Bool { ["queued", "assigned", "running", "waiting_approval", "blocked"].contains(status) }
}

struct Approval: Decodable, Identifiable {
    let id: String
    let summary: String
    let requestedBy: String?
    let agent: String?
    let createdAt: Date
    let expiresAt: Date
    /// O mesmo código de quatro letras que vai no WhatsApp.
    var code: String { String(id.replacingOccurrences(of: "-", with: "").prefix(4)).uppercased() }
}

struct Agent: Decodable, Identifiable {
    let id: String
    let slug: String
    let name: String
    let connection: String?
    let activity: String?
    let why: String?
    let revokedAt: Date?
}

struct Computer: Decodable { let goal: String? }

struct Reply: Decodable {
    struct Body: Decodable { let id: String; let content: String }
    let status: String
    let reply: Body?
    let error: String?
}

struct Sent: Decodable {
    let id: String?
    let local: Bool?
    let result: String?
}
