# Arquitetura

```mermaid
flowchart LR
  U([Você]) --> WEB[Interface web / PWA]
  WEB --> CORE[NOMAD CORE<br/>GPT via Codex]
  CORE <--> MEM[(Postgres + pgvector<br/>tarefas · memória · custos · auditoria)]
  CORE --> ENG[ENGINE<br/>fila · aprovações · roteamento]
  ENG <--> MEM
  WORKER[WORKER persistente + SCHEDULER] <--> MEM
  WORKER --> CC[Claude Code CLI]
  WORKER --> CX[Codex CLI]
  WORKER --> API[Claude API]
  WORKER -. opcional .-> CW[Crosswalk]
  MCP[NOMAD MCP<br/>Streamable HTTP + OAuth] <--> MEM
  APP[Claude · Duet] -->|puxa tarefas| MCP
  DOTS[OpenAI Dots] -->|puxa tarefas| MCP
  MUSE[Meta Muse] -->|puxa tarefas| MCP
```

## Dois jeitos de um agente trabalhar
- **Empurrado (worker aciona):** Claude Code, Codex, Claude API, ponte Crosswalk.
- **Puxado (o agente busca):** Claude, Duet, Dots, Muse via MCP (`agent_heartbeat` → `claim_task` → `submit_result`). O NOMAD **não consegue acordá-los**. Só recebem tarefas roteadas se deram sinal nos últimos 15 minutos; tarefa delegada a eles expira em 24 h.

## Fluxo de uma operação
```mermaid
sequenceDiagram
  participant V as Você
  participant G as CORE (GPT)
  participant D as Banco
  participant W as Worker
  participant A as Agente
  V->>G: pedido
  G->>D: memória relevante
  G->>D: tarefas (ou responde direto)
  opt escrita, ação sensível ou Codex
    D-->>V: aprovação
    V->>D: aprovar / recusar
  end
  W->>D: claim com lease (SKIP LOCKED)
  W->>A: executa, heartbeat a cada 5 s
  A-->>W: resultado
  W->>D: resultado + uso
  W->>G: validar (no máximo 1 rodada de retrabalho)
  G-->>V: resposta consolidada
  G->>D: memória operacional (não verificada)
```

## Decisões
- **Cérebro por `codex exec`, sem API:** o estado fica no banco (fila de pedidos), então sobrevive a reinícios.
- **Política em código:** o modelo propõe, o motor decide. Texto do modelo ou de um agente não dispensa aprovação.
- **Sem fila externa:** Postgres faz fila, lease e idempotência.
- **Sem gasto ocioso:** o worker só consulta o banco; modelo é chamado quando há trabalho.
- **Roteamento por regras sobre histórico** (sucesso, qualidade, tempo, custo). Não é treinamento de modelo.

## Proteções do motor
Estados: `queued, assigned, running, waiting_approval, blocked, completed, failed, cancelled`. Chave de idempotência, profundidade máxima 3, até 25 tarefas por operação, bloqueio de delegação circular, subtarefa não ganha permissão que o pai não tem, retries limitados com espera crescente, timeout, lease recuperado após queda do worker, cancelamento em cascata.
