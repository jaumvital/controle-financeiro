# Testes

## Montagem

- **Playwright** (Chromium) contra a pasta `docs/` servida por um servidor HTTP local de poucas linhas (`assets/exemplo/util.js`). O servidor troca o `config.js` por um de teste.
- **Simulador da API do banco em memória** (`assets/exemplo/mock-sheets.js`): implementa `values.get/update/append` sobre abas em memória e intercepta `sheets.googleapis.com` com `context.route`. Falhas programáveis: rede caída, **resposta perdida depois de gravar**, 401 (token vencido), 500.
- Token falso posto no `localStorage` antes de abrir; espere `CDSync.estado().fase==='ok'` antes de agir e `CDSync._fila().length===0` para confirmar envio.
- Cada teste cria sua planilha em memória. **Nenhum dado real** nos testes.
- Um runner simples (`caso(nome, fn)`) com filtro por número (`SO=5 node tests/testes.js`) ajuda a depurar um caso instável.

## Casos mínimos (adapte os nomes ao app)

1. Valor digitado vira o inteiro certo em centavos na planilha e aparece igual na tela.
2. Formato de número ambíguo (ex.: `1,135`) é tratado de forma previsível.
3. Excluir deixa a linha com `excluido_em` (exclusão lógica); excluir ID inexistente é sucesso.
4. Duas edições seguidas do mesmo registro chegam em ordem, sem conflito.
5. **Resposta perdida depois de gravar**: criação não duplica e edição não vira conflito.
6. Recarregar com fila pendente e sem acesso ao banco: nada se perde e envia ao voltar.
7. Conflito: registro mudou na planilha depois da edição pendente → pergunta, não sobrescreve; resolver pelos dois caminhos.
8. IDs duplicados na planilha: avisa e não grava naquele registro.
9. Token vencido (401): mostra Reconectar, guarda a fila e retoma após novo login com `state` válido.
10. **Segurança:** nenhum pedido a domínios além da API; dados da planilha com `<img onerror>` aparecem como texto.
11. Service worker: abre sem internet e não guarda respostas da API.
12. **Artefato:** o mesmo shim funciona com um `window.claude` falso que imita o conector MCP.
13. Pendência presa: alerta fixo; exportar e importar num app novo sem duplicar.
14. Leitura lenta isolada, sem pendências, não acende alarme.
15. Recursos do aparelho que existirem (renovação silenciosa de login, bloqueio por Face ID/WebAuthn, layout do app instalado).

Quando um teste fica instável (passa e falha), trate como bug até provar o contrário: no projeto de origem, um teste "instável" revelou um campo que roubava o foco em menos de 30 ms.

## Além dos testes: olhar a tela

Testes não pegam layout. A cada mudança visual:
- crie sementes de dados de exemplo variadas (vários cartões/categorias, meses passados e futuros, valores negativos, textos longos);
- tire screenshot a 390 px (celular) e ≥1280 px (computador), com a tela rolada quando o problema for de cabeçalho fixo;
- simule recursos do aparelho que o Chromium não tem (ex.: área segura do iPhone, injetando `padding-top` e a altura da barra) e diga à pessoa o que não deu para testar (Safari/iOS de verdade).

Para reproduzir um bug relatado pela pessoa, monte uma semente com o cenário exato dela (mês, cartão, valores) e repita os passos dela no Playwright antes de corrigir.
