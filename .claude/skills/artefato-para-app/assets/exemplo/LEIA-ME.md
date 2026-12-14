# Arquivos do projeto de origem (controle financeiro pessoal)

Copiados do repositório real, sem dados pessoais. Servem de referência: adapte nomes de abas, colunas, coleções e textos ao app novo.

| Arquivo | O que mostra |
|---|---|
| `shim.js` | Banco sobre Google Sheets com a interface do artefato: fila no aparelho, envio serial, idempotência, conflito, conector MCP × API REST, login OAuth, faixa de sincronização, exportar/importar pendências, Face ID. |
| `sw.js` | Service worker à prova de tela branca no iOS. |
| `build.js` | Uma fonte → `docs/` (PWA) e `dist/artefato/index.html`; CSP, ícones, versão por hash. |
| `prepara.js` | Limpeza única do HTML do artefato, com substituições que exigem trecho único. Os trechos são específicos do app de origem. |
| `mock-sheets.js` | Simulador da API do Google Sheets em memória, com falhas programáveis. |
| `util.js` | Servidor local, abertura do app no Playwright com token falso e espera da fila. |
| `testes-inicio.js` | Começo do arquivo de testes: runner `caso()` e helpers de interação. |
