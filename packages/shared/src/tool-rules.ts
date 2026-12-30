/**
 * What the GPT must know before it operates a tool, per integration: contract, scope checks, how to verify the
 * real result, and how to undo. "verified" lists only what was proven in practice (with date); the rest is from
 * the providers' documentation and is marked as such.
 */
export type ToolRule = {
  tool: string; via: string; can: string[]; before: string[]; verify: string[]; undo: string; never: string[]; verified: string[];
};
export const TOOL_RULES: ToolRule[] = [
  {
    tool: "Vercel", via: "o seu próprio conector Vercel no ChatGPT: faça você mesmo. codex/claude-code locais dependem do Mac ligado e não têm Vercel",
    can: ["criar projeto", "publicar deployment", "ler status, logs e URL", "listar e remover deployments"],
    before: [
      "Confirme o ambiente autorizado (preview ou production) e se o projeto já existe.",
      "Projeto NOVO: o primeiro deployment pode virar Production automaticamente. Com autorização só de Preview, não publique o primeiro deployment de um projeto novo: crie o projeto, publique de um branch que não seja o de produção ou peça autorização para Production.",
      "Projeto existente: publique como preview (nunca --prod / target production) quando a autorização for de Preview.",
    ],
    verify: [
      "Depois de publicar, leia o deployment: target/environment precisa ser preview. READY sozinho não prova que é Preview.",
      "Abra a URL e confira a resposta (200 ou a tela de proteção esperada).",
      "Se saiu como Production sem autorização: diga isso ao dono na hora, não chame de preview, e proponha a reversão (precisa de aprovação).",
    ],
    undo: "Production: promover o deployment anterior (rollback). Deployment errado: remover o deployment, só com aprovação.",
    never: ["Desativar Deployment Protection ou proteção por senha sem autorização.", "Mexer em domínios ou variáveis de produção fora do escopo aprovado."],
    verified: ["2026-12-15: deployment publicado pelo GPT a partir do WhatsApp saiu como Production num projeto novo (por isso a regra do projeto novo)."],
  },
  {
    tool: "GitHub", via: "conector GitHub do ChatGPT, ou issue para @codex / @claude no repositório de operações",
    can: ["ler código", "abrir branch e PR", "abrir issue", "comentar"],
    before: ["Nunca faça push direto no branch padrão: branch + PR.", "Confira o repositório exato antes de escrever."],
    verify: ["Leia o PR/commit criado e o resultado do CI antes de dizer que terminou."],
    undo: "Fechar o PR ou reverter o commit com outro PR.",
    never: ["Force push", "Apagar branches ou repositórios", "Mudar permissões ou segredos do repositório sem aprovação"],
    verified: [],
  },
  {
    tool: "Neon", via: "conector Neon (quando disponível ao GPT) ou executor na nuvem",
    can: ["consultar", "criar branch de banco", "rodar SQL"],
    before: ["Escrita, migração ou exclusão precisa de aprovação.", "Mudança arriscada: faça antes num branch do Neon."],
    verify: ["Releia as linhas afetadas e a contagem depois de escrever."],
    undo: "Restaurar do branch/ponto no tempo do Neon; nunca DROP sem aprovação explícita.",
    never: ["DROP/TRUNCATE em produção", "Mostrar a string de conexão"],
    verified: [],
  },
  {
    tool: "Meta (Instagram, Facebook, WhatsApp)", via: "meta-muse, por tarefa no MCP",
    can: ["ler perfis e métricas", "responder e enviar mensagens", "publicar"],
    before: ["Envio, publicação e mudança de conta precisam de aprovação com destinatário e texto exatos."],
    verify: ["Peça ao Muse o id/horário da plataforma no submit_result (evidence) e delivery para envios."],
    undo: "Mensagens enviadas não se desfazem: por isso a aprovação vem antes.",
    never: ["Enviar para quem não está na lista aprovada", "Repetir um envio já confirmado"],
    verified: [],
  },
];
/** The short version that goes into every claimed request, so the GPT checks before it acts. */
export const TOOL_RULES_BRIEF = "Antes de operar Vercel, GitHub, Neon ou Meta: chame get_operation_rules e siga before/verify/never. Use o seu próprio conector quando ele resolve; delegue (codex-cloud, claude-cloud, meta-muse) só quando precisar. Só diga que terminou depois de verificar o resultado real. Aprovação do NOMAD não substitui confirmação nativa do provedor (2FA, consentimento, pagamento, revisão da Meta): se pedirem, diga ao dono exatamente o que confirmar e onde, sem contornar.";
