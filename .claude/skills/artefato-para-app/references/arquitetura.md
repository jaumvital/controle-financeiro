# Arquitetura da versão profissional

Sumário: 1. Estrutura de pastas · 2. Contrato do shim · 3. Formato da planilha · 4. Fila, idempotência e conflito · 5. Transportes (conector × API) · 6. Login OAuth · 7. Service worker · 8. Build · 9. Configuração e segredos

Implementação real de referência: `assets/exemplo/shim.js`, `sw.js`, `build.js`.

## 1. Estrutura de pastas

```
src/app.html          o app (telas e regras), sem dados pessoais
src/shim.js           o banco: mesma interface do artefato, sobre a planilha
public/config.js      Client ID, ID da planilha, endereço do app (PÚBLICO)
public/sw.js          service worker (com __VERSAO__ trocado no build)
public/manifest.webmanifest
tools/prepara.js      roda uma vez: artefato original → src/app.html limpo
tools/build.js        src/ → docs/ (Pages) e dist/artefato/index.html
tests/                Playwright + simulador da API do banco
docs/                 SAÍDA do build, servida pelo GitHub Pages (commitada)
dist/artefato/        SAÍDA para o claude.ai (fora do git: leva o ID de produção)
```

Edite só `src/`, `public/` e `tools/`. `docs/` e `dist/` são sempre regenerados.

## 2. Contrato do shim

O app fala só com uma interface no estilo Firestore, a mesma que o artefato oferece:

```js
const db = window.claude.use('db');            // no artefato: nativo; no PWA: o shim registra a mesma função
db.collection('lanc_2026_12').where(...).orderBy(...).limit(n).onSnapshot(cb)
db.collection(col).add(doc)
db.doc('config/app').get() / .set(doc) / .update(parcial) / .onSnapshot(cb)
```

Regras do shim:
- `onSnapshot` devolve a **visão**: o que a planilha confirmou + a fila pendente aplicada por cima. A tela muda na hora (gravação otimista).
- Toda gravação entra na fila **e é salva no aparelho (IndexedDB, com localStorage de reserva) antes de qualquer envio**. Só sai da fila quando a planilha confirma.
- Expõe um objeto de estado (`window.CDSync`: fase, pendentes, conflitos, `agora()`, `_fila()` para testes) e desenha uma faixa de sincronização com ações (Tentar agora, Reconectar, resolver conflito).

## 3. Formato da planilha (Google Sheets como banco)

Aba **Dados**, uma linha por documento:

`chave | versao | doc_json | colecao | competencia | data | descricao | ... | atualizado_em | excluido_em`

- `chave` = `colecao/id`. `versao` = inteiro que sobe a cada gravação. `doc_json` = o documento inteiro.
- **Só as 3 primeiras colunas são lidas pelo app.** As demais existem para a pessoa ler e filtrar na planilha (valores em reais, nomes legíveis).
- Texto que começa com `= + - @` leva apóstrofo quando gravado pelo conector (senão vira fórmula).
- Nada é apagado: exclusão é `excluido_em`.

Aba **Controle**: `A1='rev'`, `B1` = marca aleatória trocada a cada gravação. O app relê tudo só quando a marca mudou; no resto do tempo lê só `B1`. Isso deixa o polling (30 s com a tela aberta) barato.

Ao editar a planilha por fora (correção manual, script), mantenha o contrato: atualize `doc_json` e as colunas legíveis juntos, **some 1 à `versao`** e **troque a marca em `Controle!B1`**, senão os aparelhos não percebem a mudança.

## 4. Fila, idempotência e conflito

- **Serial:** uma operação por vez, na ordem feita. Criações seguidas de IDs novos podem ir num único `append`.
- **ID nasce no aparelho** e é o mesmo em todas as tentativas. Antes de criar, procura o ID no índice (`chave → linha, versão`); se já existe (resposta perdida, outro aparelho), não cria outra linha.
- **Edição** guarda a `versao` base em que foi feita. Ao enviar: se a versão da planilha mudou, relê a linha; se ela já contém exatamente o que ia gravar, é sucesso (gravou e a resposta se perdeu); senão é **conflito**: nada é sobrescrito e a pessoa escolhe "ficar com o da planilha" ou "gravar a minha versão".
- Excluir um ID que já não existe conta como sucesso.
- IDs duplicados na planilha bloqueiam gravação naquele registro e avisam.
- Pendência presa há mais de N minutos acende alerta fixo, com **exportar/importar pendências** (arquivo JSON) para não perder nada ao trocar de aparelho ou apagar o app.

## 5. Transportes

O shim detecta o ambiente: se `window.claude.use` existe, está no artefato e usa o **conector Google Sheets (MCP)**: `get_values`, `update_values`, `append_values`. A resposta do conector pode vir embrulhada em `content`; aceite as duas formas. Fora disso, usa a **API REST** `sheets.googleapis.com/v4/.../values` com o token OAuth, `valueInputOption=RAW`, tempo-limite (~12 s) e nova tentativa.

## 6. Login OAuth (só no PWA)

- Fluxo por **redirecionamento** (`response_type=token`), com `state` aleatório guardado no aparelho e validado na volta (recusar se não bater ou se tiver mais de 15 min).
- Token com validade de ~1 h: renovação **silenciosa** (`prompt=none`) perto de vencer; se falhar, sem alarme: o botão vira "Reconectar" e a fila espera.
- No iPhone instalado, o login pode sair para o Safari e não voltar ao app: é o ponto de maior risco; teste no aparelho.
- Client ID é público por natureza. O que protege é a planilha compartilhada só com a conta do dono. No Google Cloud, cadastre o endereço de retorno **exato** (com barra final).

## 7. Service worker

Regras (cada uma veio de uma tela branca real no iOS):
- Guarda **só** os arquivos do próprio app. Nunca intercepta nem guarda pedidos a outros domínios (API, login).
- Rede primeiro com tempo-limite (~6 s); em falha, entrega a cópia guardada.
- Nunca entregue ao Safari uma resposta **redirecionada**, de erro ou incompleta: recrie a resposta limpa (`new Response(blob)`).
- Navegação sempre cai em `index.html`.
- Cache nomeado com a versão (`cd-app-<hash>`); na ativação, apaga as versões antigas.
- Tenha uma chave de diagnóstico para rodar **sem** service worker (desregistra) e outra para religar.

## 8. Build

`tools/build.js`:
- PWA: injeta no `<head>` a CSP (`connect-src 'self' https://sheets.googleapis.com`, sem scripts de terceiros), manifest, ícones, `theme-color`, metas `apple-mobile-web-app-*`; injeta `config.js`, `shim.js` e o registro do service worker **antes** do script principal; calcula `VERSAO` = hash de app+shim+config+sw.
- Artefato: embute config (com o ID de produção vindo de argumento ou de `config.artefato.json`, fora do git) e o shim inline (escapando `</script`), e adiciona a meta `claude:search`.
- Ícones: desenhados como SVG e fotografados pelo Chromium do Playwright em 180/192/512 px (PNG opaco: o iOS não aceita transparência).
- Inserções por marcador **único**: se o marcador não existir ou repetir, o build falha.
- Estilos que só valem no PWA (ex.: ajuste do menu inferior pela barra de início do iPhone) entram no build do PWA, não no app, quando o claude.ai precisa de outro valor.

## 9. Configuração e segredos

| Item | Onde fica | Público? |
|---|---|---|
| Client ID OAuth | `public/config.js` | sim (não é segredo) |
| ID da planilha de produção (PWA) | `public/config.js` | sim; proteção é o compartilhamento |
| ID da planilha usada no artefato | argumento do build / `config.artefato.json` | fora do git |
| HTML original do artefato | `original.html` | fora do git (tem dados pessoais) |
| Nomes, descrições reais, e-mails | em lugar nenhum do código | — |

Ainda que o ID da planilha seja visível, prefira não repeti-lo em mensagens de commit nem em arquivos novos.
