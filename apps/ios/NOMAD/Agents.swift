import SwiftUI

struct AgentsView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        Screen {
            Hint("Cada etapa só acende com evidência real. Conectar uma vez não deixa o agente online.")
            ForEach(store.raw.agents.list.filter { !$0.revokedAt.some }, id: \.id.text) { a in
                NavigationLink { AgentDetail(slug: a.slug.text) } label: {
                    Card {
                        HStack(alignment: .top) { VStack(alignment: .leading, spacing: 2) { Text(a.name.text).font(.headline); Hint("\(a.provider.text), \(a.mode.str == "local_cli" ? "no seu Mac" : a.mode.str == "github" ? "na nuvem, pelo GitHub" : "pelo conector")") }; Spacer(); Tag(text: Self.state(a)) }
                        Steps(agent: a)
                        Text(store.raw.tasks.list.first { $0.assignedAgent.str == a.slug.str && $0.status.str == "running" }?.objective.str ?? (["Tarefa bloqueada", "Falha"].contains(a.operation.text) ? a.operationWhy.text : a.availabilityWhy.text)).font(.subheadline).lineLimit(3).multilineTextAlignment(.leading)
                        Hint("Último sinal \(ago(Self.signal(a))). \(a.stats.some ? "\(a.stats.completed.int) concluídas" : "Sem execuções")")
                    }
                }.buttonStyle(.plain)
            }
        }
    }
    static func state(_ a: JSON) -> String { a.availability.str == "Indisponível" ? a.connection.text : ["Em repouso", "Tarefa concluída"].contains(a.operation.text) ? a.availability.text : a.operation.text }
    static func signal(_ a: JSON) -> Date? { [a.lastMcpAt.date, a.lastHeartbeatAt.date, a.mode.str == "local_cli" ? a.localCheckedAt.date : nil].compactMap { $0 }.max() }
}
/// Cinco fatos separados, os de track() em apps/web/app/views/agents.tsx.
private struct Steps: View {
    let agent: JSON
    var body: some View {
        let a = agent, local = a.mode.str == "local_cli", free = a.availability.text
        let all: [(String, Bool)] = [("Configurado", local ? a.localOk.some : a.activeTokens.int > 0 || a.lastMcpAt.some), ("Autenticado", local ? a.localOk.on : a.lastMcpAt.some),
            ("Validado", ["communication_validated", "execution_validated", "auto_trigger_validated"].contains(a.integrationLevel.text)), ("Disponível", free != "Indisponível"), ("Executando", a.work.str == "Executando")]
        HStack(spacing: 4) { ForEach(all, id: \.0) { Capsule().fill($0.1 ? ($0.0 == "Executando" ? Theme.cyan : Theme.green) : Theme.line).frame(height: 4) } }
            .accessibilityElement().accessibilityLabel(all.filter(\.1).map(\.0).joined(separator: ", "))
    }
}

struct AgentDetail: View {
    @EnvironmentObject var store: Store
    let slug: String
    @State private var order = ""
    @State private var folder = ""
    @State private var token: String?
    @State private var sent = false
    private static let abilities = [("internet", "Acesso à internet"), ("web", "Navegação web"), ("authenticated-web", "Páginas com login"), ("code-execution", "Execução de código"), ("files", "Arquivos"), ("github", "GitHub"), ("vercel", "Vercel"), ("database", "Banco de dados"), ("audiovisual", "Produção audiovisual"), ("local-ops", "Operações no Mac"), ("cloud-ops", "Operações na nuvem")]
    private func act(_ body: [String: Any]) { Task { await store.act(body) } }
    var body: some View {
        let a = store.raw.agents.list.first { $0.slug.text == slug } ?? JSON(nil), id = a.id.text, local = a.mode.str == "local_cli", scopes = a.scopes.strings, projects = a.projectIds.strings
        Screen {
            Wrap { Tag(text: a.availability.text); Tag(text: a.operation.text); if a.paused.on { Tag(text: "Pausado") } }
            Card { Row("Disponibilidade", a.availabilityWhy.text); Row("Operação", a.operationWhy.text); Row("Última comunicação", when(AgentsView.signal(a))); if let n = a.nextAt.date { Row("Próxima rotina prevista", when(n)) }; Row("Limitações", a.limitations.str ?? "nenhuma registrada") }
            Wrap {
                if local { Button(a.testRequestedAt.some ? "Teste pedido ao Mac" : "Testar conexão") { act(["type": "agent.test", "id": id]) }.buttonStyle(Pill()).disabled(a.testRequestedAt.some) }
                Button(a.paused.on ? "Retomar delegações" : "Pausar delegações") { act(["type": "agent.pause", "id": id, "paused": !a.paused.on]) }.buttonStyle(Pill())
                Button("Gerar token de acesso") { Task { token = await store.act(["type": "agent.token", "id": id])?.token.str } }.buttonStyle(Pill())
                if a.activeTokens.int > 0 { Ask(label: "Revogar acessos (\(a.activeTokens.int))", question: "Revogar todos os acessos de \(a.name.text)? Ele terá que ser conectado de novo.") { act(["type": "agent.revoke", "id": id]) } }
            }
            if let token { Card { Hint("Copie agora: ele não aparece de novo. Vale 90 dias."); Button { UIPasteboard.general.setItems([["public.utf8-plain-text": token]], options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(120)]); self.token = nil } label: { Label("Copiar o token", systemImage: "doc.on.doc") }.buttonStyle(PrimaryButton()) } }

            Title("Enviar tarefa")
            Card {
                Field("O que ele deve fazer", $order, lines: 2)
                let folders = store.raw.engine.workspaces.strings
                if local, !folders.isEmpty { Picker("Pasta", selection: $folder) { Text("Sem pasta").tag(""); ForEach(folders, id: \.self) { Text($0).tag($0) } }.tint(Theme.text) }
                Button("Enviar") { Task { if await store.act(["type": "task.send", "agent": slug, "objective": order, "workspace": folder]) != nil { order = ""; sent = true } } }.buttonStyle(PrimaryButton()).disabled(order.isEmpty || a.paused.on)
                if sent { Hint(local ? "Tarefa criada." : "Tarefa criada. Ela espera este agente consultar o NOMAD.") }
            }
            Title("Tarefas dele")
            let mine = store.raw.tasks.list.filter { $0.assignedAgent.str == slug }.prefix(8)
            if mine.isEmpty { Hint("Nenhuma tarefa ainda.") }
            ForEach(Array(mine), id: \.id.text) { TaskCard(id: $0.id.text) }

            Title("O que ele consegue fazer")
            Card { ForEach(Self.abilities, id: \.0) { k in let v = a.abilities[k.0].text; HStack { Text(k.1); Spacer(); Hint(v == "verified" ? "comprovado" : v == "declared" ? "declarado, sem prova" : "não") }.accessibilityElement(children: .combine) } }

            Title("Permissões")
            Card {
                Toggle("Todos os projetos", isOn: Binding { a.allProjects.on } set: { act(["type": "agent.projects", "id": id, "all": $0, "projectIds": projects]) })
                if !a.allProjects.on { ForEach(store.raw.projects.list, id: \.id.text) { p in Toggle(p.name.text, isOn: Binding { projects.contains(p.id.text) } set: { act(["type": "agent.projects", "id": id, "all": false, "projectIds": $0 ? projects + [p.id.text] : projects.filter { $0 != p.id.text }]) }) } }
                if !local { Toggle("Pode coordenar: ler seus pedidos e responder como NOMAD", isOn: Binding { scopes.contains("brain:coordinate") } set: { act(["type": "agent.coordinate", "id": id, "allowed": $0]) }) }
                Picker("Notas do Obsidian", selection: Binding { scopes.contains("notes:write") ? "write" : scopes.contains("notes:read") ? "read" : "none" } set: { act(["type": "agent.notes", "id": id, "access": $0]) }) { Text("Sem acesso").tag("none"); Text("Ler").tag("read"); Text("Ler e escrever").tag("write") }.tint(Theme.text)
            }
            Title("Registro")
            ForEach(Array(store.raw.audit.list.filter { $0.actor.str == slug }.prefix(20)), id: \.id.text) { Hint("\(when($0.createdAt.date)) \($0.action.text) \($0.outcome.text)") }
        }
        .navigationTitle(a.name.text).navigationBarTitleDisplayMode(.inline)
    }
}
