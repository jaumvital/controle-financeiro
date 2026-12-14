---
name: artefato-para-app
description: Método para construir um app pessoal começando como artefato no claude.ai e depois "profissionalizando" para um app de verdade (PWA instalável no celular, repositório no GitHub, build, camada de dados própria, testes automatizados e publicação no GitHub Pages), sem reescrever o app. Use sempre que a pessoa quiser criar uma ferramenta própria (controle de gastos, hábitos, estoque, agenda, CRM pessoal, checklist de obra etc.) e levá-la do protótipo ao uso diário; quando pedir para "transformar o artefato em app", "colocar no celular", "tirar do claude.ai", "publicar no GitHub Pages", "usar uma planilha Google como banco", "deixar offline" ou "profissionalizar"; e quando for continuar evoluindo um app que já passou por esse caminho (artefato + PWA a partir do mesmo código). O assunto do app não importa; a skill é sobre a construção.
---

# Do artefato ao app profissional

A ideia central: **um único código-fonte que roda em dois lugares**. Primeiro como artefato no claude.ai, onde se itera rápido com dados reais e o dono testa pelo link. Depois como PWA no GitHub Pages, instalável no iPhone/Android, com dados guardados no aparelho e enviados a um banco que a pessoa controla (aqui, uma planilha Google). O app nunca é reescrito: a profissionalização acrescenta camadas em volta dele (dados, build, testes, publicação).

Por que esse caminho funciona: o artefato elimina toda a infraestrutura enquanto ainda não se sabe o que o app precisa ser; a profissionalização só acontece quando o uso já provou o valor, e aí o custo de infraestrutura se paga.

O caso de origem foi um controle financeiro pessoal (ver `assets/exemplo/` para os arquivos reais, sem dados pessoais). Trate-o como exemplo, não como molde: adapte nomes, coleções e telas ao app da pessoa.

## Fase 1 — Artefato (descobrir o app)

Objetivo: chegar rápido a algo que a pessoa usa de verdade e critica.

Como construir, pensando já na fase 2 (estas escolhas custam quase nada agora e evitam reescrita depois):

1. **Um arquivo só** (`index.html`), JavaScript puro, sem framework nem CDN. Um helper `h(tag, attrs, ...filhos)` para montar DOM. Sem dependências, o mesmo arquivo vira PWA sem bundler.
2. **Todo acesso a dados por uma interface única**, no formato `db.collection(nome).doc(id).set/update/get/onSnapshot` (o que o artefato oferece via `window.claude.use('db')`). Nunca espalhe chamadas a conector/API pelo app. Na fase 2 essa interface é reimplementada por um "shim" e o app não percebe a troca.
3. **IDs gerados no aparelho** (não pelo banco), **exclusão lógica** (`excluido_em`, nada é apagado) e **valores em centavos inteiros**. Essas três regras tornam possíveis, depois, a fila offline, o reenvio sem duplicar e o histórico.
4. **Dados da planilha/banco só entram na tela como texto** (`textContent`), nunca `innerHTML`. É a principal defesa contra injeção quando o app ficar público.
5. **Nada de dados pessoais ou segredos no código**: IDs de planilha, nomes de pessoas, descrições reais vão para configuração. O código vai acabar num repositório público.
6. **O claude.ai bloqueia `confirm()`/`alert()`/`prompt()`**: use confirmação na própria página (ex.: botão que pede um segundo toque).
7. Publique e itere pelo link. Para mudanças grandes de visual, **crie um artefato novo** e mantenha o antigo intacto, se a pessoa quiser comparar ou voltar.

### Quando profissionalizar

Sinais de que chegou a hora (basta um forte ou dois médios):
- a pessoa usa todo dia e no celular;
- precisa funcionar sem internet ou abrir rápido como app;
- os dados precisam sobreviver ao artefato e ficar num lugar que ela controla e consegue ler;
- quer um endereço próprio ou mais de um aparelho.

Se nenhum sinal aparece, continuar no artefato é a decisão certa. Diga isso.

## Fase 2 — Profissionalizar (sem reescrever)

Siga esta ordem; cada passo depende do anterior. Os detalhes técnicos estão em `references/arquitetura.md` (leia antes de escrever o shim, o service worker ou o build).

1. **Repositório e segurança primeiro.** GitHub Pages é público, inclusive o histórico. Antes do primeiro commit, crie o `.gitignore` com o HTML original do artefato, a config do artefato (ID da planilha de produção) e a saída `dist/artefato/`. Na dúvida se algo é pessoal, fica fora.
2. **`tools/prepara.js` (roda uma vez):** transforma o HTML do artefato em `src/app.html` limpo. Cada substituição exige que o trecho seja **único** e falha alto se não for (`troca()`/`corta()` em `assets/exemplo/prepara.js`). Remove dados pessoais, scripts de terceiros (ex.: Google Fonts) e qualquer acesso a dados fora da interface única.
3. **`src/shim.js` — o banco:** reimplementa a interface do item 2 da fase 1 sobre o destino escolhido. Com Google Sheets: uma linha por documento (`chave | versao | doc_json | ...colunas legíveis`), aba de controle com uma marca de revisão, fila salva no aparelho, envio em série, idempotência e detecção de conflito. O mesmo shim detecta onde está: no claude.ai usa o conector MCP; fora dele usa a API REST com OAuth.
4. **Casca PWA:** `manifest.webmanifest`, ícones gerados, `sw.js` que guarda só os arquivos do app, CSP restrita, `theme-color`, `viewport-fit=cover` e áreas seguras.
5. **`tools/build.js`:** de `src/` gera duas saídas: `docs/` (PWA para o Pages) e `dist/artefato/index.html` (shim e config embutidos, para publicar no claude.ai). A versão do service worker é o hash do conteúdo, para o celular trocar de cópia só quando algo mudou.
6. **Testes** (`tests/`): Playwright contra a pasta `docs/` servida localmente, com a API do banco **simulada em memória e com falhas programáveis**. Lista mínima de casos em `references/testes.md`.
7. **Publicação:** GitHub Pages servindo `main` / `docs`. Configure o OAuth (Client ID público, endereço de retorno exato) e deixe a planilha compartilhada só com a conta da pessoa: é isso que protege os dados, não o segredo do código.
8. **Roteiro no aparelho real** (`references/checklist.md`): login, instalar na tela de início, modo avião, sessão vencida, conflito. Faça a pessoa testar com uma **planilha de teste**, não a de produção.

## Fase 3 — Evoluir depois de profissionalizado

O ciclo de cada mudança (foi o que funcionou ao longo de dezenas de iterações):

1. Edite **só** `src/` (nunca `docs/` ou `dist/` à mão).
2. `node tools/build.js --planilha-artefato <ID>` → `node tests/testes.js`. Nada segue com teste vermelho.
3. **Veja a tela antes de mostrar**: screenshot com dados de exemplo (seed) na largura de celular (390 px) e de computador (≥1280 px). Leia a imagem e procure o que está cortado, desalinhado ou repetido. Use um prefixo novo de arquivo a cada rodada, porque leitores de imagem guardam cópia pelo nome.
4. Publique a prévia no artefato e **confirme que o arquivo publicado contém a mudança** (hash ou `grep` de algo novo). Não diga "publicado" sem conferir.
5. Commit no branch de trabalho. **Envio para `main` (o site no ar) só com OK explícito da pessoa, a cada vez**: aprovação de uma publicação não vale para a próxima.
6. Depois do push, confira o site no ar comparando a versão do service worker local com a servida. Avise que o app instalado pode precisar ser fechado e reaberto.

### Como trabalhar o visual com a pessoa

- **Seja crítico, não só executor.** Quando pedirem "junte as visões", não empilhe: pergunte o que a tela precisa responder e elimine o que repete. Diga o que estava errado antes de mostrar a nova versão.
- Números flutuando sem contexto confundem: mostre o detalhe ao tocar/selecionar, não rótulos soltos.
- Valor-chave nunca leva "…": diminua a fonte até caber.
- Consistência entre telas (mesmo cabeçalho, mesma ordem de seletores) importa mais do que enfeite.
- Agrupe o que depende do outro (ex.: compras dentro da fatura do cartão), e mantenha a operação reversível: se uma ação confirma itens em cascata, o desfazer precisa devolvê-los (registre o que foi confirmado).

## Armadilhas que já custaram caro

Leia `references/armadilhas.md` antes de mexer em: campos de valor com máscara, service worker no iOS, cabeçalho/barra de status no iPhone, diferenças entre claude.ai e PWA, e correções direto no banco de produção.

## Arquivos de apoio

- `references/arquitetura.md` — contrato do shim, formato da planilha, fila/conflito, OAuth, service worker, build.
- `references/testes.md` — casos de teste obrigatórios e como montar o simulador do banco.
- `references/checklist.md` — segurança antes do primeiro push e roteiro de teste no iPhone.
- `references/armadilhas.md` — problemas reais encontrados e a correção de cada um.
- `assets/exemplo/` — arquivos reais do projeto de origem (shim, service worker, build, prepara, simulador da API e utilitários de teste), para consultar ou adaptar.
