# GP Refino SP — GP Pessoal para SharePoint

App de **escala e gestão de pessoal** do Refino que roda **dentro de uma página do SharePoint**, sem
servidor, sem Supabase e sem registro de app no Entra. Um único arquivo JavaScript
(`gp-pessoal.js`) é carregado pela página; os dados do setor ficam em arquivos JSON numa biblioteca
do próprio site, e quem está logado no SharePoint (SSO) é quem usa o app.

> Este repositório é **independente** do `gp-refino` (o app online). O `gp-refino` serve apenas de
> referência para as regras de negócio; não há dependência de código nem de build entre os dois.

## O que o app faz

Diário (escala), Reforços, Draft (matriz de operadores), Parada, Férias, Estatísticas, Registros,
Proficiência, Conformidade trabalhista (7º dia, interstício, HE), Ranking, Configurações do setor
(postos, ciclos, tipos, regras, permissões), Perfil do empregado, histórico de turno com **auditoria**
(quem fez cada alteração), **simulação de perfil** (Gerente/Administrador) e **permissões por perfil**.

## Como funciona (resumo)

| Peça | Como |
|---|---|
| Hospedagem | Web part **Script Editor** numa página do site. O app monta React num **Shadow DOM** (CSS isolado). |
| Backend | **Banco em memória** (`local/banco/`): arrays + IndexedDB, com a mesma "forma" do cliente Supabase para as telas reusadas. `supabase.ts` na raiz **é** esse banco — não existe Supabase aqui. |
| Persistência | REST **same-origin** do SharePoint (`/_api/...`) com o SSO do usuário: lê/grava JSON numa biblioteca. |
| Edição | **Um editor por vez** (lease com timer na barra do app). Quem não edita vê só leitura e recebe as mudanças (poll de 15 s + botão de atualizar). |
| Acesso | List `GPUsuarios` liga cada pessoa (login SSO) a um empregado e a um papel (ADMINISTRADOR…EMPREGADO, ou CONVIDADO). A matriz de permissões do setor decide o que cada papel vê e faz. |
| Auditoria | `audit_logs` em arquivo próprio; cada alteração registra o usuário SSO. |

## Vários setores, um app só

Um **único** `gp-pessoal.js` atende todos os setores. Cada setor tem **uma pasta** com os próprios
arquivos, na biblioteca `SiteAssets` do site:

```
SiteAssets/gp-pessoal.js                              o app (um só — atualizar = um upload)
SiteAssets/GP/setores/<setor>/dados.json              retrato do setor (empregados, registros, alocações…)
SiteAssets/GP/setores/<setor>/auditoria.json          histórico de auditoria importado (leitura)
SiteAssets/GP/setores/<setor>/auditoria-offline.json  auditoria gerada no app (o editor reescreve)
SiteAssets/GP/setores/<setor>/setor.json              manifesto: { "nome": "Nome de exibição" }
```

Ao abrir a página, o app lista os setores que **a pessoa tem permissão de ver** (o SharePoint já
esconde as pastas sem acesso) e ela escolhe um — ou abre direto por link: `.../pagina.aspx?setor=<setor>`.
O ícone de **trocar de setor** no cabeçalho volta à lista. O app lembra o último setor usado.

Cada setor tem o **seu** editor (a trava é por setor), os **seus** acessos (papel por pessoa *e* setor)
e a **sua** auditoria. Para isolar de verdade quem enxerga qual setor, ajuste a **permissão da pasta**
do setor no SharePoint — veja [`docs/multissetor.md`](docs/multissetor.md).

Listas criadas sozinhas pelo app na primeira execução: `GPEdicao` (um item por setor, a trava) e
`GPUsuarios` (um item por pessoa, com o papel em cada setor).

> **Sites que já usavam a versão de um setor por site** continuam funcionando sem migrar: o arquivo
> antigo `SiteAssets/gp-pessoal-dados.json` aparece como um setor "(arquivo antigo)". Para trazê-lo para
> o formato novo, veja `docs/multissetor.md`.

## Publicar

1. `npm ci && npm run build` → gera `dist/gp-pessoal.js`.
2. Suba `dist/gp-pessoal.js` em `SiteAssets` do site (substitui o anterior).
3. Na página, adicione um web part **Script Editor** com:

   ```html
   <div id="gp-pessoal-root"></div>
   <script src="/teams/SEU-SITE/SiteAssets/gp-pessoal.js"></script>
   ```

   Várias páginas (inclusive de outros sites) podem apontar para o **mesmo** script — atualizar o app
   é um upload só. Os dados e os acessos ficam no site da página (`/_api` é relativo a ele).
4. Abra a página. Um **administrador do site** vê a tela de setores e pode **importar** o arquivo de um
   setor existente (a pasta é criada com o nome que está no arquivo) ou **criar um setor do zero** (já
   com ciclo, postos, tipos e permissões padrão do Refino).
5. Dentro do setor, abra **Usuários** (ícone no cabeçalho) e ligue cada pessoa a um empregado e a um
   papel **naquele setor**. Quem não tem vínculo entra como **Convidado** (só leitura).

## Importar um setor que já existe online

Os arquivos são gerados a partir do banco do app online. O passo a passo e o SQL estão em
[`docs/gerar-arquivos-de-setor.md`](docs/gerar-arquivos-de-setor.md). Resumo: o arquivo de dados é
**importado pela tela de setores** (cria a pasta do setor) e a auditoria é subida direto na pasta do
setor, como `auditoria.json`.

## Desenvolvimento

```bash
npm ci
npm run dev          # página de dev em http://localhost:5173 (fora do SharePoint)
npm run typecheck    # tsc --noEmit
npm test             # vitest (lógica em node + componentes em jsdom)
npm run build        # dist/gp-pessoal.js
npm run verificar    # testes + tipos + build + gate de advisories (o que o CI barra)
```

Fora do SharePoint (`npm run dev`) não há REST do site: o app mostra o erro de SSO. Para desenvolver
telas sem o site, use os testes; para testar de ponta a ponta, suba o bundle num site de teste.

## Limitações conhecidas

- **Janela de alocações** de ±45 dias no arquivo de dados (tamanho). Navegar muito além mostra dias vazios.
- **Auditoria** do online entra só da janela que se escolher gerar (o padrão usado foi 60 dias).
- **Banco em memória é parcial**: implementa só o que as telas usam (operadores, RPCs e embeds
  específicos). Consulta nova pode exigir implementar o operador em `local/banco/consulta.ts`.
- Sem Realtime: a sincronização entre pessoas é por lease + poll.
- Sem push, sem login próprio, sem PWA — nada disso faz sentido dentro do SharePoint.
- O isolamento entre setores depende da **permissão da pasta** no SharePoint; o papel dentro do setor é do app.

## Segurança

Nada de credencial no código. Tudo roda como o usuário logado no SharePoint; quem pode ler/escrever
os arquivos é decidido pelas permissões do site/biblioteca. O app não envia dados a nenhum outro
servidor. Veja `CLAUDE.md` para as regras de código (sem `dangerouslySetInnerHTML`, `exceljs` sempre
com import dinâmico).

## Estrutura

```
supabase.ts            o "banco": cliente em memória com a forma do Supabase
local/
  sharepoint/          cliente REST, setores (multissetor), dados, acessos, lease, bootstrap, telas *Real
  banco/               banco em memória (consulta, rpcs, tabelas, persistência)
  *.ts(x)              snapshot, edição, auditoria, lease (trava), telas reais
components/ hooks/ utils/ services/ types.ts data.ts
                       telas e regras de negócio (originárias do GP Refino; hoje deste repo)
scripts/               verificar.sh, audit-gate.sh
docs/                  guias operacionais (multissetor, geração dos arquivos de setor)
```
