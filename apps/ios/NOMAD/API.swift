import Foundation

struct APIError: LocalizedError {
    let message: String
    var status = 0
    var errorDescription: String? { message }
}

/// Fala só com o endereço do NOMAD, em https, com a mesma sessão da web (cookie httpOnly guardado pelo iOS).
/// Nenhuma chave vive no aparelho; o login só fica no Keychain, atrás do Face ID (SavedLogin).
final class API {
    static let shared = API()
    let home: URL
    let session: URLSession
    private let decoder: JSONDecoder

    private init() {
        home = URL(string: Bundle.main.object(forInfoDictionaryKey: "NOMADURL") as? String ?? "") ?? URL(string: "http://localhost:3000")!
        let c = URLSessionConfiguration.default
        c.httpCookieStorage = .shared
        c.httpCookieAcceptPolicy = .always
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.urlCache = nil // conversa e estado não ficam em cache no disco
        c.timeoutIntervalForRequest = 60
        c.waitsForConnectivity = false
        session = URLSession(configuration: c)
        decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { d in
            let s = try d.singleValueContainer().decode(String.self)
            if let date = API.date(s) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: d.codingPath, debugDescription: "data inválida"))
        }
    }

    private static let precise: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
    private static let plain = ISO8601DateFormatter()
    static func date(_ s: String) -> Date? { precise.date(from: s) ?? plain.date(from: s) }

    var cookies: [HTTPCookie] { HTTPCookieStorage.shared.cookies(for: home) ?? [] }

    func request(_ path: String, _ method: String = "GET", json: [String: Any]? = nil) throws -> URLRequest {
        guard let url = URL(string: path, relativeTo: home) else { throw APIError(message: "Endereço inválido.") }
        var r = URLRequest(url: url)
        r.httpMethod = method
        if let json {
            r.httpBody = try JSONSerialization.data(withJSONObject: json)
            r.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        return r
    }

    @discardableResult
    func data(_ r: URLRequest) async throws -> Data {
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await session.data(for: r) }
        catch let e as URLError where e.code == .cancelled { throw CancellationError() }
        catch { throw APIError(message: "Sem conexão com o NOMAD. Confira a internet.") }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let said = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw APIError(message: said ?? "O servidor respondeu \(status).", status: status)
        }
        return data
    }
    func get<T: Decodable>(_ type: T.Type, _ path: String) async throws -> T { try decode(type, await data(request(path))) }
    private func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do { return try decoder.decode(type, from: data) }
        catch { throw APIError(message: "O servidor mandou algo que este app ainda não entende. Atualize o app.") }
    }

    func login(email: String, password: String) async throws { try await data(request("/api/login", "POST", json: ["email": email, "password": password])) }
    func logout() async { if let r = try? request("/api/login", "DELETE") { _ = try? await data(r) } }
    @discardableResult
    func action(_ body: [String: Any]) async throws -> JSON { try await json("/api/actions", "POST", body) }
    func json(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> JSON { JSON(try JSONSerialization.jsonObject(with: await data(request(path, method, json: body)))) }
    func computer(_ id: String, _ op: String) async throws -> JSON { try await json("/api/computer", "POST", ["id": id, "op": op]) }
    /// O retrato inteiro: a parte com tipo e o resto. `q` busca na memória.
    func state(_ q: String) async throws -> (Snapshot, JSON) {
        var c = URLComponents(); c.path = "/api/state"; if !q.isEmpty { c.queryItems = [URLQueryItem(name: "q", value: q)] }
        let d = try await data(request(c.string ?? "/api/state"))
        return (try decode(Snapshot.self, d), JSON(try JSONSerialization.jsonObject(with: d)))
    }

    /// O mesmo id do turno numa repetição por rede ruim: o servidor nunca faz o pedido duas vezes.
    func send(_ text: String, voice: Bool, nonce: String, image: Data?) async throws -> Sent {
        var r = try request("/api/chat", "POST")
        r.timeoutInterval = 120
        let boundary = "nomad-\(UUID().uuidString)"
        r.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "content-type")
        var body = Data()
        func field(_ name: String, _ value: String) { body.append(Data("--\(boundary)\r\ncontent-disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8)) }
        field("message", text)
        field("nonce", nonce)
        if voice { field("voice", "1") }
        if let image {
            body.append(Data("--\(boundary)\r\ncontent-disposition: form-data; name=\"files\"; filename=\"foto.jpg\"\r\ncontent-type: image/jpeg\r\n\r\n".utf8))
            body.append(image)
            body.append(Data("\r\n".utf8))
        }
        body.append(Data("--\(boundary)--\r\n".utf8))
        r.httpBody = body
        return try decode(Sent.self, await data(r))
    }
    func reply(_ id: String) async throws -> Reply { try await get(Reply.self, "/api/chat/reply?id=\(id)") }
    func speech(_ text: String) async throws -> Data { try await data(request("/api/voice/speak", "POST", json: ["text": text])) }

    /// Avisos do servidor (SSE): devolve quando a conexão termina; `changed` é chamado a cada mudança real.
    func follow(_ changed: @escaping () async -> Void) async throws {
        var r = try request("/api/stream")
        r.setValue("text/event-stream", forHTTPHeaderField: "accept")
        let (bytes, response) = try await session.bytes(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw APIError(message: "O servidor respondeu \(status).", status: status) }
        for try await line in bytes.lines where line.hasPrefix("event: change") { await changed() }
    }
}
