/* Monta as duas saídas a partir de src/app.html + src/shim.js:
   - docs/          → publicado pelo GitHub Pages (branch main, pasta /docs) (index.html, config.js, shim.js, sw.js, manifest, ícones)
   - dist/artefato/index.html → para publicar no claude.ai (config e shim embutidos; usa o conector Google Sheets)
   Uso: node tools/build.js [--planilha-artefato ID]   (o ID do artefato também pode vir de config.artefato.json, fora do git) */
'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const R=path.join(__dirname,'..');
const ler=p=>fs.readFileSync(path.join(R,p),'utf8');
const app=ler('src/app.html'),shim=ler('src/shim.js'),cfgPub=ler('public/config.js');

function insereAntesDoApp(h,trecho){
  const marca='<script>\n(function(){\n\'use strict\';\nvar $=function(i){return document.getElementById(i)};';
  if(h.split(marca).length!==2)throw new Error('não achei o script principal');
  return h.replace(marca,()=>trecho+marca);
}
function insereNoHead(h,trecho){
  const m='<meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">';
  if(h.split(m).length!==2)throw new Error('não achei a meta viewport');
  return h.replace(m,()=>m+trecho);
}

/* ---------- PWA ---------- */
const pwaDir=path.join(R,'docs');
fs.rmSync(pwaDir,{recursive:true,force:true});fs.mkdirSync(path.join(pwaDir,'icons'),{recursive:true});
const CSP="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://sheets.googleapis.com; form-action 'none'; base-uri 'self'; object-src 'none'";
let pwa=insereNoHead(app,
  `<meta http-equiv="Content-Security-Policy" content="${CSP}">`+
  '<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icons/icon-180.png"><link rel="icon" href="icons/icon-192.png">'+
  '<meta name="theme-color" content="#EEF4F0"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'+
  '<meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Despesas"><meta name="referrer" content="no-referrer">'+
  /* menu de baixo no app instalado: sem a folga extra de 14 px (pensada para o app do Claude, que não informa a área da barrinha
     de início); o botão + desce junto. O artefato não recebe este estilo. */
  '<style>@media (max-width:899px){html .nav{padding-bottom:max(8px,calc(env(safe-area-inset-bottom,0px) - 14px))!important}'+
  'html .fab{bottom:calc(78px + max(8px,calc(env(safe-area-inset-bottom,0px) - 14px)))!important}'+
  'html .conteudo{padding-bottom:calc(96px + env(safe-area-inset-bottom,0px))!important}}</style>');
pwa=insereAntesDoApp(pwa,'<script src="config.js"></script>\n<script src="shim.js"></script>\n'+
  "<script>/* cd_sem_sw=1: diagnóstico, roda sem a cópia offline (service worker) */\n"+
  "if('serviceWorker' in navigator){var semSW=false;try{semSW=localStorage.getItem('cd_sem_sw')==='1'}catch(e){}\n"+
  " if(semSW)navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister()})});\n"+
  " else window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){})});}</script>\n");
fs.writeFileSync(path.join(pwaDir,'index.html'),pwa);
fs.writeFileSync(path.join(pwaDir,'shim.js'),shim);
fs.writeFileSync(path.join(pwaDir,'config.js'),cfgPub);
fs.copyFileSync(path.join(R,'public/manifest.webmanifest'),path.join(pwaDir,'manifest.webmanifest'));
const ver=crypto.createHash('sha256').update(pwa+shim+cfgPub+ler('public/sw.js')).digest('hex').slice(0,12);
fs.writeFileSync(path.join(pwaDir,'sw.js'),ler('public/sw.js').replace('__VERSAO__',ver));
fs.writeFileSync(path.join(pwaDir,'.nojekyll'),'');

/* ---------- artefato ---------- */
let idArt='';
const iArg=process.argv.indexOf('--planilha-artefato');
if(iArg>0)idArt=process.argv[iArg+1]||'';
else if(fs.existsSync(path.join(R,'config.artefato.json')))idArt=JSON.parse(ler('config.artefato.json')).spreadsheetId||'';
/* titular preferido do artefato (nome da pessoa): só por argumento ou pelo config.artefato.json, que fica fora do git */
let titArt='';const iTit=process.argv.indexOf('--titular');
if(iTit>0)titArt=process.argv[iTit+1]||'';else if(fs.existsSync(path.join(R,'config.artefato.json')))titArt=JSON.parse(ler('config.artefato.json')).titularPadrao||'';
const cfgArt='window.CD_CONFIG='+JSON.stringify({spreadsheetId:idArt,titularPadrao:titArt,intervaloLeitura:30000})+';';
const artDir=path.join(R,'dist/artefato');fs.mkdirSync(artDir,{recursive:true});
const art=insereAntesDoApp(app,'<script>\n'+cfgArt+'\n</script>\n<script>\n'+shim.replace(/<\/script/gi,'<\\/script')+'\n</script>\n');
const BUSCA='<meta name="claude:search" content="Controle de despesas pessoais: lançamentos por mês, cartões, parcelamentos, recorrências, reservas e projeção do ano. Os dados ficam numa planilha Google, com envio em fila e aviso de conflitos.">';
const art2=art.includes('claude:search')?art:art.replace(/(<\/title>)/i,'$1\n'+BUSCA);
fs.writeFileSync(path.join(artDir,'index.html'),art2);

/* ---------- ícones (PNG opacos, desenhados com o Chromium do Playwright) ---------- */
(async()=>{
  const {chromium}=require('playwright');
  const b=await chromium.launch();const p=await b.newPage();
  for(const n of [180,192,512]){
    const lado=Math.round(n*0.62),pad=Math.round((n-lado)/2);
    await p.setViewportSize({width:n,height:n});
    await p.setContent(`<html><body style="margin:0;background:#fff"><svg width="${n}" height="${n}" viewBox="0 0 ${n} ${n}"><rect width="${n}" height="${n}" fill="#fff"/><g transform="translate(${pad},${pad}) scale(${lado/32})"><rect x="3" y="17" width="6" height="12" rx="2" fill="#3fc79a"/><rect x="13" y="10" width="6" height="19" rx="2" fill="#16A36A"/><rect x="23" y="3" width="6" height="26" rx="2" fill="#E9A23B"/></g></svg></body></html>`);
    await p.screenshot({path:path.join(pwaDir,'icons',`icon-${n}.png`),omitBackground:false});
  }
  await b.close();
  console.log('ok: docs (versão '+ver+'), dist/artefato/index.html'+(idArt?'':' (SEM ID de planilha: rode com --planilha-artefato ID)'));
})().catch(e=>{console.error(e);process.exit(1)});
