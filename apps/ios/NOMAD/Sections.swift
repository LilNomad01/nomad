import SwiftUI

// MARK: Projetos
struct ProjectsView: View {
    @EnvironmentObject var store: Store
    @State private var name = ""
    @State private var goal = ""
    var body: some View {
        Screen {
            Card {
                Field("Nome do projeto", $name); Field("Objetivo", $goal)
                Button("Criar projeto") { Task { if await store.act(["type": "project.create", "name": name, "objectives": goal]) != nil { name = ""; goal = "" } } }.buttonStyle(PrimaryButton()).disabled(name.isEmpty)
            }
            let all = store.raw.projects.list
            if all.isEmpty { Hint("Nenhum projeto. Crie os que quiser acompanhar.") }
            ForEach(all, id: \.id.text) { p in
                NavigationLink { ProjectDetail(id: p.id.text) } label: {
                    Card { Text(p.name.text).font(.headline); Hint("\(p.objectives.str ?? "Sem objetivo definido"). \(store.raw.tasks.list.filter { $0.projectId.str == p.id.str }.count) tarefas") }
                }.buttonStyle(.plain)
            }
        }
    }
}
private struct ProjectDetail: View {
    @EnvironmentObject var store: Store
    let id: String
    @State private var form: [String: String] = [:]
    private func bind(_ k: String) -> Binding<String> { Binding { form[k] ?? "" } set: { form[k] = $0 } }
    var body: some View {
        let p = store.raw.projects.list.first { $0.id.text == id } ?? JSON(nil), of = { (l: JSON) in l.list.filter { $0.projectId.str == id } }
        Screen {
            Card {
                Hint("Nome"); Field("Nome", bind("name")); Hint("Descrição"); Field("Descrição", bind("description"), lines: 2)
                Hint("Objetivos"); Field("Objetivos", bind("objectives"), lines: 2); Hint("Repositórios e links"); Field("Repositórios e links", bind("links"), lines: 2)
                Button("Salvar") { Task { await store.act(["type": "project.update", "id": id].merging(form) { $1 }) } }.buttonStyle(PrimaryButton()).disabled((form["name"] ?? "").isEmpty)
            }
            Title("Tarefas"); if of(store.raw.tasks).isEmpty { Hint("Nenhuma tarefa neste projeto.") }
            ForEach(of(store.raw.tasks), id: \.id.text) { TaskCard(id: $0.id.text) }
            Title("Memória e decisões"); if of(store.raw.memories).isEmpty { Hint("Nada registrado.") }
            ForEach(of(store.raw.memories), id: \.id.text) { m in Card { Text(m.content.text); Hint("\(m.source.text), \(when(m.updatedAt.date))") } }
            Title("Arquivos"); if of(store.raw.files).isEmpty { Hint("Nenhum arquivo.") }
            ForEach(of(store.raw.files), id: \.id.text) { f in Card { Text(f.name.text); Hint("por \(f.createdBy.text), \(when(f.createdAt.date))") } }
            Title("Agentes com acesso")
            let who = store.raw.agents.list.filter { $0.allProjects.on || $0.projectIds.strings.contains(id) }.map(\.name.text)
            Hint(who.isEmpty ? "Nenhum. Libere o acesso na tela de cada agente." : who.joined(separator: ", "))
        }
        .navigationTitle(p.name.text).navigationBarTitleDisplayMode(.inline)
        .onAppear { if form.isEmpty { for k in ["name", "description", "objectives", "links"] { form[k] = p[k].text } } }
    }
}
struct TaskCard: View {
    @EnvironmentObject var store: Store
    let id: String
    var body: some View {
        if let t = store.snap?.tasks.first(where: { $0.id == id }) {
            NavigationLink { TaskDetail(id: id) } label: { Card { Text(t.objective).lineLimit(3).multilineTextAlignment(.leading); HStack { Tag(text: t.label); Hint(t.assignedAgent ?? "sem agente") } } }.buttonStyle(.plain)
        }
    }
}

// MARK: Memória
struct MemoryView: View {
    @EnvironmentObject var store: Store
    static let kinds = [("professional", "Informação permanente"), ("personal", "Preferência pessoal"), ("project", "Contexto de projeto"), ("operational", "Resultado de operação"), ("semantic", "Conhecimento"), ("conversational", "Conversa")]
    @State private var search = ""
    @State private var kind = ""
    @State private var new = ""
    @State private var newKind = "professional"
    @State private var editing: String?
    @State private var draft = ""
    var body: some View {
        Screen {
            Card {
                Field("Algo que o NOMAD deve lembrar", $new, lines: 2)
                HStack {
                    Picker("Categoria", selection: $newKind) { ForEach(Self.kinds.dropLast(), id: \.0) { Text($0.1).tag($0.0) } }.tint(Theme.text)
                    Spacer()
                    Button("Guardar") { Task { if await store.act(["type": "memory.add", "content": new, "kind": newKind]) != nil { new = "" } } }.buttonStyle(Pill(filled: true)).disabled(new.isEmpty)
                }
            }
            Chips(all: Self.kinds.map { ($0.0, $0.1) }, chosen: $kind)
            let list = store.raw.memories.list.filter { kind.isEmpty || $0.kind.str == kind }
            if list.isEmpty { Hint(search.isEmpty ? "Nenhuma memória ainda." : "Nada encontrado com essas palavras.") }
            ForEach(list, id: \.id.text) { m in
                Card {
                    if editing == m.id.str {
                        Field("Conteúdo", $draft, lines: 4)
                        Wrap { Button("Salvar") { Task { if await store.act(["type": "memory.update", "id": m.id.text, "content": draft]) != nil { editing = nil } } }.buttonStyle(Pill(filled: true)).disabled(draft.isEmpty); Button("Cancelar") { editing = nil }.buttonStyle(Pill()) }
                    } else {
                        Text(Rich.inline(m.content.text)).textSelection(.enabled)
                        Hint("\(Self.kinds.first { $0.0 == m.kind.text }?.1 ?? m.kind.text). Origem: \(m.source.text), por \(m.createdBy.text), \(when(m.updatedAt.date))\(m.trusted.on ? "" : ". Não verificada por você")")
                        Wrap { Button("Corrigir") { draft = m.content.text; editing = m.id.str }.buttonStyle(Pill()); Ask(label: "Apagar", question: "Apagar esta memória de vez?") { Task { await store.act(["type": "memory.forget", "id": m.id.text]) } } }
                    }
                }
            }
        }
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar na memória")
        .task(id: search) { guard store.query != search else { return }; try? await Task.sleep(for: .milliseconds(350)); if !Task.isCancelled { store.query = search; await store.load() } }
        .onDisappear { if !store.query.isEmpty { store.query = ""; Task { await store.load() } } }
    }
}

// MARK: Automações
struct AutomationsView: View {
    @EnvironmentObject var store: Store
    @State private var name = ""
    @State private var text = ""
    @State private var at = Calendar.current.date(from: DateComponents(hour: 8)) ?? .now
    @State private var editing: String?
    @State private var newTime = false
    private var clock: String { let c = Calendar.current.dateComponents([.hour, .minute], from: at); return String(format: "%02d:%02d", c.hour ?? 8, c.minute ?? 0) }
    private func local(_ utc: String) -> String {
        let p = utc.split(separator: ":").compactMap { Int($0) }; guard p.count >= 2 else { return utc }
        var c = Calendar(identifier: .gregorian); c.timeZone = .gmt
        return c.date(bySettingHour: p[0], minute: p[1], second: 0, of: .now).map { let t = Calendar.current.dateComponents([.hour, .minute], from: $0); return String(format: "%02d:%02d", t.hour ?? 0, t.minute ?? 0) } ?? utc
    }
    var body: some View {
        Screen {
            Hint("Você também pode pedir na conversa, por exemplo: todos os dias às 8h organize minhas tarefas.")
            Card {
                if editing != nil { Text("Editar rotina").font(.headline) }
                Field("Nome da rotina", $name); Field("O que o NOMAD deve fazer todo dia", $text, lines: 2)
                if editing != nil { Toggle("Mudar o horário", isOn: $newTime) }
                if editing == nil || newTime { DatePicker("Horário", selection: $at, displayedComponents: .hourAndMinute) }
                Button(editing == nil ? "Criar rotina diária" : "Salvar") {
                    Task {
                        let body: [String: Any] = editing.map { ["type": "schedule.update", "id": $0, "name": name, "instruction": text, "at": newTime ? clock : ""] } ?? ["type": "schedule.create", "name": name, "instruction": text, "at": clock]
                        if await store.act(body) != nil { clear() }
                    }
                }.buttonStyle(PrimaryButton()).disabled(name.isEmpty || text.isEmpty)
                if editing != nil { Button("Cancelar") { clear() }.buttonStyle(QuietButton()) }
            }
            if store.raw.schedules.list.isEmpty { Hint("Nenhuma rotina.") }
            ForEach(store.raw.schedules.list, id: \.id.text) { s in
                let what = s.taskTemplate.request.content.str ?? s.taskTemplate.objective.text, active = s.status.str == "active", id = s.id.text
                Card {
                    HStack { Text(s.name.text).font(.headline); Spacer(); Tag(text: active ? "Pronto" : "Pausada") }
                    Text(what)
                    Hint("\(s.dailyAtUtc.str.map { "Todo dia às \(local($0))" } ?? "A cada \(s.intervalSeconds.int / 60) min"). Próxima: \(active ? when(s.nextRunAt.date) : "pausada"). Última: \(when(s.lastRunAt.date))")
                    Wrap {
                        Button("Executar agora") { Task { await store.act(["type": "schedule.run", "id": id]) } }.buttonStyle(Pill())
                        Button(active ? "Pausar" : "Ativar") { Task { await store.act(["type": "schedule.toggle", "id": id, "active": !active]) } }.buttonStyle(Pill())
                        Button("Editar") { name = s.name.text; text = what; newTime = false; editing = id }.buttonStyle(Pill())
                        Ask(label: "Excluir", question: "Excluir a rotina \(s.name.text)?") { Task { await store.act(["type": "schedule.delete", "id": id]) } }
                    }
                }
            }
        }
    }
    private func clear() { editing = nil; name = ""; text = ""; newTime = false }
}

// MARK: Atividade
struct ActivityView: View {
    @EnvironmentObject var store: Store
    static let events = ["task.created": "Criada", "task.assigned": "Delegada", "task.running": "Começou a executar", "task.claimed": "Assumida pelo agente", "task.completed": "Concluída", "task.failed": "Falhou", "task.cancelled": "Cancelada", "task.blocked": "Bloqueada",
        "task.retry": "Nova tentativa", "task.reassigned": "Reatribuída", "approval.requested": "Pediu sua aprovação", "brain.delegated": "Coordenador delegou", "brain.claimed": "Coordenador assumiu pedido", "brain.fallback": "Cérebro reserva assumiu", "task.discarded": "Descartada",
        "schedule.error": "Rotina falhou", "agent.progress": "Ferramenta", "agent.message": "Recado entre agentes", "agent.decision": "Análise decidida", "task.delivery": "Entrega registrada", "task.rerouted": "Passada para outro agente", "task.duplicate_blocked": "Repetição evitada"]
    private static let tools = ["agent_heartbeat": "Sinal de vida", "store_memory": "Gravou memória", "update_memory": "Atualizou memória", "search_memory": "Consultou memória", "list_memories": "Leu memórias", "submit_result": "Entregou resultado", "claim_task": "Assumiu tarefa", "create_task": "Criou tarefa",
        "delegate_task": "Delegou tarefa", "update_task_status": "Atualizou tarefa", "request_approval": "Pediu aprovação", "get_approval_status": "Consultou aprovação", "send_agent_message": "Enviou mensagem", "read_agent_messages": "Leu mensagens", "share_file": "Compartilhou arquivo", "register_artifact": "Registrou artefato",
        "report_error": "Reportou erro", "list_tasks": "Listou tarefas", "get_task": "Leu tarefa", "get_agent_permissions": "Leu permissões", "get_allowed_actions": "Leu permissões", "list_agents": "Listou agentes", "get_project_context": "Leu projeto", "request_task_context": "Pediu contexto", "list_events": "Leu eventos", "list_pending_requests": "Leu pedidos na fila", "decide_proactive": "Decidiu uma análise", "list_proactive": "Leu as análises", "claim_request": "Assumiu um pedido", "answer_request": "Respondeu você", "notify_owner": "Avisou você", "post_result": "Mandou resultado", "report_delivery": "Registrou entrega", "get_operation_rules": "Leu as regras", "get_agent_status": "Consultou agente"]
    private static let kinds = [("task", "Tarefas"), ("delegation", "Delegações"), ("tool", "Ferramentas"), ("memory", "Memória"), ("heartbeat", "Sinais de vida"), ("brain", "Cérebro"), ("error", "Erros")]
    private struct Item: Identifiable { let id: String, at: String, agent: String, kind: String, what: String, tint: Color, detail: String }
    @State private var kind = ""
    @State private var open = ""

    private var items: [Item] {
        let tasks = Dictionary(store.raw.tasks.list.map { ($0.id.text, $0) }) { a, _ in a }
        func has(_ t: String, _ words: String...) -> Bool { words.contains { t.contains($0) } }
        let events = store.raw.events.list.map { e -> Item in
            let t = e.type.text, task = tasks[e.taskId.text]
            return Item(id: "e" + e.id.text, at: e.createdAt.text, agent: t == "agent.progress" ? task?.assignedAgent.str ?? e.actor.text : e.actor.text,
                        kind: t == "brain.delegated" || t == "task.assigned" ? "delegation" : t.hasPrefix("brain.") ? "brain" : has(t, "failed", "error", "blocked") ? "error" : "task",
                        what: (Self.events[t] ?? t) + (t == "agent.progress" ? ": " + e.payload.detail.text : task.map { ": " + $0.objective.text } ?? ""),
                        tint: has(t, "failed", "error") ? Theme.red : has(t, "completed") ? Theme.green : has(t, "running", "progress", "delegated", "assigned") ? Theme.cyan : Theme.mute, detail: e.payload.pretty)
        }
        let calls = store.raw.audit.list.filter { $0.action.text.hasPrefix("mcp.") }.map { l -> Item in
            let tool = String(l.action.text.dropFirst(4)), ok = l.outcome.str == "ok"
            return Item(id: "a" + l.id.text, at: l.createdAt.text, agent: l.actor.text, kind: tool == "agent_heartbeat" ? "heartbeat" : tool.contains("memor") ? "memory" : ok ? "tool" : "error",
                        what: (Self.tools[tool] ?? tool) + (ok ? "" : l.outcome.str == "denied" ? " (negado)" : " (erro)"), tint: ok ? (tool == "submit_result" ? Theme.green : Theme.mute) : Theme.red, detail: l.detail.text)
        }
        return (events + calls).sorted { $0.at > $1.at }
    }
    var body: some View {
        Screen {
            Chips(all: Self.kinds.map { ($0.0, $0.1) }, chosen: $kind)
            let shown = items.filter { kind.isEmpty || $0.kind == kind }.prefix(200)
            if shown.isEmpty { Hint("Nenhuma atividade registrada.") }
            ForEach(Array(shown)) { i in
                Button { open = open == i.id ? "" : i.id } label: {
                    HStack(alignment: .top, spacing: 10) {
                        Circle().fill(i.tint).frame(width: 8, height: 8).padding(.top, 6)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(i.what).lineLimit(open == i.id ? nil : 2).multilineTextAlignment(.leading)
                            Hint("\(store.agentName(i.agent)), \(when(API.date(i.at)))")
                            if open == i.id, !i.detail.isEmpty { Text(i.detail).font(.caption.monospaced()).foregroundStyle(Theme.mute).multilineTextAlignment(.leading) }
                        }.frame(maxWidth: .infinity, alignment: .leading)
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }.buttonStyle(.plain)
                Divider().overlay(Theme.line)
            }
        }
    }
}

// MARK: Autônoma
struct AutonomousView: View {
    @EnvironmentObject var store: Store
    private static let states = [("received", "Recebido", Theme.amber), ("analyzing", "Em análise", Theme.cyan), ("analyzed", "Analisado", Theme.mute), ("accepted", "Aceito", Theme.green), ("deferred", "Adiado", Theme.amber), ("declined", "Recusado", Theme.mute), ("converted", "Convertido em tarefa", Theme.cyan), ("done", "Concluído", Theme.green)]
    private static let kinds = ["analysis": "Análise", "suggestion": "Sugestão", "opportunity": "Oportunidade", "problem": "Problema", "result": "Resultado", "message": "Mensagem"]
    @State private var agent = ""
    @State private var status = ""
    @State private var open: Set<String> = []
    var body: some View {
        let all = store.raw.proactive.list.filter { $0.kind.str != "coordinator_reply" && $0.fromAgent.str != $0.toAgent.str }
        let waiting = all.filter { ["received", "analyzing"].contains($0.status.text) }.count
        let senders = all.map(\.fromAgent.text).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        Screen {
            Hint("O que os agentes produzem sozinhos e o que o GPT decidiu. \(waiting > 0 ? "\(waiting) esperando análise." : "Nada esperando análise.")")
            Chips(all: senders.map { s in (s, "\(store.agentName(s)) (\(all.filter { $0.fromAgent.str == s }.count))") }, chosen: $agent)
            Chips(all: Self.states.map { ($0.0, $0.1) }, chosen: $status)
            let shown = all.filter { (agent.isEmpty || $0.fromAgent.str == agent || $0.toAgent.str == agent) && (status.isEmpty || $0.status.str == status) }
            if shown.isEmpty { Hint(all.isEmpty ? "Nenhum agente enviou análises ainda." : "Nada com esses filtros.") }
            ForEach(shown, id: \.id.text) { m in
                let id = m.id.text, long = m.body.text.count > 280, state = Self.states.first { $0.0 == m.status.text }
                Card {
                    HStack { Text(store.agentName(m.fromAgent.text)).font(.subheadline.weight(.semibold)); Spacer(); Tag(text: state?.1 ?? "Mensagem", tint: state?.2 ?? Theme.mute) }
                    Hint("\(Self.kinds[m.kind.text] ?? m.kind.text) para \(store.agentName(m.toAgent.text)), \(when(m.createdAt.date))")
                    if m.priority.str == "high" { Tag(text: "Prioridade alta", tint: Theme.red) }
                    Text(Rich.inline(m.body.text)).lineLimit(long && !open.contains(id) ? 5 : nil).textSelection(.enabled)
                    if long { Button(open.contains(id) ? "Mostrar menos" : "Ler tudo") { if open.remove(id) == nil { open.insert(id) } }.font(.subheadline.weight(.semibold)).frame(minHeight: 44) }
                    if let r = m.coordinatorReply.str { Divider().overlay(Theme.line); Hint("Resposta do coordenador, \(when(m.processedAt.date))"); Text(Rich.inline(r)).textSelection(.enabled) }
                    if let t = m.generatedTaskId.str { TaskCard(id: t) }
                }
            }
        }
    }
}

// MARK: Inteligência e Registros
struct IntelligenceView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        let d = store.raw, u = d.usage, l = d.limits
        let took = d.tasks.list.compactMap { t in t.startedAt.date.flatMap { a in t.finishedAt.date.map { $0.timeIntervalSince(a) } } }
        let count = { (s: String) in d.tasks.list.filter { $0.status.str == s }.count }, of = { (k: String) in "\(u[k].int)" + (l[k].int > 0 ? " de \(l[k].int)" : "") }
        let figures: [(String, String)] = [("Execuções hoje", of("executions")), ("Respostas de conversa", of("conversations")), ("Rotinas automáticas", of("autonomous")), ("Tokens hoje", d.today.tokens.int.formatted()),
            ("Duração média", took.isEmpty ? "sem dado" : span(took.reduce(0, +) / Double(took.count))), ("Concluídas e falhas", "\(count("completed")) e \(count("failed"))"), ("Chamadas dos agentes", "\(u.mcp.int)"), ("Sinais de vida", "\(u.heartbeats.int)"), ("Novas tentativas", "\(u.byPurpose.retry.int)"), ("Falhas hoje", "\(u.failures.int)")]
        Screen {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12, alignment: .top)], spacing: 12) { ForEach(figures, id: \.0) { f in Card { Hint(f.0); Text(f.1).font(.title3.weight(.semibold)) }.accessibilityElement(children: .combine) } }
            Hint("Os contadores voltam a zero à meia-noite de Brasília. Os limites são do NOMAD, para evitar repetições sem fim. Médias das últimas \(d.tasks.list.count) tarefas.")
            Title("Por agente")
            ForEach(d.agents.list.filter { $0.stats.some }, id: \.id.text) { a in
                Card { Text(a.name.text).font(.headline); Hint("\(a.stats.completed.int) concluídas, \(a.stats.failed.int) falhas, \(a.stats.rework.int) novas tentativas. Média \(span(a.stats.avgSeconds.num ?? 0)). Sua nota: \(a.stats.quality.num.map { String(format: "%.1f", $0) } ?? "sem avaliação")") }
            }
        }
    }
}
struct LogsView: View {
    @EnvironmentObject var store: Store
    @State private var search = ""
    var body: some View {
        let rows = (store.raw.audit.list.map { ($0.id.text, $0.createdAt.text, $0.actor.text, "\($0.action.text) \($0.outcome.text)", $0.detail.text) } + store.raw.events.list.map { ($0.id.text, $0.createdAt.text, $0.actor.text, $0.type.text, $0.payload.pretty) })
            .filter { search.isEmpty || "\($0.2) \($0.3) \($0.4)".localizedCaseInsensitiveContains(search) }.sorted { $0.1 > $1.1 }.prefix(200)
        Screen {
            if rows.isEmpty { Hint("Sem registros.") }
            ForEach(Array(rows), id: \.0) { r in
                VStack(alignment: .leading, spacing: 3) { Text(r.3).font(.subheadline.monospaced()); Hint("\(r.2), \(when(API.date(r.1)))"); if !r.4.isEmpty { Text(r.4.prefix(200)).font(.caption).foregroundStyle(Theme.mute) } }.textSelection(.enabled)
                Divider().overlay(Theme.line)
            }
        }.searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Filtrar")
    }
}
