/**
 * What each library part is, for the brain: the subassembly it belongs to, its name in English, the words people
 * use for it (Portuguese and English) and its function. General engineering descriptions, not claims about the
 * specific product (those, with sources, are the catalog's facts).
 */
type About = { en: string; syn?: string[]; fn: string };
export type LibraryAbout = { groups: { id: string; name: string; en: string; children: string[] }[]; parts: Record<string, About> };

const V8: LibraryAbout = {
  groups: [
    { id: "g_externos", name: "Admissão, escape e ignição", en: "Intake, exhaust and ignition", children: ["coletor_admissao", "corpo_borboleta", "bobinas", "velas", "escape_e", "escape_d"] },
    { id: "g_cabecotes", name: "Cabeçotes e trem de válvulas", en: "Cylinder heads and valvetrain", children: ["tampa_valvulas_e", "tampa_valvulas_d", "cabecote_e", "cabecote_d", "balancins_e", "balancins_d", "varetas_e", "varetas_d", "valvulas_e", "valvulas_d", "tuchos", "comando", "corrente"] },
    { id: "g_rotativo", name: "Conjunto rotativo", en: "Rotating assembly", children: ["virabrequim", "pistao_1", "pistao_2", "pistao_3", "pistao_4", "pistao_5", "pistao_6", "pistao_7", "pistao_8", "biela_1", "biela_2", "biela_3", "biela_4", "biela_5", "biela_6", "biela_7", "biela_8", "capas_mancal", "volante", "balanceiro"] },
    { id: "g_bloco", name: "Bloco e tampas", en: "Block and covers", children: ["bloco", "carter", "tampa_distribuicao", "bomba_agua"] },
  ],
  parts: {
    bloco: { en: "engine block", syn: ["bloco", "block", "carcaça do motor"], fn: "Estrutura que guarda os cilindros e os mancais do virabrequim." },
    virabrequim: { en: "crankshaft", syn: ["virabrequim", "girabrequim", "árvore de manivelas", "eixo de manivelas"], fn: "Transforma o sobe e desce dos pistões em rotação." },
    comando: { en: "camshaft", syn: ["comando", "eixo de comando", "árvore de cames", "cam"], fn: "Abre as válvulas na hora certa, girando na metade da rotação do motor." },
    tuchos: { en: "roller lifters", syn: ["tuchos", "tucho", "lifters", "tuchos hidráulicos"], fn: "Seguem os ressaltos do comando e empurram as varetas." },
    varetas_e: { en: "left pushrods", syn: ["varetas", "pushrods", "hastes"], fn: "Levam o movimento dos tuchos até os balancins." },
    varetas_d: { en: "right pushrods", syn: ["varetas", "pushrods", "hastes"], fn: "Levam o movimento dos tuchos até os balancins." },
    balancins_e: { en: "left rocker arms", syn: ["balancins", "rockers", "balancim"], fn: "Alavancas que multiplicam o curso e abrem as válvulas." },
    balancins_d: { en: "right rocker arms", syn: ["balancins", "rockers", "balancim"], fn: "Alavancas que multiplicam o curso e abrem as válvulas." },
    valvulas_e: { en: "left valves and springs", syn: ["válvulas", "valves", "molas de válvula"], fn: "Abrem e fecham a passagem de ar e gases em cada cilindro." },
    valvulas_d: { en: "right valves and springs", syn: ["válvulas", "valves", "molas de válvula"], fn: "Abrem e fecham a passagem de ar e gases em cada cilindro." },
    cabecote_e: { en: "left cylinder head", syn: ["cabeçote", "cylinder head", "head"], fn: "Fecha os cilindros e guarda dutos, válvulas e velas." },
    cabecote_d: { en: "right cylinder head", syn: ["cabeçote", "cylinder head", "head"], fn: "Fecha os cilindros e guarda dutos, válvulas e velas." },
    tampa_valvulas_e: { en: "left valve cover", syn: ["tampa de válvulas", "tampa do cabeçote", "valve cover"], fn: "Cobre o trem de válvulas e segura o óleo." },
    tampa_valvulas_d: { en: "right valve cover", syn: ["tampa de válvulas", "tampa do cabeçote", "valve cover"], fn: "Cobre o trem de válvulas e segura o óleo." },
    coletor_admissao: { en: "intake manifold", syn: ["coletor de admissão", "admissão", "intake"], fn: "Distribui o ar para os oito cilindros." },
    corpo_borboleta: { en: "throttle body", syn: ["borboleta", "corpo de borboleta", "throttle"], fn: "Controla quanto ar entra no motor." },
    bobinas: { en: "ignition coils and wires", syn: ["bobinas", "coils", "cabos de vela"], fn: "Geram a alta tensão da faísca." },
    velas: { en: "spark plugs", syn: ["velas", "vela", "spark plugs"], fn: "Fazem a faísca que inicia a combustão." },
    escape_e: { en: "left exhaust manifold", syn: ["coletor de escape", "escapamento", "exhaust manifold"], fn: "Recolhe os gases queimados de um lado." },
    escape_d: { en: "right exhaust manifold", syn: ["coletor de escape", "escapamento", "exhaust manifold"], fn: "Recolhe os gases queimados do outro lado." },
    carter: { en: "oil pan", syn: ["cárter", "carter", "oil pan"], fn: "Reservatório do óleo, embaixo do bloco." },
    tampa_distribuicao: { en: "timing cover", syn: ["tampa da distribuição", "timing cover"], fn: "Cobre a corrente do comando." },
    corrente: { en: "timing chain and sprockets", syn: ["corrente", "corrente de comando", "engrenagens do comando", "timing chain"], fn: "Liga o virabrequim ao comando na proporção 2:1." },
    bomba_agua: { en: "water pump", syn: ["bomba d'água", "bomba de água", "water pump"], fn: "Faz o líquido de arrefecimento circular." },
    balanceiro: { en: "harmonic balancer and pulley", syn: ["polia", "amortecedor", "damper", "balancer"], fn: "Amortece vibrações do virabrequim e aciona a correia." },
    volante: { en: "flexplate", syn: ["volante", "flexplate", "cremalheira"], fn: "Liga o motor ao câmbio e recebe o motor de partida." },
    capas_mancal: { en: "main bearing caps", syn: ["capas de mancal", "mancais", "main caps"], fn: "Prendem o virabrequim ao bloco." },
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [[`pistao_${i + 1}`, { en: `piston ${i + 1}`, syn: ["pistão", "pistões", "piston", `pistão ${i + 1}`], fn: "Recebe a pressão da combustão e a passa para a biela." }],
      [`biela_${i + 1}`, { en: `connecting rod ${i + 1}`, syn: ["biela", "bielas", "connecting rod", `biela ${i + 1}`], fn: "Liga o pistão ao virabrequim." }]]).flat()),
  },
};

const TURBO: LibraryAbout = {
  groups: [
    { id: "g_rotor", name: "Conjunto rotativo", en: "Rotating assembly", children: ["rotor_compressor", "rotor_turbina", "rolamentos"] },
    { id: "g_carcacas", name: "Carcaças", en: "Housings", children: ["carcaca_compressor", "carcaca_turbina", "chra", "placa_traseira", "protetor_calor", "abracadeira"] },
    { id: "g_controle", name: "Controle de pressão e lubrificação", en: "Boost control and lubrication", children: ["wastegate", "atuador", "conexoes"] },
  ],
  parts: {
    rotor_compressor: { en: "compressor wheel", syn: ["rotor do compressor", "compressor", "ventoinha", "compressor wheel"], fn: "Comprime o ar que vai para o motor." },
    rotor_turbina: { en: "turbine wheel and shaft", syn: ["rotor da turbina", "turbina", "eixo", "turbine wheel"], fn: "É girado pelos gases do escapamento e move o compressor." },
    rolamentos: { en: "ball bearing cartridge", syn: ["rolamentos", "cartucho", "bearings"], fn: "Apoia o eixo com pouco atrito." },
    carcaca_compressor: { en: "compressor housing", syn: ["carcaça do compressor", "caracol frio", "compressor housing"], fn: "Guia o ar comprimido até a saída." },
    carcaca_turbina: { en: "turbine housing", syn: ["carcaça da turbina", "caracol quente", "turbine housing"], fn: "Leva os gases do escapamento até o rotor da turbina." },
    chra: { en: "center housing (CHRA)", syn: ["carcaça central", "miolo", "chra", "center housing"], fn: "Segura os rolamentos e recebe óleo e água." },
    placa_traseira: { en: "compressor backplate", syn: ["placa traseira", "backplate"], fn: "Fecha o lado do compressor." },
    protetor_calor: { en: "heat shield", syn: ["protetor de calor", "heat shield"], fn: "Protege o miolo do calor da turbina." },
    abracadeira: { en: "V-band clamp", syn: ["abraçadeira", "v-band", "clamp"], fn: "Prende a saída da turbina." },
    wastegate: { en: "wastegate valve", syn: ["wastegate", "válvula de alívio"], fn: "Desvia gases da turbina para limitar a pressão." },
    atuador: { en: "wastegate actuator", syn: ["atuador", "actuator"], fn: "Abre a wastegate quando a pressão chega ao limite." },
    conexoes: { en: "oil and water fittings", syn: ["conexões", "banjo", "fittings"], fn: "Entrada de óleo e circulação de água." },
  },
};

const TURBOFAN: LibraryAbout = {
  groups: [
    { id: "g_baixa", name: "Rotor de baixa (N1)", en: "Low-pressure spool (N1)", children: ["spinner", "fan", "compressor_baixa", "turbina_baixa", "eixo_baixa"] },
    { id: "g_alta", name: "Rotor de alta (N2)", en: "High-pressure spool (N2)", children: ["compressor_alta", "turbina_alta", "eixo_alta"] },
    { id: "g_estaticos", name: "Estáticos e carenagens", en: "Static structures and cowls", children: ["nacele", "carenagem_nucleo", "caixa_acessorios", "ogv", "camara_combustao", "cone_escape"] },
  ],
  parts: {
    fan: { en: "fan", syn: ["fan", "ventilador", "pás do fan", "hélice"], fn: "Move a maior parte do ar e gera a maior parte do empuxo." },
    spinner: { en: "spinner", syn: ["spinner", "cone de entrada", "ogiva"], fn: "Guia o ar para o fan." },
    nacele: { en: "nacelle and fan case", syn: ["nacele", "carenagem", "carcaça do fan", "nacelle"], fn: "Envolve o motor e guia o ar de entrada e de saída." },
    carenagem_nucleo: { en: "core cowl", syn: ["carenagem do núcleo", "core cowl"], fn: "Separa o fluxo do núcleo do fluxo de diluição." },
    caixa_acessorios: { en: "accessory gearbox", syn: ["caixa de acessórios", "gearbox"], fn: "Aciona bombas e gerador a partir do eixo de alta." },
    ogv: { en: "outlet guide vanes", syn: ["ogv", "palhetas-guia", "estatores do fan"], fn: "Endireitam o ar que sai do fan." },
    compressor_baixa: { en: "low-pressure compressor (booster)", syn: ["booster", "compressor de baixa", "lpc"], fn: "Primeira compressão do ar do núcleo." },
    compressor_alta: { en: "high-pressure compressor", syn: ["compressor de alta", "compressor", "hpc"], fn: "Comprime o ar até a pressão da combustão." },
    camara_combustao: { en: "annular combustor", syn: ["câmara de combustão", "combustor", "queimador"], fn: "Mistura combustível ao ar e queima." },
    turbina_alta: { en: "high-pressure turbine", syn: ["turbina de alta", "hpt"], fn: "Extrai energia dos gases para mover o compressor de alta." },
    turbina_baixa: { en: "low-pressure turbine", syn: ["turbina de baixa", "lpt"], fn: "Extrai energia dos gases para mover o fan e o booster." },
    eixo_baixa: { en: "low-pressure shaft (N1)", syn: ["eixo de baixa", "eixo n1", "n1"], fn: "Liga a turbina de baixa ao fan." },
    eixo_alta: { en: "high-pressure shaft (N2)", syn: ["eixo de alta", "eixo n2", "n2"], fn: "Liga a turbina de alta ao compressor de alta." },
    cone_escape: { en: "exhaust plug and nozzle", syn: ["cone de escape", "bocal", "escape", "exhaust"], fn: "Acelera os gases quentes para fora." },
  },
};

const GEARBOX: LibraryAbout = {
  groups: [
    { id: "g_arvores", name: "Árvores e engrenagens", en: "Shafts and gears", children: ["arvore_entrada", "arvore_intermediaria", "arvore_saida", "engrenagem_1", "engrenagem_2", "engrenagem_3", "quinta", "engrenagem_re"] },
    { id: "g_engate", name: "Engate", en: "Shifting", children: ["sincronizador_12", "sincronizador_34", "garfos"] },
    { id: "g_carcaca", name: "Carcaça e apoios", en: "Case and supports", children: ["carcaca", "tampa_superior", "extensao", "rolamentos"] },
  ],
  parts: {
    arvore_entrada: { en: "input shaft", syn: ["árvore de entrada", "eixo de entrada", "piloto", "input shaft"], fn: "Recebe a rotação do motor pela embreagem." },
    arvore_intermediaria: { en: "countershaft (cluster gear)", syn: ["árvore intermediária", "eixo intermediário", "cluster", "countershaft"], fn: "Leva a rotação da entrada para todas as engrenagens." },
    arvore_saida: { en: "mainshaft (output)", syn: ["árvore de saída", "eixo de saída", "árvore secundária", "output shaft"], fn: "Entrega a rotação final ao cardã." },
    engrenagem_1: { en: "1st gear", syn: ["primeira", "1ª", "engrenagem da primeira"], fn: "Maior redução: mais força, menos velocidade." },
    engrenagem_2: { en: "2nd gear", syn: ["segunda", "2ª"], fn: "Segunda relação." },
    engrenagem_3: { en: "3rd gear", syn: ["terceira", "3ª"], fn: "Terceira relação." },
    quinta: { en: "5th gear and synchronizer", syn: ["quinta", "5ª", "sobremarcha", "overdrive"], fn: "Sobremarcha: a saída gira mais rápido que o motor." },
    engrenagem_re: { en: "reverse gear and idler", syn: ["ré", "marcha à ré", "engrenagem intermediária", "reverse"], fn: "A intermediária inverte o sentido de giro." },
    sincronizador_12: { en: "1-2 synchronizer", syn: ["sincronizador", "luva", "anel sincronizador", "synchro"], fn: "Iguala as rotações e trava a 1ª ou a 2ª na saída." },
    sincronizador_34: { en: "3-4 synchronizer", syn: ["sincronizador", "luva", "synchro"], fn: "Trava a 3ª ou liga a entrada direto à saída (4ª)." },
    garfos: { en: "shift forks and rails", syn: ["garfos", "trilhos", "forks"], fn: "Movem as luvas quando a alavanca é engatada." },
    carcaca: { en: "aluminum case", syn: ["carcaça", "caixa", "case"], fn: "Segura as árvores e o óleo." },
    tampa_superior: { en: "top cover and shifter", syn: ["tampa", "alavanca", "shifter"], fn: "Fecha a caixa e leva a alavanca de câmbio." },
    extensao: { en: "tail housing", syn: ["extensão", "tail housing"], fn: "Apoia a árvore de saída até o cardã." },
    rolamentos: { en: "tapered roller bearings", syn: ["rolamentos", "bearings"], fn: "Apoiam as árvores na carcaça." },
  },
};

const WATCH: LibraryAbout = {
  groups: [
    { id: "g_exterior", name: "Caixa e mostrador", en: "Case and dial", children: ["cristal", "luneta", "ponteiros", "mostrador", "caixa", "fundo", "corda"] },
    { id: "g_energia", name: "Energia e rodagem", en: "Power and gear train", children: ["tambor", "rodagem", "platina", "ponte_tambor", "ponte_rodagem"] },
    { id: "g_regulagem", name: "Escapamento e regulagem", en: "Escapement and regulation", children: ["roda_escape", "ancora", "balanco", "ponte_balanco"] },
  ],
  parts: {
    cristal: { en: "sapphire crystal", syn: ["cristal", "vidro", "safira", "crystal"], fn: "Protege o mostrador." },
    luneta: { en: "bezel", syn: ["luneta", "aro", "bezel"], fn: "Prende o cristal à caixa." },
    ponteiros: { en: "hands", syn: ["ponteiros", "hands", "ponteiro"], fn: "Mostram horas, minutos e segundos." },
    mostrador: { en: "dial", syn: ["mostrador", "dial", "fundo do relógio"], fn: "Onde se lê a hora." },
    caixa: { en: "case and crown", syn: ["caixa", "coroa", "case"], fn: "Guarda e protege o movimento." },
    fundo: { en: "sapphire caseback", syn: ["fundo", "tampa traseira", "caseback"], fn: "Fecha a caixa e deixa ver o movimento." },
    corda: { en: "winding stem", syn: ["haste", "corda", "stem"], fn: "Liga a coroa ao mecanismo de corda." },
    tambor: { en: "barrel and mainspring", syn: ["tambor", "mola real", "mainspring", "barrel"], fn: "Guarda a energia da corda." },
    rodagem: { en: "gear train", syn: ["rodagem", "rodas", "engrenagens", "gear train"], fn: "Leva a energia do tambor ao escapamento e move os ponteiros." },
    platina: { en: "main plate", syn: ["platina", "base", "main plate"], fn: "Base onde todas as peças se apoiam." },
    ponte_tambor: { en: "barrel bridge", syn: ["ponte do tambor", "catraca", "roda de coroa"], fn: "Segura o tambor e o mecanismo de corda." },
    ponte_rodagem: { en: "train bridge", syn: ["ponte da rodagem", "pontes"], fn: "Segura os eixos das rodas." },
    roda_escape: { en: "escape wheel", syn: ["roda de escape", "escape wheel"], fn: "Libera a energia em pequenos passos." },
    ancora: { en: "pallet fork", syn: ["âncora", "pallet fork", "alavanca"], fn: "Trava e solta a roda de escape e dá impulso ao balanço." },
    balanco: { en: "balance wheel and hairspring", syn: ["balanço", "espiral", "volante", "balance wheel", "hairspring"], fn: "Oscila em ritmo constante e marca o tempo." },
    ponte_balanco: { en: "balance cock", syn: ["ponte do balanço", "balance cock", "regulador"], fn: "Segura o balanço e o regulador." },
  },
};

export const LIBRARY_ABOUT: Record<string, LibraryAbout> = { v8: V8, turbo: TURBO, turbofan: TURBOFAN, gearbox: GEARBOX, watch: WATCH };

export const MATERIAL_LABEL: Record<string, string> = {
  aluminum_cast: "alumínio fundido", aluminum_machined: "alumínio usinado", aluminum_dark: "alumínio", iron_cast: "ferro fundido", iron_ni_resist: "ferro Ni-Resist",
  steel_forged: "aço forjado", steel_machined: "aço usinado", steel_polished: "aço polido", steel_dark: "aço oxidado", chrome: "aço cromado", zinc_plated: "aço zincado",
  titanium: "titânio", inconel: "Inconel (liga de níquel)", inconel_hot: "Inconel", copper: "cobre", brass: "latão", gold: "latão dourado", rhodium: "latão ródio",
  blued_steel: "aço azulado", ruby: "rubi sintético", sapphire: "safira sintética", composite_black: "composto plástico", plastic_black: "plástico", plastic_gray: "plástico",
  rubber: "borracha", ceramic: "cerâmica", moly_coating: "revestimento de molibdênio", paint_black: "pintura preta", paint_white: "pintura branca", enamel_white: "esmalte",
  dial_black: "mostrador laqueado", lume: "material luminescente", heat_blue: "aço", carbon: "fibra de carbono", copper_winding: "cobre esmaltado", lamination: "aço elétrico", magnet: "ímã", fr4_green: "placa FR-4",
};
