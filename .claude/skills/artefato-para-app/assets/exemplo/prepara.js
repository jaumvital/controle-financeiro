/* Gera src/app.html a partir do HTML do artefato (original.html, que NÃO vai para o repositório).
   - remove o Google Fonts (script/estilo de terceiros);
   - remove a migração única de categorias (contém descrições pessoais reais);
   - remove o nome fixo do titular do cartão;
   - troca o espelho antigo da planilha (reescrita diária) pela sincronização do shim;
   - tira o ID real da planilha do código (vem do config).
   Uso: node tools/prepara.js original.html src/app.html */
'use strict';
const fs=require('fs');
const [,,ent='original.html',sai='src/app.html']=process.argv;
let h=fs.readFileSync(ent,'utf8');

function troca(antes,depois,desc){
  const n=h.split(antes).length-1;
  if(n!==1)throw new Error(`"${desc}": esperado 1 trecho, achei ${n}`);
  h=h.replace(antes,()=>depois);
}
function corta(ini,fim,depois,desc){
  const a=h.indexOf(ini),b=h.indexOf(fim,a+1);
  if(a<0||b<0||h.indexOf(ini,a+1)>=0)throw new Error(`"${desc}": início/fim não encontrados de forma única`);
  h=h.slice(0,a)+depois+h.slice(b);
}

/* 1. Google Fonts */
troca('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">\n','','Google Fonts');

/* 2. Cartão da planilha na tela de backup */
corta('      <div class="card2">\n        <h2 style="margin:0">Planilha Google (tempo real)</h2>','      <div class="card2">\n        <h2 style="margin:0">1. Backup completo</h2>',
`      <div class="card2">
        <h2 style="margin:0">Planilha Google (banco de dados)</h2>
        <p id="esp-status" class="nota-p" role="status" aria-live="polite">Planilha: aguardando conexão…</p>
        <div class="bar-acoes"><a class="btn-link" id="esp-abrir" href="#" target="_blank" rel="noopener">Abrir planilha</a><button type="button" id="esp-sync">Sincronizar agora</button><button type="button" id="esp-sair" hidden>Desconectar</button></div>
        <div class="bar-acoes"><button type="button" id="esp-exportar">Exportar pendências</button><button type="button" id="esp-importar">Importar pendências</button><input type="file" id="esp-importar-arq" accept=".json,application/json" hidden></div>
        <div class="bar-acoes"><button type="button" id="esp-semsw" hidden>Diagnóstico: desligar modo offline</button></div>
        <div id="esp-trava-box" hidden>
          <h2 style="margin:8px 0 0">Bloqueio com Face ID</h2>
          <div class="bar-acoes"><button type="button" id="esp-trava">Ativar bloqueio com Face ID</button>
            <label for="esp-trava-min" class="nota-p" style="display:flex;gap:6px;align-items:center">Pedir depois de <select id="esp-trava-min"></select> fora do app</label></div>
          <p id="esp-trava-st" class="nota-p" role="status" aria-live="polite"></p>
          <p class="nota-p">Trava a tela deste aparelho: ao abrir o app, ou ao voltar depois do tempo escolhido, pede o Face ID (ou o código do iPhone). Não criptografa os dados. Para desligar, é preciso desbloquear. O iPhone guarda uma chave de acesso "Controle Financeiro" no app Senhas: não a apague, ou o app só volta a abrir reinstalado (e o que não chegou à planilha se perde).</p>
        </div>
        <p class="nota-p">Se uma alteração ficar presa neste aparelho, exporte as pendências antes de apagar o app ou os dados do site. Num aparelho ou app novo, conecte-se e importe o arquivo: os IDs são os mesmos, então nada é duplicado.</p>
        <p class="nota-p">Os dados ficam na planilha. Cada alteração aparece na tela na hora, fica guardada neste aparelho e é enviada à planilha em ordem; só sai da fila depois que a planilha confirma. O app relê a planilha a cada 30 segundos com a tela aberta e ao voltar para ele. Não edite as colunas chave, versao e doc_json à mão.</p>
        <div id="esp-migra" hidden>
          <p class="nota-p"><b>Cópia única:</b> copia tudo do banco antigo do claude.ai para a planilha. Só roda com a aba "Dados" vazia e confere as contagens no final.</p>
          <div class="bar-acoes"><button type="button" id="esp-migrar">Copiar banco antigo para a planilha</button></div>
          <pre id="esp-migra-log" class="nota-p" style="white-space:pre-wrap;margin:0"></pre>
        </div>
      </div>
`,'cartão da planilha');

/* 3. Titular fixo do cartão */
{const re=/\(!x\.titular\|\|x\.titular==='[^']*'\)/g;const n=(h.match(re)||[]).length;if(n!==1)throw new Error('titular fixo: achei '+n);
 h=h.replace(re,()=>"(!x.titular||x.titular===((window.CD_CONFIG||{}).titularPadrao||''))")}

/* 4. Migração única de categorias (já executada; contém dados pessoais) — mantém só mgDescBase, usada na projeção */
corta('/* ===== Migração única: grupos e categorias novos ===== */','/* ===== Mais → Categorias e Metas ===== */',
"/* tira o sufixo de parcela (\"Loja 3/10\" -> \"Loja\") */\nfunction mgDescBase(s){return String(s||'').replace(/\\s*\\(?\\d+\\/\\d+\\)?\\s*$/,'').trim()}\n\n\n",'migração de categorias');
troca('ligaCart();ligaMigra();ligaCats();','ligaCart();ligaCats();','chamada ligaMigra');

/* 5. Espelho antigo → sincronização do shim */
corta('/* ===== Planilha Google em tempo real (espelho do banco) ===== */','\nmontaPeriodos();atualizaPeriodos();',
`/* ===== Planilha Google (banco de dados, via shim.js) ===== */
/* toda gravação limpa a memória curta de leituras (leMes); a fila e o envio à planilha ficam no shim */
function espEmbrulha(d){
  function doc(p){var r=d.doc(p);return Object.assign({},r,{set:function(o){limpaLeituras();return r.set(o)},update:function(o){limpaLeituras();return r.update(o)}})}
  function collection(c){var r=d.collection(c);return Object.assign({},r,{add:function(o){limpaLeituras();return r.add(o)},doc:function(id){return doc(c+'/'+r.doc(id).id)}})}
  return {doc:doc,collection:collection};
}
function espInicia(){
  var S=window.CDSync;if(!S)return;
  var cfg=window.CD_CONFIG||{},ab=$('esp-abrir');
  if(ab){if(cfg.spreadsheetId)ab.href='https://docs.google.com/spreadsheets/d/'+encodeURIComponent(cfg.spreadsheetId)+'/edit';else ab.hidden=true}
  var b=$('esp-sync');if(b)b.addEventListener('click',function(){S.agora(true)});
  var ex=$('esp-exportar');if(ex)ex.addEventListener('click',function(){S.exportar().then(function(){aviso('Pendências exportadas.')},function(e){if(!(e&&e.code==='declined'))aviso('Não consegui exportar: '+(e&&e.message||e))})});
  var im=$('esp-importar'),ia=$('esp-importar-arq');
  if(im&&ia){
    im.addEventListener('click',function(){ia.value='';ia.click()});
    ia.addEventListener('change',async function(){
      var f=ia.files&&ia.files[0];if(!f)return;
      try{var r=await S.importar(await f.text());aviso(r.novas?r.novas+' alteração(ões) importada(s); serão enviadas à planilha.'+(r.iguais?' '+r.iguais+' já estavam na fila.':''):'Nada novo: essas alterações já estavam na fila.')}
      catch(e){aviso('Não consegui importar: '+(e&&e.message||e))}
    });
  }
  var ss=$('esp-semsw');
  if(ss&&S.modo==='pwa'){
    var semsw=function(){try{return localStorage.getItem('cd_sem_sw')==='1'}catch(e){return false}};
    ss.hidden=false;ss.textContent=semsw()?'Religar modo offline (diagnóstico ligado)':'Diagnóstico: desligar modo offline';
    ss.addEventListener('click',function(){
      try{if(semsw())localStorage.removeItem('cd_sem_sw');else localStorage.setItem('cd_sem_sw','1')}catch(e){}
      S.reiniciar();
    });
  }
  var T=S.trava,tb=$('esp-trava-box');
  if(T&&tb){
    T.disponivel().then(function(ok){
      if(!ok)return;tb.hidden=false;
      var bt=$('esp-trava'),sel=$('esp-trava-min'),st=$('esp-trava-st');
      T.opcoes.forEach(function(m){var o=document.createElement('option');o.value=String(m);o.textContent=m+' min';sel.append(o)});
      sel.value=String(T.minutos());sel.addEventListener('change',function(){T.setMinutos(sel.value)});
      function pinta(){bt.textContent=T.ligada()?'Desativar bloqueio':'Ativar bloqueio com Face ID';st.textContent=T.ligada()?'Bloqueio ligado neste aparelho.':'Bloqueio desligado.'}
      pinta();
      bt.addEventListener('click',function(){
        bt.disabled=true;
        (T.ligada()?T.desativar():T.ativar()).then(function(){pinta()},function(e){st.textContent='Não consegui: '+((e&&e.message)||e)})
          .then(function(){bt.disabled=false});
      });
    });
  }
  var sa=$('esp-sair');if(sa&&S.modo==='pwa')sa.addEventListener('click',function(){S.sair()});
  S.onEstado(function(e){
    var p=$('esp-status');if(p){p.textContent=e.texto;p.classList.toggle('esp-erro',e.fase==='erro'||e.conflitos>0||e.duplicados.length>0)}
    if(sa)sa.hidden=!(S.modo==='pwa'&&e.conectado);
  });
  if(S.modo==='artefato'&&$('esp-migra')){
    $('esp-migra').hidden=false;
    $('esp-migrar').addEventListener('click',async function(){
      var log=$('esp-migra-log'),bt=this;
      /* confirmação na própria página (o claude.ai bloqueia confirm/alert): 1º toque arma, 2º toque copia */
      if(bt.dataset.conf!=='1'){
        bt.dataset.conf='1';bt.textContent='Toque de novo para confirmar a cópia';
        log.textContent='Vai copiar todo o banco antigo do claude.ai para a planilha. Só funciona com a aba "Dados" vazia.';
        clearTimeout(bt._t);bt._t=setTimeout(function(){bt.dataset.conf='';bt.textContent='Copiar banco antigo para a planilha';if(log.textContent.indexOf('Vai copiar')===0)log.textContent=''},10000);
        return;
      }
      clearTimeout(bt._t);bt.dataset.conf='';bt.textContent='Copiar banco antigo para a planilha';
      bt.disabled=true;
      try{
        var nomes=['config','fixos','parcelamentos','historico'].concat(nomesMeses('todos'));
        var r=await S.migrar(nomes,function(t){log.textContent=t});
        log.textContent=(r.confere?'CONCLUÍDO: contagens conferem.':'ATENÇÃO: contagens NÃO conferem: '+r.diferencas.join(', '))+'\\nTotal copiado: '+r.total+'\\n'+Object.keys(r.porColecao).filter(function(k){return r.porColecao[k]}).map(function(k){return k+': '+r.porColecao[k]+' → lido de volta '+(r.lidoDeVolta[k]||0)}).join('\\n');
      }catch(e){log.textContent='Parou: '+(e&&e.message||e)}
      finally{bt.disabled=false}
    });
  }
}
`,'espelho antigo');

/* 5b. Ajuste do menu de baixo (--nav-lift) é para a barra do app do Claude no iPhone. No app instalado (PWA) não há essa barra:
   o ajuste subia o menu 62 px e deixava o conteúdo aparecer embaixo dele. Só vale dentro do claude.ai, que sempre abre o artefato num quadro (iframe); o PWA abre direto.
   Não usar CDSync aqui: este script roda antes do shim.js e a 1ª medição subia o menu por meio segundo. */
troca("var lift=(W<900&&cheia&&y<80)?62:0;","var noClaude=(function(){try{return window.self!==window.top}catch(e){return true}})();var lift=(noClaude&&W<900&&cheia&&y<80)?62:0;",'nav-lift só no claude.ai');

/* 5c. Campo de valor: a seleção automática (30 ms depois do foco) só vale se o campo ainda estiver com o foco.
   Sem isso, select() puxava o foco de volta quando se trocava de campo nesse intervalo, e o texto seguinte caía no valor. */
troca("document.addEventListener('focusin',function(e){var el=e.target;if(!ehValor(el))return;setTimeout(function(){try{el.select()}catch(x){}},30)});",
      "document.addEventListener('focusin',function(e){var el=e.target;if(!ehValor(el))return;setTimeout(function(){if(document.activeElement!==el)return;try{el.select()}catch(x){}},30)});",'seleção do campo de valor');

/* 6. Mensagens que citavam só o claude.ai */
troca("aviso('O banco não está disponível nesta visualização. Abra o artefato pelo claude.ai, com a sua conta.');","aviso('O banco não está disponível nesta visualização.');",'semBanco');

/* conferências finais: nada de ID real, nomes pessoais conhecidos ou recursos de terceiros */
/* termos proibidos: genéricos aqui; os pessoais ficam em proibido.local.txt (um por linha, FORA do git) */
const proibido=['fonts.googleapis','MG_DESC'].concat(fs.existsSync('proibido.local.txt')?fs.readFileSync('proibido.local.txt','utf8').split('\n').map(x=>x.trim()).filter(Boolean):[]);
if(/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}/.test(h))throw new Error('ID de planilha fixo no código');
const achados=proibido.filter(p=>h.includes(p));
if(achados.length)throw new Error('Ainda contém: '+achados.join(', '));
const ext=[...h.matchAll(/(?:src|href)\s*=\s*["']?(https?:[^"' >]+)/g)].map(m=>m[1]).filter(u=>!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/'\+/.test(u));
fs.writeFileSync(sai,h);
console.log('ok:',sai,h.length,'bytes; endereços externos em src/href:',ext.length?ext:'nenhum');
