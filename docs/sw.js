/* Service worker: guarda SÓ os arquivos do próprio app para abrir sem internet.
   Nunca intercepta nem guarda pedidos de outros endereços (API do Google, login): eles passam direto pela rede. */
var VERSAO='8ef5b7e5805b';
var CACHE='cd-app-'+VERSAO;
var ARQS=['./','index.html','config.js','shim.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/icon-180.png'];
self.addEventListener('install',function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(ARQS.map(function(u){return new Request(u,{cache:'reload'})}))}).then(function(){return self.skipWaiting()}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(ks){return Promise.all(ks.filter(function(k){return k.indexOf('cd-app-')===0&&k!==CACHE}).map(function(k){return caches.delete(k)}))}).then(function(){return self.clients.claim()}));
});
self.addEventListener('fetch',function(e){
  var r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==self.location.origin)return;
  var caminho=u.pathname.slice(self.registration.scope.replace(self.location.origin,'').length)||'index.html';
  if(r.mode==='navigate')caminho='index.html';
  if(ARQS.indexOf(caminho)<0&&caminho!=='index.html')return;
  /* rede primeiro (pega versões novas); sem rede, a cópia guardada */
  /* navegação: fetch(r) sem opções (o iOS antigo recusa opções em pedidos de navegação); arquivos: endereço puro, sem cache HTTP */
  var pedido=r.mode==='navigate'?fetch(r):fetch(r.url,{cache:'no-store'});
  e.respondWith(pedido.then(function(resp){
    if(resp&&resp.ok&&resp.type==='basic'){var cp=resp.clone();caches.open(CACHE).then(function(c){c.put(caminho==='index.html'?'index.html':caminho,cp)})}
    return resp;
  }).catch(function(){return caches.match(caminho==='index.html'?'index.html':caminho,{ignoreSearch:true}).then(function(x){return x||caches.match('./')})}));
});
