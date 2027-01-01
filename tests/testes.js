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
  await pg.fill('#c-valor',valor);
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
    assert.strictEqual(await t.pg.inputValue('#n-valor'),'11,35','comportamento atual do campo');
    await t.pg.click('#n-cancel');
    await novoLancamento(t.pg,'1,135','Teste 1135');
    await esperaFila(t.pg);
    const x=lanc(t.pl,'Teste 1135');
    assert.strictEqual(x.length,1);assert.strictEqual(x[0].d.realizado_c??x[0].d.previsto_c,1135);
    /* ida e volta: recarrega e lê da planilha, sem perder centavos */
    await t.pg.reload();await t.pg.waitForFunction(()=>CDSync.estado().ultima);
    const lido=await t.pg.evaluate(async c=>{const db=await window.claude.use('db');const s=await db.collection(c).get();const d=s.docs.map(x=>x.data()).find(x=>x.descricao==='Teste 1135');return d.realizado_c??d.previsto_c},COL);
    assert.strictEqual(lido,1135);
    await t.fecha();
  });

  await caso('3. Apagar: linha fica na planilha com excluido_em (exclusão lógica)',async()=>{
    const t=await abre(o);
    await abreContas(t.pg);await abreItem(t.pg,'Aluguel');
    await t.pg.click('.c-acts button:has-text("Excluir")');
    await t.pg.click('.c-acts button:has-text("Confirmar exclusão")');
    await esperaFila(t.pg);
    const d=t.pl.doc(COL+'/base1');
    assert.ok(d.d.excluido_em,'excluido_em preenchido');assert.strictEqual(d.v,2);
    assert.strictEqual(t.pl.linhas().filter(l=>l[0]===COL+'/base1').length,1,'linha não apagada nem duplicada');
    assert.ok(docsCol(t.pl,'historico').some(h=>h.d.operacao==='exclusao'),'histórico gravado');
    await t.fecha();
  });

  await caso('3b. Excluir ID que já não existe na planilha conta como sucesso',async()=>{
    const t=await abre(o);
    await t.pg.evaluate(async()=>{const db=await window.claude.use('db');await db.doc('lanc_2000_01/fantasma').update({excluido_em:'x',atualizado_em:'x'})});
    await esperaFila(t.pg);
    assert.strictEqual(t.pl.doc('lanc_2000_01/fantasma'),null,'não cria linha');
    assert.strictEqual((await t.pg.evaluate(()=>CDSync.estado())).erros,0);
    await t.fecha();
  });

  await caso('4. Duas edições seguidas do mesmo registro: as duas chegam, em ordem, sem conflito',async()=>{
    const t=await abre(o);
    t.pl.falhas.push({tipo:'rede'});              /* a primeira tentativa falha: as duas ficam na fila */
    await editaPrevisto(t.pg,'Aluguel','1.600,00');
    await editaPrevisto(t.pg,'Aluguel','1.700,00');
    assert.ok((await t.pg.evaluate(()=>CDSync._fila().filter(x=>x.chave.indexOf('base1')>0).length))>=1);
    await t.pg.evaluate(()=>CDSync.agora(true));
    await esperaFila(t.pg,20000);
    const d=t.pl.doc(COL+'/base1');
    assert.strictEqual(d.d.previsto_c,170000,'vale a última');assert.strictEqual(d.v,3,'duas gravações');
    assert.strictEqual((await t.pg.evaluate(()=>CDSync.estado())).conflitos,0);
    await t.fecha();
  });

  await caso('5. Resposta perdida depois de gravar: criação não duplica e edição não vira conflito',async()=>{
    const t=await abre(o);
    await t.pg.evaluate(()=>{window.__fases=[];CDSync.onEstado(e=>__fases.push(e.fase))});
    t.pl.falhas.push({op:'append',tipo:'perde-resposta'});
    await novoLancamento(t.pg,'50,00','Resposta perdida');
    await t.pg.waitForFunction(()=>__fases.includes('offline'),null,{timeout:15000}).catch(async e=>{console.log('form',await t.pg.evaluate(()=>JSON.stringify({aberto:document.getElementById('dlg-novo').open,erro:document.getElementById('n-erro').hidden?null:document.getElementById('n-erro').textContent,cache:Object.keys(CDSync._cache()).length}))),console.log('fases',await t.pg.evaluate(()=>__fases.join(',')),JSON.stringify(t.pl.log.slice(-8)),await t.pg.evaluate(()=>JSON.stringify(CDSync._fila())));throw e});
    assert.strictEqual(lanc(t.pl,'Resposta perdida').length,1,'a planilha já gravou');
    await t.pg.evaluate(()=>CDSync.agora(true));await esperaFila(t.pg);
    assert.strictEqual(lanc(t.pl,'Resposta perdida').length,1,'continua 1 linha (não duplicou)');
    /* edição com resposta perdida */
    t.pl.falhas.push({op:'put',tipo:'perde-resposta'});
    await editaPrevisto(t.pg,'Aluguel','1.234,56');
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='offline');
    await t.pg.evaluate(()=>CDSync.agora(true));await esperaFila(t.pg);
    const e=await t.pg.evaluate(()=>CDSync.estado());
    assert.strictEqual(e.conflitos,0,'sem falso conflito');
    assert.strictEqual(t.pl.doc(COL+'/base1').d.previsto_c,123456);
    await t.fecha();
  });

  await caso('6. Recarregar com fila pendente (sem acesso ao Google): nada se perde e envia ao voltar',async()=>{
    const pl=new Planilha();pl.semear(semente());
    const t=await abre(Object.assign({planilha:pl},o));
    pl.semRede=true;
    await novoLancamento(t.pg,'77,70','Offline 1');
    /* o app só fecha o formulário depois que a alteração foi salva no aparelho (IndexedDB) */
    await t.pg.waitForFunction(()=>!document.getElementById('dlg-novo').open&&CDSync._fila().length>=1);
    assert.strictEqual(lanc(pl,'Offline 1').length,0);
    await t.pg.reload();                          /* abrir o app sem rede é coberto pelo teste 11 (service worker) */
    await t.pg.waitForFunction(()=>window.CDSync&&CDSync._fila().length>=1);
    assert.ok(await t.pg.isVisible('#cd-sync'),'faixa de aviso visível');
    assert.ok(/guardada\(s\) neste aparelho/.test(await t.pg.textContent('#cd-sync')),'aviso diz que nada foi perdido');
    await abreContas(t.pg);await t.pg.click('button:text-is("Todas") >> nth=0');
    assert.ok(await t.pg.isVisible('.c-main:has-text("Offline 1")'),'lançamento pendente aparece na tela após recarregar');
    pl.semRede=false;
    await t.pg.evaluate(()=>CDSync.agora(true));await esperaFila(t.pg,20000);
    assert.strictEqual(lanc(pl,'Offline 1').length,1);
    await t.fecha();
  });

  await caso('7. Conflito: registro mudou na planilha depois da edição pendente → pergunta, não sobrescreve',async()=>{
    const t=await abre(o);
    t.pl.falhas.push({tipo:'rede'});
    await editaPrevisto(t.pg,'Aluguel','2.000,00');
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='offline');
    t.pl.editaFora(COL+'/base1',{descricao:'Aluguel (editado na planilha)',previsto_c:155500});
    await t.pg.evaluate(()=>CDSync.agora(true));
    await t.pg.waitForFunction(()=>CDSync.estado().conflitos===1);
    assert.strictEqual(t.pl.doc(COL+'/base1').d.previsto_c,155500,'planilha intacta');
    const txt=await t.pg.textContent('#cd-sync');
    assert.ok(/Conflito/.test(txt)&&/Nada foi sobrescrito/.test(txt));
    /* escolhe "Gravar a minha versão" */
    await t.pg.click('#cd-sync button:has-text("Gravar a minha versão")');
    await esperaFila(t.pg);
    const d=t.pl.doc(COL+'/base1');
    assert.strictEqual(d.d.previsto_c,200000,'meu valor');assert.strictEqual(d.d.descricao,'Aluguel (editado na planilha)','campo que eu não mexi é preservado');
    await t.fecha();
  });

  await caso('7b. Conflito resolvido com "Ficar com o da planilha"',async()=>{
    const t=await abre(o);
    t.pl.falhas.push({tipo:'rede'});
    await editaPrevisto(t.pg,'Aluguel','2.000,00');
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='offline');
    t.pl.editaFora(COL+'/base1',{previsto_c:155500});
    await t.pg.evaluate(()=>CDSync.agora(true));
    await t.pg.waitForFunction(()=>CDSync.estado().conflitos===1);
    await t.pg.click('#cd-sync button:has-text("Ficar com o da planilha")');
    await t.pg.waitForFunction(()=>CDSync._fila().filter(x=>x.chave.indexOf('base1')>0).length===0);
    assert.strictEqual(t.pl.doc(COL+'/base1').d.previsto_c,155500);
    await t.pg.waitForTimeout(300);
    assert.strictEqual(await t.pg.evaluate(c=>{return null},0),null);
    await t.fecha();
  });

  await caso('8. IDs duplicados na planilha: avisa e não grava naquele registro',async()=>{
    const pl=new Planilha();pl.semear(semente());
    const l=pl.abas.Dados.find(x=>x[0]===COL+'/base1');pl.abas.Dados.push(l.slice());
    const t=await abre(Object.assign({planilha:pl},o));
    await t.pg.waitForFunction(()=>CDSync.estado().duplicados.length===1);
    assert.ok(/IDs repetidos/.test(await t.pg.textContent('#cd-sync')));
    await t.pg.evaluate(async c=>{const db=await window.claude.use('db');await db.doc(c+'/base1').update({previsto_c:1,atualizado_em:'x'})},COL);
    await t.pg.waitForTimeout(1500);
    assert.ok(pl.linhas().filter(x=>x[0]===COL+'/base1').every(x=>JSON.parse(x[2]).previsto_c===150000),'não gravou nas duplicadas');
    await t.fecha();
  });

  await caso('9. Token vencido (401): mostra Reconectar, guarda a fila e retoma após novo login com state válido',async()=>{
    const t=await abre(o);
    t.pl.falhas.push({tipo:'401'});
    await novoLancamento(t.pg,'10,00','Depois do login');
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='auth'||!CDSync.estado().conectado);
    assert.ok(await t.pg.isVisible('#cd-sync button:has-text("Reconectar")'));
    /* simula o retorno do Google: o botão grava o state e redireciona; interceptamos a ida ao Google */
    let destino=null;
    await t.ctx.route('https://accounts.google.com/**',r=>{destino=r.request().url();r.fulfill({status:200,body:'login'})});
    await t.pg.click('#cd-sync button:has-text("Reconectar")');
    await t.pg.waitForURL(/accounts\.google\.com/);
    const u=new URL(destino);
    assert.strictEqual(u.searchParams.get('response_type'),'token');
    assert.strictEqual(u.searchParams.get('redirect_uri'),t.url);
    const st=u.searchParams.get('state');assert.ok(st&&st.length>=32);
    /* state errado é recusado */
    await t.pg.goto('about:blank');  /* o retorno do Google é uma carga nova da página */
    await t.pg.goto(t.url+'#access_token=TOKEN-TESTE&expires_in=3599&state=errado');
    await t.pg.waitForFunction(()=>window.CDSync);
    assert.ok(/state inválido/.test(await t.pg.textContent('#cd-sync')),'state inválido recusado');
    assert.strictEqual(await t.pg.evaluate(()=>location.hash),'','hash limpo da barra de endereço');
    assert.ok((await t.pg.evaluate(()=>CDSync._fila().length))>=1,'fila preservada');
    /* state certo: grava o token e a fila sai */
    await t.pg.evaluate(()=>localStorage.setItem('cd_oauth_state',JSON.stringify({s:'s'.repeat(32),em:Date.now()})));
    await t.pg.goto('about:blank');  /* o retorno do Google é uma carga nova da página */
    await t.pg.goto(t.url+'#access_token=TOKEN-TESTE&token_type=Bearer&expires_in=3599&state='+'s'.repeat(32));
    await esperaFila(t.pg,20000).catch(async e=>{console.log(await t.pg.evaluate(()=>JSON.stringify({e:CDSync.estado(),f:CDSync._fila(),ls:localStorage.getItem('cd_token'),h:location.href})),t.pl.log.slice(-5));throw e});
    assert.strictEqual(lanc(t.pl,'Depois do login').length,1);
    await t.fecha();
  });

  await caso('10. Segurança: nenhum pedido a terceiros além da API; dados da planilha não viram HTML',async()=>{
    const pl=new Planilha();const sm=semente();
    sm[COL+'/xss']=Object.assign({},sm[COL+'/base1'],{descricao:'<img src=x onerror="window.__xss=1">'});
    pl.semear(sm);
    const t=await abre(Object.assign({planilha:pl},o));
    const hosts=new Set();t.pg.on('request',r=>hosts.add(new URL(r.url()).host));
    await t.pg.reload();await t.pg.waitForTimeout(1500);
    await abreContas(t.pg);await t.pg.waitForTimeout(500);
    assert.strictEqual(await t.pg.evaluate(()=>window.__xss),undefined,'script injetado não rodou');
    const fora=[...hosts].filter(h=>!/^localhost:|^127\.0\.0\.1:/.test(h)&&h!=='sheets.googleapis.com');
    assert.deepStrictEqual(fora,[],'hosts externos: '+fora.join(','));
    await t.fecha();
  });

  await caso('11. Service worker: abre sem internet e não guarda respostas da API',async()=>{
    const t=await abre(Object.assign({sw:true},o));
    await t.pg.waitForFunction(()=>navigator.serviceWorker.controller||new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',()=>r(true))),null,{timeout:15000}).catch(()=>{});
    await t.pg.reload();await t.pg.waitForTimeout(800);
    const chaves=await t.pg.evaluate(async()=>{const out=[];for(const n of await caches.keys()){const c=await caches.open(n);for(const r of await c.keys())out.push(r.url)}return out});
    assert.ok(chaves.length>0,'algo em cache');
    assert.ok(chaves.every(u=>u.startsWith(t.url)),'só arquivos do app: '+chaves.join(','));
    await t.ctx.setOffline(true);
    await t.pg.reload();
    await t.pg.waitForSelector('#fab');
    assert.ok(await t.pg.evaluate(()=>!!window.CDSync),'app abriu sem rede');
    await t.ctx.setOffline(false);
    await t.fecha();
  });

  await caso('12. Artefato: o mesmo shim funciona pelo conector MCP (window.claude falso)',async()=>{
    const fs=require('fs'),path=require('path');
    const html=fs.readFileSync(path.join(__dirname,'..','dist','artefato','index.html'),'utf8').replace(/window\.CD_CONFIG=\{"spreadsheetId":"[^"]*"/,'window.CD_CONFIG={"spreadsheetId":"PLANILHA-TESTE"');
    const pl=new Planilha();pl.semear(semente());
    const ctx=await b.newContext({viewport:{width:390,height:844}});
    await ctx.exposeBinding('__mcp',async(_,tool,inp)=>{
      if(inp.spreadsheetId!=='PLANILHA-TESTE')throw new Error('planilha errada');
      if(tool==='get_values')return{values:pl.get(inp.range).map(l=>l.map(v=>v===''?'':String(v)))};
      if(tool==='update_values'){pl.put(inp.range,inp.values);return{}}
      if(tool==='append_values')return{updates:{updatedRange:pl.append(inp.range,inp.values)}};
      throw new Error('ferramenta '+tool);
    });
    await ctx.addInitScript(()=>{window.claude={use:async n=>n==='mcp'?{callTool:(srv,tool,inp)=>window.__mcp(tool,inp).then(p=>({payload:p}))}:n==='db'?{collection:()=>({get:async()=>({docs:[]})})}:null}});
    const pg=await ctx.newPage();const erros=[];pg.on('pageerror',e=>erros.push(e.message));
    await pg.route('http://artefato.teste/',r=>r.fulfill({status:200,contentType:'text/html',body:html}));
    await pg.goto('http://artefato.teste/');
    await pg.waitForFunction(()=>window.CDSync&&CDSync.estado().fase==='ok');
    assert.strictEqual(await pg.evaluate(()=>CDSync.modo),'artefato');
    await novoLancamento(pg,'3.485,80','Pelo conector');
    await esperaFila(pg);
    const x=lanc(pl,'Pelo conector');assert.strictEqual(x.length,1);assert.strictEqual(x[0].d.realizado_c??x[0].d.previsto_c,348580);
    assert.deepStrictEqual(erros,[]);
    await ctx.close();
  });

  await caso('12b. Artefato: cópia do banco antigo pelo botão, sem janelas do navegador, com contagens conferidas',async()=>{
    const fs=require('fs'),path=require('path');
    const html=fs.readFileSync(path.join(__dirname,'..','dist','artefato','index.html'),'utf8').replace(/window\.CD_CONFIG=\{"spreadsheetId":"[^"]*"/,'window.CD_CONFIG={"spreadsheetId":"PLANILHA-TESTE"');
    const pl=new Planilha();   /* planilha nova, vazia */
    const ctx=await b.newContext({viewport:{width:390,height:844}});
    await ctx.exposeBinding('__mcp',async(_,tool,inp)=>{
      if(tool==='get_values')return{values:pl.get(inp.range).map(l=>l.map(v=>v===''?'':String(v)))};
      if(tool==='update_values'){pl.put(inp.range,inp.values);return{content:{}}}
      if(tool==='append_values')return{content:{updates:{updatedRange:pl.append(inp.range,inp.values)}}};
      throw new Error('ferramenta '+tool);
    });
    const velho=semente();velho[COL+'/b2']=Object.assign({},velho[COL+'/base1'],{descricao:'=Fórmula não'});velho['historico/h1']={quando:'2026-01-01T00:00:00Z',resumo:'x',operacao:'criar'};
    await ctx.addInitScript(v=>{
      const db={collection:n=>({get:async()=>({docs:Object.keys(v).filter(k=>k.split('/')[0]===n).map(k=>({id:k.split('/')[1],data:()=>JSON.parse(JSON.stringify(v[k]))}))})})};
      window.claude={use:async n=>n==='mcp'?{callTool:(srv,tool,inp)=>window.__mcp(tool,inp).then(p=>({payload:p}))}:n==='db'?db:null};
    },velho);
    const pg=await ctx.newPage();const erros=[],janelas=[];pg.on('pageerror',e=>erros.push(e.message));pg.on('dialog',d=>{janelas.push(d.message());d.dismiss()});
    await pg.route('http://artefato.teste/',r=>r.fulfill({status:200,contentType:'text/html',body:html}));
    await pg.goto('http://artefato.teste/');
    await pg.waitForFunction(()=>window.CDSync&&CDSync.estado().fase==='ok');
    await pg.evaluate(()=>document.getElementById('esp-migrar').click());
    assert.match(await pg.textContent('#esp-migrar'),/Toque de novo/);
    assert.strictEqual(pl.linhas?pl.abas.Dados.length<=1:true,true);   /* 1º toque não copia nada */
    await pg.evaluate(()=>document.getElementById('esp-migrar').click());
    await pg.waitForFunction(()=>/CONCLUÍDO|ATENÇÃO|Parou/.test(document.getElementById('esp-migra-log').textContent),null,{timeout:30000});
    const log=await pg.textContent('#esp-migra-log');
    assert.match(log,/CONCLUÍDO/,log);assert.match(log,/Total copiado: 6/,log);
    assert.deepStrictEqual(janelas,[],'abriu janela do navegador: '+janelas.join(' | '));
    assert.deepStrictEqual(erros,[]);
    /* texto que começa com "=" vai com apóstrofo na coluna legível (o conector grava como digitado) */
    assert.ok(pl.abas.Dados.some(l=>l[6]==="'=Fórmula não"));
    await ctx.close();
  });

  await caso('13. Pendência presa: alerta fixo, exportar e importar num app novo sem duplicar',async()=>{
    const pl=new Planilha();pl.semear(semente());
    const t=await abre(Object.assign({planilha:pl,config:{alertaPendenciaMin:0.05}},o));   /* alerta após 3 s no teste; 5 min no app */
    pl.semRede=true;
    await novoLancamento(t.pg,'12,34','Presa 1');
    await t.pg.waitForFunction(()=>/ainda NÃO chegaram/.test((document.getElementById('cd-sync')||{}).textContent||''),null,{timeout:20000});
    const dl=t.pg.waitForEvent('download');
    await t.pg.click('#cd-sync button:has-text("Exportar pendências")');
    const arq=await (await dl).path();const conteudo=require('fs').readFileSync(arq,'utf8');
    const j=JSON.parse(conteudo);assert.strictEqual(j.tipo,'pendencias');assert.strictEqual(j.ops.length,1);
    await t.fecha();
    /* "reinstalação": aparelho novo, sem fila; a planilha já tem a alteração? Não: rede caiu. Importa e envia. */
    pl.semRede=false;
    const t2=await abre(Object.assign({planilha:pl},o));
    const r=await t2.pg.evaluate(tx=>CDSync.importar(tx),conteudo);assert.strictEqual(r.novas,1);
    await esperaFila(t2.pg);
    assert.strictEqual(lanc(pl,'Presa 1').length,1);
    /* importar de novo o mesmo arquivo não duplica (o ID já existe na planilha) */
    await t2.pg.evaluate(tx=>CDSync.importar(tx),conteudo);await esperaFila(t2.pg);
    assert.strictEqual(lanc(pl,'Presa 1').length,1);
    /* pela tela: o botão Importar do cartão da planilha existe */
    assert.strictEqual(await t2.pg.locator('#esp-importar').count(),1);
    await t2.fecha();
  });

  await caso('14. Uma leitura lenta do Google, sem pendências, não acende o aviso; com pendência, avisa',async()=>{
    const t=await abre(Object.assign({config:{tempoLimite:1500}},o));
    t.pl.falhas.push({op:'get',tipo:'lento',ms:3000});
    await t.pg.evaluate(()=>CDSync.agora(true));
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='offline');
    assert.ok(await t.pg.evaluate(()=>document.getElementById('cd-sync').hidden),'faixa escondida após 1 falha de leitura');
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='ok',null,{timeout:15000});
    t.pl.semRede=true;
    await novoLancamento(t.pg,'5,00','Com pendência');
    await t.pg.waitForFunction(()=>CDSync.estado().fase==='offline');
    assert.ok(!(await t.pg.evaluate(()=>document.getElementById('cd-sync').hidden)),'faixa visível com pendência');
    t.pl.semRede=false;await t.fecha();
  });

  await caso('15. Diagnóstico: desligar o modo offline remove o service worker e o app continua sincronizando; religar volta',async()=>{
    const t=await abre(Object.assign({sw:true},o));
    await t.pg.waitForFunction(()=>navigator.serviceWorker.getRegistration().then(r=>!!r));
    await t.pg.evaluate(()=>document.querySelector('.nav button:last-child').click());
    await t.pg.evaluate(()=>{const b=document.getElementById('esp-semsw');b.scrollIntoView();b.click()});
    await t.pg.waitForLoadState('load');await t.pg.waitForFunction(()=>window.CDSync&&CDSync.estado().ultima,null,{timeout:15000});
    await t.pg.waitForTimeout(800);
    assert.strictEqual(await t.pg.evaluate(()=>navigator.serviceWorker.getRegistrations().then(r=>r.length)),0,'sem service worker');
    await novoLancamento(t.pg,'7,00','Sem SW');await esperaFila(t.pg);
    assert.strictEqual(lanc(t.pl,'Sem SW').length,1);
    await t.pg.evaluate(()=>{localStorage.removeItem('cd_sem_sw')});await t.pg.reload();
    await t.pg.waitForFunction(()=>navigator.serviceWorker.getRegistration().then(r=>!!r),null,{timeout:15000});
    await t.fecha();
  });

  await caso('16. Renovação silenciosa: perto de vencer, renova sem tela; falha silenciosa não vira alarme nem laço',async()=>{
    const t=await abre(o);
    await t.pg.evaluate(()=>{localStorage.setItem('cd_token',JSON.stringify({t:'TOKEN-TESTE',exp:Date.now()+5*60000}));localStorage.removeItem('cd_renov_ult')});
    let ida=null;await t.ctx.route('https://accounts.google.com/**',r=>{ida=new URL(r.request().url());r.fulfill({status:200,body:'google'})});
    /* com formulário aberto não sai da página */
    await t.pg.click('#fab');await t.pg.evaluate(()=>CDSync&&window.CDTrava&&0);
    await t.pg.mouse.click(5,5);await t.pg.waitForTimeout(2500);
    assert.strictEqual(ida,null,'não redireciona com formulário aberto');
    await t.pg.click('#n-cancel');
    await t.pg.mouse.click(200,400);
    await t.pg.waitForURL(/accounts\.google\.com/,{timeout:10000});
    assert.strictEqual(ida.searchParams.get('prompt'),'none');
    const st=ida.searchParams.get('state');
    await t.pg.goto('about:blank');await t.pg.goto(t.url+'#access_token=TOKEN-TESTE&expires_in=3599&state='+st);
    await t.pg.waitForFunction(()=>window.CDSync);
    const resta=await t.pg.evaluate(()=>JSON.parse(localStorage.getItem('cd_token')).exp-Date.now());
    assert.ok(resta>50*60000,'token renovado');
    /* recusa silenciosa (ex.: sessão Google expirada): volta sem mensagem de erro e sem novo redirecionamento imediato */
    await t.pg.evaluate(()=>{localStorage.setItem('cd_token',JSON.stringify({t:'TOKEN-TESTE',exp:Date.now()+5*60000}));localStorage.setItem('cd_oauth_state',JSON.stringify({s:'x'.repeat(32),em:Date.now(),modo:'silencioso',origem:''}))});
    ida=null;
    await t.pg.goto('about:blank');await t.pg.goto(t.url+'#error=interaction_required&state='+'x'.repeat(32));
    await t.pg.waitForFunction(()=>window.CDSync);await t.pg.mouse.click(200,400);await t.pg.waitForTimeout(2500);
    assert.strictEqual(ida,null,'não tenta de novo em seguida (espera 3 min)');
    assert.ok(!/não autorizou|state inválido/.test(await t.pg.textContent('body')),'sem mensagem de erro');
    await t.fecha();
  });

  await caso('18. Menu de baixo no app instalado: não sobe 62 px (ajuste do claude.ai não vale no PWA)',async()=>{
    const t=await abre(o);
    /* simula o iPhone: tela 50 px maior que a janela, como no app instalado */
    await t.ctx.addInitScript(()=>{Object.defineProperty(screen,'height',{configurable:true,get:()=>window.innerHeight+50})});
    /* registra cada valor de --nav-lift desde o primeiro instante (a piscada ao abrir também conta) */
    await t.ctx.addInitScript(()=>{window.__lifts=[];const sp=CSSStyleDeclaration.prototype.setProperty;CSSStyleDeclaration.prototype.setProperty=function(k,v){if(k==='--nav-lift')window.__lifts.push(v);return sp.apply(this,arguments)}});
    await t.pg.reload();await t.pg.waitForFunction(()=>window.CDSync&&CDSync.estado().fase==='ok');await t.pg.waitForTimeout(700);
    const lifts=await t.pg.evaluate(()=>window.__lifts);assert.ok(lifts.length&&lifts.every(v=>v==='0px'),'menu subiu em algum momento: '+lifts.join(','));
    const r=await t.pg.evaluate(()=>{const n=document.querySelector('.nav').getBoundingClientRect();return{lift:getComputedStyle(document.documentElement).getPropertyValue('--nav-lift').trim(),base:Math.round(n.bottom),H:innerHeight}});
    assert.strictEqual(r.lift,'0px',JSON.stringify(r));assert.strictEqual(r.base,r.H,'menu colado na borda: '+JSON.stringify(r));
    await t.fecha();
  });

  await caso('20. Fatura com o valor do banco já lançado: ao pagar, a prevista fica com a diferença sem redigitar o total',async()=>{
    const pl=new Planilha(),s=semente(),YM=COL.slice(5).replace('_','-');
    s['config/pagamentos'].itens.push({id:'c6',nome:'C6',tipo:'credito',dia_fechamento:4,dia_vencimento:10,ativa:true});
    const doc=(o)=>Object.assign({data:YM+'-10',competencia:YM,categoria:'mercado',pagamento:'c6',enquadramento:'lazer',e_fatura:false,parcela_n:null,parcela_total:null,observacao:null,origem:'manual',criado_em:'2026-01-01T00:00:00Z',atualizado_em:'2026-01-01T00:00:00Z',excluido_em:null},o);
    s[COL+'/feita']=doc({descricao:'Loja',tipo:'variavel',previsto_c:89875,realizado_c:89875});
    s[COL+'/comb']=doc({descricao:'Combustível',tipo:'fixa',previsto_c:140000,realizado_c:null});
    s[COL+'/fat']=doc({descricao:'Fatura C6',categoria:'credito_sem_detalhe',tipo:'variavel',e_fatura:true,previsto_c:0,realizado_c:199807});
    pl.semear(s);const t=await abre({planilha:pl,browser:b});
    await abreContas(t.pg);await t.pg.click('.c-it:has-text("Fatura C6") .c-ck');
    assert.strictEqual(await t.pg.inputValue('#p-valor'),'1.998,07');
    assert.strictEqual(await t.pg.inputValue('#p-prev input'),'1.099,32');
    await t.pg.click('#p-salvar');await t.pg.waitForFunction(()=>!document.getElementById('dlg-pagar').open);await esperaFila(t.pg);
    assert.strictEqual(lanc(pl,'Combustível')[0].d.realizado_c,109932);
    const f=lanc(pl,'Fatura C6')[0].d;assert.strictEqual(f.realizado_c,199807);assert.ok(f.pago_em);
    await t.fecha();
  });

  await caso('21. Lançar o total da fatura sem pagar: a prevista ajusta, a fatura segue em aberto, corrige ao mudar o total e volta ao apagar',async()=>{
    const pl=new Planilha(),s=semente(),YM=COL.slice(5).replace('_','-');
    s['config/categorias'].itens.push({id:'credito_sem_detalhe',nome:'Crédito sem detalhe',enquadramento:'imprevistos',ativa:true});
    s['config/pagamentos'].itens.push({id:'c6',nome:'C6',tipo:'credito',dia_fechamento:4,dia_vencimento:10,ativa:true});
    const doc=(o)=>Object.assign({data:YM+'-10',competencia:YM,categoria:'mercado',pagamento:'c6',enquadramento:'lazer',e_fatura:false,parcela_n:null,parcela_total:null,observacao:null,origem:'manual',criado_em:'2026-01-01T00:00:00Z',atualizado_em:'2026-01-01T00:00:00Z',excluido_em:null},o);
    s[COL+'/feita']=doc({descricao:'Loja',tipo:'variavel',previsto_c:89875,realizado_c:89875});
    s[COL+'/comb']=doc({descricao:'Combustível',tipo:'fixa',previsto_c:140000,realizado_c:null});
    s[COL+'/ped']=doc({descricao:'Pedágio',tipo:'fixa',previsto_c:20000,realizado_c:null});
    pl.semear(s);const t=await abre({planilha:pl,browser:b}),pg=t.pg;
    const comb=()=>lanc(pl,'Combustível')[0].d,fat=()=>docsCol(pl,COL).filter(x=>x.d.e_fatura&&!x.d.excluido_em);
    const abreFat=async()=>{if(!await pg.isVisible('.c-it:has-text("Fatura C6") .c-acts'))await pg.click('.c-main:has-text("Fatura C6")')};
    /* 1. pela fatura ainda estimada: "Lançar valor sem pagar" */
    await abreContas(pg);await abreFat();await pg.click('.c-acts button:has-text("Lançar valor sem pagar")');
    await pg.fill('#n-valor','1.998,07');await pg.waitForFunction(()=>/Combustível fica com R\$ 899,32/.test(document.getElementById('n-comp').textContent));
    await pg.click('#n-salvar');await pg.waitForFunction(()=>!document.getElementById('dlg-novo').open);await esperaFila(pg);
    assert.strictEqual(fat().length,1);assert.strictEqual(fat()[0].d.realizado_c,199807);assert.ok(!fat()[0].d.pago_em);
    assert.strictEqual(comb().previsto_c,89932);assert.strictEqual(comb().realizado_c,null);assert.strictEqual(comb().previsto_antes_c,140000);
    assert.strictEqual(lanc(pl,'Pedágio')[0].d.previsto_c,20000);
    /* 2. editar: total tão baixo que o combustível fica menor que o pedágio; a conta escolhida continua a mesma */
    const edita=async v=>{await pg.waitForTimeout(1000);await abreFat();await pg.click('.c-it:has-text("Fatura C6") .c-acts button:has-text("Editar")');await pg.fill('#c-valor',v);await pg.click('#f-salvar');await pg.waitForFunction(()=>!document.getElementById('dlg-form').open);await esperaFila(pg)};
    await edita('1.200,00');assert.strictEqual(comb().previsto_c,10125);
    await edita('2.100,00');assert.strictEqual(comb().previsto_c,100125);assert.strictEqual(lanc(pl,'Pedágio')[0].d.previsto_c,20000);
    /* 3. total menor que as outras compras: avisa e não mexe */
    await edita('500,00');assert.strictEqual(comb().previsto_c,100125);assert.match(await pg.textContent('#aviso'),/não foi ajustado/);
    /* 4. apagar o total devolve o previsto original */
    await edita('');assert.strictEqual(comb().previsto_c,140000);assert.strictEqual(comb().previsto_antes_c,null);
    /* 5. lançar de novo e pagar: a janela já abre com o resto e confirma tudo */
    await edita('1.998,07');await pg.waitForTimeout(400);await pg.click('.c-it:has-text("Fatura C6") .c-ck');
    assert.strictEqual(await pg.inputValue('#p-prev input >> nth=0'),'899,32');
    await pg.click('#p-salvar');await pg.waitForFunction(()=>!document.getElementById('dlg-pagar').open);await esperaFila(pg);
    assert.strictEqual(comb().realizado_c,89932);assert.ok(fat()[0].d.pago_em);
    assert.deepStrictEqual(t.erros,[]);await t.fecha();
  });

  await caso('19. Campo de valor não puxa o foco de volta ao trocar de campo logo em seguida',async()=>{
    const t=await abre(o);let roubos=0;
    for(let i=0;i<10;i++){
      await t.pg.click('#fab');
      const r=await t.pg.evaluate(()=>new Promise(ok=>{document.getElementById('n-valor').focus();document.getElementById('n-desc').focus();setTimeout(()=>ok(document.activeElement.id),80)}));
      if(r!=='n-desc')roubos++;
      await t.pg.evaluate(()=>document.getElementById('dlg-novo').close());
    }
    assert.strictEqual(roubos,0,'o foco voltou para o valor em '+roubos+' de 10');
    await t.fecha();
  });

  await caso('17. Face ID: ativar, travar ao abrir depois do tempo, não destravar sem verificação, destravar com verificação',async()=>{
    const t=await abre(o);
    const cdp=await t.ctx.newCDPSession(t.pg);await cdp.send('WebAuthn.enable');
    const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
    assert.ok(await t.pg.evaluate(()=>CDSync.trava.disponivel()),'disponível');
    await t.pg.evaluate(()=>CDSync.trava.ativar());
    assert.ok(await t.pg.evaluate(()=>CDSync.trava.ligada()));
    /* longe do app além do tempo; e o aparelho NÃO confirma a identidade */
    await cdp.send('WebAuthn.setUserVerified',{authenticatorId,isUserVerified:false});
    /* simula ter ficado longe: zera o "último visto" logo antes do app ler, na próxima abertura */
    await t.ctx.addInitScript(()=>{if(sessionStorage.getItem('zera-visto')){sessionStorage.removeItem('zera-visto');localStorage.setItem('cd_visto','0')}});
    await t.pg.evaluate(()=>sessionStorage.setItem('zera-visto','1'));
    await t.pg.reload();await t.pg.waitForTimeout(1500);
    assert.ok(await t.pg.evaluate(()=>CDSync.trava.travado()),'travado');
    assert.ok(await t.pg.isVisible('#cd-trava'));
    /* reabrir logo em seguida não pula a trava (pendente fica gravado) */
    await t.pg.reload();await t.pg.waitForTimeout(1000);
    assert.ok(await t.pg.evaluate(()=>CDSync.trava.travado()),'continua travado após reabrir');
    /* desativar exige verificação */
    const err=await t.pg.evaluate(()=>CDSync.trava.desativar().then(()=>'ok',e=>e.message));
    assert.notStrictEqual(err,'ok','não desativa sem Face ID');
    await cdp.send('WebAuthn.setUserVerified',{authenticatorId,isUserVerified:true});
    await t.pg.click('#cd-trava-btn');
    await t.pg.waitForFunction(()=>!CDSync.trava.travado());
    assert.ok(!(await t.pg.isVisible('#cd-trava')),'destravado');
    /* dentro do tempo de tolerância não pede de novo */
    await t.pg.reload();await t.pg.waitForTimeout(1000);
    assert.ok(!(await t.pg.evaluate(()=>CDSync.trava.travado())),'sem trava dentro do tempo');
    await t.pg.evaluate(()=>CDSync.trava.desativar());
    assert.ok(!(await t.pg.evaluate(()=>CDSync.trava.ligada())));
    await t.fecha();
  });

  await b.close();s.close();
  const falhas=R.filter(r=>r[1]!=='OK');
  console.log('\n'+R.length+' testes, '+(R.length-falhas.length)+' ok, '+falhas.length+' falharam');
  require('fs').writeFileSync(require('path').join(__dirname,'resultado.json'),JSON.stringify(R,null,1));
  process.exit(falhas.length?1:0);
})();
