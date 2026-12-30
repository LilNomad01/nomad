import AVFoundation
import PhotosUI
import Speech
import SwiftUI

/// O ouvido: reconhecimento de fala da Apple em português, no próprio aparelho quando ele permite. Fora do ator principal
/// porque o áudio chega em outra fila. O microfone só fica aberto entre start e stop.
final class Ear: NSObject {
    private let engine = AVAudioEngine()
    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "pt-BR"))
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var pause: DispatchWorkItem?
    private var text = ""
    private var turn = 0
    private var onDevice = true

    /// Tudo aqui é chamado na fila principal.
    var heard: (String) -> Void = { _ in }
    var level: (Double) -> Void = { _ in }
    var finished: (String) -> Void = { _ in }
    var failed: (String) -> Void = { _ in }

    static func allowed() async -> String? {
        let speech = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
        guard speech == .authorized else { return "Para falar, abra os Ajustes do iPhone e ligue o Reconhecimento de Fala do NOMAD." }
        guard await AVAudioApplication.requestRecordPermission() else { return "Para falar, abra os Ajustes do iPhone e ligue o Microfone do NOMAD." }
        return nil
    }

    func start() {
        stop()
        guard let recognizer, recognizer.isAvailable else { return failed("O reconhecimento de fala do iPhone não está disponível agora.") }
        turn += 1
        let mine = turn
        text = ""
        let r = SFSpeechAudioBufferRecognitionRequest()
        r.shouldReportPartialResults = true
        r.addsPunctuation = true
        r.contextualStrings = ["NOMAD"]
        r.requiresOnDeviceRecognition = onDevice && recognizer.supportsOnDeviceRecognition
        request = r
        let input = engine.inputNode, format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { return failed("Nenhum microfone disponível.") }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            r.append(buffer)
            guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            var sum: Float = 0
            for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
            let v = min(1, Double((sum / Float(buffer.frameLength)).squareRoot()) * 9)
            DispatchQueue.main.async { if self?.turn == mine { self?.level(v) } }
        }
        engine.prepare()
        do { try engine.start() } catch { stop(); return failed("Não consegui abrir o microfone.") }
        task = recognizer.recognitionTask(with: r) { [weak self] result, error in
            let said = result?.bestTranscription.formattedString, last = result?.isFinal ?? false
            DispatchQueue.main.async {
                guard let self, self.turn == mine else { return }
                if let said, !said.isEmpty, said != self.text {
                    self.text = said
                    self.heard(said)
                    self.closeAfterPause(mine)
                }
                if last { return self.close(mine) }
                if error != nil {
                    if !self.text.isEmpty { return self.close(mine) }
                    // sem o pacote de português no aparelho: usa o serviço da Apple, uma vez
                    if self.onDevice, recognizer.supportsOnDeviceRecognition { self.onDevice = false; return self.start() }
                    self.close(mine)
                }
            }
        }
    }
    private func closeAfterPause(_ mine: Int) {
        pause?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.close(mine) }
        pause = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.1, execute: w)
    }
    private func close(_ mine: Int) {
        guard turn == mine else { return }
        let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
        stop()
        finished(said)
    }
    func stop() {
        turn += 1
        pause?.cancel(); pause = nil
        engine.inputNode.removeTap(onBus: 0)
        if engine.isRunning { engine.stop() }
        request?.endAudio(); request = nil
        task?.cancel(); task = nil
        level(0)
    }
}

/// A ligação: ouve, manda para o NOMAD, fala a resposta com a voz da ElevenLabs (a chave fica no servidor) e ouve de novo.
@MainActor
final class Call: NSObject, ObservableObject, AVAudioPlayerDelegate {
    enum State { case opening, listening, thinking, speaking, stopped }
    @Published var state: State = .opening
    @Published var heard = ""
    @Published var said = ""
    @Published var level = 0.0
    @Published var problem: String?
    @Published var muted = false
    @Published var deaf = false // sem permissão para ouvir; ver e responder continuam funcionando
    @Published var note: String? // o que aconteceu com a imagem da última pergunta
    private var handsFree = true // depois da resposta, volta a ouvir

    let eye = Eye()
    private let ear = Ear()
    private var player: AVAudioPlayer?
    private var playing: CheckedContinuation<Void, Never>?
    private var work: Task<Void, Never>?
    private var meter: Task<Void, Never>?
    private var watching: [NSObjectProtocol] = []
    private var silent = 0

    var label: String {
        if deaf && state == .stopped { return "Sem permissão para ouvir" }
        if muted && state == .stopped { return "Microfone desligado" }
        switch state {
        case .opening: return "Abrindo…"
        case .listening: return "Ouvindo"
        case .thinking: return "Pensando"
        case .speaking: return "Falando"
        case .stopped: return "Toque para falar"
        }
    }
    var mood: CoreOrb.Mood {
        switch state { case .listening: return .listening; case .thinking: return .thinking; case .speaking: return .speaking; default: return problem == nil ? .idle : .alert }
    }

    func begin() async {
        let why = await Ear.allowed()
        guard !Task.isCancelled else { return } // encerrou enquanto o iOS perguntava
        deaf = why != nil
        do {
            let s = AVAudioSession.sharedInstance()
            if deaf { try s.setCategory(.playback) } else { try s.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP]) }
            try s.setActive(true)
        } catch { problem = "O áudio está em uso por outro app."; state = .stopped; return }
        ear.heard = { [weak self] t in MainActor.assumeIsolated { self?.heard = t; self?.silent = 0 } }
        ear.level = { [weak self] v in MainActor.assumeIsolated { self?.level = v } }
        ear.failed = { [weak self] m in MainActor.assumeIsolated { self?.problem = m; self?.state = .stopped } }
        ear.finished = { [weak self] t in MainActor.assumeIsolated { self?.turn(t) } }
        watching.append(NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let began = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
            MainActor.assumeIsolated { if began { self?.halt() } }
        })
        if let why { problem = why; state = .stopped } else { listen() }
    }
    func end() {
        halt(); eye.close()
        watching.forEach { NotificationCenter.default.removeObserver($0) }
        watching = []
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    /// Para tudo e fecha o microfone.
    private func halt() { work?.cancel(); work = nil; ear.stop(); hush(); state = .stopped }

    /// O toque no núcleo: interrompe a fala, ou volta a ouvir.
    func tap() {
        switch state {
        case .speaking: work?.cancel(); work = nil; hush(); listen()
        case .stopped: muted = false; listen()
        case .listening: muted = true; halt()
        case .thinking: halt() // cansou de esperar; a resposta ainda aparece na conversa
        case .opening: break
        }
    }
    /// Olhar sem precisar falar.
    func see() {
        let resume = state == .listening || (state == .speaking && handsFree)
        eye.again(); halt(); problem = nil; send("O que você está vendo nesta imagem? Descreva o que importa em poucas frases.", then: resume)
    }
    private func listen() {
        guard !muted, !deaf else { state = .stopped; return }
        problem = nil; heard = ""; state = .listening
        ear.start()
    }
    private func turn(_ text: String) {
        guard !text.isEmpty else {
            silent += 1
            if silent >= 2 { state = .stopped } else { listen() } // ninguém falou: não fica com o microfone aberto à toa
            return
        }
        send(text, then: true)
    }
    private func send(_ text: String, then resume: Bool) {
        handsFree = resume
        heard = text; said = ""; note = nil; state = .thinking
        work = Task { [weak self] in await self?.answer(text) }
    }
    private func answer(_ text: String) async {
        do {
            let reply = try await ask(text)
            if Task.isCancelled { return }
            said = reply
            do { try await speak(reply) } catch is CancellationError { return } catch { problem = "Sem voz agora: \(error.localizedDescription)" }
            if Task.isCancelled { return }
            if problem == nil, handsFree { listen() } else { state = .stopped }
        } catch is CancellationError {
        } catch { if !Task.isCancelled { problem = error.localizedDescription; state = .stopped } }
    }
    private func ask(_ text: String) async throws -> String {
        let nonce = UUID().uuidString.lowercased(), seen = eye.look() // com a câmera ligada, a imagem deste momento vai junto da pergunta
        note = seen != nil ? "Imagem enviada com esta pergunta." : eye.open ? "A câmera não estava pronta: a pergunta foi sem imagem." : nil
        let sent: Sent
        do { sent = try await API.shared.send(text, voice: true, nonce: nonce, image: seen) }
        catch let e as APIError where e.status == 0 { // rede: o mesmo turno, com o mesmo id
            try await Task.sleep(nanoseconds: 800_000_000)
            sent = try await API.shared.send(text, voice: true, nonce: nonce, image: seen)
        }
        guard let id = sent.id else { return sent.result ?? "Pronto." }
        var lost = 0
        while true {
            try Task.checkCancellation()
            do {
                let r = try await API.shared.reply(id)
                lost = 0
                if let b = r.reply { return b.content }
                if r.status == "failed" { throw APIError(message: r.error ?? "Não consegui atender esse pedido.", status: 1) }
                if r.status == "cancelled" { throw APIError(message: "Pedido cancelado.", status: 1) }
            } catch let e as APIError where e.status == 0 || e.status >= 500 { lost += 1; if lost > 8 { throw e } }
            try await Task.sleep(nanoseconds: 450_000_000)
        }
    }

    // MARK: voz
    static func spoken(_ t: String) -> String {
        var s = t.replacingOccurrences(of: "(?s)```.*?```", with: " (código na tela) ", options: .regularExpression)
        s = s.replacingOccurrences(of: "https?://\\S+", with: "link", options: .regularExpression)
        s = s.replacingOccurrences(of: "[*_`#>]", with: "", options: .regularExpression)
        return String(s.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2400))
    }
    private func speak(_ text: String) async throws {
        let clean = Self.spoken(text)
        guard !clean.isEmpty else { return }
        // a primeira frase vem separada para começar a falar antes
        var parts = [clean]
        if let r = clean.range(of: "^[\\s\\S]{20,180}?[.!?…](\\s|$)", options: .regularExpression), clean.distance(from: r.upperBound, to: clean.endIndex) > 10 {
            parts = [String(clean[..<r.upperBound]), String(clean[r.upperBound...])]
        }
        let rest: Task<Data, Error>? = parts.count > 1 ? Task { try await API.shared.speech(parts[1]) } : nil
        defer { rest?.cancel() }
        try await play(API.shared.speech(parts[0]))
        if let rest { try Task.checkCancellation(); try await play(rest.value) }
    }
    private func play(_ data: Data) async throws {
        try Task.checkCancellation()
        let p = try AVAudioPlayer(data: data)
        p.delegate = self
        p.isMeteringEnabled = true
        player = p
        state = .speaking
        meter = Task { [weak self] in
            while !Task.isCancelled {
                p.updateMeters()
                self?.level = max(0, min(1, Double(p.averagePower(forChannel: 0) + 45) / 40))
                try? await Task.sleep(nanoseconds: 40_000_000)
            }
        }
        await withCheckedContinuation { c in playing = c; if !p.play() { release() } }
        meter?.cancel(); level = 0
        try Task.checkCancellation()
    }
    private func hush() { player?.stop(); player = nil; meter?.cancel(); level = 0; release() }
    private func release() { playing?.resume(); playing = nil }
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) { Task { @MainActor in self.release() } }
    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) { Task { @MainActor in self.release() } }
}

struct CallView: View {
    @EnvironmentObject var store: Store
    @StateObject private var call = Call()
    var body: some View { CallScreen(call: call, eye: call.eye) }
}
private struct CallScreen: View {
    @EnvironmentObject var store: Store
    @ObservedObject var call: Call
    @ObservedObject var eye: Eye
    @State private var photo: PhotosPickerItem?
    @State private var choosing = false
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.scenePhase) private var scene

    var body: some View {
        let big = type.isAccessibilitySize, answered = eye.showing && !call.said.isEmpty, orb: CGFloat = eye.showing ? (big || answered ? 56 : 88) : (big ? 150 : 280)
        VStack(spacing: big ? 10 : 16) {
            if eye.showing { view }
            ScrollView {
                VStack(spacing: 14) {
                    if !eye.showing, !big { Color.clear.frame(height: 30) }
                    Button { call.tap() } label: { CoreOrb(mood: call.mood, level: call.level).frame(width: orb, height: orb) }
                        .buttonStyle(.plain).accessibilityLabel(call.label)
                        .accessibilityHint(call.state == .thinking ? "Para de esperar a resposta" : "Interrompe a fala ou liga e desliga o microfone")
                    Text(call.label).font(.title3.weight(.semibold)).foregroundStyle(call.state == .listening ? Theme.cyan : Theme.text).accessibilityHidden(true)
                    if big, eye.showing { Text(promise).font(.footnote).foregroundStyle(Theme.mute) }
                    if let p = call.problem { warning(p, settings: call.deaf) }
                    trouble
                    if !call.heard.isEmpty, !answered { Text(call.heard).foregroundStyle(Theme.mute) }
                    if let n = call.note { Label(n, systemImage: "photo").font(.footnote).foregroundStyle(Theme.mute) }
                    if !call.said.isEmpty { Text(Rich.inline(call.said)).textSelection(.enabled) }
                }
                .multilineTextAlignment(.center).frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            controls
        }
        .padding(.horizontal, 20).padding(.vertical, 12).background(Backdrop())
        .animation(still ? nil : .spring(duration: 0.4, bounce: 0.1), value: eye.showing)
        .photosPicker(isPresented: $choosing, selection: $photo, matching: .images)
        .onChange(of: photo) { if let p = photo { photo = nil; Task { await eye.show(p) } } }
        .onChange(of: scene) { if scene == .background { eye.close() } } // a ligação também encerra (NOMADApp)
        .task { await call.begin() }
        .onDisappear { call.end(); Task { await store.load() } }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
    }

    private var view: some View {
        Color.black
            .overlay { picture.allowsHitTesting(false).accessibilityHidden(true) }
            .overlay { if eye.open, eye.status != .on { Color.black.opacity(0.7).allowsHitTesting(false) } }
            .overlay { if eye.status == .opening { ProgressView("Abrindo a câmera") } else if eye.status == .paused { Label("Câmera pausada pelo iPhone", systemImage: "pause.circle").padding() } }
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(eye.status == .on ? Theme.green : Theme.line, lineWidth: eye.status == .on ? 2 : 1))
            .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(alignment: .topLeading) {
                Label(eye.picked != nil ? (eye.fresh ? "Foto, ainda não enviada" : "Foto já enviada") : eye.status == .on ? "Câmera ligada" : "Aguarde", systemImage: eye.picked != nil ? "photo" : "circle.fill")
                    .font(.caption.weight(.semibold)).foregroundStyle(eye.status == .on ? Theme.green : Theme.text).padding(.horizontal, 10).padding(.vertical, 6).background(.black.opacity(0.65), in: Capsule()).padding(12)
            }
            .overlay(alignment: .bottom) {
                VStack(spacing: 8) {
                    Button { call.see() } label: { Label(eye.picked != nil && !eye.fresh ? "Analisar de novo" : "Analisar", systemImage: "sparkles") }.buttonStyle(Pill(tint: Theme.cyan, filled: true)).disabled(call.state == .thinking || (eye.picked == nil && eye.status != .on))
                    if !type.isAccessibilitySize { Text(promise).font(.caption).multilineTextAlignment(.center).padding(.horizontal, 10).padding(.vertical, 6).background(.black.opacity(0.65), in: RoundedRectangle(cornerRadius: 10)) }
                }.padding(12)
            }
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge) // sobre a imagem o texto não pode cobrir o que se vê; o aviso inteiro fica embaixo
            .containerRelativeFrame(.vertical) { h, _ in h * (type.isAccessibilitySize ? 0.36 : 0.44) } // a resposta sempre cabe embaixo
    }
    /// O que acontece de verdade com a imagem.
    private var promise: String {
        eye.picked == nil ? "Uma imagem parada vai junto de cada pergunta. Não é vídeo contínuo." : eye.fresh ? "A foto vai uma vez, junto da próxima pergunta." : "As próximas perguntas vão sem esta foto."
    }
    @ViewBuilder private var picture: some View {
        if let p = eye.picked { Image(uiImage: p).resizable().scaledToFill() } else {
            #if DEBUG
            if let p = eye.pretend { Image(uiImage: p).resizable().scaledToFill() } else { EyePreview(session: eye.lens.session) }
            #else
            EyePreview(session: eye.lens.session)
            #endif
        }
    }
    @ViewBuilder private var trouble: some View {
        switch eye.status {
        case .denied: warning(Camera.deniedText, settings: true)
        case .missing: warning(Camera.missingText, settings: false)
        case .failed(let why): warning(why, settings: false)
        default: if eye.loading { ProgressView("Abrindo a foto") } else if let t = eye.trouble { warning(t, settings: false) }
        }
    }
    private func warning(_ text: String, settings: Bool) -> some View {
        VStack(spacing: 8) { Text(text).font(.subheadline).foregroundStyle(Theme.amber); if settings { Button("Abrir Ajustes", action: openPhoneSettings).buttonStyle(Pill()) } }
    }

    private var controls: some View {
        HStack(alignment: .top, spacing: 8) {
            if eye.open { control("video.fill", "Desligar câmera", lit: true) { eye.close() } }
            else { control(Camera.here ? "video" : "video.slash", "Ligar câmera") { Task { await eye.start() } } }
            control("phone.down.fill", "Encerrar", red: true) { store.calling = false }
            if eye.canFlip { control("arrow.triangle.2.circlepath.camera", "Virar câmera") { eye.flip() } }
            else if eye.picked != nil { control("xmark", "Remover foto") { eye.close() } }
            else { control("photo", "Usar foto") { choosing = true } }
        }
    }
    private func control(_ icon: String, _ name: String, lit: Bool = false, red: Bool = false, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            VStack(spacing: 6) {
                Image(systemName: icon).font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge).foregroundStyle(red ? .white : lit ? Theme.bg : Theme.text).frame(width: 62, height: 62).background(red ? Theme.red : lit ? Theme.cyan : Theme.surface, in: Circle())
                Text(name).font(.footnote).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.7).dynamicTypeSize(...DynamicTypeSize.accessibility1)
            }.frame(maxWidth: .infinity).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(name)
    }
}
