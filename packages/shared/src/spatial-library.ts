import type { SceneStep } from "./spatial-scene";
import { LIBRARY_PARTS, type LibraryModelId } from "./spatial-library-parts";
import { LIBRARY_ABOUT, MATERIAL_LABEL } from "./spatial-library-about";
import type { ComponentNode } from "./spatial-view";

/**
 * NOMAD's permanent 3D library: realistic, multi-part models built in CAD (CadQuery / OpenCascade) from documented
 * dimensions, with every internal part as its own named geometry. They are engineering reconstructions, never the
 * manufacturer's CAD: the documented numbers are listed with their sources, and what was reconstructed is said too.
 *
 * Files: /models/library/<id>.glb.gz (desktop) and <id>.lite.glb.gz (phones), meshopt-compressed, gzip on top.
 * Build: bash tools/cad/build.sh <id> (the parts list in spatial-library-parts.ts is generated from the build).
 */
export type LibrarySource = { title: string; url: string };
export type LibraryMechanism = {
  id: string; label: string;
  /** driver → rpm on screen (slow motion: an illustration, not the real speed) */
  speeds: Record<string, number>;
  gear?: string;
  /** parts the camera frames when this mechanism is shown */
  focus?: string[];
  note: string;
};
export type LibraryEntry = {
  id: LibraryModelId;
  title: string;
  object: { name: string; manufacturer?: string; model?: string };
  category: "mecânico" | "eletrônico";
  aliases: string[];
  summary: string;
  documented: string[];
  reconstructed: string[];
  sources: LibrarySource[];
  /** sourced facts by part id (shown on the technical card next to the part) */
  facts: Record<string, { facts: string[]; sources: number[] }>;
  mechanisms: LibraryMechanism[];
  /** the presentation the brain gets when it asks for this model without writing its own script */
  script: SceneStep[];
};

export const RECONSTRUCTION_NOTE = "Reconstrução de engenharia: medidas principais documentadas (fontes no cartão); formas e detalhes reconstruídos em CAD, não é o arquivo do fabricante.";
export const SIMULATION_NOTE = "Simulação cinemática ilustrativa, em câmera lenta: posições geométricas do modelo, sem forças, fluxo ou cálculo de engenharia.";

const V8: LibraryEntry = {
  id: "v8",
  title: "Motor V8 GM Vortec 5300 (LM7)",
  object: { name: "Motor V8 small-block 5,3 L", manufacturer: "General Motors", model: "Vortec 5300 LM7" },
  category: "mecânico",
  aliases: ["v8", "motor v8", "motor", "engine", "v8 engine", "small block", "small-block", "ls", "ls1", "5.3", "5,3", "vortec", "lm7", "chevrolet", "gm", "motor de carro", "motor a combustão", "pistões", "virabrequim"],
  summary: "V8 a 90° de 5,3 L, comando no bloco e duas válvulas por cilindro, com 43 peças independentes: bloco, virabrequim, 8 pistões, 8 bielas, comando, tuchos, varetas, balancins, válvulas e molas, cabeçotes, coletores e acessórios.",
  documented: [
    "V8 a 90°, 5.327 cm³", "diâmetro 96 mm × curso 92 mm", "biela 154,89 mm entre centros", "distância entre cilindros 4,400 pol (111,76 mm)",
    "altura do bloco 9,23 pol (234,4 mm)", "munhão do mancal 65 mm, moente 53,3 mm", "ordem de ignição 1-8-7-2-6-5-4-3",
    "comando no bloco, 2 válvulas por cilindro, balancins 1,7:1", "roda de relutância de 24 dentes no virabrequim", "bloco de ferro fundido (LM7)",
  ],
  reconstructed: ["formas das fundições (bloco, cabeçotes, coletores, cárter)", "posição do comando e perfil dos ressaltos", "geometria dos balancins e dutos", "dimensões das peças externas"],
  sources: [
    { title: "MotorReviewer — GM 5.3L Vortec LM7/L59/L33: especificações", url: "https://www.motorreviewer.com/engine.php?engine_id=222" },
    { title: "CarTipsDaily — LM7 Engine Specs (biela, bloco, mancais, relutor)", url: "https://cartipsdaily.com/lm7-engine-specs" },
    { title: "Wikipedia — General Motors LS-based small-block engine", url: "https://en.wikipedia.org/wiki/General_Motors_LS-based_small-block_engine" },
    { title: "Chevrolet Performance — balancins LS (relação 1,7:1)", url: "https://chevrolet.com/performance-parts/components/engine/ls-lt-lsx-series-blocks/rocker-arms" },
    { title: "EngineLabs — balancins LS de fábrica (aço fundido)", url: "https://www.enginelabs.com/?p=5933" },
    { title: "ChevyTrucks — guia do 5.3 Vortec (injeção e ordem de ignição)", url: "https://chevytrucks.org/ultimate-5-3-vortec-engine-guide/" },
  ],
  facts: {
    bloco: { facts: ["Bloco de ferro fundido no LM7 (cerca de 235 kg o motor completo).", "Cilindros de 96 mm a cada 111,76 mm; altura de 234,4 mm do eixo ao topo."], sources: [0, 1] },
    virabrequim: { facts: ["Munhões de 65 mm e moentes de 53,3 mm.", "Roda de relutância de 24 dentes para o sensor de posição."], sources: [1] },
    pistao_1: { facts: ["Curso de 92 mm em um cilindro de 96 mm: 5.327 cm³ nos oito cilindros.", "Taxa de compressão de 9,5:1 no LM7."], sources: [0] },
    biela_1: { facts: ["154,89 mm entre centros; duas bielas dividem cada moente."], sources: [1] },
    comando: { facts: ["Um único comando no bloco aciona as 16 válvulas por tuchos e varetas (OHV).", "Gira na metade da rotação do virabrequim."], sources: [2] },
    balancins_e: { facts: ["Relação 1,7:1: cada milímetro no tucho abre 1,7 mm na válvula.", "Balancins de fábrica em aço fundido."], sources: [3, 4] },
    balancins_d: { facts: ["Relação 1,7:1: cada milímetro no tucho abre 1,7 mm na válvula."], sources: [3] },
    valvulas_e: { facts: ["Duas válvulas por cilindro, acionadas pelo comando no bloco."], sources: [2] },
    capas_mancal: { facts: ["Cinco mancais principais."], sources: [2] },
  },
  mechanisms: [
    { id: "motor", label: "Ciclo do motor: virabrequim, pistões, bielas, comando, tuchos, varetas, balancins e válvulas", speeds: { crank: 36 }, focus: ["virabrequim", "pistao_1"], note: "Ordem de ignição 1-8-7-2-6-5-4-3 respeitada pela geometria do virabrequim." },
  ],
  script: [
    { title: "O motor", say: "Este é o V8 Vortec 5300 da GM: cinco vírgula três litros, oito cilindros em V a noventa graus, com cada peça separada.", cues: [{ action: "intro" }] },
    { title: "Bloco", say: "O bloco é de ferro fundido. Cada cilindro tem noventa e seis milímetros de diâmetro.", cues: [{ action: "present", part: "bloco", at_text: "bloco" }] },
    { title: "Pistões e bielas", say: "Dentro dele, oito pistões percorrem noventa e dois milímetros, presos às bielas.", cues: [{ action: "present", part: "pistao_1", at_text: "pistões" }] },
    { title: "Virabrequim", say: "As bielas giram o virabrequim, que transforma o sobe e desce em rotação.", cues: [{ action: "present", part: "virabrequim", at_text: "virabrequim" }, { action: "mechanism", run: true, seconds: 6, at_text: "transforma" }] },
    { title: "Comando", say: "No meio do V, o comando de válvulas gira na metade da rotação e empurra os tuchos de rolete.", cues: [{ action: "present", part: "comando", at_text: "comando" }] },
    { title: "Válvulas", say: "As varetas sobem até os balancins, que multiplicam o curso por um vírgula sete e abrem as válvulas.", cues: [{ action: "present", part: "balancins_e", at_text: "balancins" }, { action: "mechanism", run: true, seconds: 6, at_text: "multiplicam" }] },
    { title: "Funcionando", say: "Com a carcaça transparente dá para ver o ciclo inteiro, na ordem de ignição um, oito, sete, dois, seis, cinco, quatro, três.", cues: [{ action: "assemble" }, { action: "transparent", part: "carcaça", opacity: 0.12, at_text: "transparente" }, { action: "mechanism", run: true, seconds: 9, at_text: "ciclo" }] },
    { title: "Remontagem", say: "Pronto, o motor está remontado.", cues: [{ action: "restore" }, { action: "assemble" }] },
  ],
};

const TURBO: LibraryEntry = {
  id: "turbo" as LibraryModelId,
  title: "Turbocompressor Garrett GT2860R",
  object: { name: "Turbocompressor", manufacturer: "Garrett Motion", model: "GT2860R (836026-5005S)" },
  category: "mecânico",
  aliases: ["turbo", "turbina de carro", "turbocompressor", "turbocharger", "garrett", "gt28", "gt2860", "gt2860r", "rotor", "wastegate", "compressor"],
  summary: "Turbo de rolamento de esferas com 12 peças: carcaças do compressor e da turbina, rotores, eixo, cartucho de rolamentos, carcaça central com óleo e água, wastegate e atuador.",
  documented: ["rotor do compressor 47 mm (entrada) × 60 mm (saída)", "rotor da turbina 54 mm × 47 mm, trim 76", "carcaça do compressor A/R 0,60", "cartucho com rolamentos de esferas de contato angular nas duas pontas, sem mancal de encosto", "carcaça central refrigerada a óleo e água", "wastegate interna com atuador", "rotor da turbina em Inconel fundido, carcaça em Ni-Resist"],
  reconstructed: ["número e forma das pás", "formas das volutas e das carcaças", "detalhes do cartucho de rolamentos"],
  sources: [
    { title: "Garrett Motion — GT2860R (836026-5005S)", url: "https://www.garrettmotion.com/racing-and-performance/performance-catalog/turbo/gt2860r/" },
    { title: "Garrett — catálogo de performance: rolamento de esferas e trim", url: "https://www.garrettmotion.com/wp-content/uploads/2018/05/Garrett-Performance-Products-Catalog.pdf" },
    { title: "Garrett GT2860R — ficha (Ni-Resist, Inconel)", url: "https://www.turbozentrum.de/mediafiles/pdf/Anleitungen/Garrett_GT2860R_707160_5.pdf" },
    { title: "Full-Race — GT2860R (62 trim, rolamento de esferas)", url: "https://www.full-race.com/garrett-gt2860r-turbo" },
  ],
  facts: {
    rotor_compressor: { facts: ["Entrada de 47 mm e saída de 60 mm: trim 62.", "Aspira o ar pelo centro e o joga para fora, comprimido, na voluta."], sources: [0, 3] },
    rotor_turbina: { facts: ["54 mm na entrada e 47 mm na saída, trim 76.", "Fundido em Inconel, liga de níquel para o calor do escapamento."], sources: [0, 2] },
    rolamentos: { facts: ["Rolamentos de esferas de contato angular nas duas pontas do cartucho.", "Dispensa o mancal de encosto e enche cerca de 15% mais rápido que mancais de bucha."], sources: [1] },
    chra: { facts: ["Carcaça central refrigerada por óleo e por água."], sources: [0] },
    carcaca_compressor: { facts: ["Voluta com A/R de 0,60."], sources: [0] },
    carcaca_turbina: { facts: ["Fundida em Ni-Resist, com a wastegate interna."], sources: [2] },
    wastegate: { facts: ["Desvia parte do escapamento da turbina para limitar a pressão."], sources: [0] },
  },
  mechanisms: [{ id: "rotor", label: "Rotor: compressor, eixo e turbina girando juntos", speeds: { eixo: 40 }, focus: ["rotor_compressor", "rotor_turbina"], note: "Em câmera lenta; o real gira a dezenas de milhares de rpm." }],
  script: [
    { title: "O turbo", say: "Este é o turbocompressor Garrett GT2860R, com rolamentos de esferas e cada peça separada.", cues: [{ action: "intro" }] },
    { title: "Compressor", say: "Na frente, o rotor do compressor: quarenta e sete milímetros na entrada e sessenta na saída.", cues: [{ action: "present", part: "rotor_compressor", at_text: "rotor" }] },
    { title: "Turbina", say: "Atrás, o rotor da turbina, em Inconel, é girado pelos gases do escapamento.", cues: [{ action: "present", part: "rotor_turbina", at_text: "turbina" }] },
    { title: "Rolamentos", say: "Os dois rotores dividem um eixo apoiado em rolamentos de esferas de contato angular.", cues: [{ action: "present", part: "rolamentos", at_text: "rolamentos" }] },
    { title: "Funcionando", say: "Com as carcaças transparentes, dá para ver o conjunto girando: o escapamento move a turbina, e ela move o compressor.", cues: [{ action: "assemble" }, { action: "transparent", part: "carcaça", opacity: 0.12, at_text: "transparentes" }, { action: "mechanism", run: true, seconds: 8, at_text: "girando" }] },
    { title: "Wastegate", say: "A wastegate desvia parte do escapamento quando a pressão chega ao limite.", cues: [{ action: "present", part: "wastegate", at_text: "wastegate" }] },
    { title: "Remontagem", say: "Pronto, o turbo está remontado.", cues: [{ action: "restore" }, { action: "assemble" }] },
  ],
};

const TURBOFAN: LibraryEntry = {
  id: "turbofan" as LibraryModelId,
  title: "Turbofan CFM International CFM56-7B",
  object: { name: "Motor a jato turbofan", manufacturer: "CFM International", model: "CFM56-7B" },
  category: "mecânico",
  aliases: ["turbina", "turbina de avião", "motor a jato", "jato", "jet engine", "turbofan", "cfm56", "cfm", "737", "boeing 737", "motor de avião", "reator"],
  summary: "Turbofan de dois eixos com 14 módulos: nacele, fan de 24 pás, booster de 3 estágios, compressor de alta de 9, câmara anular, turbina de alta de 1 e de baixa de 4, eixos N1 e N2 e cone de escape.",
  documented: ["dois eixos (N1 e N2)", "fan de 61 pol (1.549 mm) com pás largas de titânio maciço", "24 pás de cerca de 0,52 m (manual de treinamento)", "1 fan + 3 estágios de baixa + 9 de alta", "1 estágio de turbina de alta + 4 de baixa", "razão de diluição 5,1 a 5,5", "empuxo de 19.500 a 27.300 lbf", "comprimento 98,7 pol (2.507 mm)"],
  reconstructed: ["número de pás e palhetas dos estágios do núcleo (representativo)", "perfis aerodinâmicos", "raios do canal do núcleo", "linhas da nacele (dependem da instalação no avião)"],
  sources: [
    { title: "Aircraft Commerce — CFM56-7B: especificações", url: "https://aircraft-commerce.com/wp-content/uploads/aircraft-commerce-docs/Aircraft%20guides/CFM56-7B/ISSUE58_CFM56_7B_SPECS.pdf" },
    { title: "Aircraft Commerce — CFM56-7B: guia (estágios)", url: "https://www.aircraft-commerce.com/wp-content/uploads/aircraft-commerce-docs1/Aircraft%20guides/CFM56-7B/ISSUE58_CFM56_7B_GUIDE.pdf" },
    { title: "CFM International — CFM56-7B: características", url: "https://view.ceros.com/ceros-inspire/cfm-mobile" },
    { title: "Purdue — CFM56: dados do motor", url: "https://engineering.purdue.edu/~propulsi/propulsion/jets/tfans/cfm56.html" },
    { title: "GE Aerospace — CFM56-7: an in-depth look (1997)", url: "https://www.geaerospace.com/news/press-releases/joint-ventures/cfm56-7-depth-look-new-industry-leader" },
    { title: "CFM56-7B — manual de treinamento (Scribd)", url: "https://www.scribd.com/document/390966216/CFM-56-7B-pdf" },
  ],
  facts: {
    fan: { facts: ["Fan de 61 polegadas com pás largas de titânio maciço.", "24 pás de cerca de 0,52 m no CFM56-7B."], sources: [4, 5] },
    compressor_baixa: { facts: ["Booster de 3 estágios, no mesmo eixo do fan (N1)."], sources: [1] },
    compressor_alta: { facts: ["9 estágios no eixo de alta (N2); taxa de compressão total de 32,7 na decolagem."], sources: [1, 2] },
    camara_combustao: { facts: ["Câmara de combustão anular entre o compressor e a turbina de alta."], sources: [5] },
    turbina_alta: { facts: ["1 estágio: move o compressor de alta pelo eixo N2."], sources: [1] },
    turbina_baixa: { facts: ["4 estágios: movem o fan e o booster pelo eixo N1."], sources: [1] },
    nacele: { facts: ["A maior parte do ar passa por fora do núcleo: razão de diluição de 5,1 a 5,5."], sources: [0] },
    eixo_baixa: { facts: ["Dois eixos concêntricos: N1 (baixa) por dentro de N2 (alta)."], sources: [0] },
  },
  mechanisms: [{ id: "rotores", label: "Os dois eixos: N1 (fan, booster e turbina de baixa) e N2 (compressor e turbina de alta, mais rápido)", speeds: { n1: 14 }, focus: ["fan", "compressor_alta"], note: "Rotações ilustrativas, em câmera lenta; a relação entre N1 e N2 também é ilustrativa." }],
  script: [
    { title: "O motor", say: "Este é o CFM56-7B, o turbofan do Boeing 737 de nova geração, desmontado em módulos.", cues: [{ action: "intro" }] },
    { title: "Fan", say: "Na frente, o fan de sessenta e uma polegadas, com pás largas de titânio maciço.", cues: [{ action: "present", part: "fan", at_text: "fan" }] },
    { title: "Diluição", say: "A maior parte do ar passa por fora do núcleo: cinco vezes mais do que o ar que queima.", cues: [{ action: "present", part: "nacele", at_text: "fora" }] },
    { title: "Compressores", say: "O ar do núcleo passa por três estágios de baixa e nove de alta antes da câmara.", cues: [{ action: "present", part: "compressor_alta", at_text: "nove" }] },
    { title: "Combustão", say: "Na câmara anular, o combustível queima e os gases seguem para as turbinas.", cues: [{ action: "present", part: "camara_combustao", at_text: "câmara" }] },
    { title: "Turbinas", say: "Um estágio de alta move o compressor; quatro de baixa movem o fan.", cues: [{ action: "present", part: "turbina_baixa", at_text: "quatro" }] },
    { title: "Dois eixos", say: "São dois eixos, um dentro do outro, girando em velocidades diferentes.", cues: [{ action: "assemble" }, { action: "transparent", part: "carcaça", opacity: 0.1, at_text: "eixos" }, { action: "mechanism", run: true, seconds: 8, at_text: "girando" }] },
    { title: "Remontagem", say: "Pronto, o motor está remontado.", cues: [{ action: "restore" }, { action: "assemble" }] },
  ],
};

const GEARBOX: LibraryEntry = {
  id: "gearbox" as LibraryModelId,
  title: "Câmbio manual TREMEC T-5 (5 marchas)",
  object: { name: "Câmbio manual de 5 marchas", manufacturer: "TREMEC (BorgWarner)", model: "T-5 World Class" },
  category: "mecânico",
  aliases: ["cambio", "câmbio", "caixa de cambio", "caixa de câmbio", "caixa de marchas", "gearbox", "transmission", "transmissão", "t5", "t-5", "tremec", "engrenagens", "marchas", "sincronizador"],
  summary: "Câmbio de 5 marchas com 15 peças: carcaça, árvores de entrada, intermediária e de saída, engrenagens helicoidais, sincronizadores com anéis de latão, garfos e ré com engrenagem intermediária.",
  documented: ["5 marchas à frente com sobremarcha e ré", "relações 3,35 / 1,99 / 1,33 / 1,00 / 0,68 e ré 3,15 (TREMEC 1352-000-208)", "cerca de 75 lb (34 kg)", "World Class: rolamentos de rolos cônicos nas árvores", "anéis sincronizadores de bronze"],
  reconstructed: ["número de dentes, módulos e ângulos de hélice: CALCULADOS para dar as relações documentadas numa mesma distância entre eixos", "forma da carcaça, dos garfos e da tampa", "posição axial das engrenagens"],
  sources: [
    { title: "Modern Driveline — TREMEC T-5: relações por número de peça", url: "https://www.moderndriveline.com/?p=36914" },
    { title: "Wikipedia — T-5 transmission", url: "https://en.wikipedia.com/wiki/Tremec_T-5_transmission" },
    { title: "Modern Driveline — T5 explicado (World Class, sincronizadores)", url: "https://www.moderndriveline.com/?p=41751" },
    { title: "CJ Pony Parts — T5 do Mustang: especificações", url: "https://www.cjponyparts.com/resources/ford-mustang-t5-transmission" },
  ],
  facts: {
    engrenagem_1: { facts: ["1ª marcha: 3,35:1 nesta versão.", "Dentes calculados (34/15 com 21/31 de entrada) para dar 3,35."], sources: [0] },
    engrenagem_2: { facts: ["2ª marcha: 1,99:1."], sources: [0] },
    engrenagem_3: { facts: ["3ª marcha: 1,33:1."], sources: [0] },
    arvore_entrada: { facts: ["Na 4ª marcha a árvore de entrada se liga direto à de saída: 1,00:1."], sources: [0] },
    quinta: { facts: ["5ª é sobremarcha: 0,68:1, a saída gira mais rápido que o motor."], sources: [0] },
    engrenagem_re: { facts: ["Ré: 3,15:1, com uma engrenagem intermediária que inverte o giro."], sources: [0] },
    sincronizador_12: { facts: ["Anéis sincronizadores de bronze igualam a rotação antes de engatar."], sources: [2] },
    rolamentos: { facts: ["Na versão World Class, rolamentos de rolos cônicos nas árvores."], sources: [2] },
    carcaca: { facts: ["Carcaça de alumínio; o câmbio pesa cerca de 75 lb."], sources: [0] },
  },
  mechanisms: [
    { id: "marcha_1", label: "1ª marcha (3,35:1)", gear: "1", speeds: { entrada: 30 }, focus: ["engrenagem_1"], note: "A luva desliza e trava a engrenagem na árvore de saída." },
    { id: "marcha_2", label: "2ª marcha (1,99:1)", gear: "2", speeds: { entrada: 30 }, focus: ["engrenagem_2"], note: "" },
    { id: "marcha_3", label: "3ª marcha (1,33:1)", gear: "3", speeds: { entrada: 30 }, focus: ["engrenagem_3"], note: "" },
    { id: "marcha_4", label: "4ª marcha (direta, 1,00:1)", gear: "4", speeds: { entrada: 30 }, focus: ["arvore_entrada"], note: "" },
    { id: "marcha_5", label: "5ª marcha (sobremarcha, 0,68:1)", gear: "5", speeds: { entrada: 30 }, focus: ["quinta"], note: "" },
    { id: "re", label: "Ré (3,15:1)", gear: "R", speeds: { entrada: 30 }, focus: ["engrenagem_re"], note: "" },
    { id: "neutro", label: "Neutro: a intermediária gira, a saída fica parada", gear: "N", speeds: { entrada: 30 }, note: "" },
  ],
  script: [
    { title: "O câmbio", say: "Este é o câmbio manual TREMEC T-5, de cinco marchas, com cada engrenagem separada.", cues: [{ action: "intro" }] },
    { title: "Árvores", say: "São três árvores: a de entrada, a intermediária embaixo e a de saída.", cues: [{ action: "present", part: "arvore_intermediaria", at_text: "intermediária" }] },
    { title: "Neutro", say: "Em neutro, a intermediária gira as engrenagens, mas elas giram soltas e a saída fica parada.", cues: [{ action: "assemble" }, { action: "transparent", part: "carcaça", opacity: 0.1, at_text: "neutro" }, { action: "mechanism", run: true, mechanism: "neutro", seconds: 6, at_text: "giram" }] },
    { title: "Primeira", say: "Na primeira, a luva do sincronizador trava a engrenagem: três vírgula três cinco para um.", cues: [{ action: "present", part: "sincronizador_12", at_text: "luva" }, { action: "mechanism", run: true, mechanism: "marcha_1", seconds: 6, at_text: "trava" }] },
    { title: "Quarta", say: "Na quarta, a entrada se liga direto à saída: um para um.", cues: [{ action: "mechanism", run: true, mechanism: "marcha_4", seconds: 6, at_text: "direto" }] },
    { title: "Quinta", say: "A quinta é sobremarcha: a saída gira mais rápido que o motor.", cues: [{ action: "present", part: "quinta", at_text: "quinta" }, { action: "mechanism", run: true, mechanism: "marcha_5", seconds: 6, at_text: "sobremarcha" }] },
    { title: "Ré", say: "Na ré, uma engrenagem intermediária desliza para dentro e inverte o giro.", cues: [{ action: "present", part: "engrenagem_re", at_text: "engrenagem" }, { action: "mechanism", run: true, mechanism: "re", seconds: 6, at_text: "inverte" }] },
    { title: "Remontagem", say: "Pronto, o câmbio está remontado.", cues: [{ action: "restore" }, { action: "assemble" }] },
  ],
};

const WATCH: LibraryEntry = {
  id: "watch" as LibraryModelId,
  title: "Relógio mecânico com movimento ETA 6497-1",
  object: { name: "Relógio mecânico de corda manual", manufacturer: "ETA (Swatch Group)", model: "Calibre 6497-1 (Unitas)" },
  category: "mecânico",
  aliases: ["relogio", "relógio", "relogio mecanico", "relógio mecânico", "watch", "mechanical watch", "movimento", "eta", "unitas", "6497", "6498", "escapamento", "balanço", "corda"],
  summary: "Relógio de 44 mm com movimento de corda manual em 16 peças: cristal, luneta, ponteiros, mostrador, caixa, fundo de safira, pontes, platina, tambor, rodagem, roda de escape, âncora e balanço com espiral.",
  documented: ["16½ linhas = Ø 36,60 mm", "altura do movimento 4,50 mm", "17 rubis", "18.000 alternâncias por hora (2,5 Hz)", "46 h de reserva de marcha (6497-1)", "ângulo de levantamento 44°", "corda manual, segundos pequenos às 9 h (Lépine)", "regulador Etachron"],
  reconstructed: ["disposição das rodas e das pontes", "número de dentes: CALCULADO para 18.000 A/h (escape 15 dentes, quarta 70, terceira 75, centro 80)", "caixa, mostrador e ponteiros (desenho próprio)"],
  sources: [
    { title: "ETA — comunicação técnica 6497-1", url: "https://shopb2b.eta.ch/technicaldocuments/index/pdf/id/1631" },
    { title: "ETA — comunicação técnica 6498-1 (frequência)", url: "https://patrimoine.bourgognefranchecomte.fr/documents/ETA_6498-1.pdf" },
    { title: "WatchBase — ETA 6497-1", url: "https://watchbase.com/eta/caliber/6497-1" },
    { title: "Worn & Wound — Caliber Spec: Unitas 6497/6498", url: "https://wornandwound.com/caliber-spec-unitas-64976498/" },
    { title: "Watch-Wiki — Unitas/ETA 6497", url: "https://www.watch-wiki.net/doku.php?id=al-650" },
    { title: "EmmyWatch — peças do ETA 6497-1", url: "https://www.emmywatch.com/wp-content/plugins/watchsearch/inc/documents/eta--6497-1-6498-1--movement_parts.pdf" },
  ],
  facts: {
    platina: { facts: ["16½ linhas: 36,60 mm de diâmetro e 4,50 mm de altura.", "17 rubis."], sources: [0] },
    balanco: { facts: ["Oscila a 18.000 alternâncias por hora: 2,5 vezes por segundo.", "Ângulo de levantamento de 44°."], sources: [1, 0] },
    roda_escape: { facts: ["Cada alternância do balanço libera meio dente da roda de escape (15 dentes, contagem calculada)."], sources: [1] },
    ancora: { facts: ["A âncora trava e solta a roda de escape e dá o impulso ao balanço."], sources: [5] },
    tambor: { facts: ["A mola real dá 46 horas de reserva no 6497-1."], sources: [0] },
    ponte_balanco: { facts: ["O 6497-1 usa o regulador Etachron e ponte da âncora."], sources: [4] },
    rodagem: { facts: ["A quarta roda gira uma vez por minuto e leva o ponteiro de segundos às 9 horas (Lépine)."], sources: [2] },
    caixa: { facts: ["Calibre de bolso dos anos 1950, hoje muito usado em escolas de relojoaria."], sources: [3, 4] },
  },
  mechanisms: [{ id: "escapamento", label: "Escapamento e rodagem em tempo real: balanço, âncora, roda de escape e ponteiro de segundos", speeds: { tempo: 60 }, focus: ["balanco", "ancora", "roda_escape"], note: "Em tempo real: 2,5 oscilações por segundo." }],
  script: [
    { title: "O relógio", say: "Este é um relógio com o movimento ETA 6497, de corda manual, com cada peça separada.", cues: [{ action: "intro" }] },
    { title: "Movimento", say: "O movimento tem trinta e seis vírgula seis milímetros e dezessete rubis.", cues: [{ action: "present", part: "platina", at_text: "movimento" }] },
    { title: "Energia", say: "A energia vem da mola real, enrolada dentro do tambor.", cues: [{ action: "present", part: "tambor", at_text: "tambor" }] },
    { title: "Rodagem", say: "A rodagem leva essa força até o escapamento, e a quarta roda gira uma vez por minuto.", cues: [{ action: "present", part: "rodagem", at_text: "rodagem" }] },
    { title: "Escapamento", say: "A âncora libera a roda de escape meio dente por vez e empurra o balanço.", cues: [{ action: "present", part: "ancora", at_text: "âncora" }] },
    { title: "Balanço", say: "O balanço oscila dezoito mil vezes por hora: é ele que marca o tempo.", cues: [{ action: "assemble" }, { action: "transparent", part: "carcaça", opacity: 0.12, at_text: "oscila" }, { action: "mechanism", run: true, seconds: 8, at_text: "marca" }] },
    { title: "Remontagem", say: "Pronto, o relógio está remontado.", cues: [{ action: "restore" }, { action: "assemble" }] },
  ],
};

export const LIBRARY: Partial<Record<LibraryModelId, LibraryEntry>> = Object.fromEntries(
  [V8, TURBO, TURBOFAN, GEARBOX, WATCH].filter((e) => e.id in LIBRARY_PARTS).map((e) => [e.id, e]),
);
export const LIBRARY_IDS = Object.keys(LIBRARY_PARTS) as LibraryModelId[];

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
/** Library models matching words (what the camera recognized, what the owner said). Best first. */
export function searchLibrary(q: string) {
  const words = fold(q).split(/[^a-z0-9.,]+/).filter((w) => w.length > 1);
  return Object.values(LIBRARY).map((e) => {
    const hay = [e!.title, e!.object.name, e!.object.model ?? "", ...e!.aliases].map(fold);
    const score = words.reduce((n, w) => n + (hay.some((h) => h === w) ? 3 : hay.some((h) => h.includes(w)) ? 1 : 0), 0);
    return { e: e!, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.e);
}
export function libraryPart(id: LibraryModelId, part: string) { return LIBRARY_PARTS[id]?.parts.find((p) => p.id === part) ?? null; }
/** What the brain reads: the model, its parts and mechanisms, its sources (compact). */
export function libraryCard(e: LibraryEntry) {
  const P = LIBRARY_PARTS[e.id];
  return {
    id: e.id, title: e.title, object: e.object, representation: "engineering_reconstruction", summary: e.summary,
    documented: e.documented, reconstructed: e.reconstructed,
    parts: P.parts.filter((p) => !("minor" in p)).map((p) => `${p.id} (${p.name})`),
    repeated_parts: P.parts.filter((p) => "minor" in p).map((p) => p.id),
    mechanisms: e.mechanisms.map((m) => ({ id: m.id, label: m.label })),
    gears: P.gears, sources: e.sources.map((s) => s.title), size_kb: P.kb,
  };
}

/** The assembly tree of a library model: subassemblies → parts, with names, synonyms, function, material, size. */
export function libraryTree(id: LibraryModelId): ComponentNode[] {
  const P = LIBRARY_PARTS[id], A = LIBRARY_ABOUT[id];
  if (!P) return [];
  const parentOf = new Map<string, string>();
  const nodes: ComponentNode[] = [];
  for (const g of A?.groups ?? []) {
    nodes.push({ id: g.id, name: g.name, en: g.en, parent: null, children: g.children, kind: "assembly" });
    for (const c of g.children) parentOf.set(c, g.id);
  }
  for (const p of P.parts as readonly { id: string; name: string; layer: string; size_mm?: readonly number[]; material?: string }[]) {
    const a = A?.parts[p.id];
    nodes.push({ id: p.id, name: p.name, parent: parentOf.get(p.id) ?? null, children: [], kind: "part", layer: p.layer,
      ...(a ? { en: a.en, synonyms: a.syn ?? [], function: a.fn } : {}),
      ...(p.material ? { material: MATERIAL_LABEL[p.material] ?? p.material } : {}),
      ...(p.size_mm ? { size_mm: [...p.size_mm] as [number, number, number] } : {}) });
  }
  return nodes;
}
