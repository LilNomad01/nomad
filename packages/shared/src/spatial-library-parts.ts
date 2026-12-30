// Gerado por tools/cad/gen-parts.mjs a partir dos modelos construídos. Não editar à mão.
/** As peças que cada modelo da biblioteca realmente tem (ids e nomes dos nós do arquivo). */
export const LIBRARY_PARTS = {
 "gearbox": {
  "title": "Câmbio manual TREMEC T-5 (5 marchas)",
  "parts": [
   { "id": "carcaca", "name": "Carcaça de alumínio", "layer": "exterior", "stage": 0, "size_mm": [ 321, 300, 300 ], "material": "aluminum_cast" },
   { "id": "tampa_superior", "name": "Tampa superior e alavanca", "layer": "exterior", "stage": 0, "size_mm": [ 214, 124, 191 ], "material": "aluminum_cast" },
   { "id": "extensao", "name": "Extensão traseira", "layer": "exterior", "stage": 0, "size_mm": [ 176, 160, 145 ], "material": "aluminum_cast" },
   { "id": "garfos", "name": "Garfos e trilhos de engate", "layer": "internal", "stage": 1, "size_mm": [ 300, 85.9, 97 ], "material": "steel_dark" },
   { "id": "arvore_entrada", "name": "Árvore de entrada (piloto)", "layer": "internal", "stage": 2, "size_mm": [ 148, 63, 63 ], "material": "steel_machined" },
   { "id": "sincronizador_34", "name": "Sincronizador 3ª-4ª", "layer": "internal", "stage": 2, "size_mm": [ 32, 82, 81.9 ], "material": "steel_machined" },
   { "id": "engrenagem_3", "name": "Engrenagem da 3ª", "layer": "internal", "stage": 3, "size_mm": [ 26, 69.2, 69.2 ], "material": "steel_machined" },
   { "id": "engrenagem_2", "name": "Engrenagem da 2ª", "layer": "internal", "stage": 3, "size_mm": [ 28, 83.1, 83.1 ], "material": "steel_machined" },
   { "id": "sincronizador_12", "name": "Sincronizador 1ª-2ª", "layer": "internal", "stage": 3, "size_mm": [ 32, 82, 81.9 ], "material": "steel_machined" },
   { "id": "engrenagem_1", "name": "Engrenagem da 1ª", "layer": "internal", "stage": 3, "size_mm": [ 28, 99.8, 99.9 ], "material": "steel_machined" },
   { "id": "engrenagem_re", "name": "Engrenagem e polia de ré", "layer": "internal", "stage": 3, "size_mm": [ 90, 122.6, 131 ], "material": "steel_machined" },
   { "id": "quinta", "name": "5ª marcha e sincronizador", "layer": "internal", "stage": 2, "size_mm": [ 50, 82, 81.9 ], "material": "steel_machined" },
   { "id": "arvore_saida", "name": "Árvore secundária (saída)", "layer": "internal", "stage": 4, "size_mm": [ 370, 29.2, 29.2 ], "material": "steel_machined" },
   { "id": "arvore_intermediaria", "name": "Árvore intermediária (cluster)", "layer": "internal", "stage": 4, "size_mm": [ 280, 103.2, 103.2 ], "material": "steel_machined" },
   { "id": "rolamentos", "name": "Rolamentos de rolos cônicos", "layer": "internal", "stage": 4, "minor": true, "size_mm": [ 288, 68, 136 ], "material": "steel_polished" }
  ],
  "drivers": [
   "entrada"
  ],
  "gears": [
   "1",
   "2",
   "3",
   "4",
   "5",
   "R"
  ],
  "kb": {
   "full": 514,
   "lite": 364
  }
 },
 "turbo": {
  "title": "Turbocompressor Garrett GT2860R",
  "parts": [
   { "id": "atuador", "name": "Atuador da wastegate", "layer": "exterior", "stage": 0, "size_mm": [ 136, 63, 73.5 ], "material": "paint_black" },
   { "id": "carcaca_compressor", "name": "Carcaça do compressor", "layer": "exterior", "stage": 0, "size_mm": [ 61.5, 139.2, 114.3 ], "material": "aluminum_cast" },
   { "id": "carcaca_turbina", "name": "Carcaça da turbina", "layer": "exterior", "stage": 0, "size_mm": [ 84, 156.1, 123.6 ], "material": "iron_ni_resist" },
   { "id": "abracadeira", "name": "Abraçadeira V-band", "layer": "exterior", "stage": 0, "size_mm": [ 9, 88, 97 ], "material": "steel_machined" },
   { "id": "wastegate", "name": "Válvula wastegate", "layer": "internal", "stage": 1, "size_mm": [ 26, 46, 15 ], "material": "inconel" },
   { "id": "conexoes", "name": "Conexões de óleo e água", "layer": "exterior", "stage": 1, "size_mm": [ 41, 106, 61 ], "material": "zinc_plated" },
   { "id": "rotor_compressor", "name": "Rotor do compressor", "layer": "internal", "stage": 1, "size_mm": [ 28, 60, 60 ], "material": "aluminum_machined" },
   { "id": "placa_traseira", "name": "Placa traseira do compressor", "layer": "internal", "stage": 2, "size_mm": [ 9, 91.9, 92 ], "material": "aluminum_machined" },
   { "id": "rotor_turbina", "name": "Rotor da turbina e eixo", "layer": "internal", "stage": 2, "size_mm": [ 125, 54, 54 ], "material": "inconel_hot" },
   { "id": "protetor_calor", "name": "Protetor de calor", "layer": "internal", "stage": 2, "size_mm": [ 3, 80, 80 ], "material": "steel_machined" },
   { "id": "rolamentos", "name": "Cartucho de rolamentos de esferas", "layer": "internal", "stage": 3, "size_mm": [ 40, 20.8, 20.8 ], "material": "steel_machined" },
   { "id": "chra", "name": "Carcaça central (CHRA)", "layer": "exterior", "stage": 4, "size_mm": [ 59, 72, 88 ], "material": "iron_cast" }
  ],
  "drivers": [
   "eixo"
  ],
  "gears": [],
  "kb": {
   "full": 304,
   "lite": 120
  }
 },
 "turbofan": {
  "title": "Turbofan CFM International CFM56-7B",
  "parts": [
   { "id": "nacele", "name": "Nacele e carcaça do fan", "layer": "exterior", "stage": 0, "size_mm": [ 1880, 1928.8, 1929.4 ], "material": "paint_white" },
   { "id": "carenagem_nucleo", "name": "Carenagem do núcleo", "layer": "exterior", "stage": 1, "size_mm": [ 1290, 1203.3, 1203.6 ], "material": "paint_white" },
   { "id": "caixa_acessorios", "name": "Caixa de acessórios", "layer": "exterior", "stage": 1, "size_mm": [ 460, 210, 110 ], "material": "aluminum_dark" },
   { "id": "spinner", "name": "Spinner (cone de entrada)", "layer": "internal", "stage": 2, "size_mm": [ 330, 489.7, 489.8 ], "material": "paint_white" },
   { "id": "fan", "name": "Fan: disco e 24 pás", "layer": "internal", "stage": 2, "size_mm": [ 340, 1557.1, 1557.1 ], "material": "titanium" },
   { "id": "cone_escape", "name": "Cone e bocal de escape", "layer": "internal", "stage": 2, "size_mm": [ 640, 1147.3, 1147.6 ], "material": "inconel" },
   { "id": "ogv", "name": "Palhetas-guia de saída (OGV)", "layer": "internal", "stage": 3, "size_mm": [ 260, 1565, 1565 ], "material": "aluminum_cast" },
   { "id": "compressor_baixa", "name": "Compressor de baixa (booster, 3 estágios)", "layer": "internal", "stage": 3, "size_mm": [ 210, 865.5, 865.7 ], "material": "titanium" },
   { "id": "turbina_baixa", "name": "Turbina de baixa (4 estágios)", "layer": "internal", "stage": 3, "size_mm": [ 405, 1087.3, 1087.7 ], "material": "inconel" },
   { "id": "turbina_alta", "name": "Turbina de alta (1 estágio)", "layer": "internal", "stage": 4, "size_mm": [ 77.9, 744, 744.6 ], "material": "inconel" },
   { "id": "eixo_baixa", "name": "Eixo de baixa (N1)", "layer": "internal", "stage": 4, "size_mm": [ 1970, 409.7, 409.9 ], "material": "steel_machined" },
   { "id": "eixo_alta", "name": "Eixo de alta (N2)", "layer": "internal", "stage": 4, "size_mm": [ 820, 219.9, 219.9 ], "material": "steel_machined" },
   { "id": "camara_combustao", "name": "Câmara de combustão anular", "layer": "internal", "stage": 5, "size_mm": [ 270, 835.5, 835.7 ], "material": "inconel" },
   { "id": "compressor_alta", "name": "Compressor de alta (9 estágios)", "layer": "internal", "stage": 6, "size_mm": [ 480, 671.6, 671.8 ], "material": "titanium" }
  ],
  "drivers": [
   "n1"
  ],
  "gears": [],
  "kb": {
   "full": 498,
   "lite": 370
  }
 },
 "v8": {
  "title": "Motor V8 GM Vortec 5300 (LM7)",
  "parts": [
   { "id": "coletor_admissao", "name": "Coletor de admissão", "layer": "exterior", "stage": 0, "size_mm": [ 472, 317.3, 248 ], "material": "composite_black" },
   { "id": "corpo_borboleta", "name": "Corpo de borboleta", "layer": "exterior", "stage": 0, "size_mm": [ 58, 192, 124 ], "material": "aluminum_machined" },
   { "id": "bobinas", "name": "Bobinas de ignição e cabos", "layer": "exterior", "stage": 0, "size_mm": [ 403.8, 768.5, 228.9 ], "material": "plastic_black" },
   { "id": "tampa_valvulas_e", "name": "Tampa de válvulas esquerda", "layer": "exterior", "stage": 1, "size_mm": [ 482, 163.4, 166.3 ], "material": "paint_black" },
   { "id": "tampa_valvulas_d", "name": "Tampa de válvulas direita", "layer": "exterior", "stage": 1, "minor": true, "size_mm": [ 482, 163.4, 163.4 ], "material": "paint_black" },
   { "id": "escape_e", "name": "Coletor de escape esquerdo", "layer": "exterior", "stage": 1, "size_mm": [ 513.2, 88, 163.2 ], "material": "iron_cast" },
   { "id": "escape_d", "name": "Coletor de escape direito", "layer": "exterior", "stage": 1, "minor": true, "size_mm": [ 513.2, 88, 163.2 ], "material": "iron_cast" },
   { "id": "tampa_distribuicao", "name": "Tampa da distribuição", "layer": "exterior", "stage": 2, "size_mm": [ 42, 220, 260 ], "material": "aluminum_cast" },
   { "id": "bomba_agua", "name": "Bomba d'água", "layer": "exterior", "stage": 1, "size_mm": [ 100, 222, 148 ], "material": "aluminum_cast" },
   { "id": "balanceiro", "name": "Polia e amortecedor de vibração", "layer": "exterior", "stage": 1, "size_mm": [ 46, 183.9, 183.9 ], "material": "steel_dark" },
   { "id": "velas", "name": "Velas de ignição", "layer": "internal", "stage": 2, "size_mm": [ 376.3, 642.5, 29.8 ], "material": "zinc_plated" },
   { "id": "carter", "name": "Cárter", "layer": "exterior", "stage": 2, "size_mm": [ 482, 252.1, 170 ], "material": "aluminum_cast" },
   { "id": "volante", "name": "Placa flexível (volante)", "layer": "exterior", "stage": 2, "size_mm": [ 10, 359.9, 359.9 ], "material": "steel_dark" },
   { "id": "balancins_e", "name": "Balancins esquerdos", "layer": "internal", "stage": 2, "size_mm": [ 401.3, 66.7, 60.6 ], "material": "steel_forged" },
   { "id": "balancins_d", "name": "Balancins direitos", "layer": "internal", "stage": 2, "minor": true, "size_mm": [ 401.3, 66.7, 60.6 ], "material": "steel_forged" },
   { "id": "varetas_e", "name": "Varetas esquerdas", "layer": "internal", "stage": 3, "size_mm": [ 384.3, 190.1, 100.2 ], "material": "steel_machined" },
   { "id": "varetas_d", "name": "Varetas direitas", "layer": "internal", "stage": 3, "minor": true, "size_mm": [ 384.3, 190.1, 100.2 ], "material": "steel_machined" },
   { "id": "cabecote_e", "name": "Cabeçote esquerdo", "layer": "exterior", "stage": 3, "size_mm": [ 469.6, 200.3, 200.3 ], "material": "aluminum_cast" },
   { "id": "cabecote_d", "name": "Cabeçote direito", "layer": "exterior", "stage": 3, "minor": true, "size_mm": [ 469.6, 200.3, 200.3 ], "material": "aluminum_cast" },
   { "id": "valvulas_e", "name": "Válvulas e molas esquerdas", "layer": "internal", "stage": 4, "size_mm": [ 414.7, 111, 111 ], "material": "inconel" },
   { "id": "valvulas_d", "name": "Válvulas e molas direitas", "layer": "internal", "stage": 4, "minor": true, "size_mm": [ 414.7, 111, 111 ], "material": "inconel" },
   { "id": "tuchos", "name": "Tuchos de rolete", "layer": "internal", "stage": 4, "size_mm": [ 419.2, 128.3, 57.1 ], "material": "steel_machined" },
   { "id": "corrente", "name": "Engrenagens e corrente de comando", "layer": "internal", "stage": 4, "size_mm": [ 16, 153.1, 251.8 ], "material": "steel_machined" },
   { "id": "comando", "name": "Comando de válvulas", "layer": "internal", "stage": 5, "size_mm": [ 514, 55, 55 ], "material": "steel_machined" },
   { "id": "capas_mancal", "name": "Capas dos mancais", "layer": "internal", "stage": 5, "size_mm": [ 471, 248, 54 ], "material": "steel_forged" },
   { "id": "pistao_1", "name": "Pistão 1", "layer": "internal", "stage": 5, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_1", "name": "Biela 1", "layer": "internal", "stage": 5, "size_mm": [ 21, 191.2, 191.2 ], "material": "steel_forged" },
   { "id": "pistao_2", "name": "Pistão 2", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_2", "name": "Biela 2", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 214.1, 151 ], "material": "steel_forged" },
   { "id": "pistao_3", "name": "Pistão 3", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_3", "name": "Biela 3", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 151, 214.1 ], "material": "steel_forged" },
   { "id": "pistao_4", "name": "Pistão 4", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_4", "name": "Biela 4", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 191.2, 191.2 ], "material": "steel_forged" },
   { "id": "pistao_5", "name": "Pistão 5", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_5", "name": "Biela 5", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 214.1, 151 ], "material": "steel_forged" },
   { "id": "pistao_6", "name": "Pistão 6", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_6", "name": "Biela 6", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 191.2, 191.2 ], "material": "steel_forged" },
   { "id": "pistao_7", "name": "Pistão 7", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_7", "name": "Biela 7", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 191.2, 191.2 ], "material": "steel_forged" },
   { "id": "pistao_8", "name": "Pistão 8", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 95.9, 122.6, 122.6 ], "material": "aluminum_machined" },
   { "id": "biela_8", "name": "Biela 8", "layer": "internal", "stage": 5, "minor": true, "size_mm": [ 21, 151, 214.1 ], "material": "steel_forged" },
   { "id": "virabrequim", "name": "Virabrequim", "layer": "internal", "stage": 6, "size_mm": [ 586, 175.9, 175.9 ], "material": "iron_cast" },
   { "id": "bloco", "name": "Bloco do motor", "layer": "exterior", "stage": 7, "size_mm": [ 492.5, 429.8, 290.9 ], "material": "iron_cast" }
  ],
  "drivers": [
   "crank"
  ],
  "gears": [],
  "kb": {
   "full": 1016,
   "lite": 555
  }
 },
 "watch": {
  "title": "Relógio mecânico ETA 6497-1",
  "parts": [
   { "id": "cristal", "name": "Cristal de safira", "layer": "exterior", "stage": 0, "size_mm": [ 37.2, 37.2, 1.7 ], "material": "sapphire" },
   { "id": "luneta", "name": "Luneta", "layer": "exterior", "stage": 0, "size_mm": [ 44, 44, 2.4 ], "material": "steel_polished" },
   { "id": "ponteiros", "name": "Ponteiros", "layer": "internal", "stage": 1, "size_mm": [ 24.9, 8.9, 0.8 ], "material": "rhodium" },
   { "id": "mostrador", "name": "Mostrador", "layer": "exterior", "stage": 2, "size_mm": [ 36, 36, 0.7 ], "material": "dial_black" },
   { "id": "caixa", "name": "Caixa de aço e coroa", "layer": "exterior", "stage": 9, "size_mm": [ 47.8, 54, 9 ], "material": "steel_polished" },
   { "id": "fundo", "name": "Fundo de safira", "layer": "exterior", "stage": 0, "size_mm": [ 41, 41, 1.6 ], "material": "steel_polished" },
   { "id": "ponte_balanco", "name": "Ponte do balanço (Etachron)", "layer": "internal", "stage": 2, "size_mm": [ 7, 9, 1.1 ], "material": "rhodium" },
   { "id": "ponte_tambor", "name": "Ponte do tambor, catraca e roda de coroa", "layer": "internal", "stage": 2, "size_mm": [ 19.2, 18.1, 1.5 ], "material": "rhodium" },
   { "id": "ponte_rodagem", "name": "Ponte da rodagem", "layer": "internal", "stage": 2, "size_mm": [ 18.5, 13, 1.2 ], "material": "rhodium" },
   { "id": "balanco", "name": "Balanço e espiral", "layer": "internal", "stage": 3, "size_mm": [ 11, 11, 2.6 ], "material": "gold" },
   { "id": "tambor", "name": "Tambor (mola real)", "layer": "internal", "stage": 4, "size_mm": [ 17.2, 17.2, 5.5 ], "material": "brass" },
   { "id": "ancora", "name": "Âncora", "layer": "internal", "stage": 4, "size_mm": [ 7.7, 8.4, 2 ], "material": "steel_polished" },
   { "id": "roda_escape", "name": "Roda de escape", "layer": "internal", "stage": 5, "size_mm": [ 4.9, 4.9, 2.8 ], "material": "steel_polished" },
   { "id": "rodagem", "name": "Rodas de centro, terceira e quarta", "layer": "internal", "stage": 5, "size_mm": [ 22.4, 14.3, 7.2 ], "material": "gold" },
   { "id": "platina", "name": "Platina", "layer": "internal", "stage": 6, "size_mm": [ 36.6, 36.6, 1.5 ], "material": "rhodium" },
   { "id": "corda", "name": "Haste e pinhão de corda", "layer": "internal", "stage": 1, "size_mm": [ 10, 3.6, 3.6 ], "material": "steel_polished" }
  ],
  "drivers": [
   "tempo"
  ],
  "gears": [],
  "kb": {
   "full": 327,
   "lite": 222
  }
 }
} as const;
export type LibraryModelId = keyof typeof LIBRARY_PARTS;
