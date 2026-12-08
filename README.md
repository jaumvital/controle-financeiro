# Controle Financeiro — PWA

App de despesas que usa uma **planilha Google como banco de dados**. A mesma planilha serve ao artefato do claude.ai (pelo conector Google Sheets) e a este PWA (pela API do Google Sheets, com o seu login).

## Arquivos

| Caminho | O que é |
|---|---|
| `src/app.html` | O app (telas e regras), sem dados pessoais. Gerado uma vez por `tools/prepara.js`. |
| `src/shim.js` | O banco sobre a planilha: fila no aparelho, envio em série, conflitos, login. |
| `public/config.js` | Client ID, ID da planilha, endereço do app. **Público.** |
| `public/sw.js`, `public/manifest.webmanifest` | Service worker e manifesto. |
| `tools/build.js` | Gera `docs/` (publicar no GitHub Pages) e `dist/artefato/index.html`. |
| `tests/` | Testes com Playwright e a API do Sheets simulada. |

```bash
node tools/build.js          # gera docs/ e dist/artefato/
node tests/testes.js         # roda os testes (SO=5 node tests/testes.js roda só o 5)
```

## Segurança

- GitHub Pages é público: **nada de segredos ou dados reais no repositório nem no histórico**. `original.html`, `config.artefato.json` e `dist/artefato/` ficam fora do git (`.gitignore`).
- O Client ID e o ID da planilha ficam visíveis. O que protege os dados é o **compartilhamento da planilha: restrito só à sua conta**. Sem login com uma conta que tenha acesso, a API recusa.
- O service worker guarda só os arquivos do app. Pedidos à API do Google e ao login passam direto e não são guardados.
- Não há scripts de terceiros (o Google Fonts saiu; vale a fonte do sistema). A página tem CSP que só permite conectar em `sheets.googleapis.com`.
- Dados da planilha entram na tela só como texto (`textContent`), nunca como HTML.

## Planilha

Aba **Dados**: `chave | versao | doc_json | colecao | competencia | data | descricao | categoria | pagamento | tipo | previsto_R$ | realizado_R$ | situacao | atualizado_em | excluido_em`.
Só as 3 primeiras colunas são lidas pelo app; as outras existem para você ler e filtrar. **Não edite `chave`, `versao` e `doc_json` à mão.** Nada é apagado: exclusão é a marca `excluido_em`.

Aba **Controle**: `A1 = rev`, `B1` = marca trocada a cada gravação (o app só relê tudo quando ela muda).

## Roteiro de testes no iPhone

Use a **planilha de teste**. Marque ✔/✘ e anote o que viu.

**A. Safari**
1. Abra o endereço do app no Safari. Deve aparecer a faixa "Conecte-se com a sua conta Google".
2. Toque em **Conectar com Google**, escolha o seu Gmail e aceite. Se aparecer "O Google não verificou este app", toque em *Avançado → Acessar (não seguro)*: é esperado em modo Teste.
3. De volta ao app: a faixa some e os dados da planilha aparecem.
4. Crie um lançamento de **3.485,80**. Abra a planilha no computador: a linha deve aparecer em segundos, com `realizado_R$` (ou `previsto_R$`) = 3485,8.
5. Edite o valor duas vezes seguidas e depois exclua. Na planilha deve haver **uma** linha, com `excluido_em` preenchido.

**B. App instalado**
6. Safari → Compartilhar → **Adicionar à Tela de Início**. Confira o ícone e o nome "Despesas".
7. Abra pelo ícone (sem barra do Safari). Se pedir login de novo, conecte. **Anote se, depois do login, você volta para o app instalado ou cai no Safari**: esse é o ponto de maior risco no iOS.
8. Confira se o menu inferior e o botão + estão em posição correta (não cobertos nem flutuando).

**C. Reconexão**
9. Deixe o app aberto (ou volte a ele) depois de **mais de 1 hora** do login. Faça uma alteração: deve aparecer "Sua sessão do Google expirou" com o botão **Reconectar** e o aviso de que a alteração está guardada no aparelho.
10. Toque em Reconectar, faça o login: a alteração deve chegar à planilha sem você digitar de novo.

**D. Modo avião**
11. Ative o modo avião. Crie 2 lançamentos e edite 1. A faixa deve dizer que estão guardados no aparelho.
12. **Feche o app por completo** (deslize para cima) e abra de novo, ainda em modo avião. Os lançamentos devem continuar na tela.
13. Desative o modo avião e volte ao app. Em até ~30 s (ou ao tocar em Tentar agora) tudo deve chegar à planilha, **sem linhas duplicadas**.

**E. Conflito (opcional)**
14. Em modo avião, mude o valor de um lançamento no app. No computador, mude o mesmo lançamento pelo artefato. Saia do modo avião: o app deve mostrar **Conflito** com as duas versões e os botões *Ficar com o da planilha* / *Gravar a minha versão*.
