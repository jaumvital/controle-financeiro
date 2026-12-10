/* Service worker: guarda SÓ os arquivos do próprio app para abrir sem internet.
   Nunca intercepta nem guarda pedidos de outros endereços (API do Google, login): eles passam direto pela rede.
   Regra de ouro: na dúvida, entrega a cópia guardada; nunca entrega ao Safari uma resposta que ele possa recusar
   (redirecionada, de erro ou incompleta), porque no app instalado isso vira tela branca. */
var VERSAO='e19386114398';
var CACHE='cd-app-'+VERSAO;
var ARQS=['./','index.html','config.js','shim.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/icon-180.png'];
self.addEventListener('install',function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(ARQS.map(function(u){return new Request(u,{cache:'reload'})}))}).then(function(){return self.skipWaiting()}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(ks){return Promise.all(ks.filter(function(k){return k.indexOf('cd-app-')===0&&k!==CACHE}).map(function(k){return caches.delete(k)}))}).then(function(){return self.clients.claim()}));
});
function daRede(url){
  return new Promise(function(ok,no){
    var t=setTimeout(function(){no(new Error('tempo'))},6000);
    fetch(url,{cache:'no-store',credentials:'same-origin',redirect:'follow'}).then(function(r){clearTimeout(t);ok(r)},function(e){clearTimeout(t);no(e)});
  });
}
/* resposta "limpa": sem marca de redirecionamento (o Safari recusa essas em navegação) */
function limpa(resp){
  if(!resp.redirected)return Promise.resolve(resp);
  return resp.blob().then(function(b){return new Response(b,{status:200,headers:resp.headers})});
}
function guardada(chave){return caches.match(chave,{ignoreSearch:true}).then(function(x){return x||caches.match('index.html',{ignoreSearch:true})}).then(function(x){return x||caches.match('./')})}
self.addEventListener('fetch',function(e){
  var r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==self.location.origin)return;
  var base=self.registration.scope.replace(self.location.origin,'');
  var caminho=u.pathname.indexOf(base)===0?u.pathname.slice(base.length):'';
  if(r.mode==='navigate'||caminho===''||caminho==='index.html')caminho='index.html';
  if(ARQS.indexOf(caminho)<0)return;
  var url=new URL(caminho==='index.html'?'index.html':caminho,self.registration.scope).href;
  e.respondWith(
    daRede(url).then(function(resp){
      if(!resp||!resp.ok||resp.type!=='basic')throw new Error('resposta inválida');
      return limpa(resp).then(function(ok){
        var cp=ok.clone();caches.open(CACHE).then(function(c){return c.put(caminho,cp)}).catch(function(){});
        return ok;
      });
    }).catch(function(){
      return guardada(caminho).then(function(x){return x||fetch(r)});
    })
  );
});
