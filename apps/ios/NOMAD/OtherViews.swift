import SwiftUI

struct ApprovalsView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if let list = store.snap?.approvals {
                        if list.isEmpty { ContentUnavailableView("Nada esperando você", systemImage: "checkmark.shield", description: Text("Quando um agente precisar da sua autorização, o pedido aparece aqui.")).padding(.top, 60) }
                        ForEach(list) { a in
                            Card {
                                HStack { Text(a.agent ?? a.requestedBy ?? "NOMAD").font(.subheadline.weight(.semibold)); Spacer(); Text(a.code).font(.footnote.monospaced()).foregroundStyle(Theme.mute) }
                                Text(a.summary).font(.subheadline).textSelection(.enabled) // inteiro: ninguém aprova o que não leu
                                (Text("Vence ") + Text(a.expiresAt, style: .relative)).font(.caption).foregroundStyle(Theme.mute)
                                HStack(spacing: 10) {
                                    Button("Recusar") { Task { await store.decide(a, false) } }.buttonStyle(QuietButton())
                                    Button("Aprovar") { Task { await store.decide(a, true) } }.buttonStyle(PrimaryButton())
                                }.disabled(store.deciding.contains(a.id))
                            }
                        }
                    } else { Waiting() }
                    if store.snap != nil, let e = store.error { Text(e).font(.footnote).foregroundStyle(Theme.amber) }
                }.padding(16)
            }
            .refreshable { await store.load() }
            .background(Backdrop()).navigationTitle("Aprovações").toolbar { SidebarButton() }
        }
    }
}

struct TasksView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        NavigationStack {
            List {
                let open = (store.snap?.tasks ?? []).filter { $0.open && $0.status != "blocked" }, stuck = (store.snap?.tasks ?? []).filter { $0.status == "blocked" }, done = (store.snap?.tasks ?? []).filter { !$0.open }.prefix(30)
                Section("Em andamento") {
                    if open.isEmpty { Text("Nenhuma tarefa aberta.").foregroundStyle(Theme.mute) }
                    ForEach(open) { row($0) }
                }
                Section("Agentes") {
                    ForEach(store.snap?.agents ?? []) { a in
                        VStack(alignment: .leading, spacing: 3) {
                            HStack { Text(a.name); Spacer(); Text(a.connection ?? "").font(.footnote).foregroundStyle(Theme.mute) }
                            if let w = a.why, !w.isEmpty { Text(w).font(.caption).foregroundStyle(Theme.mute) }
                        }
                    }
                }
                if !stuck.isEmpty {
                    Section { DisclosureGroup("Paradas (\(stuck.count))") { ForEach(stuck) { row($0) } } }
                }
                Section("Encerradas") { ForEach(Array(done)) { row($0) } }
            }
            .listRowSpacing(0).scrollContentBackground(.hidden)
            .refreshable { await store.load() }
            .opacity(store.snap == nil ? 0 : 1).accessibilityHidden(store.snap == nil)
            .overlay { if store.snap == nil { Waiting() } }
            .background(Backdrop())
            .navigationTitle("Tarefas").toolbar { SidebarButton() }
        }
    }
    private func row(_ t: Work) -> some View {
        NavigationLink { TaskDetail(id: t.id) } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(t.objective).lineLimit(2)
                Text("\(t.label)  \(t.assignedAgent ?? "")").font(.footnote).foregroundStyle(t.status == "failed" ? Theme.red : t.status == "running" ? Theme.cyan : t.status == "waiting_approval" ? Theme.amber : Theme.mute)
            }
        }.listRowBackground(Theme.surface.opacity(0.7))
    }
}

struct TaskDetail: View {
    @EnvironmentObject var store: Store
    let id: String
    @State private var confirm = false
    var body: some View {
        ScrollView {
            if let t = store.snap?.tasks.first(where: { $0.id == id }) {
                VStack(alignment: .leading, spacing: 14) {
                    Text(t.objective).font(.headline).textSelection(.enabled)
                    Text("\(t.label)  \(t.assignedAgent ?? "sem agente")").font(.subheadline).foregroundStyle(Theme.mute)
                    if let r = t.result, !r.isEmpty { Card { RichText(text: r) } }
                    if let e = t.error, !e.isEmpty { Card { Text(e).foregroundStyle(Theme.red).textSelection(.enabled) } }
                    if ["failed", "cancelled", "blocked"].contains(t.status) { Button("Tentar de novo") { Task { await store.act(["type": "task.retry", "id": id]) } }.buttonStyle(PrimaryButton()) }
                    if ["queued", "assigned", "waiting_approval"].contains(t.status) {
                        Card {
                            Menu("Passar para outro agente") { ForEach(store.raw.agents.list.filter { !$0.revokedAt.some && !$0.paused.on && $0.slug.str != t.assignedAgent }, id: \.id.text) { a in Button(a.name.text) { Task { await store.act(["type": "task.reassign", "id": id, "agent": a.slug.text]) } } } }.frame(minHeight: 44)
                            let level = store.raw.tasks.list.first { $0.id.str == id }?.priority.int ?? 0
                            Menu(level > 0 ? "Prioridade \(level)" : "Definir prioridade") { ForEach(1...5, id: \.self) { p in Button("Prioridade \(p)") { Task { await store.act(["type": "task.priority", "id": id, "priority": p]) } } } }.frame(minHeight: 44)
                        }
                    }
                    if t.status == "completed" { HStack { Button("Ficou bom") { Task { await store.act(["type": "task.feedback", "id": id, "score": 5]) } }.buttonStyle(QuietButton()); Button("Ficou ruim") { Task { await store.act(["type": "task.feedback", "id": id, "score": 1]) } }.buttonStyle(QuietButton()) } }
                    if t.open { Button("Cancelar tarefa") { confirm = true }.buttonStyle(QuietButton()) }
                    if let e = store.error { Text(e).font(.footnote).foregroundStyle(Theme.amber) }
                    let steps = store.raw.events.list.filter { $0.taskId.str == id }.reversed()
                    if !steps.isEmpty { Title("Andamento"); ForEach(Array(steps), id: \.id.text) { e in Hint("\(when(e.createdAt.date)): \(ActivityView.events[e.type.text] ?? e.type.text)\(e.payload.detail.str.map { ", " + $0 } ?? "")") } }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(16)
            } else { Text("Esta tarefa saiu da lista.").foregroundStyle(Theme.mute).padding(.top, 60) }
        }
        .background(Backdrop()).navigationTitle("Tarefa").navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Cancelar esta tarefa?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Cancelar tarefa", role: .destructive) { Task { await store.act(["type": "task.cancel", "id": id]) } }
            Button("Voltar", role: .cancel) {}
        }
    }
}

struct MoreView: View {
    @EnvironmentObject var store: Store
    @State private var leaving = false
    @State private var savedLogin = SavedLogin.exists
    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle(isOn: $store.faceID) { Label("Pedir Face ID ao abrir", systemImage: "faceid") }
                    Button { Task { await Notifier.ask() } } label: { Label("Ativar avisos de aprovação", systemImage: "bell") }
                } footer: { Text("O iOS escolhe quando o app pode olhar em segundo plano, então o aviso pode demorar.") }
                if savedLogin {
                    Section {
                        Button { SavedLogin.forget(); savedLogin = false } label: { Label("Esquecer meu login neste iPhone", systemImage: "key.slash") }
                    } footer: { Text("Seu e-mail e senha ficam guardados só aqui e só saem com o seu rosto.") }
                }
                Section { Button(role: .destructive) { leaving = true } label: { Label("Sair", systemImage: "rectangle.portrait.and.arrow.right") } }
            }
            .scrollContentBackground(.hidden).background(Backdrop()).navigationTitle("Mais").toolbar { SidebarButton() }
            .confirmationDialog("Sair do NOMAD neste iPhone?", isPresented: $leaving, titleVisibility: .visible) {
                Button("Sair", role: .destructive) { Task { await store.logout() } }
                Button("Voltar", role: .cancel) {}
            }
        }
    }
}

struct LoginView: View {
    @EnvironmentObject var store: Store
    @State private var email = ""
    @State private var password = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var savedLogin = SavedLogin.exists
    var body: some View {
        ZStack {
            Backdrop()
            ScrollView {
                VStack(spacing: 14) {
                    CoreOrb(mood: busy ? .thinking : .idle).frame(width: 230, height: 230).padding(.top, 30)
                    Text("N.O.M.A.D.").font(.title2.weight(.semibold)).tracking(6)
                    Text("Uma mente, vários agentes.").font(.subheadline).foregroundStyle(Theme.mute).padding(.bottom, 10)
                    field(TextField("E-mail", text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled())
                    field(SecureField("Senha", text: $password).textContentType(.password).submitLabel(.go).onSubmit(enter))
                    Button(busy ? "Entrando…" : "Entrar", action: enter).buttonStyle(PrimaryButton()).disabled(busy || email.isEmpty || password.isEmpty)
                    if savedLogin {
                        Button { run { try await store.loginWithFace() } } label: { Label("Entrar com Face ID", systemImage: "faceid").frame(maxWidth: .infinity, minHeight: 50) }.foregroundStyle(Theme.text).disabled(busy)
                    }
                    if let p = problem ?? store.error { Text(p).font(.subheadline).foregroundStyle(Theme.red).multilineTextAlignment(.center) }
                }.frame(maxWidth: 380).padding(24).frame(maxWidth: .infinity)
            }.scrollDismissesKeyboard(.interactively)
        }
    }
    private func field<F: View>(_ f: F) -> some View {
        f.padding(.horizontal, 14).frame(minHeight: 50).background(Theme.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line))
    }
    private func enter() {
        guard !busy, !email.isEmpty, !password.isEmpty else { return }
        run { try await store.login(email: email.trimmingCharacters(in: .whitespaces), password: password); password = "" }
    }
    private func run(_ work: @escaping () async throws -> Void) {
        busy = true; problem = nil
        Task {
            do { try await work() } catch { problem = error.localizedDescription }
            busy = false; savedLogin = SavedLogin.exists
        }
    }
}

struct LockView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        ZStack {
            Backdrop()
            VStack(spacing: 24) {
                CoreOrb(mood: .idle).frame(width: 220, height: 220)
                Text("N.O.M.A.D.").font(.title2.weight(.semibold)).tracking(6)
                Button { Task { await store.unlock() } } label: { Label("Desbloquear", systemImage: "faceid") }.buttonStyle(PrimaryButton()).frame(maxWidth: 260)
            }
        }
    }
}
