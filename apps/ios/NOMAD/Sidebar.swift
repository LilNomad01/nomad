import SwiftUI

/// As seções do painel, todas do app. Só o Laboratório 3D abre a tela da web: os leitores de modelo (STEP, GLB) vivem lá.
enum Place: String, CaseIterable {
    case computer = "Computador na nuvem", projects = "Projetos", memory = "Memória", automations = "Automações", lab = "Laboratório 3D"
    case activity = "Atividade", autonomous = "Autônoma", agents = "Agentes", map = "Neural Map"
    case intelligence = "Inteligência", logs = "Registros", settings = "Ajustes"

    static let groups: [(String, [Place])] = [
        ("Trabalho", [.computer, .projects, .memory, .automations, .lab]),
        ("Acompanhar", [.activity, .autonomous, .agents, .map]),
        ("Sistema", [.intelligence, .logs, .settings]),
    ]
    @ViewBuilder var screen: some View {
        switch self {
        case .computer: ComputerView()
        case .projects: ProjectsView()
        case .memory: MemoryView()
        case .automations: AutomationsView()
        case .lab: LabPage()
        case .activity: ActivityView()
        case .autonomous: AutonomousView()
        case .agents: AgentsView()
        case .map: MapView()
        case .intelligence: IntelligenceView()
        case .logs: LogsView()
        case .settings: SettingsView()
        }
    }
    var icon: String {
        switch self {
        case .computer: "display"
        case .projects: "folder"
        case .memory: "brain"
        case .automations: "clock.arrow.circlepath"
        case .lab: "cube"
        case .activity: "list.bullet.rectangle"
        case .autonomous: "sparkles"
        case .agents: "person.2"
        case .map: "point.3.connected.trianglepath.dotted"
        case .intelligence: "chart.bar"
        case .logs: "doc.text"
        case .settings: "gearshape"
        }
    }
}

/// A barra lateral: tudo que dá para abrir no NOMAD, as telas do app e as do painel.
struct Sidebar: View {
    @Environment(\.dynamicTypeSize) private var type
    @EnvironmentObject var store: Store
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("N.O.M.A.D.").font(.headline).tracking(4).lineLimit(1).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                Spacer()
                Button { store.sidebar = false } label: { Image(systemName: "chevron.left").font(.body.weight(.semibold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 44, height: 44) }.accessibilityLabel("Fechar a barra lateral")
            }.padding(.leading, 22).padding(.trailing, 10)
            ScrollView { list }
        }
        .frame(width: type.isAccessibilitySize ? 350 : 290).background(Theme.bg.ignoresSafeArea())
        .overlay(alignment: .trailing) { Rectangle().fill(Theme.line).frame(width: 1).ignoresSafeArea() }
        .accessibilityAddTraits(.isModal).accessibilityAction(.escape) { store.sidebar = false }
    }
    private var list: some View {
        VStack(alignment: .leading, spacing: 2) {
            row("Conversa", "bubble.left", store.tab == .chat) { store.tab = .chat }
            row("Aprovações", "checkmark.shield", store.tab == .approvals, badge: store.snap?.approvals.count ?? 0) { store.tab = .approvals }
            row("Tarefas", "list.bullet", store.tab == .tasks) { store.tab = .tasks }
            ForEach(Place.groups, id: \.0) { name, list in
                Text(name).font(.footnote.weight(.semibold)).foregroundStyle(Theme.mute).padding(.leading, 12).padding(.top, 18).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
                ForEach(list, id: \.self) { s in row(s.rawValue, s.icon, store.tab == .panel && store.section == s) { store.section = s; store.tab = .panel } }
            }
        }.padding(.horizontal, 10).padding(.bottom, 24)
    }
    private func row(_ name: String, _ icon: String, _ here: Bool, badge: Int = 0, _ go: @escaping () -> Void) -> some View {
        Button { go(); store.sidebar = false } label: {
            HStack(spacing: 12) {
                Image(systemName: icon).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 32).foregroundStyle(here ? Theme.cyan : Theme.mute).accessibilityHidden(true)
                Text(name)
                Spacer()
                if badge > 0 { Text("\(badge)").font(.footnote.weight(.bold)).foregroundStyle(Theme.amber) }
            }
            .padding(.horizontal, 12).frame(minHeight: 46).contentShape(Rectangle())
            .background(here ? Theme.surface : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }.buttonStyle(.plain).accessibilityAddTraits(here ? .isSelected : [])
    }
}

/// A setinha que abre a barra lateral, em toda aba.
struct SidebarButton: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) { Button { Store.shared.sidebar = true } label: { Label("Abrir a barra lateral", systemImage: "chevron.right") } }
    }
}

struct PanelView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        NavigationStack {
            // fora da aba a seção fecha: o computador para de transmitir e o laboratório não fica parado com a sessão aberta
            Group { if store.tab == .panel { store.section.screen } else { Theme.bg } }
                .navigationTitle(store.section.rawValue).navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(Theme.bg, for: .navigationBar).toolbar { SidebarButton() }
        }.id(store.section)
    }
}
