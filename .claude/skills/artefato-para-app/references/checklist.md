# Checklists

## Antes do primeiro push (repositório público)

- [ ] `.gitignore` com: HTML original do artefato, config do artefato (ID de produção), `dist/artefato/`, `node_modules/`, resultados de teste.
- [ ] `grep` no que vai ser commitado por: nomes de pessoas, e-mails, descrições reais de gastos/itens, IDs de planilha que não deveriam estar ali, tokens.
- [ ] Nenhum script ou fonte de terceiros (CDN, Google Fonts). Fonte do sistema.
- [ ] CSP restrita no PWA; `connect-src` só para a API do banco.
- [ ] Dados do banco só via `textContent`.
- [ ] Planilha de produção compartilhada **só** com a conta do dono. Use uma planilha de teste para os testes no aparelho.
- [ ] OAuth no Google Cloud: tipo "Aplicativo da Web", origem e endereço de retorno exatos. Em modo Teste, o aviso "Google não verificou este app" é esperado.
- [ ] README com o que é público, o que protege os dados e o formato da planilha ("não edite chave/versao/doc_json à mão").

## Roteiro no iPhone (com a planilha de teste)

A. **Safari:** abrir o endereço → faixa "Conecte-se" → login → dados aparecem → criar um registro com valor quebrado (ex.: 3.485,80) → conferir a linha na planilha em segundos → editar duas vezes e excluir → uma linha só, com `excluido_em`.

B. **App instalado:** Compartilhar → Adicionar à Tela de Início → abrir pelo ícone → login (anotar se volta ao app ou cai no Safari) → menu inferior e botão + na posição certa → barra de status no tom do cabeçalho.

C. **Sessão vencida:** depois de mais de 1 h, alterar algo → aviso de sessão expirada com Reconectar e a alteração guardada → reconectar → chega à planilha sem redigitar.

D. **Modo avião:** criar 2 e editar 1 → fechar o app por completo → abrir ainda offline (dados continuam) → voltar a rede → tudo chega, sem duplicar.

E. **Conflito:** editar offline no app e editar o mesmo registro pelo artefato → ao voltar, o app pergunta qual versão manter.

## A cada publicação no site

- [ ] Testes verdes sobre o `docs/` recém-gerado.
- [ ] OK explícito da pessoa para enviar à `main` (vale só para esta publicação).
- [ ] `main` só avança para o branch (sem divergência; se divergir, pare e pergunte).
- [ ] Depois do push, a versão do service worker servida pelo site é igual à local.
- [ ] Avisar: fechar e reabrir o app instalado; se a cor da barra de status mudou, pode ser preciso reinstalar o atalho.
