# Relatório de segurança

Revisão feita pelo próprio autor do código, não é auditoria independente nem pentest.

## Implementado
- Senha com scrypt; sessões e tokens guardados só como hash; cookie HttpOnly, SameSite=Strict.
- Identidade de agente só pelo token. Escopo efetivo = token ∩ agente; acesso por projeto.
- OAuth 2.1 com PKCE S256, `iss`, códigos de uso único (60 s), refresh rotativo com revogação da família em caso de reuso.
- Validação Zod em toda ferramenta, rate limit, limite de 1 MB, checagem de Origin, auditoria.
- Aprovação humana para: escrita, shell, rede, push, produção, exclusão, envio externo, publicação, pagamento, dado sensível; para agente delegando a executor local; e para **toda** execução do Codex.
- Executores locais só concedem leitura e escrita de arquivos. As demais permissões falham mesmo aprovadas: não há terminal exposto.
- Claude Code em `--restricted` (sem Bash nem rede, arquivos confinados à pasta, segundo a ajuda do CLI).
- Processos filhos não recebem `DATABASE_URL`, `OPENAI_API_KEY` nem tokens do NOMAD.
- Pastas autorizadas por nome; `/`, home, caminhos FRIDAY/03M e a pasta do próprio NOMAD são bloqueados.
- Conteúdo externo vai ao modelo cercado como dado; segredos com padrão conhecido são mascarados antes de gravar.
- Memória pessoal e conversacional não aparece para agentes, salvo compartilhamento.
- Microfone só entre dois cliques (push-to-talk), com indicação. Sem tela ou escuta contínua. Câmera só no desbloqueio por rosto.
- Desbloqueio por rosto: opcional, é comodidade e não prova forte (um vídeo ou foto manipulada pode enganar). Só funciona no aparelho cadastrado com a senha (cookie próprio, 90 dias), trava após 5 erros e guarda apenas os números que descrevem o rosto.

## Riscos que permanecem
| Risco | O que fazer |
|---|---|
| Injeção de prompt não tem solução completa. As cercas reduzem, não eliminam. | Ler o objetivo antes de aprovar. |
| Não confirmei que o sandbox do Codex limite **leitura** à pasta. | Cada execução pede aprovação. |
| Tudo dentro de uma pasta autorizada pode ir para o provedor do modelo e para o resultado, inclusive `.env`. | Autorizar só pastas sem segredos. |
| Resumos de operações (com trechos do seu pedido) são memória visível a agentes com `memory:read`, se sem projeto. | Usar projetos; `pnpm nomad ungrant <agente> memory:read`. |
| Rate limit é por processo (fraco na nuvem). Login trava após 10 erros em 15 min, o que também permite a um terceiro travar o seu. | Senha longa. |
| Sem 2FA. | Pendente. |
| Registro dinâmico de cliente OAuth é aberto (autorizar ainda exige sua senha). CIMD não implementado. | Só autorizar conexões que você iniciou. |
| Dados sem criptografia própria além da do provedor. | Avaliar antes de guardar dado sensível. |
| Token estático dura 90 dias por padrão. | Preferir OAuth; revogar o que não usa. |

## FRIDAY e Agência 03M
Projeto novo e separado. Nenhum arquivo, repositório, credencial ou infraestrutura deles foi acessado ou alterado. Sem Supabase e sem n8n.

## Cérebro e coordenação
- O cérebro roda o Codex sem shell, sem ferramentas e em pasta vazia: texto malicioso vindo de agentes não vira leitura de arquivo nem acesso à rede.
- Rotinas só nascem de texto digitado por você, nunca de anexo, memória ou agente.
- `brain:coordinate` não é padrão; só você concede.

## WhatsApp como canal do dono (15/12/2026)

- **Como o NOMAD sabe que é você:** o número foi pareado com um código de uso único mostrado no app logado, e só o agente que pareou (o Muse) pode abrir pedidos em nome desse número (`create_request`). Pedidos e respostas suas vão sempre por aí, com o texto exato.
- **Limite honesto:** a Meta não entrega ao NOMAD uma assinatura de origem da mensagem. A prova de que veio de você é o pareamento + o agente que o fez; o NOMAD não tem como verificar, sozinho, que o Muse não inventou um texto. Por isso:
  - o Muse não aprova pelo WhatsApp o que ele mesmo vai executar (a não ser que você ligue isso em Aprovações);
  - aprovações são registradas pelo servidor a partir do seu texto, nunca por um agente dizendo "o dono aprovou";
  - análises de agentes (`send_agent_message`) nunca viram pedido seu; se o Muse tentar repassar um pedido seu por ali, a chamada é recusada com a instrução de usar `create_request`.
- **Autorizações permanentes:** só Preview na Vercel, PR no GitHub e leitura na Meta; 30 dias; revogáveis em Aprovações; cada uso fica no registro. Produção, mensagens a outras pessoas, exclusões, pagamentos e dados sensíveis pedem aprovação toda vez.
- **Botões nativos no WhatsApp:** só existem na API do WhatsApp Business (número comercial). No seu chat pessoal, pelo Muse, a aprovação é por texto ("pode publicar", "aprovo 7F3A").
- **Confirmações dos provedores:** aprovar no NOMAD não substitui 2FA, tela de consentimento, confirmação de pagamento ou revisão da Meta/Vercel.
