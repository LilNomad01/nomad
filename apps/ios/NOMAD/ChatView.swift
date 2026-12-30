import SwiftUI
import PhotosUI

struct ChatView: View {
    @EnvironmentObject var store: Store
    @State private var text = ""
    @State private var picked: PhotosPickerItem?
    @State private var image: Data?
    @State private var choosing = false
    @State private var shooting = false
    @State private var loading: UUID? // a foto que está abrindo; remover ou enviar invalida
    @State private var blocked: Camera.Answer?
    @State private var trouble: String?
    @State private var video: Video?
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.dynamicTypeSize) private var type
    @FocusState private var writing: Bool

    private var big: Bool { type.isAccessibilitySize }
    private var lines: [Line] { store.snap?.chat ?? [] }
    private var tail: String { "\(lines.last?.id ?? "")\(store.sending.count)\(store.openRequests.map { $0.id + $0.status }.joined())" }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    // comum, não LazyVStack: são até 80 mensagens, e a preguiçosa ficava em branco ao pular para o fim
                    VStack(alignment: .leading, spacing: 18) {
                        ForEach(lines) { Bubble(line: $0) { video = $0 } }
                        ForEach(store.sending) { draft in
                            VStack(alignment: .trailing, spacing: 6) {
                                if let d = draft.image, let ui = UIImage(data: d) { Image(uiImage: ui).resizable().scaledToFit().frame(maxWidth: 180, maxHeight: 200).clipShape(RoundedRectangle(cornerRadius: 14)).opacity(draft.failed == nil ? 0.6 : 1).accessibilityLabel("Foto desta mensagem") }
                                if !draft.text.isEmpty { MineText(text: draft.text).opacity(draft.failed == nil ? 0.6 : 1) }
                                if draft.failed == nil { Text("Enviando…").font(.caption).foregroundStyle(Theme.mute) }
                                if let why = draft.failed {
                                    Text(why).font(.footnote).foregroundStyle(Theme.red)
                                    HStack(spacing: 18) { Button("Descartar") { store.sending.removeAll { $0.id == draft.id } }.foregroundStyle(Theme.mute); Button("Tentar de novo") { store.retry(draft) } }.font(.footnote.weight(.semibold)).frame(minHeight: 44)
                                }
                            }.frame(maxWidth: .infinity, alignment: .trailing)
                        }
                        ForEach(store.openRequests) { OpenRequest(request: $0) }
                        ForEach(Array(store.raw.computers.list.enumerated()), id: \.offset) { _, c in
                            Button { store.open(.computer) } label: { Label("Computador na nuvem: \(c.activity.str ?? c.goal.text)", systemImage: "display").lineLimit(2).multilineTextAlignment(.leading) }.buttonStyle(Pill())
                        }
                        Color.clear.frame(height: 1).id("fim")
                    }
                    .padding(.horizontal, 16).padding(.vertical, 12)
                }
                .defaultScrollAnchor(.bottom)
                .scrollDismissesKeyboard(.interactively)
                .id(store.snap == nil) // nasce já com as mensagens, no fim
                .overlay {
                    if store.snap == nil { Waiting() }
                    else if lines.isEmpty, store.sending.isEmpty { ContentUnavailableView("Comece a conversa", systemImage: "bubble.left", description: Text("Escreva, toque no microfone para falar ou na câmera para mostrar uma foto.")).allowsHitTesting(false) }
                }
                .onAppear { proxy.scrollTo("fim", anchor: .bottom) }
                .onChange(of: tail) { proxy.scrollTo("fim", anchor: .bottom) }
                .onChange(of: writing) { if writing { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { proxy.scrollTo("fim", anchor: .bottom) } } }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if let s = store.snap {
                    // com texto grande a esfera diminui: a conversa precisa do espaço
                    Brain(agents: s.satellites, busy: s.tasks.contains { $0.status == "running" } || s.requests.contains { $0.status == "thinking" }, writing: writing, beat: text.count, running: store.tab == .chat)
                        .frame(height: big ? 160 : 260).frame(height: writing ? (big ? 80 : 128) : (big ? 154 : 250), alignment: .top).frame(maxWidth: .infinity).background(Theme.bg)
                        .mask(LinearGradient(stops: [.init(color: .black, location: writing ? 0.84 : 0.94), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
                        .allowsHitTesting(false)
                        .animation(still ? nil : .spring(duration: 0.55, bounce: 0.1), value: writing)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { composer }
            .background(Backdrop())
            .navigationTitle("NOMAD").navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Theme.bg, for: .navigationBar)
            .toolbar {
                SidebarButton()
                if !(store.snap?.computers.isEmpty ?? true) {
                    ToolbarItem(placement: .topBarLeading) { Button { store.open(.computer) } label: { Label("Ver o computador", systemImage: "display") } }
                }
                ToolbarItem(placement: .topBarTrailing) { Button { store.calling = true } label: { Label("Falar", systemImage: "waveform") } }
            }
            .sheet(item: $video) { VideoSheet(video: $0) }
            .photosPicker(isPresented: $choosing, selection: $picked, matching: .images)
            .fullScreenCover(isPresented: $shooting) { Shutter { raw in shooting = false; if let raw { attach { try await Photo.fit(raw) } } }.ignoresSafeArea() }
            .alert(blocked == .denied ? "Câmera bloqueada" : "Sem câmera", isPresented: Binding { blocked != nil } set: { if !$0 { blocked = nil } }, presenting: blocked) { why in
                if why == .denied { Button("Abrir Ajustes", action: openPhoneSettings) }
                Button("Escolher da biblioteca") { choosing = true }
                Button("Cancelar", role: .cancel) {}
            } message: { Text($0 == .denied ? Camera.deniedText : Camera.missingText) }
        }
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if store.snap != nil, let e = store.error { Text(e).font(.footnote).foregroundStyle(Theme.amber).frame(maxWidth: .infinity, alignment: .leading) }
            if let trouble { Text(trouble).font(.footnote).foregroundStyle(Theme.amber).frame(maxWidth: .infinity, alignment: .leading) }
            if loading != nil || image != nil {
                HStack(spacing: 12) {
                    Group { if let image, let ui = UIImage(data: image) { Image(uiImage: ui).resizable().scaledToFill() } else { ProgressView() } }
                        .frame(width: 72, height: 72).background(Theme.surface).clipShape(RoundedRectangle(cornerRadius: 12)).accessibilityLabel(image == nil ? "Abrindo a foto" : "Prévia da foto")
                    Text(image == nil ? "Abrindo a foto…" : "Esta foto vai junto da próxima mensagem.").font(.footnote).foregroundStyle(Theme.mute)
                    Spacer(minLength: 0)
                    Button(action: drop) { Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 44, height: 44) }.accessibilityLabel("Remover a foto")
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                Menu {
                    Button { shoot() } label: { Label("Tirar foto", systemImage: "camera") }
                    Button { choosing = true } label: { Label("Escolher da biblioteca", systemImage: "photo.on.rectangle") }
                } label: { Image(systemName: "camera.fill").dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 44, height: 44) }.accessibilityLabel("Adicionar foto: tirar ou escolher")
                TextField("Fale com o NOMAD", text: $text, axis: .vertical).lineLimit(1...6).focused($writing).padding(.vertical, 11)
                if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && image == nil && loading == nil {
                    Button { store.calling = true } label: { Image(systemName: "mic.fill").dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 44, height: 44) }.accessibilityLabel("Falar por voz")
                } else {
                    Button(action: send) { Image(systemName: "arrow.up").font(.body.weight(.bold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge).foregroundStyle(Theme.bg).frame(width: 34, height: 34).background(Theme.cyan, in: Circle()).frame(width: 44, height: 44) }.accessibilityLabel("Enviar").disabled(loading != nil).opacity(loading == nil ? 1 : 0.4)
                }
            }
            .padding(.horizontal, 4)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Theme.line))
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Theme.bg)
        .onChange(of: picked) { if let p = picked { picked = nil; attach { try await Photo.load(p) } } }
    }
    private func shoot() {
        Task {
            let a = await Camera.ask()
            // no teste com câmera de mentira não existe a câmera do iOS para abrir
            if a == .ok, UIImagePickerController.isSourceTypeAvailable(.camera) { shooting = true } else { blocked = a == .ok ? .missing : a }
        }
    }
    private func attach(_ load: @escaping () async throws -> Data) {
        let mine = UUID()
        loading = mine; image = nil; trouble = nil
        Task {
            let d = try? await load()
            guard loading == mine else { return }
            loading = nil; image = d
            if d == nil { trouble = Photo.bad }
        }
    }
    private func drop() { image = nil; loading = nil; trouble = nil }
    private func send() {
        guard loading == nil else { return } // a foto ainda abrindo iria parar na mensagem seguinte
        store.send(text.trimmingCharacters(in: .whitespacesAndNewlines), image: image)
        text = ""; drop()
    }
}

struct MineText: View {
    let text: String
    var body: some View {
        Text(Rich.inline(text)).padding(.horizontal, 14).padding(.vertical, 10)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .frame(maxWidth: 310, alignment: .trailing)
    }
}

struct Bubble: View {
    let line: Line
    let play: (Video) -> Void
    private var via: String? { ["whatsapp": "WhatsApp", "instagram": "Instagram", "messenger": "Messenger"][line.channel ?? ""] }
    var body: some View {
        VStack(alignment: line.mine ? .trailing : .leading, spacing: 6) {
            if let via { Text("pelo \(via)").font(.caption).foregroundStyle(Theme.mute) }
            if line.mine {
                MineText(text: line.content.replacingOccurrences(of: "(?s)\\n\\nAnexos: .*$", with: "", options: .regularExpression))
                ForEach(line.attachments ?? [], id: \.self) { Attachment(id: $0) }
            } else {
                RichText(text: line.content)
                if let v = line.video { Button { play(v) } label: { Label("Ver o vídeo", systemImage: "play.fill") }.font(.subheadline.weight(.semibold)).frame(minHeight: 44) }
                Text(line.createdAt, format: Calendar.current.isDateInToday(line.createdAt) ? .dateTime.hour().minute() : .dateTime.day().month().hour().minute()).font(.caption).foregroundStyle(Theme.mute)
            }
        }
        .frame(maxWidth: .infinity, alignment: line.mine ? .trailing : .leading)
        .contextMenu { Button("Copiar", systemImage: "doc.on.doc") { UIPasteboard.general.string = line.content } }
    }
}

struct Attachment: View {
    let id: String
    @State private var image: UIImage?
    @State private var failed = false
    var body: some View {
        // a moldura existe antes da foto: numa tela vazia o carregamento nunca começaria
        ZStack {
            if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: 220, maxHeight: 260).clipShape(RoundedRectangle(cornerRadius: 14)).accessibilityLabel("Foto anexada") }
            else if failed { Button("Anexo não abriu. Tentar de novo") { failed = false }.font(.footnote).frame(minHeight: 44) }
            else { ProgressView().frame(width: 120, height: 90).background(Theme.surface, in: RoundedRectangle(cornerRadius: 14)).accessibilityLabel("Abrindo o anexo") }
        }
        .task(id: failed) {
            guard image == nil, !failed else { return }
            do { image = UIImage(data: try await API.shared.data(API.shared.request("/api/files/\(id)"))); failed = image == nil } catch is CancellationError {} catch { failed = true }
        }
    }
}

struct OpenRequest: View {
    @EnvironmentObject var store: Store
    let request: Request
    var body: some View {
        HStack(spacing: 10) {
            if request.status == "failed" {
                Text(request.error ?? "Falhou").font(.subheadline).foregroundStyle(Theme.red)
                Spacer()
                Button("Tentar de novo") { Task { await store.act(["type": "request.retry", "id": request.id]) } }.font(.subheadline.weight(.semibold)).frame(minHeight: 44)
            } else {
                CoreOrb(mood: request.status == "thinking" ? .thinking : .idle).frame(width: 34, height: 34)
                (Text(request.status == "thinking" ? "Pensando há " : "Na fila há ") + Text(request.createdAt, style: .timer)).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.mute)
                Spacer()
                Button("Parar") { Task { await store.act(["type": "request.cancel", "id": request.id]) } }.font(.subheadline.weight(.semibold)).frame(minHeight: 44)
            }
        }
    }
}

/// Texto com negrito, código e links; blocos de código separados.
enum Rich {
    static func inline(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}
struct RichText: View {
    let text: String
    var body: some View {
        let parts = text.components(separatedBy: "```")
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(parts.enumerated()), id: \.offset) { n, part in
                if n % 2 == 1 {
                    ScrollView(.horizontal) {
                        Text(part.replacingOccurrences(of: "^[\\w-]*\\n", with: "", options: .regularExpression)).font(.footnote.monospaced()).padding(12)
                    }.background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
                } else if !part.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Text(Rich.inline(part.trimmingCharacters(in: .newlines).replacingOccurrences(of: "(?m)^#+\\s*", with: "", options: .regularExpression)
                        .replacingOccurrences(of: "(?m)^\\s*[-*]\\s+", with: "• ", options: .regularExpression))).textSelection(.enabled)
                }
            }
        }
        .tint(Theme.cyan)
    }
}
