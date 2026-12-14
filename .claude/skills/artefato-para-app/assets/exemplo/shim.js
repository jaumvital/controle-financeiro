/* shim.js — banco de dados do Controle Financeiro sobre uma planilha Google.
   Oferece a mesma interface que o app usa (window.claude.use('db') → collection/doc/get/set/update/add/onSnapshot/where/orderBy/limit).
   - Artefato (claude.ai): fala com a planilha pelo conector Google Sheets (window.claude.use('mcp')).
   - PWA (GitHub Pages): fala com a API do Google Sheets usando o seu login (OAuth por redirecionamento).
   Regras:
   - Gravação otimista: a tela muda na hora; a gravação entra numa fila salva no aparelho (IndexedDB) ANTES de qualquer envio
     e só sai da fila depois que a planilha confirma.
   - Fila serial: uma operação por vez, na ordem em que foram feitas.
   - Idempotência: o ID nasce no aparelho e é o mesmo em todas as tentativas. Antes de criar, o ID é procurado na planilha;
     se já existe, não cria outra linha. Excluir um ID que não existe mais conta como sucesso.
   - Conflito: se a linha mudou na planilha depois da edição feita aqui, nada é sobrescrito; o app pergunta.
   - Nada é apagado da planilha: exclusão é a marca excluido_em (como o app já fazia).
   - Dados da planilha nunca entram como HTML: só textContent. */
(function(){
'use strict';
var CFG=window.CD_CONFIG||{};
var NATIVO=(window.claude&&typeof window.claude.use==='function')?window.claude.use.bind(window.claude):null;
var MODO=NATIVO?'artefato':'pwa';
if(!NATIVO)window.CD_PWA=true;
var PLANILHA=CFG.spreadsheetId||'';
var ABA='Dados',CTRL='Controle';
var COLS=['chave','versao','doc_json','colecao','competencia','data','descricao','categoria','pagamento','tipo','previsto_R$','realizado_R$','situacao','atualizado_em','excluido_em'];
var ULT='O',INTERVALO=Math.max(10000,+CFG.intervaloLeitura||30000),LIM_CEL=45000;
var PFX='cd_'+(PLANILHA||'sem').slice(0,12)+'_';

/* ---------- armazenamento local (IndexedDB, com localStorage como reserva) ---------- */
var IDB=null;
function abreIdb(){
  if(IDB)return IDB;
  IDB=new Promise(function(ok){
    try{
      var r=indexedDB.open('controle-financeiro',1);
      r.onupgradeneeded=function(){r.result.createObjectStore('kv')};
      r.onsuccess=function(){ok(r.result)};
      r.onerror=function(){ok(null)};
    }catch(e){ok(null)}
  });
  return IDB;
}
function kvLe(k){return abreIdb().then(function(db){
  if(!db){try{return JSON.parse(localStorage.getItem(PFX+k)||'null')}catch(e){return null}}
  return new Promise(function(ok){var t=db.transaction('kv','readonly').objectStore('kv').get(PFX+k);t.onsuccess=function(){ok(t.result===undefined?null:t.result)};t.onerror=function(){ok(null)}});
})}
function kvGrava(k,v){return abreIdb().then(function(db){
  if(!db){localStorage.setItem(PFX+k,JSON.stringify(v));return}
  return new Promise(function(ok,no){var tx=db.transaction('kv','readwrite');tx.objectStore('kv').put(v,PFX+k);tx.oncomplete=function(){ok()};tx.onerror=function(){no(tx.error)};tx.onabort=function(){no(tx.error)}});
})}
try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(function(){})}catch(e){}

/* ---------- estado ---------- */
var cache={};          /* chave -> {v:versão, d:documento, row:linha} — só o que a planilha confirmou */
var rev=null;          /* marca de alteração (aba Controle!B1) da última leitura completa */
var carregouRemoto=false;
var fila=[];           /* operações pendentes, na ordem */
var dups=[];           /* [{chave, linhas:[...]}] */
var ruins=[];          /* linhas com doc_json ilegível */
var est={fase:'iniciando',msg:'',ult:null};
var ouvintes=[],ouvEst=[],sujo=true,vista=null;
var falhas=0,rodando=false,desde=0,deNovo=false,espera=0,tmRetry=null,tmPoll=null,seqOp=0;
function clone(o){return o==null?o:JSON.parse(JSON.stringify(o))}
function agoraIso(){return new Date().toISOString()}
function novoIdLocal(){
  var a=new Uint8Array(6);(window.crypto||window.msCrypto).getRandomValues(a);
  var r='';for(var i=0;i<a.length;i++)r+=('0'+a[i].toString(16)).slice(-2);
  var d=new Date(),p=function(n){return String(n).padStart(2,'0')};
  return d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'-'+p(d.getHours())+p(d.getMinutes())+p(d.getSeconds())+'-'+r;
}
var pronto=Promise.all([kvLe('cache'),kvLe('fila')]).then(function(r){
  var c=r[0];if(c&&c.docs){cache=c.docs;rev=c.rev||null;carregouRemoto=true}
  if(Array.isArray(r[1]))fila=r[1];
  fila.forEach(function(o){if(o.n>seqOp)seqOp=o.n});
  sujo=true;
});
function gravaFila(){return kvGrava('fila',fila)}
function gravaCache(){return kvGrava('cache',{rev:rev,docs:cache,em:agoraIso()}).catch(function(){})}

/* ---------- visão = planilha + fila pendente por cima ---------- */
function aplica(base,o){
  if(o.k==='set')return clone(o.d);
  if(o.k==='update'){if(!base)return base;var n=clone(base);Object.keys(o.p).forEach(function(f){n[f]=clone(o.p[f])});return n}
  return base;
}
function calcVista(){
  if(!sujo&&vista)return vista;
  var v={};Object.keys(cache).forEach(function(k){v[k]=cache[k].d});
  fila.forEach(function(o){var n=aplica(v[o.chave],o);if(n===undefined)delete v[o.chave];else v[o.chave]=n});
  vista=v;sujo=false;return v;
}
function colDe(ch){return ch.slice(0,ch.indexOf('/'))}
function idDe(ch){return ch.slice(ch.indexOf('/')+1)}
function docSnap(ch,d){return{id:idDe(ch),exists:d!=null,data:function(){return d==null?undefined:clone(d)},get:function(f){return d==null?undefined:clone(d[f])}}}
function qSnap(lista){return{docs:lista,size:lista.length,empty:!lista.length,forEach:function(fn){lista.forEach(fn)}}}
function roda(q){
  var v=calcVista(),out=[];
  Object.keys(v).forEach(function(ch){if(colDe(ch)!==q.col||v[ch]==null)return;var d=v[ch];
    if(q.w.every(function(w){return d[w[0]]===w[1]}))out.push({ch:ch,d:d})});
  if(q.o)out.sort(function(a,b){var x=a.d[q.o[0]],y=b.d[q.o[0]];x=x==null?'':x;y=y==null?'':y;var r=x<y?-1:x>y?1:0;return q.o[1]==='desc'?-r:r});
  else out.sort(function(a,b){return a.ch<b.ch?-1:a.ch>b.ch?1:0});
  if(q.l!=null)out=out.slice(0,q.l);
  return out;
}
function avisa(){
  sujo=true;
  Promise.resolve().then(function(){
    ouvintes.slice().forEach(function(L){
      try{
        var s;
        if(L.doc){var d=calcVista()[L.doc];s=JSON.stringify(d===undefined?null:d);if(s===L.sig)return;L.sig=s;L.cb(docSnap(L.doc,d))}
        else{var r=roda(L.q);s=JSON.stringify(r);if(s===L.sig)return;L.sig=s;L.cb(qSnap(r.map(function(x){return docSnap(x.ch,x.d)})))}
      }catch(e){if(window.console)console.error(e)}
    });
  });
}

/* ---------- interface tipo Firestore ---------- */
function consulta(col,q){
  q=q||{col:col,w:[],o:null,l:null};
  return{
    where:function(f,op,v){if(op!=='==')throw new Error('Consulta não suportada: '+op);var n=clone(q);n.w.push([f,v]);return consulta(col,n)},
    orderBy:function(f,dir){var n=clone(q);n.o=[f,dir||'asc'];return consulta(col,n)},
    limit:function(k){var n=clone(q);n.l=k;return consulta(col,n)},
    get:function(){return pronto.then(esperaPrimeira).then(function(){return qSnap(roda(q).map(function(x){return docSnap(x.ch,x.d)}))})},
    onSnapshot:function(cb){var L={q:q,cb:cb,sig:null};ouvintes.push(L);pronto.then(function(){L.sig=null;avisa()});return function(){var i=ouvintes.indexOf(L);if(i>=0)ouvintes.splice(i,1)}},
    add:function(o){var id=novoIdLocal();return enfileira('set',col+'/'+id,o).then(function(){return{id:id,path:col+'/'+id}})},
    doc:function(id){return documento(col+'/'+(id||novoIdLocal()))}
  };
}
function documento(path){
  if(!/^[^/]+\/[^/]+$/.test(path))throw new Error('Caminho inválido: '+path);
  return{
    id:idDe(path),path:path,
    get:function(){return pronto.then(esperaPrimeira).then(function(){return docSnap(path,calcVista()[path])})},
    set:function(d){return enfileira('set',path,d)},
    update:function(p){return enfileira('update',path,p)},
    onSnapshot:function(cb){var L={doc:path,cb:cb,sig:undefined};ouvintes.push(L);pronto.then(function(){L.sig=undefined;avisa()});return function(){var i=ouvintes.indexOf(L);if(i>=0)ouvintes.splice(i,1)}}
  };
}
/* consultas pontuais (get) esperam a primeira leitura da planilha, se ainda não houver nada guardado no aparelho (até 15 s) */
var primeira=null;
function esperaPrimeira(){
  if(carregouRemoto)return;
  if(!primeira)primeira=new Promise(function(ok){var t=setTimeout(ok,15000);ouvEst.push(function(){if(carregouRemoto){clearTimeout(t);ok()}})});
  return primeira;
}
var DB={collection:function(c){return consulta(c)},doc:function(p){return documento(p)}};

/* gravação otimista: entra na fila salva no aparelho e só então a tela muda */
function enfileira(k,ch,dado){
  return pronto.then(function(){
    var s=JSON.stringify(dado===undefined?null:dado);
    if(s.length>LIM_CEL)return Promise.reject({code:'invalid-argument',message:'Registro grande demais para uma célula da planilha.'});
    var antes=fila.some(function(o){return o.chave===ch});
    var o={n:++seqOp,k:k,chave:ch,st:'pend',tent:0,em:agoraIso(),base:antes?'enc':(cache[ch]?cache[ch].v:'novo')};
    if(k==='set')o.d=JSON.parse(s);else o.p=JSON.parse(s);
    fila.push(o);
    return gravaFila().then(function(){avisa();estado();agendaEnvio(50)},function(e){fila.splice(fila.indexOf(o),1);throw {code:'storage',message:'Não consegui guardar a alteração neste aparelho. '+(e&&e.message||'')}});
  });
}

/* ---------- transporte ---------- */
function erroT(tipo,msg,extra){var e={tipo:tipo,message:msg};if(extra)Object.keys(extra).forEach(function(k){e[k]=extra[k]});return e}
var TR=MODO==='pwa'?transporteRest():transporteMcp();
function transporteMcp(){
  var mcp;
  function m(){if(mcp!==undefined)return Promise.resolve(mcp);return NATIVO('mcp').then(function(x){mcp=x||null;return mcp},function(){mcp=null;return null})}
  function chama(tool,inp){return m().then(function(x){
    if(!x)throw erroT('perm','Abra o app pelo claude.ai com o conector Google Sheets ativo.');
    return x.callTool('Google Sheets',tool,inp,{cache:false}).then(function(r){return r&&r.payload},function(e){
      var c=e&&e.code;
      if(c==='needs_reauth')throw erroT('auth','Reconecte o Google Sheets em claude.ai › Configurações › Conectores.');
      if(c==='server_not_connected'||c==='selection_required')throw erroT('perm','Adicione o conector Google Sheets em claude.ai › Configurações › Conectores.');
      if(c==='not_in_manifest'||c==='approval_required'||c==='consent_required')throw erroT('perm','O app precisa da sua permissão para usar o Google Sheets. Toque em Tentar agora.');
      if(c==='tool_error')throw erroT('dados','O Google recusou: '+(e.message||'erro'));
      throw erroT('rede','Sem conexão com a planilha ('+(c||'erro')+').',{espera:e&&e.retryAfterMs});
    });
  })}
  return{
    get:function(r){return chama('get_values',{spreadsheetId:PLANILHA,range:r}).then(function(p){p=p&&p.content||p;return (p&&p.values)||[]})},
    put:function(r,v){return chama('update_values',{spreadsheetId:PLANILHA,range:r,values:v})},
    append:function(r,v){return chama('append_values',{spreadsheetId:PLANILHA,range:r,values:v}).then(function(p){p=p&&p.content||p;return p&&p.updates&&p.updates.updatedRange||p&&p.updatedRange||null})}
  };
}
function transporteRest(){
  var BASE='https://sheets.googleapis.com/v4/spreadsheets/';
  function req(met,cam,corpo){
    var tk=Auth.token();
    if(!tk)return Promise.reject(erroT('auth','Conecte-se com a sua conta Google.'));
    var ctl=window.AbortController?new AbortController():null,tm=setTimeout(function(){if(ctl)ctl.abort()},+CFG.tempoLimite||12000);
    ctlAtual=ctl;
    return fetch(BASE+encodeURIComponent(PLANILHA)+cam,{method:met,headers:Object.assign({Authorization:'Bearer '+tk},corpo?{'Content-Type':'application/json'}:{}),body:corpo?JSON.stringify(corpo):undefined,signal:ctl?ctl.signal:undefined,cache:'no-store'})
      .then(function(r){
        clearTimeout(tm);
        if(r.status===401){Auth.esquece();throw erroT('auth','Sua sessão do Google expirou.')}
        if(r.status===403)return r.json().catch(function(){return{}}).then(function(j){throw erroT('perm','Sem permissão na planilha. Confira se ela está compartilhada com a conta que você usou no login. '+((j.error&&j.error.message)||''))});
        if(r.status===404)throw erroT('perm','Planilha não encontrada. Confira o ID em config.js.');
        if(r.status===429||r.status>=500)throw erroT('rede','O Google está ocupado ('+r.status+'). Tento de novo em instantes.');
        if(!r.ok)return r.json().catch(function(){return{}}).then(function(j){throw erroT('dados','O Google recusou ('+r.status+'): '+((j.error&&j.error.message)||''))});
        return r.json();
      },function(e){
        clearTimeout(tm);
        var ab=e&&e.name==='AbortError';
        /* guarda o motivo técnico exato: ajuda a separar "sem rede" de bloqueio do navegador ou do service worker */
        throw erroT('rede',ab?'O Google não respondeu a tempo.':(navigator.onLine===false?'Sem conexão com a internet.':'Não consegui falar com o Google (a rede parece ligada).'),
          {tec:(e&&e.name||'erro')+': '+(e&&e.message||'')+' · online='+navigator.onLine+' · sw='+(!!(navigator.serviceWorker&&navigator.serviceWorker.controller))+' · '+met+' '+cam.split('?')[0].slice(0,40)});
      });
  }
  function enc(r){return encodeURIComponent(r)}
  return{
    get:function(r){return req('GET','/values/'+enc(r)+'?valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS').then(function(j){return j.values||[]})},
    put:function(r,v){return req('PUT','/values/'+enc(r)+'?valueInputOption=RAW',{range:r,majorDimension:'ROWS',values:v})},
    append:function(r,v){return req('POST','/values/'+enc(r)+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{range:r,majorDimension:'ROWS',values:v}).then(function(j){return j.updates&&j.updates.updatedRange||null})}
  };
}
function rg(aba,a,b){return "'"+aba+"'!"+a+(b?':'+b:'')}

/* ---------- linhas da planilha ---------- */
/* no conector (MCP) o texto pode ser interpretado como fórmula: protege com apóstrofo; na API REST vai como RAW (texto puro) */
function txt(v){if(v==null)return '';v=String(v);return MODO==='artefato'&&/^[=+@-]/.test(v)?"'"+v:v}
function reais(c){return typeof c==='number'?Math.round(c)/100:''}
function nomeEm(docCfg,id){var it=docCfg&&docCfg.itens;if(!Array.isArray(it)||!id)return id||'';var x=it.filter(function(i){return i.id===id})[0];return x?x.nome:id}
function linhaDe(ch,v,d){
  var vi=calcVista(),cats=vi['config/categorias'],pags=vi['config/pagamentos'],col=colDe(ch);
  var r=[ch,v,JSON.stringify(d),col];
  if(col.indexOf('lanc_')===0)r.push(txt(d.competencia),txt(d.data),txt(d.descricao),txt(nomeEm(cats,d.categoria)),txt(nomeEm(pags,d.pagamento)),txt(d.tipo),reais(d.previsto_c),reais(d.realizado_c),d.excluido_em?'Excluído':(d.realizado_c!=null?'Pago':'Em aberto'));
  else if(col==='historico')r.push('',txt(d.quando),txt(d.resumo),'','',txt(d.operacao),'','','');
  else r.push('','',txt(d.descricao||''),txt(nomeEm(cats,d.categoria)),txt(nomeEm(pags,d.pagamento)),txt(d.tipo||''),reais(d.valor_previsto_c!=null?d.valor_previsto_c:d.valor_total_c),'','');
  r.push(txt(d.atualizado_em||d.quando||''),txt(d.excluido_em||''));
  return r;
}
function linhaRange(row){return rg(ABA,'A'+row,ULT+row)}

/* lê só a coluna de chaves e versões: mapa chave → {row, v}; garante o cabeçalho */
function lerIndice(){
  return TR.get(rg(ABA,'A1','B')).then(function(vals){
    var idx={},vistos={};dups=[];
    var cab=vals[0]&&String(vals[0][0]||'');
    var p=Promise.resolve();
    if(cab!=='chave'){
      if(vals.length>1)throw erroT('dados','A aba "Dados" não começa com o cabeçalho "chave". Não gravei nada para não misturar dados.');
      p=TR.put(rg(ABA,'A1',ULT+'1'),[COLS]);
    }
    for(var i=1;i<vals.length;i++){
      var ch=vals[i]&&vals[i][0]?String(vals[i][0]):'';if(!ch)continue;
      var row=i+1,v=parseInt(vals[i][1],10)||0;
      if(vistos[ch]){vistos[ch].push(row);continue}
      vistos[ch]=[row];idx[ch]={row:row,v:v};
    }
    Object.keys(vistos).forEach(function(ch){if(vistos[ch].length>1)dups.push({chave:ch,linhas:vistos[ch]})});
    return p.then(function(){return idx});
  });
}
function lerLinha(row){return TR.get(rg(ABA,'A'+row,'C'+row)).then(function(v){var l=v[0]||[];return{chave:String(l[0]||''),v:parseInt(l[1],10)||0,d:parseDoc(l[2])}})}
function parseDoc(s){if(s==null||s==='')return null;try{var o=JSON.parse(String(s));return o&&typeof o==='object'?o:null}catch(e){return null}}
function marcaRev(){return TR.put(rg(CTRL,'A1','B1'),[['rev',novoIdLocal()]])}

/* leitura completa (só quando a marca da aba Controle mudou, ou quando pedido) */
function lerTudo(forcar){
  return TR.get(rg(CTRL,'B1')).then(function(v){
    var r=(v[0]&&v[0][0]!=null)?String(v[0][0]):'';
    if(!forcar&&carregouRemoto&&r===rev)return false;
    return TR.get(rg(ABA,'A2','C')).then(function(vals){
      var novo={},vistos={},d2=[],ru=[];
      vals.forEach(function(l,i){
        var ch=l&&l[0]?String(l[0]):'';if(!ch)return;var row=i+2;
        if(vistos[ch]){vistos[ch].push(row);return}
        vistos[ch]=[row];
        var d=parseDoc(l[2]);if(!d){ru.push(row);return}
        novo[ch]={v:parseInt(l[1],10)||0,d:d,row:row};
      });
      Object.keys(vistos).forEach(function(ch){if(vistos[ch].length>1)d2.push({chave:ch,linhas:vistos[ch]})});
      cache=novo;dups=d2;ruins=ru;rev=r;carregouRemoto=true;
      gravaCache();avisa();return true;
    });
  });
}

/* ---------- fila serial ---------- */
function bloqueadas(){var b={};fila.forEach(function(o){if(o.st!=='pend')b[o.chave]=1});dups.forEach(function(x){b[x.chave]=1});return b}
function proxima(){var b=bloqueadas();for(var i=0;i<fila.length;i++){var o=fila[i];if(o.st==='pend'&&!b[o.chave])return o;if(o.st==='pend')continue}return null}
function igual(a,b){return JSON.stringify(ordena(a))===JSON.stringify(ordena(b))}
function ordena(o){if(Array.isArray(o))return o.map(ordena);if(o&&typeof o==='object'){var r={};Object.keys(o).sort().forEach(function(k){r[k]=ordena(o[k])});return r}return o}
function jaAplicado(o,d){if(o.k==='set')return igual(o.d,d);return Object.keys(o.p).every(function(k){return igual(o.p[k],d[k])})}
function ehExclusao(p){return p&&p.excluido_em!=null&&Object.keys(p).every(function(k){return k==='excluido_em'||k==='atualizado_em'||k==='movido_para'})}
function tiraDaFila(o,v,d,row){
  var i=fila.indexOf(o);if(i>=0)fila.splice(i,1);
  if(d!==undefined)cache[o.chave]={v:v,d:d,row:row||(cache[o.chave]&&cache[o.chave].row)||null};
  /* a próxima operação do mesmo registro passa a esperar a versão que acabou de ser gravada */
  for(var j=0;j<fila.length;j++)if(fila[j].chave===o.chave){if(fila[j].base==='enc')fila[j].base=v;break}
  sujo=true;
}
function linhaDoRange(r){var m=/![A-Z]+(\d+)/.exec(r||'');return m?+m[1]:null}

function agendaEnvio(ms){clearTimeout(tmRetry);tmRetry=setTimeout(drena,ms||0)}
function podeEnviar(){if(!PLANILHA)return false;if(MODO==='pwa'&&!Auth.token())return false;return true}
function drena(){
  if(rodando){deNovo=true;return Promise.resolve()}
  if(!podeEnviar()){estado();return Promise.resolve()}
  rodando=true;desde=Date.now();est.tent=new Date();deNovo=false;var gravou=false;
  return pronto.then(function(){
    if(!proxima())return null;
    est.fase='enviando';emite();
    return lerIndice().then(function(idx){
      function passo(){
        var o=proxima();if(!o)return Promise.resolve();
        o.tent++;var r=idx[o.chave];
        var p;
        if(o.k==='set'&&!r){
          /* criações seguidas que ainda não existem na planilha vão num único "append" */
          var lote=[o],vistos={};vistos[o.chave]=1;
          var b=bloqueadas();
          for(var i=fila.indexOf(o)+1;i<fila.length&&lote.length<200;i++){var x=fila[i];if(x.st!=='pend'||b[x.chave])continue;if(x.k!=='set'||idx[x.chave]||vistos[x.chave])break;lote.push(x);vistos[x.chave]=1}
          lote.forEach(function(x){x.tent=Math.max(x.tent,1)});
          p=gravaFila().then(function(){return TR.append(rg(ABA,'A1',ULT+'1'),lote.map(function(x){return linhaDe(x.chave,1,x.d)}))}).then(function(ur){
            var r0=linhaDoRange(ur);
            lote.forEach(function(x,k){var row=r0?r0+k:null;idx[x.chave]={row:row,v:1};tiraDaFila(x,1,x.d,row)});gravou=true;
          });
        }else if(o.k==='set'){
          if(o.base==='novo'){
            /* criação cujo ID já está na planilha (resposta perdida ou outro aparelho): não cria outra linha */
            p=Promise.resolve().then(function(){tiraDaFila(o,r.v);if(!cache[o.chave])forcaLeitura=true});
          }else if(o.base!==r.v){p=conflito(o,r)}
          else p=escreve(o,r,o.d);
        }else{
          if(!r){
            if(ehExclusao(o.p))p=Promise.resolve().then(function(){tiraDaFila(o)});
            else p=Promise.resolve().then(function(){o.st='erro';o.msg='Este registro não existe mais na planilha.'});
          }else if(o.base!=='novo'&&o.base!==r.v){p=conflito(o,r)}
          else{
            var c=cache[o.chave];
            p=(c&&c.v===r.v&&c.row===r.row?Promise.resolve({d:c.d,chave:o.chave}):lerLinha(r.row)).then(function(atual){
              if(atual.chave!==o.chave||!atual.d){forcaLeitura=true;throw erroT('rede','A planilha mudou de ordem; vou reler.')}
              var n=clone(atual.d);Object.keys(o.p).forEach(function(f){n[f]=clone(o.p[f])});
              return escreve(o,r,n);
            });
          }
        }
        return p.then(function(){return gravaFila()}).then(passo);
      }
      function escreve(o,r,d){
        if(!r.row){forcaLeitura=true;throw erroT('rede','Linha ainda não localizada; vou reler.')}
        var v=r.v+1;
        return TR.put(linhaRange(r.row),[linhaDe(o.chave,v,d)]).then(function(){r.v=v;tiraDaFila(o,v,d,r.row);gravou=true});
      }
      function conflito(o,r){
        return lerLinha(r.row).then(function(atual){
          /* a planilha já tem exatamente o que eu ia gravar (ex.: gravou e a resposta se perdeu): sucesso, não conflito */
          if(atual.chave===o.chave&&atual.d&&jaAplicado(o,atual.d)){tiraDaFila(o,r.v,atual.d,r.row);return}
          o.st='conflito';o.remoto=atual.d;o.vRemoto=r.v;o.msg='O registro mudou na planilha depois da sua edição.';
        });
      }
      return passo();
    });
  }).then(function(){
    espera=0;
    return (gravou?marcaRev():Promise.resolve()).then(function(){return (gravou||forcaLeitura)?lerTudo(true):lerTudo(false)}).then(function(){forcaLeitura=false;falhas=0;est.fase='ok';est.msg='';est.ult=new Date()});
  }).catch(function(e){
    tratarErro(e);
  }).then(function(){
    rodando=false;gravaFila().catch(function(){});avisa();estado();
    if(deNovo||(est.fase==='ok'&&proxima()))agendaEnvio(300);
  });
}
var forcaLeitura=false;
function tratarErro(e){
  e=e||{};
  /* pedido cancelado porque você voltou ao app: não conta como falha, refaz já */
  if(interrompido){interrompido=false;est.fase='ok';agendaEnvio(300);return}
  falhas++;
  if(e.tipo==='auth'){est.fase='auth';est.msg=e.message;return}
  if(e.tipo==='perm'||e.tipo==='dados'){est.fase='erro';est.msg=e.message;return}
  est.fase='offline';est.msg=e.message||'Sem conexão.';
  est.tec=e.tec||(e.message?String(e.message).slice(0,160):'')||String(e).slice(0,160);
  /* primeira falha: nova tentativa em ~1 s (no iPhone, pedidos às vezes ficam pendurados uma vez e passam na seguinte) */
  espera=falhas<=1?1000:Math.min(60000,espera?espera*2:3000);
  var ms=Math.max(espera,e.espera||0)+Math.random()*1500;est.prox=Date.now()+ms;
  agendaEnvio(ms);
}

/* leitura periódica: com o app visível, a cada INTERVALO; ao voltar ao app; quando a rede volta */
function ciclo(forcar){
  if(rodando||!podeEnviar()){estado();return Promise.resolve()}
  if(proxima())return drena();
  rodando=true;desde=Date.now();est.tent=new Date();
  return lerTudo(!!forcar).then(function(){falhas=0;est.fase=(fila.some(function(o){return o.st!=='pend'}))?'atencao':'ok';est.msg='';est.ult=new Date();espera=0},tratarErro)
    .then(function(){rodando=false;estado();if(deNovo)agendaEnvio(100)});
}
function agendaPoll(){clearTimeout(tmPoll);tmPoll=setTimeout(function(){if(document.visibilityState!=='hidden')ciclo(false).then(agendaPoll);else agendaPoll()},INTERVALO)}
var ctlAtual=null,interrompido=false;
document.addEventListener('visibilitychange',function(){
  if(document.visibilityState!=='visible')return;
  /* o iOS congela pedidos quando o app vai para segundo plano: ao voltar, cancela o que estiver pendurado e refaz */
  if(rodando&&ctlAtual&&Date.now()-desde>4000){interrompido=true;try{ctlAtual.abort()}catch(e){}return}
  ciclo(false);
});
window.addEventListener('online',function(){espera=0;agendaEnvio(200)});

/* ---------- resolução de conflitos e erros ---------- */
function resolve(n,acao){
  var o=fila.filter(function(x){return x.n===n})[0];if(!o)return Promise.resolve();
  if(acao==='planilha'||acao==='descartar'){
    /* fica o que está na planilha: sai esta operação e as seguintes do mesmo registro */
    fila=fila.filter(function(x){return x.chave!==o.chave||x.n<n});
  }else if(acao==='minha'){
    o.st='pend';o.base=o.vRemoto;delete o.remoto;delete o.msg;
  }else if(acao==='tentar'){o.st='pend';delete o.msg}
  sujo=true;
  return gravaFila().then(function(){avisa();estado();agendaEnvio(50)});
}

/* ---------- login Google (só no PWA): fluxo por redirecionamento com validação de state ---------- */
var Auth=(function(){
  var K='cd_token',KS='cd_oauth_state',KR='cd_renov_ult';
  function le(){try{return JSON.parse(localStorage.getItem(K)||'null')}catch(e){return null}}
  function token(){var t=le();return t&&t.t&&Date.now()<t.exp-60000?t.t:null}
  function resta(){var t=le();return t&&t.t?t.exp-Date.now():-1}
  /* guarda que já houve login (para o botão dizer Reconectar), sem o token */
  function esquece(){try{localStorage.setItem(K,JSON.stringify({t:null,exp:0}))}catch(e){}}
  function redir(){return CFG.redirectUri||(location.origin+location.pathname.replace(/[^/]*$/,''))}
  /* modo 'silencioso': prompt=none, o Google devolve um token novo sem tela se a sua sessão Google estiver ativa.
     modo 'interativo': tela de escolha de conta. origem 'botao': se o silencioso falhar, cai no interativo uma vez. */
  function conectar(modo,origem){
    if(!CFG.clientId){alert('Falta o Client ID em config.js.');return}
    modo=modo||'interativo';
    var a=new Uint8Array(16);crypto.getRandomValues(a);var st=Array.prototype.map.call(a,function(x){return('0'+x.toString(16)).slice(-2)}).join('');
    try{localStorage.setItem(KS,JSON.stringify({s:st,em:Date.now(),modo:modo,origem:origem||''}))}catch(e){}
    var q={client_id:CFG.clientId,redirect_uri:redir(),response_type:'token',scope:CFG.scope||'https://www.googleapis.com/auth/spreadsheets',state:st,include_granted_scopes:'true',prompt:modo==='silencioso'?'none':'select_account'};
    if(CFG.loginHint)q.login_hint=CFG.loginHint;
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?'+Object.keys(q).map(function(k){return k+'='+encodeURIComponent(q[k])}).join('&'));
  }
  /* volta do Google: #access_token=...&state=... */
  var falha=null,deNovoInterativo=false;
  (function(){
    if(MODO!=='pwa')return;
    var h=location.hash||'';if(h.indexOf('access_token=')<0&&h.indexOf('error=')<0)return;
    var p={};h.slice(1).split('&').forEach(function(kv){var i=kv.indexOf('=');if(i>0)p[decodeURIComponent(kv.slice(0,i))]=decodeURIComponent(kv.slice(i+1).replace(/\+/g,' '))});
    try{history.replaceState(null,'',location.pathname+location.search)}catch(e){location.hash=''}
    var esp=null;try{esp=JSON.parse(localStorage.getItem(KS)||'null');localStorage.removeItem(KS)}catch(e){}
    if(!esp||!p.state||p.state!==esp.s||Date.now()-esp.em>15*60000){falha='Login recusado: a resposta do Google não corresponde ao pedido feito neste aparelho (state inválido). Tente conectar de novo.';return}
    if(p.error){
      /* renovação silenciosa recusada (sessão Google expirada, várias contas...): sem alarme; o botão leva à tela do Google */
      if(esp.modo==='silencioso'){if(esp.origem==='botao')deNovoInterativo=true;return}
      falha='O Google não autorizou o acesso ('+p.error+').';return;
    }
    var exp=Date.now()+(parseInt(p.expires_in,10)||3600)*1000;
    try{localStorage.setItem(K,JSON.stringify({t:p.access_token,exp:exp}))}catch(e){}
  })();
  if(deNovoInterativo)setTimeout(function(){conectar('interativo')},50);
  /* renovação automática, como no app de referência, mas sem script de terceiros:
     faltando menos de 12 min (ou já vencido), ao abrir/voltar ao app ou num toque, renova por redirecionamento silencioso.
     Só quando é seguro sair da página: nada sendo enviado, nenhum formulário aberto, nenhum campo em edição, app desbloqueado,
     e a internet respondendo (senão o redirecionamento cairia numa página de erro). */
  var tentando=false;
  function podeSair(){
    if(document.querySelector('dialog[open]'))return false;
    var a=document.activeElement;if(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))return false;
    if(window.CDTrava&&CDTrava.travado())return false;
    return true;
  }
  function tentaRenovar(){
    if(MODO!=='pwa'||tentando||!le()||!CFG.clientId)return;
    var r=resta();if(r>12*60000)return;
    var ult=+localStorage.getItem(KR)||0;if(Date.now()-ult<3*60000)return;
    if(typeof rodando!=='undefined'&&rodando)return;
    if(!podeSair())return;
    tentando=true;
    /* confere a internet com um pedido leve à API (401 também prova que há rede) */
    var ctl=window.AbortController?new AbortController():null,tm=setTimeout(function(){if(ctl)ctl.abort()},5000);
    fetch('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(PLANILHA||'x')+'/values/'+encodeURIComponent("'Controle'!B1"),{headers:{Authorization:'Bearer '+((le()||{}).t||'x')},cache:'no-store',signal:ctl?ctl.signal:undefined})
      .then(function(){clearTimeout(tm);if(!podeSair())return;try{localStorage.setItem(KR,String(Date.now()))}catch(e){}conectar('silencioso')},function(){clearTimeout(tm)})
      .then(function(){tentando=false});
  }
  return{token:token,esquece:esquece,conectar:conectar,falha:function(){return falha},jaConectou:function(){return !!le()},tentaRenovar:tentaRenovar,resta:resta};
})();

/* ---------- bloqueio com Face ID (WebAuthn, autenticador do próprio aparelho) ----------
   É uma trava de tela deste aparelho: não criptografa os dados. Sem botão de "desativar" na tela de bloqueio:
   se o Face ID falhar, o próprio iPhone oferece o código do aparelho. Para desligar, é preciso desbloquear antes. */
var CDTrava=(function(){
  var KT='cd_trava',KM='cd_trava_min',KV='cd_visto',KP='cd_trava_pendente';
  function g(k){try{return localStorage.getItem(k)}catch(e){return null}}
  function p(k,v){try{if(v==null)localStorage.removeItem(k);else localStorage.setItem(k,v)}catch(e){}}
  function b64(buf){var s='';new Uint8Array(buf).forEach(function(b){s+=String.fromCharCode(b)});return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
  function unb64(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';var bin=atob(s),u=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u}
  function rnd(n){var u=new Uint8Array(n);crypto.getRandomValues(u);return u}
  var OPCOES=[1,5,15,30,60];
  function minutos(){var m=+g(KM);return OPCOES.indexOf(m)>=0?m:5}
  function ligada(){return MODO==='pwa'&&!!g(KT)}
  function disponivel(){
    if(MODO!=='pwa'||!window.PublicKeyCredential||!navigator.credentials)return Promise.resolve(false);
    try{return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(function(){return false})}catch(e){return Promise.resolve(false)}
  }
  function visto(){p(KV,String(Date.now()))}
  function ativar(){
    return navigator.credentials.create({publicKey:{
      rp:{name:'Controle Financeiro'},user:{id:rnd(16),name:'controle-financeiro',displayName:'Controle Financeiro'},challenge:rnd(32),
      pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
      authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required',residentKey:'discouraged'},timeout:60000,attestation:'none'}})
    .then(function(c){p(KT,JSON.stringify({id:b64(c.rawId),em:new Date().toISOString()}));visto()});
  }
  /* confere a resposta: desafio certo, tipo certo, origem certa e o bit "usuário verificado" (Face ID ou código) */
  function verificar(){
    var t=JSON.parse(g(KT)||'null');if(!t)return Promise.resolve();
    var ch=rnd(32);
    return navigator.credentials.get({publicKey:{challenge:ch,allowCredentials:[{id:unb64(t.id),type:'public-key',transports:['internal']}],userVerification:'required',timeout:60000}})
      .then(function(a){
        var cd=JSON.parse(new TextDecoder().decode(a.response.clientDataJSON));
        var ad=new Uint8Array(a.response.authenticatorData);
        if(cd.type!=='webauthn.get'||cd.challenge!==b64(ch)||cd.origin!==location.origin)throw new Error('resposta não confere');
        if(!(ad[32]&0x04))throw new Error('o aparelho não confirmou sua identidade');
        if(b64(a.rawId)!==t.id)throw new Error('chave diferente');
      });
  }
  function desativar(){return verificar().then(function(){p(KT,null);p(KP,null);esconde()})}
  /* ---- tela de bloqueio ---- */
  var capa=null,auto=false;
  function cria(){
    if(capa)return capa;
    capa=document.createElement('div');capa.id='cd-trava';capa.setAttribute('role','dialog');capa.setAttribute('aria-modal','true');capa.setAttribute('aria-label','App bloqueado');
    capa.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#0B3B35;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;text-align:center;font-family:inherit';
    var t=document.createElement('div');t.textContent='Controle Financeiro';t.style.cssText='font-size:22px;font-weight:700';
    var m=document.createElement('div');m.id='cd-trava-msg';m.textContent='App bloqueado.';m.style.cssText='font-size:15px;opacity:.85;max-width:300px';
    var b=document.createElement('button');b.type='button';b.id='cd-trava-btn';b.textContent='Desbloquear com Face ID';
    b.style.cssText='border:0;border-radius:999px;padding:14px 26px;font:inherit;font-size:17px;font-weight:600;background:#fff;color:#0B3B35';
    b.addEventListener('click',function(){desbloquear()});
    var a=document.createElement('div');a.textContent='Se o Face ID falhar, o iPhone pede o código do aparelho.';a.style.cssText='font-size:12.5px;opacity:.7;max-width:280px';
    capa.append(t,m,b,a);
    return capa;
  }
  function mostra(pedir){
    if(!document.body)return;
    cria();if(!capa.parentNode)document.body.appendChild(capa);
    capa.hidden=false;capa.dataset.pedir=pedir?'1':'';
    if(pedir){p(KP,'1');document.getElementById('cd-trava-msg').textContent='App bloqueado.'}
  }
  function esconde(){if(capa){capa.hidden=true;capa.dataset.pedir=''}}
  function travado(){return !!(capa&&!capa.hidden&&capa.dataset.pedir==='1')}
  function longe(){var v=+g(KV)||0;return Date.now()-v>minutos()*60000}
  function desbloquear(){
    var msg=document.getElementById('cd-trava-msg');if(msg)msg.textContent='Aguardando o Face ID…';
    return verificar().then(function(){p(KP,null);visto();esconde()},function(e){
      if(msg)msg.textContent=(e&&e.name==='NotAllowedError')?'Toque no botão para usar o Face ID.':'Não consegui confirmar ('+((e&&e.message)||'erro')+'). Tente de novo.';
    });
  }
  function avalia(){
    if(!ligada())return;
    if(g(KP)==='1'||longe()){
      mostra(true);
      /* tenta abrir o Face ID sozinho uma vez; se o iOS exigir um toque, fica o botão */
      if(!auto){auto=true;setTimeout(function(){if(travado())desbloquear()},300)}
    }else{esconde();visto()}
  }
  if(MODO==='pwa'){
    if(ligada())avalia();
    document.addEventListener('visibilitychange',function(){
      if(!ligada())return;
      if(document.hidden){if(!travado())visto();mostra(false)}   /* cobre a tela antes da miniatura do alternador de apps */
      else{auto=false;avalia()}
    });
    window.addEventListener('pagehide',function(){if(ligada()&&!travado())visto()});
    setInterval(function(){if(ligada()&&!document.hidden&&!travado())visto()},10000);
  }
  return{disponivel:disponivel,ligada:ligada,ativar:ativar,desativar:desativar,travado:travado,minutos:minutos,
    setMinutos:function(m){if(OPCOES.indexOf(+m)>=0)p(KM,String(+m))},opcoes:OPCOES.slice()};
})();
window.CDTrava=CDTrava;
if(MODO==='pwa'){
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')setTimeout(Auth.tentaRenovar,800)});
  document.addEventListener('pointerdown',function(){setTimeout(Auth.tentaRenovar,600)},true);
  window.addEventListener('load',function(){setTimeout(Auth.tentaRenovar,1500)});
  /* token vencido: avisa na hora certa, sem esperar um erro */
  setInterval(function(){if(!Auth.token()&&est.fase!=='auth'&&PLANILHA){est.fase='auth';est.msg='Sua sessão do Google expirou.';estado()}},30000);
}

/* ---------- estado e faixa de sincronização na tela ---------- */
/* pendência presa: alteração que está há mais de N minutos só neste aparelho */
var PRESA_MS=Math.max(0.02,+CFG.alertaPendenciaMin||5)*60000;
function maisAntiga(){var t=null;fila.forEach(function(o){var x=Date.parse(o.em);if(!isNaN(x)&&(t===null||x<t))t=x});return t}
function presa(){var t=maisAntiga();return t!==null&&Date.now()-t>PRESA_MS}
function minutos(ms){var m=Math.round(ms/60000);return m<1?'menos de 1 min':m<120?m+' min':Math.round(m/60)+' h'}
setInterval(function(){if(fila.length)desenha()},5000);
function contagem(){var c={pend:0,conf:0,erro:0};fila.forEach(function(o){if(o.st==='pend')c.pend++;else if(o.st==='conflito')c.conf++;else c.erro++});return c}
function texto(){
  var c=contagem(),f=est.fase,t;
  if(!PLANILHA)return 'Planilha não configurada (config.js).';
  if(MODO==='pwa'&&!Auth.token()){t=Auth.falha()||(est.msg&&f==='auth'?est.msg:'Conecte-se com a sua conta Google para sincronizar.');}
  else if(f==='enviando')t='Enviando '+c.pend+' alteração(ões) para a planilha…';
  else if(f==='offline'||f==='erro'||f==='auth')t=(est.msg||'Sem conexão.');
  else if(c.pend)t=c.pend+' alteração(ões) aguardando envio.';
  else t=est.ult?'Planilha sincronizada às '+est.ult.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+'.':(carregouRemoto?'Dados deste aparelho; conectando à planilha…':'Conectando à planilha…');
  if((f==='offline'||f==='erro'||f==='auth'||(MODO==='pwa'&&!Auth.token()))&&c.pend)t+=' '+c.pend+' alteração(ões) guardada(s) neste aparelho, nada foi perdido.';
  return t;
}
function estado(){emite();desenha()}
function emite(){var e=publico();ouvEst.slice().forEach(function(f){try{f(e)}catch(x){}})}
function publico(){var c=contagem();return{modo:MODO,fase:est.fase,texto:texto(),pendentes:c.pend,conflitos:c.conf,erros:c.erro,duplicados:dups.slice(),conectado:MODO!=='pwa'||!!Auth.token(),ultima:est.ult}}

var CSS='#cd-sync{display:block!important;grid-column:1/-1}#cd-sync>*+*{margin-top:8px}#cd-sync[hidden]{display:none!important}.cd-sync .cd-forte{font-weight:600}'+
 '.cd-sync details summary{cursor:pointer;font-size:12px;color:var(--muted,#6E7C87)}'+
 '.cd-sync{display:grid;gap:8px;border-radius:16px;padding:10px 12px;font-size:13.5px;background:#fff;border:1px solid var(--line,#E5EAED);border-left:4px solid var(--accent,#0B6257);color:var(--fg,#243746)}'+
 '.cd-sync.alerta{border-left-color:#E9A23B;background:#FFF8EC}.cd-sync.ruim{border-left-color:#E5584A;background:#FDF0EE}'+
 '.cd-sync .cd-l{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.cd-sync .cd-l>span{flex:1;min-width:160px}'+
 '.cd-sync button{border:0;border-radius:999px;padding:6px 13px;font:inherit;font-size:12.5px;font-weight:600;background:#EEF2F4;color:var(--fg,#243746);cursor:pointer}'+
 '.cd-sync button.pri{background:var(--accent,#0B6257);color:#fff}'+
 '.cd-sync .cd-c{border-top:1px solid rgba(36,55,70,.08);padding-top:8px;display:grid;gap:6px}.cd-sync .cd-c b{font-weight:600}'+
 '.cd-sync .cd-d{font-size:12px;color:var(--muted,#6E7C87);display:grid;gap:2px}.cd-sync .cd-d div{overflow-wrap:anywhere}';
var caixa=null;
function el(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
function bt(txt,fn,pri){var b=el('button',pri?'pri':null,txt);b.type='button';b.addEventListener('click',fn);return b}
function rotulo(o){var d=o.k==='set'?o.d:Object.assign({},o.remoto||{},o.p||{});var n=d&&(d.descricao||d.resumo||d.nome);return (n?'"'+n+'"':idDe(o.chave))+' ('+colDe(o.chave).replace('lanc_','lançamentos ').replace('_','/')+')'}
function fmt(v){if(v==null||v==='')return 'vazio';if(typeof v==='object')return JSON.stringify(v).slice(0,80);return String(v).slice(0,80)}
function difs(o){
  var meu=o.k==='set'?o.d:Object.assign(clone(o.remoto)||{},o.p),pl=o.remoto||{},out=[];
  Object.keys(Object.assign({},meu,pl)).forEach(function(k){if(k==='atualizado_em')return;if(JSON.stringify(meu[k])!==JSON.stringify(pl[k]))out.push(k+': planilha '+fmt(pl[k])+' · seu '+fmt(meu[k]))});
  return out.slice(0,6);
}
function desenha(){
  if(!document.body)return;
  if(!caixa){
    var alvo=document.querySelector('.conteudo .in')||document.body;
    var st=el('style');st.textContent=CSS;document.head.appendChild(st);
    caixa=el('div','cd-sync');caixa.id='cd-sync';caixa.setAttribute('role','status');caixa.setAttribute('aria-live','polite');
    alvo.insertBefore(caixa,alvo.firstChild);
  }
  var c=contagem(),f=est.fase,semLogin=MODO==='pwa'&&!Auth.token();
  var pr=presa();
  /* falha só de leitura, sem nada pendente: só avisa se repetir (3 seguidas); uma leitura lenta não é alarme */
  var offRelevante=f==='offline'&&(c.pend>0||falhas>=3);
  var mostrar=pr||semLogin||!PLANILHA||c.pend>0&&(f!=='ok'&&f!=='enviando')||c.conf||c.erro||dups.length||ruins.length||f==='erro'||f==='auth'||offRelevante;
  caixa.hidden=!mostrar;if(!mostrar)return;
  caixa.className='cd-sync'+((pr||c.conf||c.erro||dups.length||f==='erro')?' ruim':(semLogin||f==='offline'||f==='auth'?' alerta':''));
  caixa.textContent='';
  if(pr){
    var pa=el('div','cd-forte','Atenção: '+fila.length+' alteração(ões) feitas há '+minutos(Date.now()-maisAntiga())+' ainda NÃO chegaram à planilha. Estão guardadas só neste aparelho: não apague o app nem os dados do site. Exporte as pendências para ter uma cópia.');
    caixa.append(pa);
  }
  var l=el('div','cd-l');l.append(el('span',null,texto()));
  if(MODO==='pwa'&&(semLogin||f==='auth'))l.append(bt(Auth.jaConectou()?'Reconectar':'Conectar com Google',function(){Auth.jaConectou()?Auth.conectar('silencioso','botao'):Auth.conectar('interativo')},true));
  else if(f==='offline'||f==='erro'||c.pend)l.append(bt('Tentar agora',function(){espera=0;CDSync.agora(true)}));
  caixa.append(l);
  if(fila.length){var ex=el('div','cd-l');ex.append(bt('Exportar pendências ('+fila.length+')',function(){exportar().catch(function(e){if(!(e&&e.code==='declined'))(typeof window.aviso==='function'?window.aviso:alert)('Não consegui exportar: '+(e&&e.message||e))})},pr));caixa.append(ex)}
  if(f==='offline'&&(est.tec||est.tent)){
    var hr=function(d){return d?new Date(d).toLocaleTimeString('pt-BR'):'—'};
    var dt=el('details','cd-d');dt.append(el('summary',null,'Detalhes'));
    dt.append(el('div',null,'Última tentativa: '+hr(est.tent)+(est.prox>Date.now()?' · próxima: '+hr(est.prox):'')));
    if(est.tec)dt.append(el('div',null,'Detalhe técnico: '+est.tec));
    caixa.append(dt);
    if(MODO==='pwa'&&navigator.onLine!==false){var a3=el('div','cd-l');a3.append(bt('Reiniciar o app (mantém as pendências)',function(){CDSync.reiniciar()}));caixa.append(a3)}
  }
  fila.forEach(function(o){
    if(o.st==='pend')return;
    var b=el('div','cd-c');
    if(o.st==='conflito'){
      b.append(el('div',null,'Conflito em '+rotulo(o)+': '+o.msg+' Nada foi sobrescrito.'));
      var d=el('div','cd-d');difs(o).forEach(function(t){d.append(el('div',null,t))});b.append(d);
      var a=el('div','cd-l');a.append(bt('Ficar com o da planilha',function(){resolve(o.n,'planilha')}),bt('Gravar a minha versão',function(){resolve(o.n,'minha')},true));b.append(a);
    }else{
      b.append(el('div',null,'Não consegui gravar '+rotulo(o)+': '+(o.msg||'erro')));
      var a2=el('div','cd-l');a2.append(bt('Descartar esta alteração',function(){resolve(o.n,'descartar')}),bt('Tentar de novo',function(){resolve(o.n,'tentar')}));b.append(a2);
    }
    caixa.append(b);
  });
  if(dups.length){
    var dd=el('div','cd-c');
    dd.append(el('div',null,'Atenção: há IDs repetidos na planilha. Não gravo nesses registros até você deixar só uma linha de cada (apague a linha errada direto na planilha):'));
    var lst=el('div','cd-d');dups.slice(0,8).forEach(function(x){lst.append(el('div',null,x.chave+' — linhas '+x.linhas.join(', ')))});dd.append(lst);caixa.append(dd);
  }
  if(ruins.length){var rr=el('div','cd-c');rr.append(el('div',null,'Linhas com doc_json ilegível foram ignoradas: '+ruins.slice(0,10).join(', ')+'. Não edite a coluna doc_json à mão.'));caixa.append(rr)}
}

/* ---------- downloads no PWA (backup): compartilhar arquivo no iPhone; link de download no computador ---------- */
var DOWNLOADS={save:function(o){
  var tipo=/\.json$/i.test(o.filename)?'application/json':/\.csv$/i.test(o.filename)?'text/csv':'text/plain';
  var blob=new Blob([o.data],{type:tipo+';charset=utf-8'});
  try{
    var arq=new File([blob],o.filename,{type:tipo});
    if(navigator.canShare&&navigator.canShare({files:[arq]}))return navigator.share({files:[arq],title:o.filename}).catch(function(e){if(e&&e.name==='AbortError')throw {code:'declined'};throw e});
  }catch(e){if(e&&e.code==='declined')return Promise.reject(e)}
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=o.filename;document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},4000);return Promise.resolve();
}};

/* ---------- exportar e importar pendências (cópia de segurança da fila) ---------- */
function exportar(){
  var d=new Date(),p=function(n){return String(n).padStart(2,'0')};
  var nome='pendencias-'+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'-'+p(d.getHours())+p(d.getMinutes())+'.json';
  var conteudo=JSON.stringify({app:'controle-financeiro',tipo:'pendencias',formato:1,exportado_em:d.toISOString(),planilha:PLANILHA,ops:clone(fila)},null,1);
  var dl=MODO==='pwa'?Promise.resolve(DOWNLOADS):NATIVO('downloads');
  return dl.then(function(x){if(!x)throw new Error('baixar arquivos não está disponível aqui');return x.save({filename:nome,data:conteudo})});
}
/* reenfileira as alterações de um arquivo exportado. Os IDs são os mesmos: o que já chegou à planilha não duplica. */
function importar(texto){
  return pronto.then(function(){
    var j;try{j=JSON.parse(texto)}catch(e){throw new Error('arquivo inválido')}
    if(!j||j.tipo!=='pendencias'||!Array.isArray(j.ops))throw new Error('este arquivo não é uma exportação de pendências');
    if(j.planilha&&PLANILHA&&j.planilha!==PLANILHA)throw new Error('o arquivo é de outra planilha');
    var novas=0,iguais=0;
    j.ops.forEach(function(o){
      if(!o||!o.chave||!/^[^/]+\/[^/]+$/.test(o.chave)||(o.k!=='set'&&o.k!=='update'))return;
      if(fila.some(function(x){return x.chave===o.chave&&x.em===o.em&&x.k===o.k}))return void iguais++;
      var antes=fila.some(function(x){return x.chave===o.chave});
      /* edição importada vale sobre a versão que este aparelho conhece agora (é a sua edição sendo restaurada) */
      var n={n:++seqOp,k:o.k,chave:o.chave,st:'pend',tent:0,em:o.em||agoraIso(),base:o.k==='set'?(antes?'enc':(cache[o.chave]?cache[o.chave].v:'novo')):(antes?'enc':(cache[o.chave]?cache[o.chave].v:'novo'))};
      if(o.k==='set')n.d=clone(o.d);else n.p=clone(o.p);
      if(o.k==='set'&&cache[o.chave]&&!antes)n.base='novo';
      fila.push(n);novas++;
    });
    return gravaFila().then(function(){avisa();estado();agendaEnvio(50);return{novas:novas,iguais:iguais}});
  });
}

/* ---------- cópia única do banco do claude.ai para a planilha (só no artefato) ---------- */
function migrar(nomes,prog){
  if(MODO!=='artefato')return Promise.reject(erroT('perm','A cópia só roda dentro do claude.ai.'));
  prog=prog||function(){};
  var velho;
  return NATIVO('db').then(function(d){velho=d;if(!velho)throw erroT('perm','Banco do claude.ai indisponível.');return lerIndice()}).then(function(idx){
    if(Object.keys(idx).length)throw erroT('dados','A aba "Dados" já tem registros. A cópia só roda com a aba vazia, para não duplicar nada.');
    var linhas=[],cont={},i=0;
    function prox(){
      if(i>=nomes.length)return Promise.resolve();
      var n=nomes[i++];prog('Lendo '+n+' ('+i+' de '+nomes.length+')…');
      return velho.collection(n).get().then(function(s){
        if(s.docs.length>=1000)throw erroT('dados','A coleção '+n+' tem 1000 itens ou mais; a leitura pode estar incompleta. Parei.');
        s.docs.forEach(function(d){var o=d.data();linhas.push({ch:n+'/'+d.id,d:o});cont[n]=(cont[n]||0)+1});
      }).then(prox);
    }
    return prox().then(function(){
      /* configurações primeiro: os nomes legíveis de categorias e pagamentos saem delas */
      linhas.sort(function(a,b){var x=a.ch.indexOf('config/')===0?0:1,y=b.ch.indexOf('config/')===0?0:1;return x-y||(a.ch<b.ch?-1:1)});
      linhas.forEach(function(x){if(x.ch.indexOf('config/')===0)cache[x.ch]={v:1,d:x.d,row:null}});sujo=true;
      var k=0;
      function lote(){
        if(k>=linhas.length)return Promise.resolve();
        var parte=linhas.slice(k,k+200);k+=parte.length;prog('Gravando na planilha… '+k+' de '+linhas.length);
        return TR.append(rg(ABA,'A1',ULT+'1'),parte.map(function(x){return linhaDe(x.ch,1,x.d)})).then(lote);
      }
      return lote();
    }).then(function(){prog('Conferindo…');return marcaRev()}).then(function(){return lerTudo(true)}).then(function(){
      var lido={};Object.keys(cache).forEach(function(ch){var c=colDe(ch);lido[c]=(lido[c]||0)+1});
      var dif=Object.keys(cont).filter(function(c){return cont[c]!==lido[c]});
      return{total:linhas.length,porColecao:cont,lidoDeVolta:lido,confere:!dif.length&&!dups.length,diferencas:dif,duplicados:dups.slice()};
    });
  });
}

/* ---------- ponto de entrada ---------- */
var CDSync={
  modo:MODO,planilha:PLANILHA,
  estado:publico,
  onEstado:function(f){ouvEst.push(f);try{f(publico())}catch(e){}return function(){var i=ouvEst.indexOf(f);if(i>=0)ouvEst.splice(i,1)}},
  agora:function(forcar){
    espera=0;
    /* envio preso há mais de 1 minuto (pedido que nunca respondeu): libera para tentar de novo */
    if(rodando&&Date.now()-desde>60000){rodando=false;est.tec=(est.tec?est.tec+' · ':'')+'envio anterior travado, liberado';}
    return proxima()?drena():ciclo(forcar!==false);
  },
  reiniciar:function(){
    var p=[];
    try{if(navigator.serviceWorker)p.push(navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))}))}catch(e){}
    try{if(window.caches)p.push(caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))}))}catch(e){}
    /* a fila e os dados guardados (IndexedDB) NÃO são apagados */
    return Promise.all(p).catch(function(){}).then(function(){location.reload()});
  },
  conectar:function(){Auth.conectar('interativo')},trava:CDTrava,
  exportar:exportar,importar:importar,
  sair:function(){Auth.esquece();estado()},
  resolver:resolve,
  migrar:migrar,
  _fila:function(){return clone(fila)},_cache:function(){return clone(cache)}
};
window.CDSync=CDSync;
var USE=function(nome){
  if(nome==='db')return pronto.then(function(){return DB});
  if(MODO==='artefato')return NATIVO(nome);
  if(nome==='downloads')return Promise.resolve(DOWNLOADS);
  return Promise.resolve(null);
};
if(NATIVO)window.claude.use=USE;else window.claude={use:USE};

function inicia(){
  estado();
  pronto.then(function(){avisa();return ciclo(true)}).then(function(){agendaPoll()});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',inicia);else inicia();
})();
