# Armadilhas reais e a correção de cada uma

## claude.ai × PWA

- **`confirm`/`alert`/`prompt` não funcionam no artefato.** Confirme na própria página (botão que pede um segundo toque com prazo).
- **O artefato roda num iframe** com barra própria do claude.ai: medidas como a folga do menu inferior diferem do PWA. Detecte o iframe desde o primeiro instante (sem "piscada") e coloque o estilo exclusivo do PWA no build do PWA.
- **Publicar o artefato a partir de um arquivo que não foi atualizado**: se o comando que copia o build falhar ou for bloqueado, a publicação "dá certo" com o arquivo velho. Antes de dizer que está no ar, confira que o arquivo publicado contém algo da mudança (hash igual ao local ou `grep`).
- Mantenha o artefato original intacto quando a pessoa pedir uma versão nova lado a lado: publique num artefato novo.

## Campos de valor (dinheiro)

- Máscara "dígitos entram pela direita" (digitar `1000` dá `10,00`) é comum em app de banco, mas surpreende quem espera `1.000`. Se a pessoa reclamar de valor errado, verifique isso primeiro e explique.
- **Ouvintes de `input` no `document` rodam depois dos ouvintes do próprio campo.** Se uma tela recalcula um total lendo o campo no próprio `input`, ela lê o valor ainda não formatado (que pode ser ilegível e virar zero). Leia num `setTimeout(...,0)`. Esse bug fez uma fatura ser paga só com parte do valor.
- Valores sempre em centavos inteiros; converter para reais só para exibir.

## Ações em cascata e desfazer

- Se pagar um item confirma outros junto (ex.: pagar a fatura confirma as compras previstas dela), **registre no item principal quais foram confirmados** e faça o desfazer devolvê-los. Sem isso, o desfazer deixa dados meio alterados e a tela seguinte não oferece mais o campo para corrigir.
- Dados gravados por uma versão com bug não têm esse registro: corrija-os à parte e diga isso à pessoa.

## iPhone / iOS

- **Service worker** que entrega resposta redirecionada ou de erro na navegação → tela branca no app instalado. Ver regras em `arquitetura.md` §7.
- **Pedidos pendurados ao voltar ao app** (iOS congela a página em segundo plano): ao voltar à tela, refaça o pedido em andamento; tempo-limite de ~12 s com nova tentativa rápida.
- **Barra de status:** com `viewport-fit=cover`, a área da hora mostra o fundo do `html`. Pinte `html` e uma faixa fixa da altura de `env(safe-area-inset-top)` no mesmo tom do cabeçalho, e use `theme-color` igual. Gradientes com manchas no topo do cabeçalho criam emenda visível com essa faixa.
- O iOS **esmaece a faixa logo abaixo da barra de status**: no app instalado (`display-mode: standalone`), dê mais respiro no topo do cabeçalho para o texto não cair nela. O Chromium não reproduz isso: diga que não foi testado.
- `position: sticky` não funciona se um ancestral tem `overflow` diferente de `visible` (ex.: `overflow-x:hidden` no `body`).
- O iPhone guarda a cor/ícone do atalho de quando foi instalado: mudanças de `theme-color` podem exigir reinstalar o atalho.
- Para ver mudanças, o app instalado precisa ser fechado por completo e reaberto.

## Layout

- Elementos com `padding` e `width:100%` sem `box-sizing:border-box` estouram a largura e "descentralizam" no celular. Botões herdam estilos globais (borda, raio, sombra): zere explicitamente nos componentes que imitam lista.
- Rótulos numéricos soltos em gráficos confundem; títulos longos cortados escondem informação. Mostre detalhe ao tocar e faça o número principal encolher até caber.
- Telas de computador não são telas de celular esticadas: no computador, monte um painel com o que importa (números do período com o contexto do ano, o que pede ação, comparação com o padrão) e recolha as tabelas detalhadas.

## Dados de produção

- **Não altere a planilha de produção sem autorização explícita da pessoa.** Ao corrigir: leia a linha antes, mude `doc_json` e colunas legíveis juntos, some 1 à `versao`, troque a marca em `Controle!B1`, releia a linha para confirmar e conte à pessoa o que mudou (inclusive que não aparece no histórico do app).
- Ao testar fluxos novos, prefira a planilha de teste. Testes feitos pela pessoa em produção com uma versão com bug deixam dados para corrigir.

## Processo

- Leitores de imagem guardam cópia pelo nome do arquivo: use nomes novos a cada rodada de screenshots.
- Comandos de verificação em laço (`while sleep`) em segundo plano podem rodar para sempre: limite as tentativas.
- Publicar no site (push para a `main`) é ação externa: peça OK a cada vez, mesmo que a pessoa tenha aprovado a anterior.
