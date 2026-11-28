# Multissetor — um app, uma pasta por setor

## Como o app encontra os setores

Na biblioteca `SiteAssets` do site da página:

```
SiteAssets/gp-pessoal.js                              o app
SiteAssets/GP/setores/<slug>/dados.json               retrato do setor
SiteAssets/GP/setores/<slug>/auditoria.json           auditoria importada (leitura)
SiteAssets/GP/setores/<slug>/auditoria-offline.json   auditoria gerada no app
SiteAssets/GP/setores/<slug>/setor.json               { "nome": "Nome de exibição" }
```

- O **slug** é o nome da pasta: minúsculas, números e hífen, até 40 caracteres (`destilacao-caldeiras`).
  `legado` é reservado.
- O app lista as subpastas de `GP/setores`. **O SharePoint só devolve as pastas que a pessoa pode ver**,
  então cada um enxerga apenas os seus setores.
- Se existir `SiteAssets/gp-pessoal-dados.json` (versão antiga, um setor por site), ele aparece como
  um setor extra "(arquivo antigo)" — veja "Migrar o setor antigo" abaixo.
- Abre direto por link: `https://.../SitePages/Pagina.aspx?setor=<slug>`. Sem `?setor=`, usa o último
  setor aberto naquele navegador; com um só setor visível, entra nele sem perguntar.

## Dois níveis de controle de acesso

| Quem decide | O quê |
|---|---|
| **SharePoint** (permissão da pasta) | **Se** a pessoa entra no setor. Sem acesso à pasta, o setor nem aparece e o REST devolve 403. |
| **O app** (lista `GPUsuarios`) | **O que** ela faz dentro do setor: papel (Administrador … Empregado, ou Convidado) e a qual empregado ela corresponde — **por setor**. |

Uma pessoa pode ser Gerente na DC e Empregado em Utilidades. Quem é **administrador do site** sempre
entra como Administrador nos setores em que ainda não tem vínculo (para conseguir configurar).

### Restringir a pasta de um setor (recomendado)

Por padrão as pastas herdam a permissão da biblioteca — **todo mundo que lê `SiteAssets` vê todos os
setores**. Para isolar:

1. Em `SiteAssets/GP/setores`, abra o menu `…` da pasta do setor → **Gerenciar acesso** (ou
   **Configurações → Permissões** da pasta).
2. **Interromper herança** de permissões e conceder acesso só ao grupo daquele setor (leitura para quem
   só visualiza; **edição para quem pode editar**, pois o app grava arquivos na pasta).
3. Repita por setor. Quem não tem acesso deixa de ver a pasta na lista do app.

> Atenção: **editar** no app exige permissão de **escrita** na pasta (o editor sobe `dados.json` a cada
> alteração). Quem só tem leitura na pasta abre o setor normalmente; se mesmo assim entrar em modo edição
> (a trava fica numa lista, com outra permissão), o app **avisa** que não conseguiu salvar. Dê escrita na
> pasta só a quem pode editar.

## Criar e importar setores

Pela tela de setores (administrador do site):

- **Importar arquivo de migração**: o nome do setor vem do próprio arquivo; a pasta é criada
  (`GP/setores/<slug>/`), com o manifesto e o `dados.json`. Recusa se o setor já existe.
  Veja `gerar-arquivos-de-setor.md` para gerar o arquivo.
- **Começar do zero**: informe o nome; o setor nasce com ciclo, postos, tipos de ausência/atribuição,
  regras de férias, parâmetros e permissões padrão do Refino, sem pessoas.

Depois, suba a auditoria do online (se houver) como `auditoria.json` na pasta do setor.

## Atualizar o app

Um upload: substitua `SiteAssets/gp-pessoal.js`. Todos os setores usam o novo código na próxima
abertura da página (recarregue com Ctrl+F5 se o navegador guardar a versão anterior).

Várias páginas — inclusive de outros sites — podem usar o mesmo arquivo `gp-pessoal.js`
(`<script src="https://.../teams/SITE-CENTRAL/SiteAssets/gp-pessoal.js">`). Os **dados e acessos ficam
no site da página** que carrega o app, não no site do script.

## Migrar o setor antigo (um setor por site)

Não é obrigatório — o formato antigo continua funcionando como o setor "(arquivo antigo)". Para
migrar de vez:

1. Em `SiteAssets`, crie a pasta `GP`, dentro dela `setores` e dentro dela `<slug>` (ex.: `dc`).
2. **Copie** (não mova ainda) e renomeie:

   | Origem (SiteAssets) | Destino (`GP/setores/<slug>/`) |
   |---|---|
   | `gp-pessoal-dados.json` | `dados.json` |
   | `gp-pessoal-auditoria.json` | `auditoria.json` |
   | `gp-pessoal-auditoria-offline.json` | `auditoria-offline.json` |

3. Crie `setor.json` na pasta com `{ "nome": "DC" }` (sem ele, o app usa o slug como nome).
4. Abra o app, entre no setor novo e confira. Os **acessos do setor antigo não migram sozinhos**: o
   vínculo pessoa → papel do setor antigo vale para o "(arquivo antigo)"; no setor novo, atribua de novo
   em **Usuários** (ou deixe o administrador do site entrar e atribuir).
5. Conferido, apague os três arquivos antigos de `SiteAssets` — o "(arquivo antigo)" some da lista.

## Limites e cuidados

- Quem edita um setor **segura a trava só daquele setor**; dois setores podem ter editores ao mesmo
  tempo.
- A lista `GPEdicao` ganha **um item por setor** (título = slug); itens da versão antiga (sem slug
  correspondente) são ignorados e podem ser apagados.
- Trocar o **nome de exibição**: edite `setor.json`. Trocar o **slug**: renomeie a pasta (e refaça os
  vínculos em Usuários, que são por slug).
- Setor "vazio" (pasta criada, sem `dados.json`): o app avisa que falta o arquivo de dados.
