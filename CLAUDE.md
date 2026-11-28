# CLAUDE.md

Orientação para o Claude Code neste repositório.

## O que é

**GP Refino SP** é o app de escala e gestão de pessoal do Refino (GP Pessoal) feito **exclusivamente
para o SharePoint**: um bundle JavaScript (`gp-pessoal.js`) carregado por uma página do site, com os
dados do setor em arquivos JSON numa biblioteca e **nenhum servidor**. A razão de existir: o
Supabase do app online é bloqueado pelo filtro corporativo; o SharePoint, com o SSO do usuário, não.

Este repositório é **independente** do `gp-refino` (app online). Nasceu de uma extração dele e hoje
segue sozinho — não existe sincronização automática entre os dois. O `gp-refino` serve só de
**referência para regras de negócio**: ao precisar entender uma regra, leia lá, mas implemente aqui.

Texto da interface, comentários, commits, PRs e respostas ao usuário em **português (pt-BR)**.
Mais contexto operacional em `README.md` e `docs/`.

## Comandos

```bash
npm run dev          # página de dev (fora do SharePoint, sem REST do site)
npm run typecheck    # tsc --noEmit (o build NÃO checa tipos; os testes ficam fora do tsc)
npm test             # vitest: projeto `logica` (node) + `componentes` (jsdom)
npm run build        # dist/gp-pessoal.js (vite, lib IIFE, CSS embutido)
npm run verificar    # testes + tipos + build + gate de advisories — tudo o que barra o CI
```

**Todo push para a `main` passa antes por `npm run verificar`.** O gate (`scripts/audit-gate.sh`,
única cópia da regra e da lista de exceções) consulta o registro do npm na hora: um advisory novo
barra o push mesmo sem mudança de dependência. Depois do push, confira o CI daquele commit e diga o
resultado — não "deve passar".

**A entrega é o `dist/gp-pessoal.js`.** Ao terminar uma mudança, gere o bundle e entregue ao usuário;
ele o sobe em `SiteAssets` do site. Mudou algo visual: peça/mande captura. Não há como abrir o
SharePoint daqui — o teste de ponta a ponta é do usuário, no site de teste.

## Arquitetura

- **Entrada**: `local/sharepoint/main-sp.tsx` monta React dentro de um **Shadow DOM** (`#gp-pessoal-root`),
  com o CSS do Tailwind injetado (`index.css?inline`). `AppSharePoint.tsx` é a casca (SSO, papel,
  carregamento, abas, barra superior, lease, simulação de perfil).
- **O "banco" é em memória, e `supabase.ts` da raiz é ele.** Não há Supabase em lugar nenhum. As telas
  e hooks vindos do GP Refino chamam `supabase.from(...)`/`.rpc(...)` e caem em `local/banco/`
  (arrays em memória + IndexedDB). O tipo `SupabaseClient` em `supabase.ts` é só para o `tsc`.
  `@supabase/supabase-js` é **devDependency, só para tipos** — não pode entrar no bundle.
- **Persistência**: `local/sharepoint/sharepointClient.ts` fala REST **same-origin** (`/_api/...`) com
  o SSO do usuário (sem Entra, sem consentimento de admin). Dados em `SiteAssets/gp-pessoal-dados.json`
  (`dadosSharePoint.ts`), auditoria em arquivos à parte, lease na List `GPEdicao`, acessos na List
  `GPUsuarios`. Todas as leituras usam `cache: 'no-store'` (sem isso o navegador serve dado velho e o
  colega "não vê a mudança").
- **Retrato ↔ banco**: `local/snapshot.ts` (`importarSnapshot`) carrega o JSON no `estado`;
  `local/sincronizarPasta.ts` (`snapshotAtual`) monta o JSON de volta. As duas pontas precisam
  concordar — mexeu numa, confira a outra.
- **Edição**: um editor por vez (`local/trava.ts`, `useTrava.tsx`, `armazemSharePoint.ts`). O editor é
  a fonte: grava o retrato a cada alteração (`aoAlterar`); os demais fazem poll de 15 s, reimportam e
  **remontam** as telas (`key={versaoDados}`), porque Diário/Estatísticas leem as alocações do banco
  só na montagem.
- **Acesso e permissões**: `acessosSharePoint.ts` resolve (login SSO → empregado + papel); sem vínculo =
  CONVIDADO (leitura). `utils/permissions.ts` decide por papel; a matriz do setor vem de
  `permissions_config` (carregada em `importarSnapshot`). A visibilidade das abas é por
  `hasPermission(papelEfetivo, permissão, setorId)` — nada de comparação de papel inline.
  **Fora do modo edição o app age como EMPREGADO** (só visualiza). A **simulação de perfil** é só para
  Administrador/Gerente reais, de Gerente para baixo, e é **somente leitura** (nunca edita como outro).
- **Auditoria** (`local/auditoria.ts`): assina cada alteração com o usuário SSO (alocações, registros).
  `RecordsView` e as mutações de proficiência já logam sozinhas pelo `AuditService`. Os logs ficam no
  `audit_logs` do banco e persistem em `gp-pessoal-auditoria-offline.json` (só o que foi criado aqui);
  o histórico importado fica em `gp-pessoal-auditoria.json` (leitura).
- **Telas**: `local/*Real.tsx` e `local/sharepoint/*Real.tsx` são wrappers finos que alimentam os
  componentes reais de `components/` pelos mesmos hooks. Telas que usam react-router
  (`SettingsView`, `RecordsView`) vão dentro de um `MemoryRouter`.

## Regra de ouro do banco em memória (`local/banco/`)

Ele implementa **só o que as telas usam**. Consulta fora do suportado **lança erro explícito** (nunca
devolve resultado errado calado) — quando aparecer, implemente em `consulta.ts`/`rpcs.ts`.

Suportado hoje: `select` (colunas ignoradas — devolve a linha inteira), `insert`, `update`, `upsert`
(com `onConflict`), `delete`, `eq/neq/in/is/gte/lte/gt/lt`, `.or('col.op.val,...')`, `order`, `limit`,
`range`, `single/maybeSingle`, **filtro JSON `coluna->>chave`**, **embed
aninhado** do PostgREST (`alias:tabela(cols)`, só as relações de `FK_EMBED`: paradas), RPCs
`get_sector_employees` e `get_knowledge_allocation_summary`.

Comportamentos que imitam o Postgres e que **não** podem ser "simplificados":
- `insert` preenche `created_at` com agora quando ausente (o `DEFAULT now()` do banco). A data de
  **Revisão** do Mapa de Proficiência vem desse `created_at`.
- `work_stations_with_current_config` é **VIEW computada** em leitura a partir de `work_stations` +
  `work_station_configs`: config vigente = `effective_from <= hoje` e (`effective_until` nulo ou
  `> hoje`). **Posto sem config vigente é omitido** (aposentado — ex.: VOLANTE da DC). Gravar nessa
  view não faz nada; edite `work_stations`/`work_station_configs`.
- Tabela nova precisa entrar em `tabelas.ts` (nome + chave primária) **e** o `VERSAO` do IndexedDB em
  `persistencia.ts` precisa subir.

## Armadilhas (quebram em silêncio)

- **Shadow DOM**: no `document`, `event.target` é **retargetado para o host**. Um "clicar fora para
  fechar" com `ref.contains(e.target)` fecha o menu no `mousedown`, antes do clique na opção — o menu
  "abre e fecha" e nada seleciona. Use `e.composedPath().includes(ref.current)`. `<select>` nativo
  funciona; o problema é só dropdown customizado com listener no `document`.
- **Nunca `createPortal`**: sairia do shadow root e perderia o CSS. Modais usam `position: fixed` inline.
- **Tela cheia** move o host para o `body` (`position: fixed`); o Esc sai.
- **Subtelas** (Configurações, Usuários, Perfil) renderizam na área de conteúdo da casca — a barra
  superior fica sempre visível. Não faça early-return que substitua a casca.
- `AllocationUpdateOptions.employees` deve ser usado na sanitização das alocações: sem ele, o reforço
  recém-criado (cujo registro ainda não está na lista) é descartado e "some" depois de salvar.
- Os hooks do GP Refino leem janelas de ±45 dias; o arquivo de dados traz a mesma janela.
- `exceljs` **sempre** com `await import('exceljs')`, nunca import estático.
- Fim de linha **LF**. Sem `dangerouslySetInnerHTML`, sem credencial no código.
- Auditoria com `->>`: `details` é objeto no banco local; chave nova de filtro precisa existir no log.

## Origem do código e divergência

`components/`, `hooks/`, `utils/`, `services/`, `types.ts`, `data.ts` vieram do `gp-refino` (podados
pelo fecho de imports da entrada SharePoint: de 226 para ~155 arquivos-fonte). **A partir daqui são
deste repositório e divergem**: correção de regra no `gp-refino` não chega aqui sozinha (e vice-versa).
Comentários e a regra "online" nos arquivos copiados descrevem o app de origem; vale o que o código
faz aqui. Telas/hooks online (Checklist, Inspeção, Push, Delegação, Login, SectorDashboard, calendário
`.ics`…) foram removidos de propósito.

Lacunas conhecidas em relação ao online (não portadas por não serem usadas hoje):
- **Registro duplicado**: o online descarta registro novo idêntico a outro (`registrosDuplicados`) e
  serializa gravações; `persistirEmpregados` daqui não faz isso.
- **Gravação em lote** com divisão/retentativa (`upsertEmLotes`): aqui a escrita é em memória, sem teto.
- Inicialização mensal automática, candidatura a reforço e pedido de permuta dependem de fluxos de
  servidor/push do online e não estão ligados.

## Multissetor (planejado — ainda não implementado)

Hoje **um site = um setor**, com nomes fixos de arquivo/lista relativos ao site. Replicar o app por
setor exige subir o bundle em cada site. O desenho aprovado: **um app central** (um único
`gp-pessoal.js`) e **uma pasta por setor** com os dados dele:

```
SiteAssets/gp-pessoal.js
<Biblioteca>/GP/setores/<slug>/dados.json | auditoria.json | auditoria-offline.json | trava.json
```

Mudanças localizadas: `sharepointClient.ts` (listar pastas, caminho-base), `dadosSharePoint.ts`
(caminhos por `slug`), `armazemSharePoint.ts` (lease em `trava.json` por setor), `acessosSharePoint.ts`
(papel por pessoa **e** setor), `AppSharePoint.tsx` (seletor de setor no bootstrap, `?setor=<slug>`).
Isolamento por **permissão nativa do SharePoint** na pasta do setor (quem não tem acesso não vê o
setor); o papel dentro do setor continua no app. Ao implementar, mantenha o `ArmazemTrava` e atualize
este trecho e o README.

## Como trabalhamos

- **Branch**: trabalho direto na `main` quando o usuário pedir assim; sem isso, branch + PR. Não crie PR
  sem pedido. Commits em português, com o rodapé de atribuição pedido pelo ambiente.
- **Responda em português (pt-BR)**, inclusive planos.
- Teste de comportamento novo entra em `*.test.ts(x)`; regra pura em `utils/`, componente em
  `components/` (jsdom não mede layout — `getBoundingClientRect` devolve zeros). O que depende do
  SharePoint real (REST, SSO, lease) só se confirma no site de teste.
- Documente junto: regra ou armadilha nova vai para este arquivo; o que muda para quem usa vai para o
  `README.md`/`docs/`.
