/* Testes com Playwright e a API do Google Sheets simulada (tests/mock-sheets.js). Rodar: node tests/testes.js
   Nenhum dado real: a planilha é criada em memória a cada teste. */
'use strict';
const assert=require('assert');
const {chromium}=require('playwright');
const {abre,servidor,semente,esperaFila,COL,Planilha}=require('./util');

const R=[];
async function caso(nome,fn){
  if(process.env.SO&&!nome.startsWith(process.env.SO+'.'))return;
  const t0=Date.now();
  try{await fn();R.push([nome,'OK',Date.now()-t0]);console.log('✔',nome)}
  catch(e){R.push([nome,'FALHOU',Date.now()-t0,e.message]);console.log('✘',nome,'\n   ',e.stack.split('\n').slice(0,4).join('\n    '))}
}
const docsCol=(pl,col)=>pl.linhas().filter(l=>l[0].startsWith(col+'/')).map(l=>({ch:l[0],v:+l[1],d:JSON.parse(l[2])}));
const lanc=(pl,desc)=>docsCol(pl,COL).filter(x=>x.d.descricao===desc);

async function novoLancamento(pg,valor,desc){
  await pg.click('#fab');
  await pg.fill('#n-valor',valor);
  await pg.fill('#n-desc',desc);
  await pg.selectOption('#n-cat','mercado');
  await pg.selectOption('#n-pag','pix');
  await pg.click('#n-salvar');
  await pg.waitForFunction(()=>!document.getElementById('dlg-novo').open||!document.getElementById('n-erro').hidden);
}
async function abreContas(pg){await pg.click('.nav button:has-text("Contas")')}
async function abreItem(pg,desc){
  await pg.click('#v-contas button:text-is("Todas"), button:text-is("Todas") >> nth=0').catch(()=>{});
  if(!await pg.isVisible(`li:has(.c-main:has-text("${desc}")) .c-acts`))await pg.click(`.c-main:has-text("${desc}")`);
}
async function editaPrevisto(pg,desc,valor){
  await abreContas(pg);await abreItem(pg,desc);
  await pg.click('.c-acts button:has-text("Editar")');
  await pg.fill('#c-prev',valor);
  await pg.click('#f-salvar');
  await pg.waitForFunction(()=>!document.getElementById('dlg-form').open);
}

(async()=>{
  const b=await chromium.launch(),s=await servidor();
  const o={browser:b,servidor:s};

  await caso('1. Valor 3.485,80 vira 348580 centavos na planilha e aparece na tela',async()=>{
    const t=await abre(o);
    await novoLancamento(t.pg,'3.485,80','Teste valor');
    await esperaFila(t.pg);
    const x=lanc(t.pl,'Teste valor');
    assert.strictEqual(x.length,1,'deveria haver exatamente 1 linha');
    assert.strictEqual(x[0].d.realizado_c??x[0].d.previsto_c,348580);
    const lin=t.pl.linhas().find(l=>l[0]===x[0].ch);
    assert.ok(lin[10]===3485.8||lin[11]===3485.8,'coluna legível em reais = 3485.8');
    await abreContas(t.pg);await t.pg.click('button:text-is("Todas") >> nth=0');
    assert.ok(/3\.485,80/.test(await t.pg.textContent('.c-main:has-text("Teste valor")')),'valor na lista');
    assert.deepStrictEqual(t.erros,[]);await t.fecha();
  });

  await caso('2. "1,135": o campo do app monta o valor pelos dígitos (vira 11,35) e a planilha guarda exatamente 1135 centavos',async()=>{
    const t=await abre(o);
    await t.pg.click('#fab');await t.pg.fill('#n-valor','1,135');
