'use strict';
const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
const {Planilha,instala}=require('./mock-sheets');
const DIST=path.join(__dirname,'..','docs');
const TIPOS={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.webmanifest':'application/manifest+json'};

function servidor(){
  return new Promise(ok=>{
    const s=http.createServer((req,res)=>{
      let p=decodeURIComponent(new URL(req.url,'http://x').pathname);if(p.endsWith('/'))p+='index.html';
      const f=path.join(DIST,p);
      if(!f.startsWith(DIST)||!fs.existsSync(f)){res.writeHead(404);return res.end()}
      if(p==='/config.js'){res.writeHead(200,{'content-type':TIPOS['.js']});return res.end("window.CD_CONFIG={clientId:'cid-teste',spreadsheetId:'PLANILHA-TESTE',redirectUri:'http://localhost:"+s.address().port+"/',intervaloLeitura:10000};")}
      res.writeHead(200,{'content-type':TIPOS[path.extname(f)]||'application/octet-stream','cache-control':'no-store'});fs.createReadStream(f).pipe(res);
    }).listen(0,'127.0.0.1',()=>ok(s));
  });
}
const HOJE=new Date();const YM=HOJE.getFullYear()+'-'+String(HOJE.getMonth()+1).padStart(2,'0');
const COL='lanc_'+YM.replace('-','_');
function semente(){
  return{
    'config/categorias':{itens:[{id:'mercado',nome:'Mercado',enquadramento:'lazer',ativa:true},{id:'receitas',nome:'Receitas',enquadramento:'receita',ativa:true}]},
    'config/pagamentos':{itens:[{id:'pix',nome:'Pix',tipo:'debito',ativa:true}]},
    'config/app':{migracao_categorias:'v2'},
    [COL+'/base1']:{data:YM+'-05',competencia:YM,descricao:'Aluguel',categoria:'mercado',pagamento:'pix',tipo:'variavel',enquadramento:'lazer',e_fatura:false,parcela_n:null,parcela_total:null,previsto_c:150000,realizado_c:null,observacao:null,origem:'manual',criado_em:'2026-01-01T00:00:00Z',atualizado_em:'2026-01-01T00:00:00Z',excluido_em:null}
  };
}
async function abre(opc={}){
  const s=opc.servidor||await servidor();
  const b=opc.browser||await chromium.launch();
  const ctx=await b.newContext({serviceWorkers:opc.sw?'allow':'block',viewport:{width:390,height:844},locale:'pt-BR',timezoneId:'America/Sao_Paulo'});
  const pl=opc.planilha||new Planilha();if(!opc.planilha)pl.semear(semente());
  await instala(ctx,pl);
  if(opc.config)await ctx.route('**/config.js',r=>r.fulfill({status:200,contentType:'text/javascript',body:"window.CD_CONFIG=Object.assign({clientId:'cid-teste',spreadsheetId:'PLANILHA-TESTE',intervaloLeitura:10000},"+JSON.stringify(opc.config)+");"}));
  if(opc.token!==false)await ctx.addInitScript(()=>{if(!localStorage.getItem('cd_token'))localStorage.setItem('cd_token',JSON.stringify({t:'TOKEN-TESTE',exp:Date.now()+3600e3}))});
  const pg=await ctx.newPage();
  const erros=[];pg.on('pageerror',e=>erros.push(e.message));pg.on('console',m=>{if(m.type()==='error')erros.push(m.text())});
  const url='http://localhost:'+s.address().port+'/';
  await pg.goto(url);
  if(opc.token!==false&&opc.espera!==false)await pg.waitForFunction(()=>window.CDSync&&CDSync.estado().fase==='ok'&&CDSync.estado().ultima,null,{timeout:15000});
  return{s,b,ctx,pg,pl,erros,url,fecha:async()=>{await ctx.close();if(!opc.browser)await b.close();if(!opc.servidor)s.close()}};
}
/* espera a fila do shim esvaziar */
async function esperaFila(pg,ms=15000){await pg.waitForFunction(()=>window.CDSync&&window.CDSync._fila().length===0,null,{timeout:ms})}
module.exports={servidor,abre,semente,esperaFila,YM,COL,Planilha,instala};
