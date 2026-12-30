import AVFoundation
import PhotosUI
import SwiftUI

/// A câmera da ligação. Só abre no botão, fecha ao sair, e uma imagem parada só deixa o aparelho junto de uma pergunta.
@MainActor
final class Eye: NSObject, ObservableObject {
    enum Status: Equatable { case off, opening, on, paused, denied, missing, failed(String) }
    @Published private(set) var status = Status.off
    /// Uma foto da biblioteca no lugar da câmera. Vai uma vez; só volta a ir se você pedir de novo.
    @Published private(set) var picked: UIImage?
    @Published private(set) var loading = false
    @Published private(set) var fresh = false
    @Published private(set) var trouble: String?
    #if DEBUG
    @Published private(set) var pretend: UIImage?
    #endif

    let lens = Lens()
    private var turn = 0 // quem fecha a câmera invalida uma abertura que ainda esperava a permissão

    override init() {
        super.init()
        lens.said = { [weak self] s, turn in Task { @MainActor in if let self, self.turn == turn { self.status = s } } }
    }
    var open: Bool { [.opening, .on, .paused].contains(status) }
    var showing: Bool { open || picked != nil }
    var canFlip: Bool { status == .on && Camera.both }

    func start() async {
        close()
        let mine = turn
        switch await Camera.ask() {
        case .missing: status = .missing
        case .denied: status = .denied
        case .ok:
            guard turn == mine else { return } // encerrou enquanto o iOS perguntava
            status = .opening
            #if DEBUG
            if let t = Camera.test { return act(t, mine) }
            #endif
            lens.open(back: true, turn: mine)
            try? await Task.sleep(for: .seconds(6))
            if turn == mine, status == .opening { close(); status = .failed("A câmera não respondeu.") }
        }
    }
    func flip() {
        #if DEBUG
        if let t = Camera.test { back.toggle(); return act(t, turn) }
        #endif
        lens.flip(turn: turn)
    }
    func close() {
        turn += 1; status = .off; picked = nil; fresh = false; loading = false; trouble = nil
        lens.close()
        #if DEBUG
        pretend = nil; back = true
        #endif
    }
    func show(_ item: PhotosPickerItem) async {
        close()
        let mine = turn
        loading = true
        let photo = try? await Photo.load(item)
        guard turn == mine else { return }
        loading = false
        if let photo { picked = UIImage(data: photo); fresh = true } else { trouble = Photo.bad }
    }
    func again() { if picked != nil { fresh = true } }

    /// O que vai junto da pergunta agora: a imagem do momento, ou a foto que ainda não foi.
    func look() -> Data? {
        if let picked { defer { fresh = false }; return fresh ? picked.jpegData(compressionQuality: 0.8) : nil }
        guard status == .on else { return nil }
        #if DEBUG
        if let pretend { return pretend.jpegData(compressionQuality: 0.7) }
        #endif
        return lens.frame()
    }

    #if DEBUG
    private var back = true
    /// Só em teste (variável NOMAD_CAMERA): um quadro desenhado faz o papel da câmera, com os mesmos estados.
    private func act(_ kind: String, _ mine: Int) {
        Task {
            try? await Task.sleep(for: .seconds(kind == "lenta" ? 5 : 0.6))
            guard turn == mine else { return }
            if kind == "falha" { close(); status = .failed("Não consegui abrir a câmera."); return }
            let real = UIGraphicsImageRendererFormat(); real.scale = 1 // o tamanho que a câmera entrega
            pretend = UIGraphicsImageRenderer(size: CGSize(width: 720, height: 1280), format: real).image { c in
                (back ? UIColor.systemIndigo : UIColor.systemTeal).setFill(); c.fill(CGRect(x: 0, y: 0, width: 720, height: 1280))
                UIColor.systemYellow.setFill(); c.cgContext.fillEllipse(in: CGRect(x: 160, y: 400, width: 400, height: 400))
                (back ? "TESTE TRASEIRA" : "TESTE FRONTAL").draw(at: CGPoint(x: 60, y: 80), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 62), .foregroundColor: UIColor.white])
            }
            status = .on
            if kind == "pausa" { try? await Task.sleep(for: .seconds(4)); if turn == mine { status = .paused } }
        }
    }
    #endif
}

/// O que o aparelho tem e o que você deixou.
enum Camera {
    enum Answer { case ok, denied, missing }
    #if DEBUG
    static let test = ProcessInfo.processInfo.environment["NOMAD_CAMERA"].flatMap { $0.isEmpty ? nil : $0 }
    #else
    static let test: String? = nil
    #endif
    static var here: Bool { test != nil || AVCaptureDevice.default(for: .video) != nil }
    static var both: Bool { test != nil || (AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) != nil && AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) != nil) }
    /// O iOS só pergunta na primeira vez, e só depois do seu toque.
    static func ask() async -> Answer {
        if let test { return test == "negada" ? .denied : .ok }
        guard here else { return .missing }
        return await AVCaptureDevice.requestAccess(for: .video) ? .ok : .denied
    }
    static let missingText = "Este aparelho não tem câmera. No simulador do Xcode isso é normal: use uma foto da biblioteca no lugar."
    static let deniedText = "A câmera está bloqueada para o NOMAD. Abra os Ajustes do iPhone, ligue Câmera e volte."
}

enum Photo {
    static let bad = "Não consegui abrir esta foto. Escolha outra."
    static func load(_ item: PhotosPickerItem) async throws -> Data {
        guard let raw = try await item.loadTransferable(type: Data.self) else { throw APIError(message: bad) }
        return try await fit(raw)
    }
    /// O servidor aceita até 3 MB; redesenhar também tira a localização e os dados do aparelho.
    static func fit(_ raw: Data) async throws -> Data {
        guard let small = await Task.detached(operation: { shrink(raw) }).value else { throw APIError(message: bad) }
        return small
    }
    private static func shrink(_ raw: Data) -> Data? {
        guard let ui = UIImage(data: raw), ui.size.width > 0, ui.size.height > 0 else { return nil }
        let k = min(1, 1800 / max(ui.size.width, ui.size.height)), size = CGSize(width: ui.size.width * k, height: ui.size.height * k)
        let f = UIGraphicsImageRendererFormat()
        f.scale = 1
        return UIGraphicsImageRenderer(size: size, format: f).jpegData(withCompressionQuality: 0.8) { _ in ui.draw(in: CGRect(origin: .zero, size: size)) }
    }
}

/// A parte do AVFoundation, numa fila só dela.
final class Lens: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let session = AVCaptureSession()
    var said: (Eye.Status, Int) -> Void = { _, _ in }
    private let queue = DispatchQueue(label: "nomad.eye"), lock = NSLock(), context = CIContext()
    private var last: CVPixelBuffer?
    private var back = true, turn = 0

    override init() {
        super.init()
        let c = NotificationCenter.default
        c.addObserver(self, selector: #selector(paused), name: AVCaptureSession.wasInterruptedNotification, object: session)
        c.addObserver(self, selector: #selector(resumed), name: AVCaptureSession.interruptionEndedNotification, object: session)
        c.addObserver(self, selector: #selector(broke), name: AVCaptureSession.runtimeErrorNotification, object: session)
    }
    func open(back: Bool, turn: Int) { queue.async { [self] in self.back = back; self.turn = turn; configure() } }
    func flip(turn: Int) { queue.async { [self] in guard self.turn == turn else { return }; back.toggle(); said(.opening, turn); configure() } }
    func close() { queue.async { [self] in turn = -1; if session.isRunning { session.stopRunning() }; session.inputs.forEach(session.removeInput); lock.withLock { last = nil } } }

    private func configure() {
        lock.withLock { last = nil }
        session.beginConfiguration()
        session.automaticallyConfiguresApplicationAudioSession = false // o som é da ligação
        session.sessionPreset = .hd1280x720
        session.inputs.forEach(session.removeInput)
        let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: back ? .back : .front) ?? AVCaptureDevice.default(for: .video)
        guard let device, let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else {
            session.commitConfiguration()
            return said(.failed("Não consegui abrir a câmera."), turn)
        }
        session.addInput(input)
        if session.outputs.isEmpty {
            let out = AVCaptureVideoDataOutput(); out.alwaysDiscardsLateVideoFrames = true; out.setSampleBufferDelegate(self, queue: queue)
            if session.canAddOutput(out) { session.addOutput(out) }
        }
        if let c = session.outputs.first?.connection(with: .video), c.isVideoRotationAngleSupported(90) { c.videoRotationAngle = 90 }
        session.commitConfiguration()
        if !session.isRunning { session.startRunning() }
    }
    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard turn >= 0, let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        let first = lock.withLock { defer { last = image }; return last == nil }
        if first { said(.on, turn) } // ligada é quando a primeira imagem chega, não quando o botão é tocado
    }
    func frame() -> Data? {
        guard let frame = lock.withLock({ last }) else { return nil }
        let image = CIImage(cvPixelBuffer: frame)
        return context.createCGImage(image, from: image.extent).flatMap { UIImage(cgImage: $0).jpegData(compressionQuality: 0.7) }
    }
    @objc private func paused() { queue.async { [self] in lock.withLock { last = nil }; if turn >= 0 { said(.paused, turn) } } }
    @objc private func resumed() { queue.async { [self] in if turn >= 0 { said(.opening, turn) } } }
    @objc private func broke(_ n: Notification) {
        let why = (n.userInfo?[AVCaptureSessionErrorKey] as? NSError)?.localizedDescription ?? "Tente ligar de novo."
        queue.async { [self] in lock.withLock { last = nil }; if turn >= 0 { said(.failed("A câmera parou. \(why)"), turn) } }
    }
}

struct EyePreview: UIViewRepresentable {
    let session: AVCaptureSession
    final class Layered: UIView { override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self } }
    func makeUIView(context: Context) -> Layered {
        let v = Layered(), l = v.layer as! AVCaptureVideoPreviewLayer
        l.session = session; l.videoGravity = .resizeAspectFill
        return v
    }
    func updateUIView(_ v: Layered, context: Context) {}
}

/// A câmera do iOS para tirar uma foto na conversa: prévia, repetir, flash e troca de câmera são dela.
struct Shutter: UIViewControllerRepresentable {
    let took: (Data?) -> Void
    func makeCoordinator() -> Hand { Hand(took) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = .camera; p.delegate = context.coordinator
        return p
    }
    func updateUIViewController(_ p: UIImagePickerController, context: Context) {}
    final class Hand: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let took: (Data?) -> Void
        init(_ took: @escaping (Data?) -> Void) { self.took = took }
        func imagePickerController(_ p: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) { took((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.95) ?? Data()) }
        func imagePickerControllerDidCancel(_ p: UIImagePickerController) { took(nil) }
    }
}

func openPhoneSettings() { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
