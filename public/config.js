/* Configuração pública do PWA. Tudo aqui fica VISÍVEL na internet (GitHub Pages): nada de senhas ou segredos.
   - clientId: "ID do cliente" OAuth do Google Cloud (tipo Aplicativo da Web). Não é segredo.
   - spreadsheetId: ID da planilha (o trecho entre /d/ e /edit no endereço). A proteção é o compartilhamento da planilha:
     deixe-a restrita só à sua conta.
   - redirectUri: endereço EXATO do app, igual ao cadastrado no Google Cloud (com a barra final).
   - titularPadrao: nome do titular preferido ao sugerir o cartão no mapeamento de faturas (opcional). */
window.CD_CONFIG={
  clientId:'876167832473-m6c5t36htg2mo7ucvceov8nj62qupt24.apps.googleusercontent.com',
  spreadsheetId:'15IwrezW8EVb5RchusUYY3hMaOIh0iXXnmuSufJ_0KZg',
  redirectUri:'https://jaumvital.github.io/controle-financeiro/',
  scope:'https://www.googleapis.com/auth/spreadsheets',
  titularPadrao:'',
  intervaloLeitura:30000
};
