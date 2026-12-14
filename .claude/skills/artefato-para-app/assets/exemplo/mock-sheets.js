/* Simulação da API REST do Google Sheets (values.get / values.update / values.append) com uma planilha em memória.
   Falhas programáveis: rede caída, resposta perdida depois de gravar, 401 (token vencido), 500. */
'use strict';
function colNum(l){let n=0;for(const c of l)n=n*26+(c.charCodeAt(0)-64);return n-1}
function colLetra(i){let s='';i++;while(i>0){const m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26)}return s}
function parseA1(r){
  const m=/^'?([^'!]+)'?!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/.exec(r);
  if(!m)throw new Error('range inválido: '+r);
  return{aba:m[1],c1:colNum(m[2]),r1:m[3]?+m[3]-1:0,c2:m[4]?colNum(m[4]):(m[3]?colNum(m[2]):colNum(m[2])),r2:m[5]?+m[5]-1:(m[4]?Infinity:(m[3]?+m[3]-1:Infinity))};
}
class Planilha{
  constructor(){this.abas={Dados:[],Controle:[]};this.log=[];this.falhas=[]}
  aba(n){if(!this.abas[n])throw Object.assign(new Error('aba inexistente'),{status:400});return this.abas[n]}
  get(range){
    const a=parseA1(range),t=this.aba(a.aba),out=[];
    for(let r=a.r1;r<t.length&&r<=a.r2;r++){
      const lin=[];for(let c=a.c1;c<=a.c2;c++){const v=(t[r]||[])[c];lin.push(v===undefined?'':v)}
      while(lin.length&&lin[lin.length-1]==='')lin.pop();
      out.push(lin);
    }
    while(out.length&&!out[out.length-1].length)out.pop();
    return out;
  }
  put(range,values){
    const a=parseA1(range),t=this.aba(a.aba);
    values.forEach((lin,i)=>{const r=a.r1+i;t[r]=t[r]||[];lin.forEach((v,j)=>{t[r][a.c1+j]=v})});
  }
  append(range,values){
    const a=parseA1(range),t=this.aba(a.aba);
    let ult=-1;t.forEach((l,i)=>{if(l&&l.some(v=>v!==''&&v!=null))ult=i});
    const ini=ult+1;values.forEach((lin,i)=>{t[ini+i]=lin.slice()});
    return `'${a.aba}'!A${ini+1}:${colLetra(Math.max(...values.map(v=>v.length))-1)}${ini+values.length}`;
  }
  /* utilitários dos testes */
  linhas(){return this.abas.Dados.slice(1).filter(l=>l&&l[0])}
  doc(chave){const l=this.linhas().find(l=>l[0]===chave);return l?{v:+l[1],d:JSON.parse(l[2])}:null}
  semear(docs){
    const COLS=['chave','versao','doc_json','colecao'];this.abas.Dados=[COLS];
    for(const[ch,d]of Object.entries(docs))this.abas.Dados.push([ch,1,JSON.stringify(d),ch.split('/')[0]]);
    this.abas.Controle=[['rev','semente']];
  }
  /* edição "por outra pessoa" direto na planilha */
  editaFora(chave,patch){
    const l=this.abas.Dados.find(l=>l&&l[0]===chave);const d=Object.assign(JSON.parse(l[2]),patch);
    l[1]=+l[1]+1;l[2]=JSON.stringify(d);this.abas.Controle[0]=['rev','fora-'+Date.now()];
  }
}

async function instala(context,pl){
  await context.route('https://sheets.googleapis.com/**',async route=>{
    const req=route.request(),u=new URL(req.url()),met=req.method();
    const m=/\/v4\/spreadsheets\/([^/]+)\/values\/(.+)$/.exec(u.pathname);
    const range=decodeURIComponent(m[2].replace(/:append$/,'')),ehAppend=/:append$/.test(m[2]);
    const tipo=met==='GET'?'get':ehAppend?'append':'put';
    const f=pl.falhas.findIndex(x=>!x.op||x.op===tipo);
    const falha=f>=0?pl.falhas.splice(f,1)[0]:null;
    pl.log.push({tipo,range,falha:falha&&falha.tipo});
    if(pl.semRede||(falha&&falha.tipo==='rede'))return route.abort('internetdisconnected');
    if(falha&&falha.tipo==='lento'){await new Promise(r=>setTimeout(r,falha.ms||4000));return route.abort('timedout').catch(()=>{})}
    if(falha&&falha.tipo==='401')return route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:{code:401,message:'Invalid Credentials'}})});
    if(falha&&falha.tipo==='500')return route.fulfill({status:500,contentType:'application/json',body:'{}'});
    if(req.headers()['authorization']!=='Bearer TOKEN-TESTE')return route.fulfill({status:401,body:'{}'});
    try{
      let corpo;
      if(tipo==='get')corpo={range,majorDimension:'ROWS',values:pl.get(range)};
      else{
        const b=JSON.parse(req.postData()||'{}');
        if(u.searchParams.get('valueInputOption')!=='RAW')throw Object.assign(new Error('valueInputOption'),{status:400});
        if(tipo==='put'){pl.put(range,b.values);corpo={updatedRange:range}}
        else corpo={updates:{updatedRange:pl.append(range,b.values)}};
      }
      /* gravou, mas a resposta não chega ao aparelho */
      if(falha&&falha.tipo==='perde-resposta')return route.abort('connectionreset');
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(corpo)});
    }catch(e){return route.fulfill({status:e.status||500,contentType:'application/json',body:JSON.stringify({error:{message:e.message}})})}
  });
}
module.exports={Planilha,instala,parseA1};
