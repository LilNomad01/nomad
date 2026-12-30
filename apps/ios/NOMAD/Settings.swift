import SwiftUI
import AVFoundation

struct SettingsView: View {
    @EnvironmentObject var store: Store
    @State private var limits: [String: Int] = [:]
    @State private var code: JSON?
    @State private var note: String?
    @State private var mac = JSON(nil)
    @State private var voices = JSON(nil)
    @State private var player: AVAudioPlayer?
    private func act(_ body: [String: Any], _ said: String? = nil) { Task { note = nil; if await store.act(body) != nil { note = said }; await loadMac() } }
    private func loadMac() async { if let m = try? await API.shared.json("/api/desktop/status") { mac = m.mac } }
    private func toggle(_ name: String, _ on: Bool, _ body: @escaping (Bool) -> [String: Any]) -> some View { Toggle(name, isOn: Binding { on } set: { act(body($0)) }) }

    var body: some View {
        let d = store.raw, e = d.engine, c = e.control
        Screen {
            if let note { Text(note).font(.footnote).foregroundStyle(Theme.cyan) }
            whatsapp
            Title("Limites por dia")
            Card {
                Hint("Limites do próprio NOMAD contra repetições sem fim. 0 desliga o limite.")
                ForEach([("executions", "Execuções de agentes"), ("conversations", "Respostas de conversa"), ("autonomous", "Rotinas automáticas")], id: \.0) { k in
                    HStack { Text(k.1); Spacer(); TextField(k.1, value: Binding { limits[k.0] ?? d.limits[k.0].int } set: { limits[k.0] = min(100_000, max(0, $0)) }, format: .number.grouping(.never)).keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(width: 90, height: 44) }
                }
                Button("Salvar limites") { act(["type": "limits.set"].merging(Dictionary(uniqueKeysWithValues: ["executions", "conversations", "autonomous"].map { ($0, (limits[$0] ?? d.limits[$0].int) as Any) })) { $1 }, "Limites salvos.") }.buttonStyle(QuietButton())
            }
            Title("Voz")
            Card {
                let chosen = voices.chosen
                if !voices.some { ProgressView() } else if let bad = voices.error.str { Hint("Não consegui listar as vozes: \(bad).") } else if !voices.configured.on { Hint("A voz da ElevenLabs não está configurada no servidor.") }
                else {
                    Hint("Em uso: \(chosen.name.str ?? "a padrão"). Ouvir uma amostra gasta cerca de 50 caracteres dos seus créditos.")
                    DisclosureGroup("Trocar a voz") {
                    ForEach(voices.voices.list.filter { $0.usable.on }, id: \.id.text) { v in
                        HStack { VStack(alignment: .leading) { Text(v.name.text); Hint([v.accent.str, v.style.str].compactMap { $0 }.joined(separator: ", ")) }; Spacer()
                            Button("Ouvir") { sample(v.id.text) }.buttonStyle(Pill()).accessibilityLabel("Ouvir \(v.name.text)")
                            Button(chosen.id.str == v.id.str ? "Em uso" : "Usar") { Task { await store.act(["type": "voice.pick", "id": v.id.text, "name": v.name.text]); await loadVoices() } }.buttonStyle(Pill()).disabled(chosen.id.str == v.id.str) }
                    }
                    }
                }
            }
            macSection
            Title("Motor do Mac")
            Card {
                Row("Estado", e.online.on ? (e.resting.on ? "em repouso" : "ativo") : "parado, último sinal \(when(e.lastSeenAt.date))")
                if let bad = c.lastError.str { Row("Último erro", "\(bad) (\(when(c.lastErrorAt.date)))") }
                if c.testedAt.some { Row("Teste de conexões", "\(when(c.testedAt.date)): \(c.testDetail.text)") }
                toggle("Usar o Mac como cérebro reserva", e.localBrain.on) { ["type": "brain.local", "on": $0] }
                toggle("Iniciar sozinho ao entrar no Mac", c.autoStart.on) { ["type": "engine.autostart", "on": $0] }.disabled(!e.online.on)
                Wrap {
                    Button("Reiniciar motor") { act(["type": "engine.restart"], "Reinício pedido: volta em cerca de 30 s.") }.buttonStyle(Pill())
                    Button("Testar conexões") { act(["type": "engine.test"], "Teste pedido: o resultado aparece aqui em até 30 s.") }.buttonStyle(Pill())
                }.disabled(!e.online.on)
            }
            Title("Diagnóstico")
            Card {
                let cloud = e.coordinators.list.first { $0.canCoordinate.on && $0.subscribedAt.some }, muse = d.agents.list.first { $0.slug.str == "meta-muse" }
                check("GPT na nuvem avisado dos pedidos", cloud != nil, cloud.map { "Último aviso entregue \(ago($0.deliveredAt.date))" } ?? "Nenhum coordenador na nuvem inscrito.")
                check("Muse (WhatsApp)", ["Conectado e testado", "Execução periódica", "Aguardando próxima consulta"].contains(muse?.connection.text ?? ""), muse?.why.text ?? "Muse não cadastrado.")
                let notes = d.obsidian, bad = notes.lastError.str
                check("Notas do Obsidian", notes.configured.on && bad == nil, bad.map { $0.contains("403") ? "O token do NOMAD abre o cofre, mas não tem permissão para ler as notas. No GitHub, abra o token, vá em Repository permissions → Contents, escolha Read and write e salve. Depois toque em Sincronizar." : $0 } ?? "\(notes.notes.int) notas, lidas \(ago(notes.lastOkAt.date))")
                Wrap {
                    if bad?.contains("403") == true { Link("Abrir no GitHub", destination: URL(string: "https://github.com/settings/personal-access-tokens")!).buttonStyle(Pill()) }
                    Button("Sincronizar notas") { Task { note = "Sincronizando as notas…"; do { let r = try await API.shared.json("/api/obsidian", "POST"); note = "\(r.notes.int) notas no NOMAD." } catch { note = nil; store.error = error.localizedDescription }; let why = store.error; await store.load(); store.error = why } }.buttonStyle(Pill())
                }
            }
            if d.storage.some {
                Title("Armazenamento")
                Card {
                    Row("Banco de dados", bytes(d.storage.bytes.num ?? 0))
                    Hint("A limpeza só tira medições técnicas antigas. Memórias, conversas, projetos e arquivos nunca são apagados.")
                    Button("Limpar registros técnicos antigos") { act(["type": "storage.cleanup"], "Limpeza feita.") }.buttonStyle(QuietButton()).disabled(d.storage.cleanable.perf.int == 0 && d.storage.cleanable.deliveries.int == 0)
                }
            }
            Hint("Chaves de acesso, reconhecimento facial da web e tokens do GitHub, Obsidian e E2B são configurados no Mac, em Ajustes.")
        }
        .task { await loadMac(); await loadVoices() }
    }

    @ViewBuilder private var whatsapp: some View {
        let d = store.raw, muse = d.agents.list.first { $0.slug.str == "meta-muse" }
        Title("WhatsApp pelo Muse")
        Card {
            Hint("Só o seu número pareado abre pedidos; mensagens de outras pessoas nunca entram.")
            if let muse { toggle("O Muse pode abrir pedidos", muse.scopes.strings.contains("requests:create")) { ["type": "agent.requests", "id": muse.id.text, "allowed": $0] } }
            ForEach(d.channels.list, id: \.id.text) { c in
                Divider().overlay(Theme.line)
                Text("\(c.channel.text): \(c.address.text)"); Hint("Último uso \(when(c.lastUsedAt.date))")
                toggle("Entrega direta para você, sem aprovação", c.directDelivery.on) { ["type": "channel.direct", "id": c.id.text, "on": $0] }
                Ask(label: "Remover número", question: "Remover \(c.address.text)? Ele deixa de abrir pedidos.") { act(["type": "channel.unpair", "id": c.id.text]) }
            }
            if let code { Text("Mande para o Muse no WhatsApp: **parear \(code.code.text)**. Vale até \(when(code.expiresAt.date)) e só uma vez.") }
            Button("Gerar código de pareamento") { Task { code = await store.act(["type": "channel.code", "channel": "whatsapp"]) } }.buttonStyle(QuietButton())
            if d.outbox.some { Hint("Em 24 h: \(d.outbox.confirmed.int) confirmadas, \(d.outbox.handed.int) entregues ao Muse sem confirmação, \(d.outbox.waiting.int) esperando.") }
        }
    }
    @ViewBuilder private var macSection: some View {
        Title("Controle do Mac")
        Card {
            if !mac.some { Hint("Nenhum Mac pareado. Abra o NOMAD no Mac para parear.") } else {
                Row("Mac", mac.name.text)
                ForEach(["connected", "executor", "permissions", "validated"], id: \.self) { k in let v = mac.checks[k]; if v.some { check(v.label.text, v.ok.on, v.detail.text) } }
                let paused = mac.paused.on
                Button(paused ? "Retomar controle" : "Parar agora") { Task { do { _ = try await API.shared.json("/api/desktop/stop", "POST", ["paused": !paused, "from": "painel"]) } catch { store.error = error.localizedDescription }; await loadMac() } }.buttonStyle(PrimaryButton(tint: paused ? Theme.text : Theme.red))
                Hint("O que o NOMAD pode fazer neste Mac")
                ForEach([("apps", "Abrir e fechar apps"), ("windows", "Mover e organizar janelas"), ("system", "Volume, monitores e modo foco"), ("projects", "Abrir projetos no editor"), ("pilot", "Operar dentro de um app, numa sessão que você aprova"), ("ui", "Clicar e digitar (pede a cada vez)"), ("capture", "Ver a tela (pede a cada vez)")], id: \.0) { k in
                    toggle(k.1, mac.permissions[k.0].on) { ["type": "desktop.permission", "category": k.0, "on": $0] }
                }
            }
        }
    }
    private func check(_ name: String, _ ok: Bool, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) { Image(systemName: ok ? "checkmark.circle.fill" : "exclamationmark.circle").foregroundStyle(ok ? Theme.green : Theme.amber).accessibilityLabel(ok ? "Pronto" : "Falta"); VStack(alignment: .leading, spacing: 2) { Text(name); Hint(text) } }.accessibilityElement(children: .combine)
    }
    private func loadVoices() async { voices = (try? await API.shared.json("/api/voice/voices")) ?? JSON(["error": "sem conexão"]) }
    private func sample(_ id: String) {
        Task {
            do {
                let d = try await API.shared.data(API.shared.request("/api/voice/speak", "POST", json: ["text": "Boa noite, chefe. Já organizei o que importa hoje.", "voice": id]))
                try AVAudioSession.sharedInstance().setCategory(.playback); player = try AVAudioPlayer(data: d); player?.play()
            } catch { store.error = error.localizedDescription }
        }
    }
}
