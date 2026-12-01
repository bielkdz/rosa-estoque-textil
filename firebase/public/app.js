'use strict';
const $ = (selector) => document.querySelector(selector);
const icons = {
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  box:'<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm-9 5 9 5 9-5m-9 5v8M8 5l9 5"/>',
  activity:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  truck:'<path d="M1 5h13v12H1zm13 5h4l4 4v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  out:'<path d="M12 5v14m-5-5 5 5 5-5"/>',
  in:'<path d="M12 19V5m-5 5 5-5 5 5"/>',
  bars:'<path d="M4 4v16h16M8 15v-3m5 3V8m5 7V5"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  raw:'<path d="M4 6h16M4 12h10M4 18h5"/>'
};
function icon(name){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';}
function hydrateIcons(){document.querySelectorAll('[data-icon]').forEach(el=>{el.innerHTML=icon(el.dataset.icon);});}
const groups = {
  Malha:['Pique','Piquet PV','Piquete Pix','Piquet Algodão','Pv','Pp','Drayfit','Caharel','Aero dray','Base Fit','3D','Helanquinha','Arroz','Helanca'],
  Tactel:['Tecido Tactel'],
  Tecido:['Oxford','Oxford orange','Gabardine','Tricoline','Crepe','Mucelime','Camisaria','Ergonix','Brim leve 100 algodão','Brim pesado algodão','Brim leve 100 poliéster','Brim 100 poliéster']
};
const supplierGroups = {
  'Malhas':['Fio sul (texmalha)','Quatrok','Alpina','Sarkis','Htx','Malha Rio','Caiman','Coltex'],
  'Tactel':['Jetfio','Selene'],
  'Tecidos e fábricas':['Cedro','Litoral','Ab têxtil','Focus','Tecidos total','Estação dos tecidos','Doptex','Geraldo']
};
const materials=Object.entries(groups).flatMap(([category,names])=>names.map(name=>({name,category})));
const materialLabel=(name)=>({Pique:'Piquete','Piquete Pix':'Piquet Mix'}[name]??name);
function supplierLabel(name){
  const label=name.toLocaleUpperCase('pt-BR');
  return label==='QUATROK'?'4K':label;
}
const initialSuppliers=Object.values(supplierGroups).flat();
const formatFor=(category)=>category==='Malha'?'Tubular':'Plano';
function readStock(stored){
  const records=stored?JSON.parse(stored):fresh();
  records.colorCatalog??=[];
  for(const product of records.products) product.format=formatFor(product.category);
  return records;
}
const key='rosa-estoque-textil-v1';
const fresh=()=>({products:[],moves:[],suppliers:[],colorCatalog:[]});
let real=fresh();
let legacyStock=fresh();
let legacyReadError=false;
try{legacyStock=readStock(localStorage.getItem(key));}
catch{legacyReadError=true;}
let stockTag=null;
let stockUpdatedAt=null;
let connected=false;
let busy=false;

const usesFirebase=$('meta[name="stock-provider"]').content==='firebase';
const firebaseStorage=usesFirebase?import('./storage.mjs'):null;
firebaseStorage?.catch(()=>{
  $('#access-status').textContent='Não foi possível conectar. Confira sua internet e tente novamente.';
  $('#retry-access').hidden=false;
});
$('#retry-access').addEventListener('click',()=>window.location.reload());
function stockRequest(options){
  return firebaseStorage?firebaseStorage.then(storage=>storage.request(options)):fetch('/api/estoque',options);
}

async function fetchStock(){
  const response=await stockRequest({cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!response.ok) throw new Error((await response.json().catch(()=>null))?.error||'Não foi possível carregar o estoque compartilhado.');
  real=readStock(await response.text());
  stockTag=response.headers.get('ETag');
  stockUpdatedAt=new Date();
  connected=true;
}

async function writeStock(next){
  const response=await stockRequest({
    method:'PUT',
    headers:{'Content-Type':'application/json',...(stockTag?{'If-Match':stockTag}:{'If-None-Match':'*'})},
    body:JSON.stringify(next),
    signal:AbortSignal.timeout(18000)
  });
  if(response.status===409){
    await fetchStock();
    return false;
  }
  if(!response.ok){
    const result=await response.json().catch(()=>null);
    throw new Error(result?.error||'Não foi possível salvar. Atualize o estoque e confira o histórico.');
  }
  stockTag=response.headers.get('ETag');
  real=next;
  return true;
}

function pendingImport(source=legacyStock){
  const moveIds=new Set(real.moves.map(move=>move.id));
  const suppliers=new Set([...initialSuppliers,...real.suppliers].map(normalize));
  const colors=new Set(real.colorCatalog.map(colorCatalogKey));
  return (source.colorCatalog??[]).some(row=>!colors.has(colorCatalogKey(row)))||
    source.moves.some(move=>!moveIds.has(move.id))||
    source.suppliers.some(name=>!suppliers.has(normalize(name)));
}

function updateSync(message){
  const time=stockUpdatedAt?.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  $('#sync-status').textContent=message??(connected&&time?`Estoque atualizado às ${time}`:'Estoque compartilhado indisponível.');
  $('#export-stock').hidden=!connected;
  $('#import-file-button').hidden=!connected;
  $('#import-stock').hidden=!connected||!pendingImport();
  $('#import-stock').disabled=busy;
}

async function refreshStock(manual=false){
  if(busy||$('#dialog').open||$('#label-dialog').open){
    if(manual===true) notify('Aguarde a operação atual para sincronizar.');
    return;
  }
  busy=true;
  const sync=$('#sync-stock');
  sync.disabled=true;
  if(manual===true){
    sync.textContent='Sincronizando…';
    $('#sync-status').textContent='Consultando o estoque compartilhado…';
  }
  const previous=stockTag;
  const wasConnected=connected;
  try{
    await fetchStock();
    updateSync(legacyReadError?'Estoque conectado. Não foi possível ler os registros antigos deste navegador.':undefined);
    if(previous!==stockTag||!wasConnected){
      const focus=document.activeElement;
      const focusId=$('#content').contains(focus)?focus.id:'';
      const cursor=focusId==='search'?[focus.selectionStart,focus.selectionEnd]:null;
      render();
      if(focusId){
        const next=document.getElementById(focusId);
        next?.focus({preventScroll:true});
        if(cursor) next?.setSelectionRange(...cursor);
      }
    }
  }catch(error){
    connected=false;
    updateSync(manual===true?`A sincronização não foi concluída. ${error.message}`:error.message);
    if(wasConnected) render();
  }finally{
    busy=false;
    sync.disabled=false;
    sync.textContent='Sincronizar';
    $('#import-stock').disabled=false;
  }
}

async function importStock(source=legacyStock){
  if(busy||!connected) return;
  busy=true;
  updateSync('Importando registros deste navegador…');
  try{
    for(let attempt=0;attempt<3;attempt++){
      await fetchStock();
      const next=structuredClone(real);
      const moves=new Set(next.moves.map(move=>move.id));
      const withdrawals=new Set(next.moves.filter(move=>move.type==='saida'&&move.pieceId).map(move=>move.pieceId));
      const additions=source.moves.filter(move=>!moves.has(move.id));
      if(additions.some(move=>move.type==='saida'&&move.pieceId&&withdrawals.has(move.pieceId))){
        throw new Error('Há uma saída diferente para a mesma peça no estoque compartilhado. Os registros deste navegador foram preservados para conferência.');
      }
      const products=new Set(next.products.map(product=>product.id));
      next.products.push(...source.products.filter(product=>!products.has(product.id)));
      next.moves.push(...additions);
      for(const name of source.suppliers){
        if(![...initialSuppliers,...next.suppliers].some(supplier=>normalize(supplier)===normalize(name))) next.suppliers.push(name);
      }
      const colors=new Set(next.colorCatalog.map(colorCatalogKey));
      next.colorCatalog.push(...(source.colorCatalog??[]).filter(row=>!colors.has(colorCatalogKey(row))));
      if(!pendingImport(source)||await writeStock(next)){
        render();
        updateSync('Importação concluída. Os códigos das peças foram preservados.');
        return;
      }
    }
    throw new Error('O estoque mudou durante a importação. Tente novamente.');
  }catch(error){
    updateSync(error.message);
  }finally{
    busy=false;
    $('#import-stock').disabled=false;
  }
}
async function exportStock(){
  if(busy||!connected) return;
  busy=true;
  try{
    await fetchStock();
    const url=URL.createObjectURL(new Blob([JSON.stringify(real)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=`rosa-estoque-${localDate()}.json`;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  }catch(error){updateSync(error.message);}
  finally{busy=false;}
}

function checkBackup(source){
  if(!Array.isArray(source.products)||!Array.isArray(source.moves)||!Array.isArray(source.suppliers)) return false;
  if(source.colorCatalog!==undefined&&(!Array.isArray(source.colorCatalog)||!source.colorCatalog.every(row=>
    row&&['supplier','material','code','color'].every(key=>typeof row[key]==='string'&&row[key].trim())))) return false;
  const ids=new Set(source.products.map(product=>product?.id));
  return ids.size===source.products.length&&
    source.products.every(product=>product&&typeof product.id==='string'&&
      typeof product.name==='string'&&typeof product.supplier==='string'&&
      ['Malha','Tecido','Tactel'].includes(product.category)&&
      ['m','kg'].includes(product.unit)&&Number.isFinite(product.width)&&product.width>0)&&
    source.suppliers.every(name=>typeof name==='string')&&
    new Set(source.moves.map(move=>move?.id)).size===source.moves.length&&
    source.moves.every(move=>move&&typeof move.id==='string'&&
      (move.pieceId===undefined||typeof move.pieceId==='string')&&ids.has(move.product)&&
      ['entrada','saida','ajuste'].includes(move.type)&&
      (move.type!=='ajuste'||Boolean(move.pieceId))&&
      typeof move.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(move.date)&&
      Number.isFinite(move.qty)&&move.qty>0&&typeof move.note==='string');
}

$('#import-file').addEventListener('change',async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file||busy||!connected) return;
  try{
    if(file.size>10_000_000) throw new Error();
    const source=JSON.parse(await file.text());
    if(!source||!checkBackup(source)) throw new Error();
    await importStock(readStock(JSON.stringify(source)));
  }catch{updateSync('Arquivo inválido. Selecione uma cópia do Rosa Estoque Têxtil.');}
});
let resetTag;
let resetting=false;
const resetDialog=$('#reset-dialog');
const resetInput=$('#reset-confirmation');
const resetSubmit=$('#confirm-reset');
const resetMode=$('#reset-mode');
const resetWord=()=>resetMode.value==='cleanup'?'LIMPAR':'ZERAR';
const resetLabel=()=>resetMode.value==='cleanup'?'Limpar dados de teste':'Zerar estoque';
const hasResetData=records=>Boolean(records.products.length||records.moves.length||records.suppliers.length||records.colorCatalog.length);

function prepareReset(pieces){
  resetTag=stockTag;
  const cleanup=resetMode.value==='cleanup';
  $('#reset-count').textContent=cleanup
    ? `${fmt.format(real.products.length)} variações e ${fmt.format(real.moves.length)} registros de movimentação.`
    : pieces.length
      ? `Esta ação zera o saldo atual de ${fmt.format(pieces.length)} ${pieces.length===1?'peça':'peças'}.`
      : 'O estoque já está zerado.';
  $('#reset-description').textContent=cleanup
    ? 'Apaga as peças cadastradas, o histórico, os vínculos com NF-e, os fornecedores adicionados e as tabelas de cores cadastradas. Mantém as listas originais e os usuários.'
    : 'Mantém o histórico, as notas, os fornecedores, as tabelas de cores e os usuários.';
  $('#reset-word').textContent=resetWord();
  resetSubmit.textContent=resetLabel();
  resetInput.value='';
  resetInput.disabled=cleanup?!hasResetData(real):!pieces.length;
  resetSubmit.disabled=true;
}
async function openReset(){
  if(!connected||busy||!firebaseStorage) return;
  const storage=await firebaseStorage;
  if(busy||!storage.canResetStock()||resetDialog.open) return;
  const pieces=availablePieces(real);
  resetMode.value=pieces.length?'balance':'cleanup';
  prepareReset(pieces);
  $('#reset-status').textContent='';
  resetDialog.showModal();
}
function closeReset(){
  if(!resetting) resetDialog.close();
}
$('#cancel-reset').addEventListener('click',closeReset);
$('#close-reset').addEventListener('click',closeReset);
resetDialog.addEventListener('cancel',event=>{if(resetting) event.preventDefault();});
resetMode.addEventListener('change',()=>{
  prepareReset(availablePieces(real));
  $('#reset-status').textContent='';
});
resetInput.addEventListener('input',()=>{
  resetSubmit.disabled=resetting||resetInput.value.trim()!==resetWord();
});
$('#reset-stock-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(busy||resetInput.disabled||resetInput.value.trim()!==resetWord()) return;
  const cleanup=resetMode.value==='cleanup';
  resetting=true;
  busy=true;
  resetMode.disabled=true;
  resetSubmit.disabled=true;
  resetSubmit.textContent=cleanup?'Limpando…':'Zerando…';
  const status=$('#reset-status');
  status.textContent='';
  try{
    const storage=await firebaseStorage;
    if(!storage?.canResetStock()) throw new Error('Entre como admin para resetar os dados.');
    await fetchStock();
    const pieces=availablePieces(real);
    if(stockTag!==resetTag||(cleanup?!hasResetData(real):!pieces.length)){
      prepareReset(pieces);
      status.textContent='O estoque mudou. Confira os dados antes de confirmar novamente.';
      render();
      return;
    }
    const date=localDate();
    const next=cleanup?fresh():{...real,moves:[...real.moves,...pieces.map(piece=>({
      id:crypto.randomUUID(),type:'ajuste',pieceId:piece.pieceId,product:piece.product,qty:piece.qty,date,
      note:'Zeragem de estoque pelo admin.'
    }))]};
    if(!await writeStock(next)){
      prepareReset(availablePieces(real));
      status.textContent='O estoque mudou. Confira os dados antes de confirmar novamente.';
      render();
      return;
    }
    if(cleanup){
      currentInvoice=null;
      entryInvoice=null;
      stockSearch='';
      stockCategory='';
      moveType='';
    }
    resetDialog.close();
    render();
    updateSync(cleanup?'Dados de teste limpos. As listas originais foram mantidas.':'Estoque zerado. O histórico foi preservado.');
    notify(cleanup?'Dados de teste limpos.':'Estoque zerado.');
  }catch(error){
    status.textContent=error.message||'Não foi possível resetar os dados.';
  }finally{
    resetting=false;
    busy=false;
    resetMode.disabled=false;
    resetSubmit.textContent=resetLabel();
    resetSubmit.disabled=resetInput.disabled||resetInput.value.trim()!==resetWord();
  }
});

function localDate(date=new Date()){
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function daysAgo(days){const date=new Date();date.setDate(date.getDate()-days);return localDate(date);}
const pieceCode=(id)=>id.slice(-8).toUpperCase();
const unitFor=(category)=>category==='Malha'?'kg':'m';
const unitsForEntry=(category)=>category==='Malha'?'Peso da peça (kg)':'Comprimento da peça (m)';
function demoData(){
  const data=fresh();
  const examples=[
    ['Oxford','Tecido',150,'Cedro',100,8,5],
    ['Pique','Malha',90,'Fio sul (texmalha)',14,7,4],
    ['Drayfit','Malha',160,'Quatrok',18,6,3],
    ['Tecido Tactel','Tactel',150,'Jetfio',80,5,2],
    ['Tricoline','Tecido',147,'Focus',65,4,1],
    ['Gabardine','Tecido',150,'Litoral',55,3,1],
    ['Crepe','Tecido',145,'Tecidos total',50,2,0],
    ['Helanca','Malha',85,'Malha Rio',23,4,2],
    ['Base Fit','Malha',160,'Coltex',18,3,1]
  ];
  examples.forEach(([name,category,width,supplier,qty,input,output],index)=>{
    const id='ex-'+index;
    data.products.push({id,name,category,format:formatFor(category),width,supplier,unit:unitFor(category)});
    for(let piece=0;piece<input;piece++){
      const pieceId=id+'a'+piece;
      data.moves.push({id:pieceId,pieceId,product:id,type:'entrada',qty,date:daysAgo(13-index),note:'Compra'});
      if(piece<output) data.moves.push({id:id+'b'+piece,pieceId,product:id,type:'saida',qty,date:daysAgo(index%4),note:'Produção'});
    }
  });
  return data;
}
const sample=demoData();
let demo=false;
let page='painel', period='30', stockSearch='', stockCategory='', moveType='';
const data=()=>demo?sample:real;
const titles={
  painel:['Painel','Painel de estoque','Acompanhe o saldo e o consumo de tecidos e malhas.'],
  estoque:['Estoque','Estoque de materiais','Consulte os saldos por largura, formato e fornecedor.'],
  movimentos:['Movimentações','Movimentações','Consulte o histórico de entradas e saídas.'],
  fornecedores:['Fornecedores','Fornecedores','Consulte e cadastre fornecedores e fábricas.']
};
const escape=(value)=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const fmt=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3});
const rounded=(value)=>Math.round(value*1000)/1000;
const day=(date)=>date.split('-').reverse().join('/');
const options=(items,selected='')=>items.map(([value,label])=>`<option value="${escape(value)}" ${value===selected?'selected':''}>${escape(label)}</option>`).join('');
function availablePieces(records){
  const withdrawn=new Set(records.moves.filter(m=>(m.type==='saida'||m.type==='ajuste')&&m.pieceId).map(m=>m.pieceId));
  const current=records.moves.filter(m=>m.type==='entrada'&&m.pieceId&&!withdrawn.has(m.pieceId));
  const legacy=records.moves.filter(m=>!m.pieceId).sort((a,b)=>a.date.localeCompare(b.date)||Number(a.type==='saida')-Number(b.type==='saida'));
  const queues=new Map();
  for(const move of legacy){
    if(!queues.has(move.product)) queues.set(move.product,[]);
    const pieces=queues.get(move.product);
    if(move.type==='entrada'){
      pieces.push({...move,pieceId:move.id});
      continue;
    }
    // Replay old measured withdrawals against the original pieces, including fully withdrawn pieces.
    let remaining=move.qty;
    for(const piece of pieces){
      if(remaining<=0) break;
      const used=Math.min(remaining,piece.qty);
      if(used<=0) continue;
      piece.qty=rounded(piece.qty-used);
      piece.date=move.date;
      remaining=rounded(remaining-used);
    }
  }
  return [...current,...[...queues.values()].flat().filter(piece=>piece.qty>0&&!withdrawn.has(piece.pieceId))];
}
const sortMoves=(moves)=>[...moves].reverse().sort((a,b)=>b.date.localeCompare(a.date));
const normalize=(value)=>value.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const empty=(message)=>`<div class="empty"><i>${icon('box')}</i>${message}</div>`;
const tag=(type)=>`<span class="tag ${type}">${{entrada:'Entrada',saida:'Saída',ajuste:'Ajuste'}[type]}</span>`;
function panel(title,body,extra='',symbol=''){
  return `<section class="panel"><div class="panel-head"><h2>${symbol?icon(symbol):''}${title}</h2>${extra}</div>${body}</section>`;
}
function table(headers,rows){
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function colorLabel(product){
  return product.color ? [product.color, product.colorCode].filter(Boolean).join(' · ') : 'Cor não informada';
}
function productSearch(product){
  return [product.name,materialLabel(product.name),product.supplier,supplierLabel(product.supplier),product.format,product.color,product.colorCode].join(' ');
}
function movementTable(items){
  if(!items.length) return empty('Nenhuma movimentação registrada.');
  return table(['Data','Tipo','Material','Cor','Formato','Fornecedor','Peça','Peso ou comprimento','Observação'],items.map(m=>{
    const p=data().products.find(p=>p.id===m.product);
    return `<tr><td>${day(m.date)}</td><td>${tag(m.type)}</td><td><strong>${escape(materialLabel(p.name))}</strong></td><td><span class="table-color color-option">${productSwatch(p)}${escape(colorLabel(p))}</span></td><td>${p.format} · ${fmt.format(p.width)} cm</td><td>${escape(supplierLabel(p.supplier))}</td><td>${m.pieceId?escape(pieceCode(m.pieceId)):'—'}${!demo&&m.type==='entrada'?` <button type="button" class="secondary label-action" data-label="${escape(m.pieceId||m.id)}">Etiqueta</button>`:''}</td><td>${fmt.format(m.qty)} ${p.unit}</td><td>${escape([m.invoice?'NF-e '+m.invoice.number+' · item '+m.invoice.line:'',m.note].filter(Boolean).join(' · ')||'—')}</td></tr>`;
  }));
}
function metric(label,value,caption,symbol,tone){
  return `<section class="card" style="--tone:var(--${tone})"><div class="metric-top"><i>${icon(symbol)}</i>${label}</div><strong class="value">${value}</strong><small>${caption}</small></section>`;
}
function rank(title,list,maximum,tone,caption){
  const body=list.length?list.map(([name,qty])=>`<div class="rank-row"><div class="rank-label"><span>${escape(name)}</span><strong>${fmt.format(qty)} ${qty===1?'peça':'peças'}</strong></div><div class="bar" aria-hidden="true"><span style="width:${maximum?qty/maximum*100:0}%"></span></div></div>`).join(''):empty('Nenhuma saída por peça no período.');
  return panel(title,`<div class="rank" style="--tone:var(--${tone})"><small>${caption}</small>${body}</div>`,'','bars');
}
function dashboard(){
  const products=data().products;
  const pieces=availablePieces(data());
  const byId=new Map(products.map(p=>[p.id,p]));
  const since=period==='all'?'0000-00-00':daysAgo(Number(period)-1);
  const moves=data().moves.filter(m=>m.date>=since);
  const count=(type)=>moves.filter(m=>m.type===type&&m.pieceId).length;
  const totals=new Map(products.map(p=>[p.name,0]));
  moves.filter(m=>m.type==='saida'&&m.pieceId).forEach(m=>{
    const name=byId.get(m.product).name;
    totals.set(name,totals.get(name)+1);
  });
  const desc=[...totals].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'pt-BR'));
  const asc=[...totals].sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0],'pt-BR'));
  const max=desc[0]?.[1]||0;
  const legacyNotice=moves.some(m=>!m.pieceId)?'<p class="legacy-note">Lançamentos antigos por peso ou comprimento aparecem no histórico. Os totais de movimentação e os rankings contam os lançamentos por peça.</p>':'';
  return `<div class="toolbar"><div class="filters"><label>Período <select id="period">${options([['7','Últimos 7 dias'],['30','Últimos 30 dias'],['90','Últimos 90 dias'],['all','Todo o histórico']],period)}</select></label></div>${demo?'':`<button class="secondary" id="reset-stock" ${!connected||!hasResetData(real)?'disabled':''}>Resetar dados</button>`}</div>
  <div class="cards">
  ${metric('Peças em estoque',fmt.format(pieces.length),'Total disponível','box','pink')}
  ${metric('Peças recebidas',fmt.format(count('entrada')),'No período selecionado','in','green')}
  ${metric('Peças retiradas',fmt.format(count('saida')),'No período selecionado','out','blue')}
  ${metric('Materiais com saldo',new Set(pieces.map(piece=>byId.get(piece.product).name)).size,'Tipos distintos','layers','amber')}
  </div><div class="rank-grid">
  ${rank('Mais saem',desc.filter(([,qty])=>qty>0).slice(0,5),max,'pink','Mais peças retiradas no período')}
  ${rank('Menos saem',asc.slice(0,5),max,'blue','Menos peças retiradas, incluindo materiais sem saída')}
  </div>${legacyNotice}${panel('Últimas movimentações',movementTable(sortMoves(moves).slice(0,5)),'<button class="secondary" data-link="movimentos">Ver histórico</button>','clock')}`;
}
function inventory(){
  const items=data().products.filter(p=>(!stockCategory||p.category===stockCategory)&&normalize(productSearch(p)).includes(normalize(stockSearch)));
  return `<div class="toolbar"><div class="filters"><input type="search" id="search" aria-label="Buscar material" placeholder="Buscar material, cor ou fornecedor" value="${escape(stockSearch)}"><select id="category" aria-label="Categoria">${options([['','Todas as categorias'],...Object.keys(groups).map(name=>[name,name])],stockCategory)}</select></div></div><div id="stock-table">${inventoryTable(items)}</div>`;
}
function inventoryTable(items){
  const pieces=availablePieces(data());
  return panel('Saldo por material',items.length?table(['Material','Cor','Categoria','Formato','Largura','Fornecedor','Peças disponíveis','Peso ou comprimento'],items.map(p=>{
    const available=pieces.filter(piece=>piece.product===p.id);
    const total=available.reduce((sum,piece)=>sum+piece.qty,0);
    return `<tr><td><strong>${escape(materialLabel(p.name))}</strong></td><td><span class="table-color color-option">${productSwatch(p)}${escape(colorLabel(p))}</span></td><td><span class="tag">${p.category}</span></td><td>${p.format}</td><td>${fmt.format(p.width)} cm</td><td>${escape(supplierLabel(p.supplier))}</td><td><strong>${fmt.format(available.length)}</strong></td><td>${fmt.format(total)} ${p.unit}</td></tr>`;
  })):empty('Nenhum material com essa combinação. Registre uma entrada para adicionar estoque.'));
}
function history(){
  const moves=sortMoves(data().moves.filter(m=>!moveType||m.type===moveType));
  return `<div class="toolbar"><label>Tipo <select id="move-type">${options([['','Todas as movimentações'],['entrada','Entradas'],['saida','Saídas'],['ajuste','Ajustes']],moveType)}</select></label></div>${panel('Histórico',movementTable(moves),'','clock')}`;
}
function colorCatalogKey(row){
  return JSON.stringify([normalize(supplierLabel(row.supplier)),normalize(row.material),row.code?'code':'color',normalize(row.code||row.color)]);
}
const fiosulCatalogs={
  Pv:{
    colors:window.fiosulPvColors??[],title:'PV 300',source:'https://fiosulmalhas.com.br/site/produto/malha-pv-antipilling/',
    width:120,metersPerKg:2.45,
    details:[['Largura','1,20 m tubular (±1,5%)'],['Composição','65% poliéster, 35% viscose'],
      ['Rendimento','2,45 m/kg (±5%)'],['Gramatura','170 g/m² (±5%)'],['Acessório','590 ribana PV']]
  },
  'Piquet PV':{
    colors:window.fiosulPiquetPvColors??[],title:'PIQUET PV 088',source:'https://fiosulmalhas.com.br/site/produto/088/',
    width:120,metersPerKg:2.10,
    details:[['Largura','1,20 m tubular (±1,5%)'],['Composição','65% poliéster, 35% viscose'],['Rendimento','2,10 m/kg (±5%)'],
      ['Gramatura','198 g/m² (±5%)'],['Acessórios','970 gola e 975 punho'],['Características','Antipilling e Dry']]
  },
  'Piquete Pix':{
    colors:window.fiosulPiquetMixColors??[],title:'PIQUET MIX 085',source:'https://fiosulmalhas.com.br/site/produto/085/',
    width:120,metersPerKg:2.30,mesclaMetersPerKg:2.31,
    details:[['Largura','1,20 m tubular (±1,5%)'],['Composição','60% poliéster, 40% algodão'],['Rendimento','2,30 m/kg (±5%)'],
      ['Gramatura','181 g/m² (±5%)'],['Acessórios','993 gola e 942 punho'],['Características','Antipilling e alta solidez'],
      ['Versão mescla','67% poliéster, 33% algodão · 180 g/m² (±5%) · 2,31 m/kg (±5%)']]
  }
};
const fiosulSupplier='Fio sul (texmalha)';
const fourKColors=[
  {code:'',color:'BRANCO',hex:'#e6e4df'},
  {code:'15-4305',color:'CINZA',hex:'#a3a6a5'},
  {code:'19-3952',color:'ROYAL',hex:'#182f6c'},
  {code:'15-1307',color:'PEPPER',hex:'#b6a082'},
  {code:'',color:'MESCLA',hex:'#777975'},
  {code:'19-4215',color:'ESTANHO',hex:'#4e5158',material:'Helanca'}
].map(row=>({material:'Pv',...row,supplier:'Quatrok',approximate:true}));
function allCatalogRows(records){
  const base=Object.entries(fiosulCatalogs).flatMap(([material,catalog])=>
    catalog.colors.map(row=>({...row,material,supplier:fiosulSupplier})));
  const combined=new Map([...base,...fourKColors].map(row=>[colorCatalogKey(row),row]));
  for(const row of records.colorCatalog??[]){
    const key=colorCatalogKey(row);
    const original=combined.get(key);
    combined.set(key,{...row,hex:original?.hex,image:original?.image,approximate:original?.approximate});
  }
  return [...combined.values()];
}
function catalogRows(supplier,material){
  return allCatalogRows(real).filter(row=>normalize(supplierLabel(row.supplier))===normalize(supplierLabel(supplier))&&row.material===material)
    .sort((left,right)=>left.color.localeCompare(right.color,'pt-BR')||left.code.localeCompare(right.code,'pt-BR'));
}
function colorSwatch(row,large=false){
  const className=large?'color-swatch color-swatch-large':'color-swatch';
  if(row?.image&&/^\/catalogo\/fiosul-(?:piquet-)?pv\/[0-9]{4}\.webp$/.test(row.image)) return `<img class="${className}" src="${row.image}" alt="" loading="lazy">`;
  if(row?.hex&&/^#[0-9a-f]{6}$/i.test(row.hex)) return `<span class="${className}" aria-hidden="true" style="--swatch:${row.hex}"></span>`;
  return '';
}
function productSwatch(product){
  const supplier=supplierLabel(product.supplier);
  const rows=supplier==='4K'?fourKColors.filter(row=>row.material===product.name):
    supplier===supplierLabel(fiosulSupplier)?fiosulCatalogs[product.name]?.colors:[];
  const match=rows?.find(row=>row.code
    ? normalize(row.code)===normalize(product.colorCode||'')
    : !product.colorCode&&normalize(row.color)===normalize(product.color||''));
  return colorSwatch(match);
}
function catalogPanel(){
  const rows=allCatalogRows(data()).sort((left,right)=>left.supplier.localeCompare(right.supplier,'pt-BR')||
    left.material.localeCompare(right.material,'pt-BR')||left.color.localeCompare(right.color,'pt-BR'));
  const body=rows.length?table(['Fornecedor','Material','Código','Cor'],rows.map(row=>
    `<tr><td>${escape(supplierLabel(row.supplier))}</td><td>${escape(materialLabel(row.material))}</td><td>${escape(row.code||'—')}</td><td><span class="color-option">${colorSwatch(row)}${escape(row.color)}</span></td></tr>`
  )):empty('Cadastre as cores da tabela de um fornecedor para sugerir códigos na entrada.');
  const references=Object.values(fiosulCatalogs).filter(catalog=>catalog.colors.length).map(catalog=>
    `<a href="${escape(catalog.source)}" target="_blank" rel="noopener">${escape(catalog.title)}</a>`);
  const source=references.length?`<p class="catalog-source">Cartelas da Fio Sul. ${references.join(' · ')}</p>`:'';
  return panel('Tabela de cores',source+body,
  `<button class="secondary" id="add-colors" ${demo||!connected?'disabled':''}>Adicionar cores</button>`,'layers');
}
function readColorRows(text){
  const rows=new Map();
  for(const [index,line] of text.split(/\r?\n/).entries()){
    if(!line.trim()) continue;
    const parts=line.split(/[;	]/).map(part=>part.trim());
    const [code,color]=parts;
    if(parts.length!==2||!code||!color||code.length>40||color.length>60)
      throw new Error(`Linha ${index+1}: use CÓDIGO;COR, com um par por linha.`);
    const key=normalize(code);
    if(rows.has(key)) throw new Error(`Linha ${index+1}: o código ${code} aparece mais de uma vez.`);
    rows.set(key,{code,color:color.toLocaleUpperCase('pt-BR')});
  }
  if(!rows.size) throw new Error('Informe pelo menos uma cor.');
  return [...rows.values()];
}
function applyCatalogColor(row){
  const form=$('#entry');
  form.elements.color.value=row.color;
  form.elements['color-code'].value=row.code;
  $('#entry-color-catalog').dataset.applied='true';
}
function entryTechnicalSheet(form){
  const {supplier,material}=form.elements;
  return normalize(supplierLabel(supplier.value))===normalize(supplierLabel(fiosulSupplier))
    ?fiosulCatalogs[material.value]:undefined;
}
function refreshEntryWidth(){
  const form=$('#entry');
  const width=form.elements.width;
  const sheet=entryTechnicalSheet(form);
  if(sheet?.width){
    width.value=sheet.width;
    $('#entry-width-summary').textContent=`Largura da ficha · ${fmt.format(sheet.width)} cm`;
  }else if(width.dataset.technicalSheet==='true'){
    width.value='';
  }
  $('#entry-width-default').hidden=!sheet?.width;
  width.dataset.technicalSheet=String(Boolean(sheet?.width));
  width.closest('label').hidden=Boolean(sheet?.width);
}
function refreshEntryCatalog(reset=false){
  const form=$('#entry');
  const catalog=$('#entry-color-catalog');
  if(!catalog) return;
  const {supplier,material,color}=form.elements;
  const ficha=$('#fiosul-material-specs');
  const article=entryTechnicalSheet(form);
  ficha.hidden=!article?.details;
  if(ficha.dataset.article!==(article?.title||'')){
    ficha.dataset.article=article?.title||'';
    ficha.open=false;
    ficha.innerHTML=article?.details?`<summary>Ficha técnica · ${escape(article.title)}</summary>
      <dl class="material-specs">${article.details.map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
      <a href="${escape(article.source)}" target="_blank" rel="noopener">Ficha da Fio Sul</a>`:'';
  }
  const code=form.elements['color-code'];
  const search=$('#catalog-search');
  if(reset) search.value='';
  const rows=catalogRows(supplier.value,material.value);
  catalog.hidden=!rows.length;
  const query=normalize(search.value.trim());
  const exact=query&&(rows.find(row=>row.code&&normalize(row.code)===query)||
    rows.find(row=>!row.code&&normalize(row.color)===query));
  const output=$('#catalog-match');
  const suggestions=$('#catalog-suggestions');
  if(exact){
    applyCatalogColor(exact);
    output.innerHTML=`<span class="color-option">${colorSwatch(exact,true)}<span>${escape(exact.color)}${exact.code?' · '+escape(exact.code):''}${exact.approximate?'<small>Referência aproximada da foto</small>':exact.hex||exact.image?'<small>Amostra digital da Fio Sul</small>':''}</span></span>`;
    suggestions.innerHTML='';
    return;
  }
  if(catalog.dataset.applied==='true'){color.value='';code.value='';}
  catalog.dataset.applied='false';
  const matches=rows.filter(row=>query&&(normalize(row.code).includes(query)||normalize(row.color).includes(query)));
  output.textContent=!query?'':matches.length?'Selecione uma cor da tabela.':'Nenhuma cor encontrada. Você pode preencher os campos manualmente.';
  suggestions.innerHTML=matches.slice(0,8).map(row=>
    `<button type="button" class="secondary" data-catalog-code="${escape(row.code||row.color)}">${colorSwatch(row)}${escape(row.color)}${row.code?' · '+escape(row.code):''}</button>`
  ).join('');
}
function suppliers(){
  const categories=Object.entries(supplierGroups);
  if(data().suppliers.length) categories.push(['Cadastrados',data().suppliers]);
  const rows=categories.flatMap(([category,names])=>names.map(name=>`<tr><td><strong>${escape(supplierLabel(name))}</strong></td><td><span class="tag">${category}</span></td><td>${data().products.filter(p=>p.supplier===name).length}</td></tr>`));
  return panel('Fornecedores e fábricas',table(['Fornecedor','Grupo','Variações no estoque'],rows),`<button class="primary" id="add-supplier" ${demo||!connected?'disabled':''}>Novo fornecedor</button>`,'truck')+catalogPanel();
}
function render(){
  const [crumb,title,subtitle]=titles[page];
  $('#content').classList.toggle('dashboard-content',page==='painel');
  $('#crumb').textContent=crumb;
  $('#heading').textContent=title;
  $('#subtitle').textContent=subtitle;
  $('#demo-banner').hidden=!demo;
  $('#new-in').disabled=demo||!connected;
  $('#new-out').disabled=demo||!connected;
  $('#consult-stock').hidden=page!=='painel';
  document.querySelectorAll('[data-page]').forEach(button=>button.setAttribute('aria-current',button.dataset.page===page?'page':'false'));
  $('#content').innerHTML={painel:dashboard,estoque:inventory,movimentos:history,fornecedores:suppliers}[page]();
}
let currentInvoice;
let invoiceRead=0;
let entryInvoice;
let formType;
let formMoveId;
let entryPieceIds;
let browsePieces=false;
let pieceResultsLimit=12;
const maxEntryPieces=100;
function field(label,html,wide=false){return `<label class="${wide?'wide':''}">${label}${html}</label>`;}
function materialOptions(type){
  const names=type==='Malha'?groups.Malha:[...groups.Tecido,...groups.Tactel];
  const placeholder=type==='Malha'?'Selecione a malha':'Selecione o tecido';
  return options([['',placeholder],...names.map(name=>[name,materialLabel(name).toLocaleUpperCase('pt-BR')])]);
}
function parseInvoice(xml){
  if(/<!DOCTYPE/i.test(xml)) throw new Error('Selecione um XML de NF-e sem declaração DOCTYPE.');
  const parsed=new DOMParser().parseFromString(xml,'application/xml');
  const root=parsed.documentElement;
  const children=(node,name)=>node?[...node.children].filter(child=>child.localName===name):[];
  const child=(node,name)=>children(node,name)[0];
  const value=(node,name)=>child(node,name)?.textContent.trim()||'';
  const invalid=()=>new Error('O arquivo não contém uma NF-e modelo 55 com itens válidos.');
  const nfe=root.localName==='NFe'?root:root.localName==='nfeProc'?child(root,'NFe'):null;
  const info=child(nfe,'infNFe');
  const identification=child(info,'ide');
  const key=info?.getAttribute('Id')?.match(/^NFe([0-9]{44})$/)?.[1];
  const number=value(identification,'nNF');
  const issueDate=(value(identification,'dhEmi')||value(identification,'dEmi')).slice(0,10);
  const supplier=value(child(info,'emit'),'xNome');
  const items=children(info,'det').map(row=>{
    const product=child(row,'prod');
    return {
      line:row.getAttribute('nItem'),description:value(product,'xProd'),code:value(product,'cProd'),
      unit:value(product,'uCom'),quantity:Number(value(product,'qCom'))
    };
  });
  if(!key||value(identification,'mod')!=='55'||!/^\d{1,9}$/.test(number)||!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)||
     !supplier||supplier.length>100||!items.length||new Set(items.map(item=>item.line)).size!==items.length||
     items.some(item=>!/^\d{1,3}$/.test(item.line)||!item.description||!item.unit||!Number.isFinite(item.quantity)||item.quantity<=0)) throw invalid();
  return {key,number,issueDate,supplier,items};
}
function invoiceItemSaved(key,line){
  return real.moves.some(move=>move.invoice?.key===key&&move.invoice.line===line);
}
function previousInvoiceProduct(item){
  if(!item?.code||!/^\d{44}$/.test(item.key)) return;
  // The issuer document occupies positions 7–20 of the NF-e access key.
  const issuer=item.key.slice(6,20);
  const products=new Map(real.products.map(product=>[product.id,product]));
  const candidates=sortMoves(real.moves.filter(move=>move.type==='entrada'&&move.invoice?.code===item.code&&
    move.invoice.key!==item.key&&move.invoice.key?.slice(6,20)===issuer)).map(move=>({
      product:products.get(move.product),
      sameDescription:normalize(move.invoice.description||'')===normalize(item.description||'')
    })).filter(({product})=>product?.color&&materials.some(material=>material.name===product.name));
  const matching=candidates.filter(candidate=>candidate.sameDescription);
  const relevant=matching.length?matching:candidates;
  if(!matching.length&&new Set(relevant.map(({product})=>
    JSON.stringify([product.name,normalize(product.color),normalize(product.colorCode||'')]))).size>1) return;
  return relevant[0]?.product;
}
function invoiceItemSummary(item,suggestion){
  return `<div class="piece-preview wide"><strong>NF-e ${escape(item.number)} · item ${escape(item.line)}</strong><span>${escape(item.description)} · ${fmt.format(item.quantity)} ${escape(item.unit)}</span><span>${suggestion?'Dados sugeridos a partir de uma entrada anterior deste código. Confira antes de salvar.':'Confira a quantidade recebida e informe a medida de cada peça.'}</span></div>`;
}
function showInvoice(){
  if(!connected||demo) return;
  const preview=$('#invoice-preview');
  const status=$('#invoice-status');
  status.textContent='';
  if(!currentInvoice) preview.innerHTML='';
  else{
    const {key,number,issueDate,supplier,items}=currentInvoice;
    const pending=items.filter(item=>!invoiceItemSaved(key,item.line)).length;
    status.textContent=pending?`${items.length-pending} de ${items.length} itens lançados.`:'Todos os itens desta nota já foram lançados.';
    preview.innerHTML=`<h3>NF-e ${escape(number)}</h3><p>${escape(supplierLabel(supplier))} · emissão em ${day(issueDate)}</p>`+
      table(['Item','Descrição','Código','Quantidade','Entrada'],items.map(item=>{
        const saved=invoiceItemSaved(key,item.line);
        return `<tr><td>${escape(item.line)}</td><td>${escape(item.description)}</td><td>${escape(item.code||'—')}</td><td>${fmt.format(item.quantity)} ${escape(item.unit)}</td><td>${saved?'Lançado':`<button type="button" class="secondary" data-invoice-line="${escape(item.line)}">Conferir item</button>`}</td></tr>`;
      }));
  }
  if(!$('#invoice-dialog').open) $('#invoice-dialog').showModal();
}
$('#invoice-file').addEventListener('change',async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file) return;
  const reading=++invoiceRead;
  currentInvoice=null;
  $('#invoice-preview').innerHTML='';
  $('#invoice-status').textContent='Lendo arquivo…';
  try{
    if(file.size>5*1024*1024) throw new Error('Selecione um XML de até 5 MB.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const header=new TextDecoder().decode(bytes.slice(0,200));
    const encoding=header.match(/encoding=["']([^"']+)["']/i)?.[1]||'utf-8';
    if(reading!==invoiceRead) return;
    currentInvoice=parseInvoice(new TextDecoder(encoding,{fatal:true}).decode(bytes));
    if($('#invoice-dialog').open) showInvoice();
  }catch(error){
    if(reading===invoiceRead) $('#invoice-status').textContent=error.message||'Não foi possível ler o XML.';
  }
});
function entryColorCatalogRow(fields){
  if(fields['save-color']!=='yes') return null;
  const code=(fields['color-code']??'').trim();
  if(!code) throw new Error('Informe o código da cor para salvá-la na tabela do fornecedor.');
  const color=fields.color.trim().toLocaleUpperCase('pt-BR');
  const existing=catalogRows(fields.supplier,fields.material).find(row=>row.code&&normalize(row.code)===normalize(code));
  if(existing&&normalize(existing.color)!==normalize(color)){
    throw new Error(`O código ${code} já está associado a ${existing.color}, e você informou ${color}. Confira os dados ou atualize a associação em Fornecedores → Tabela de cores.`);
  }
  return existing?null:{supplier:fields.supplier,material:fields.material,code,color};
}
function showEntryStep(step, focus=false){
  const form=$('#entry');
  const first=step===1;
  form.dataset.entryStep=String(step);
  $('#entry-material-step').hidden=!first;
  $('#entry-pieces-step').hidden=first;
  $('#entry-step-one').setAttribute('aria-current',first?'step':'false');
  $('#entry-step-two').setAttribute('aria-current',first?'false':'step');
  $('#cancel').textContent=first?'Cancelar':'Voltar';
  $('#save-movement').textContent=first?'Continuar':'Salvar entrada';
  $('#error').textContent='';
  if(!first){
    const {material,supplier,color,width}=form.elements;
    refreshPieceEstimates();
    const colorCode=form.elements['color-code'].value.trim();
    $('#entry-review-material').textContent=[materialLabel(material.value).toLocaleUpperCase('pt-BR'),color.value.trim(),colorCode].filter(Boolean).join(' · ');
    $('#entry-review-details').textContent=`${supplierLabel(supplier.value)} · ${fmt.format(Number(width.value))} cm · ${$('#material-format').textContent}`;
  }
  if(focus){
    $('#dialog').scrollTop=0;
    $(first?'#entry-step-one':'#entry-step-two').focus({preventScroll:true});
  }
}
function validEntryStep(section){
  const invalid=[...$(section).querySelectorAll('input,select,textarea')].find(input=>input.willValidate&&!input.validity.valid);
  if(invalid){invalid.reportValidity();return false;}
  return true;
}
function openForm(type, invoiceLine=null){
  if(!connected||demo) return;
  if(busy){notify('Aguarde a atualização do estoque.');return;}
  stopScanner();
  formMoveId=crypto.randomUUID();
  entryPieceIds=[formMoveId];
  formType=type;
  entryInvoice=invoiceLine;
  $('#dialog').classList.toggle('withdrawal',type==='saida');
  $('#dialog').classList.toggle('entry-dialog',type==='entrada');
  $('#entry').noValidate=type==='entrada';
  $('#cancel').textContent='Cancelar';
  $('#save-movement').hidden=false;
  $('#save-movement').textContent=type==='saida'?'Confirmar saída':'Salvar';
  $('#error').textContent='';
  $('#dialog-title').textContent={entrada:'Registrar entrada',saida:'Registrar saída',supplier:'Novo fornecedor',colors:'Adicionar cores à tabela'}[type];
  const date=field('Data',`<input name="date" type="date" required value="${localDate()}" max="${localDate()}">`);
  const note=field('Observação <small>(opcional)</small>','<input name="note" maxlength="160" placeholder="Ex. compra ou produção">',true);
  if(type==='supplier'){
    $('#fields').innerHTML=field('Nome do fornecedor','<input name="name" maxlength="100" required>',true);
  }else if(type==='colors'){
    const names=[...initialSuppliers,...real.suppliers].sort((a,b)=>a.localeCompare(b,'pt-BR'));
    $('#fields').innerHTML=
      field('Fornecedor','<select name="supplier" required>'+options([['','Selecione'],...names.map(name=>[name,supplierLabel(name)])])+'</select>',true)+
      field('Material','<select name="material" required>'+options([['','Selecione'],...materials.map(item=>[item.name,materialLabel(item.name).toLocaleUpperCase('pt-BR')])])+'</select>',true)+
      field('Cores da tabela','<textarea name="catalog-rows" rows="6" maxlength="24000" required aria-describedby="catalog-help"></textarea>',true)+
      '<small class="wide" id="catalog-help">Cole um par CÓDIGO;COR por linha. Você também pode colar duas colunas de uma planilha, com o código primeiro. Um código já cadastrado nesta tabela terá a cor atualizada.</small>';
  }else if(type==='entrada'){
    const supplierNames=[...initialSuppliers,...real.suppliers];
    const suggestion=previousInvoiceProduct(entryInvoice);
    const invoiceSupplier=entryInvoice&&(suggestion?.supplier||
      supplierNames.find(name=>normalize(supplierLabel(name))===normalize(supplierLabel(entryInvoice.supplier)))||entryInvoice.supplier);
    if(invoiceSupplier&&!supplierNames.includes(invoiceSupplier)) supplierNames.push(invoiceSupplier);
    supplierNames.sort((a,b)=>a.localeCompare(b,'pt-BR'));
    $('#fields').innerHTML=
      '<div class="entry-steps wide"><span id="entry-step-one" tabindex="-1"><b aria-hidden="true">1</b> Material e cor</span><span id="entry-step-two" tabindex="-1"><b aria-hidden="true">2</b> Peças e conferência</span></div>'+
      '<section id="entry-material-step" class="fields wide">'+
      (entryInvoice?invoiceItemSummary(entryInvoice,suggestion):'<div class="entry-invoice-action wide"><button type="button" id="open-invoice" class="secondary">Importar XML da NF-e</button></div>')+
      `<fieldset class="material-tabs wide"><legend>Tipo de material</legend>
        <div class="material-tab-options">
          <label><input type="radio" name="material-type" value="Malha" checked><span>Malhas</span></label>
          <label><input type="radio" name="material-type" value="Tecido"><span>Tecidos</span></label>
        </div>
      </fieldset>`+
      field('<span id="material-label">Malha</span>','<select name="material" required>'+materialOptions('Malha')+'</select>',true)+
      field('Fornecedor','<select name="supplier" required><option value="">Selecione</option>'+options(supplierNames.map(name=>[name,supplierLabel(name)]),invoiceSupplier)+'</select>',true)+
      field('Largura (cm)','<input name="width" type="number" required min="0.1" max="1000" step="0.1" inputmode="decimal">')+
      '<div id="entry-width-default" class="entry-format" hidden><strong id="entry-width-summary"></strong>'+
      '<button type="button" class="secondary" id="adjust-entry-width">Ajustar medidas</button></div>'+
      '<div class="entry-format"><span>Formato automático</span><strong id="material-format">Tubular</strong></div>'+
      '<details id="fiosul-material-specs" class="withdrawal-details wide" hidden></details>'+
      '<div id="entry-color-catalog" class="piece-preview wide" hidden><strong>Tabela de cores do fornecedor</strong>'+
      field('Cor ou código','<input type="search" id="catalog-search" placeholder="Ex. PRETO ou 019" autocomplete="off">')+
      '<p id="catalog-match" role="status"></p><div id="catalog-suggestions" class="actions"></div></div>'+
      field('Cor','<input name="color" maxlength="60" required placeholder="Ex. PRETO">')+
      field('Código da cor (opcional)','<input name="color-code" maxlength="40" placeholder="Ex. 019">')+
      '<label class="entry-save-color wide"><input type="checkbox" name="save-color" value="yes"><span>Salvar cor e código na tabela do fornecedor</span></label>'+
      '</section><section id="entry-pieces-step" class="fields wide" hidden><div class="piece-preview entry-review wide"><strong id="entry-review-material"></strong><span id="entry-review-details"></span></div>'+
      field('Número de peças','<input name="piece-count" type="number" required min="1" max="'+maxEntryPieces+'" step="1" value="1" inputmode="numeric">')+
      date+'<label id="piece-measure-mode" class="entry-save-color wide" hidden><input type="checkbox" name="individual-measures"><span>Informar por peça</span></label>'+
      '<div id="piece-measures" class="piece-measures wide"></div>'+note+'</section>';
    if(suggestion){
      const form=$('#entry');
      const tab=suggestion.category==='Malha'?'Malha':'Tecido';
      const selectedTab=form.querySelector(`[name="material-type"][value="${tab}"]`);
      selectedTab.checked=true;
      selectedTab.dispatchEvent(new Event('change',{bubbles:true}));
      form.elements.material.value=suggestion.name;
      form.elements.width.value=suggestion.width;
      form.elements.color.value=suggestion.color;
      form.elements['color-code'].value=suggestion.colorCode||'';
    }
    refreshEntryWidth();
    showEntryMeasures();
    refreshEntryCatalog();
    showEntryStep(1);
  }else{
    const available=availablePieces(real);
    if(!available.length){notify('Registre uma entrada antes de dar saída.');return;}
    browsePieces=false;
    pieceResultsLimit=12;
    $('#fields').innerHTML=
      '<section class="wide withdrawal-picker" id="withdrawal-picker">'+
      '<button type="button" class="primary" id="start-scan">Escanear QR da peça</button>'+
      field('Buscar peça','<input type="search" id="piece-search" placeholder="Material, cor ou código" autocomplete="off">')+
      '<button type="button" class="secondary" id="browse-pieces" aria-expanded="false" aria-controls="piece-results">Ver peças disponíveis</button>'+
      '<div id="piece-results" hidden></div></section>'+
      '<input type="hidden" name="piece">'+
      '<div class="scan-panel wide" id="scan-panel" hidden><video id="scan-video" playsinline muted hidden aria-label="Câmera para ler o QR Code"></video><p id="scan-status" role="status"></p><button type="button" class="secondary" id="stop-scan">Fechar câmera</button></div>'+
      '<div class="piece-preview wide" id="piece-preview" tabindex="-1" hidden></div>'+
      '<details class="wide withdrawal-details" id="withdrawal-details" hidden><summary>Data e observação <span id="withdrawal-date"></span></summary><div class="fields">'+date+note+'</div></details>';
    refreshPieceSearch();
  }
  $('#dialog').showModal();
}
function refreshPieceSearch(){
  const query=normalize($('#piece-search').value.trim());
  const results=$('#piece-results');
  const browse=$('#browse-pieces');
  const input=$('#entry [name="piece"]');
  const terms=query.split(/\s+/);
  const products=new Map(real.products.map(product=>[product.id,product]));
  const pieces=availablePieces(real);
  if(input.value&&!pieces.some(piece=>piece.pieceId===input.value)) input.value='';
  browse.hidden=Boolean(query);
  browse.setAttribute('aria-expanded',String(browsePieces&&!query));
  browse.textContent=browsePieces?'Ocultar lista':'Ver peças disponíveis';
  results.hidden=!query&&!browsePieces;
  if(!results.hidden){
    const matches=query?pieces.filter(piece=>{
      const product=products.get(piece.product);
      const text=normalize(`${productSearch(product)} ${pieceCode(piece.pieceId)} ${piece.pieceId}`);
      return terms.every(term=>text.includes(term));
    }):pieces;
    results.innerHTML=matches.length?`<p class="piece-count" role="status">${matches.length} ${matches.length===1?'peça encontrada':'peças encontradas'}</p>
      <div class="piece-cards">${matches.slice(0,pieceResultsLimit).map(piece=>{
        const product=products.get(piece.product);
        return `<button type="button" class="secondary piece-card" data-select-piece="${escape(piece.pieceId)}">
          <strong>${escape(materialLabel(product.name))} · ${escape(colorLabel(product))}</strong>
          <span>${escape(supplierLabel(product.supplier))} · ${fmt.format(piece.qty)} ${product.unit} · ${fmt.format(product.width)} cm</span>
          <span>Peça ${escape(pieceCode(piece.pieceId))}</span>
        </button>`;
      }).join('')}</div>${matches.length>pieceResultsLimit?'<button type="button" id="more-pieces" class="secondary">Mostrar mais peças</button>':''}`:
      '<p class="piece-count" role="status">Nenhuma peça encontrada.</p>';
  }
  showSelectedPiece();
}
function showSelectedPiece(focus=false){
  const id=$('#entry [name="piece"]').value;
  const piece=id&&availablePieces(real).find(item=>item.pieceId===id);
  const preview=$('#piece-preview');
  $('#withdrawal-picker').hidden=Boolean(piece);
  $('#withdrawal-details').hidden=!piece;
  $('#save-movement').hidden=!piece;
  preview.hidden=!piece;
  $('#error').textContent='';
  if(!piece) return;
  const product=real.products.find(p=>p.id===piece.product);
  preview.innerHTML=`<strong>${escape(materialLabel(product.name))} · ${fmt.format(piece.qty)} ${product.unit}</strong><strong class="piece-color color-option">${productSwatch(product)}${escape(colorLabel(product))}</strong><span>${escape(supplierLabel(product.supplier))} · ${fmt.format(product.width)} cm · ${product.format}</span><span>Peça ${escape(pieceCode(id))}</span><button type="button" id="change-piece" class="secondary">Trocar peça</button>`;
  const date=$('#entry [name="date"]').value;
  $('#withdrawal-date').textContent=date?day(date):'';
  if(focus) preview.focus();
}
const labelPrefix='rosa-peca:';
function selectScannedPiece(raw){
  const code=raw.trim().toLowerCase();
  const id=code.startsWith(labelPrefix)?code.slice(labelPrefix.length):code;
  const available=availablePieces(real);
  const exact=available.find(piece=>piece.pieceId.toLowerCase()===id);
  const matching=available.filter(piece=>pieceCode(piece.pieceId).toLowerCase()===id);
  const piece=exact||(matching.length===1?matching[0]:null);
  if(!piece) return false;
  $('#entry [name="piece"]').value=piece.pieceId;
  showSelectedPiece(true);
  return true;
}
let scanSession;
function stopScanner(){
  if(!scanSession) return;
  cancelAnimationFrame(scanSession.frame);
  scanSession.stream?.getTracks().forEach(track=>track.stop());
  const video=$('#scan-video');
  if(video) video.srcObject=null;
  scanSession=null;
  if($('#scan-panel')) $('#scan-panel').hidden=true;
  if($('#start-scan')) $('#start-scan').disabled=false;
}
async function startScanner(){
  stopScanner();
  const panel=$('#scan-panel'), status=$('#scan-status'), video=$('#scan-video');
  panel.hidden=false;
  video.hidden=true;
  panel.scrollIntoView({block:'nearest'});
  status.textContent='Abrindo a câmera…';
  $('#start-scan').disabled=true;
  const session={};
  scanSession=session;
  try{
    if(!navigator.mediaDevices?.getUserMedia||!window.jsQR) throw new Error('scanner unavailable');
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    if(scanSession!==session){stream.getTracks().forEach(track=>track.stop());return;}
    session.stream=stream;
    video.srcObject=stream;
    video.hidden=false;
    await video.play();
    if(scanSession!==session) return;
    status.textContent='Aponte a câmera para o QR Code da peça.';
    const canvas=document.createElement('canvas');
    const context=canvas.getContext('2d',{willReadFrequently:true});
    let lastFrame=0;
    const read=(now)=>{
      if(now-lastFrame>=150&&video.readyState>=2&&video.videoWidth){
        lastFrame=now;
        const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight));
        canvas.width=Math.round(video.videoWidth*scale);
        canvas.height=Math.round(video.videoHeight*scale);
        context.drawImage(video,0,0,canvas.width,canvas.height);
        const pixels=context.getImageData(0,0,canvas.width,canvas.height);
        const result=window.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'});
        if(result){
          const found=selectScannedPiece(result.data);
          stopScanner();
          if(found){
            $('#piece-preview').scrollIntoView({block:'nearest'});
            notify('Peça encontrada. Confira os dados e confirme a saída.');
          }else{
            $('#error').textContent='QR Code sem peça disponível neste estoque. Busque pelo material ou tente outro código.';
            $('#error').scrollIntoView({block:'nearest'});
          }
          if(!found) $('#start-scan').focus({preventScroll:true});
          return;
        }
      }
      session.frame=requestAnimationFrame(read);
    };
    session.frame=requestAnimationFrame(read);
  }catch{
    if(scanSession!==session) return;
    stopScanner();
    panel.hidden=false;
    video.hidden=true;
    status.textContent='Câmera indisponível. Verifique a permissão ou busque pelo material ou código.';
  }
}
function openPieceLabel(id){
  openPieceLabels([id]);
}
function openPieceLabels(ids){
  if(!window.qrcode) return;
  const labels=ids.map(id=>{
    const piece=real.moves.find(move=>move.type==='entrada'&&(move.pieceId||move.id)===id);
    if(!piece) return '';
    const product=real.products.find(p=>p.id===piece.product);
    const qr=window.qrcode(0,'M');
    qr.addData(labelPrefix+id);
    qr.make();
    return `<article class="qr-label">${qr.createImgTag(4,16,'QR Code da peça')}<strong>${escape(materialLabel(product.name))} · ${fmt.format(piece.qty)} ${product.unit}</strong><span>Peça ${escape(pieceCode(id))}</span><strong class="piece-color">${escape(colorLabel(product))}</strong><span>${escape(supplierLabel(product.supplier))} · ${fmt.format(product.width)} cm · ${product.format}</span></article>`;
  }).filter(Boolean);
  if(!labels.length) return;
  $('#label-title').textContent=labels.length===1?'Etiqueta da peça':`Etiquetas das ${labels.length} peças`;
  $('#print-label').textContent=labels.length===1?'Imprimir etiqueta':'Imprimir todas as etiquetas';
  $('#piece-label').innerHTML=labels.join('');
  $('#label-dialog').showModal();
}
function refreshPieceEstimates(){
  const form=$('#entry');
  const sheet=entryTechnicalSheet(form);
  const color=normalize(form.elements.color.value);
  const rate=(color.includes('mescla')&&sheet?.mesclaMetersPerKg)||sheet?.metersPerKg;
  $('#piece-measures').querySelectorAll('input').forEach(input=>{
    const estimate=input.parentElement.querySelector('.piece-estimate');
    if(!estimate) return;
    estimate.textContent=rate&&input.validity.valid
      ?`Comprimento estimado · ${fmt.format(Number(input.value)*rate)} m`:'';
  });
}
function showEntryMeasures(reset=false){
  const form=$('#entry');
  const count=form.elements['piece-count'];
  const material=materials.find(m=>m.name===form.elements.material.value);
  const container=$('#piece-measures');
  const previous=reset?[]:[...container.querySelectorAll('input')];
  const size=count.validity.valid?Number(count.value):0;
  const individual=form.elements['individual-measures'];
  if(reset) individual.checked=false;
  $('#piece-measure-mode').hidden=size<=1;
  const shared=size>1&&!individual.checked;
  while(entryPieceIds.length<size) entryPieceIds.push(crypto.randomUUID());
  const previousShared=previous.find(input=>input.name==='piece-qty-shared');
  const commonAmount=previous.every(input=>input.value===previous[0]?.value)?previous[0]?.value:'';
  const unitLabel=material?unitsForEntry(material.category):'Peso ou comprimento da peça';
  // The commercial quantity belongs to the invoice line as a whole.
  const unit=normalize(entryInvoice?.unit||'');
  const invoiceMeasure=size===1&&material&&
    (unitFor(material.category)==='kg'?['kg','kgm'].includes(unit):['m','mtr'].includes(unit))
    ?entryInvoice.quantity:null;
  const validInvoiceMeasure=invoiceMeasure>=0.001&&invoiceMeasure<=999999999&&
    Math.abs(invoiceMeasure*1000-Math.round(invoiceMeasure*1000))<0.00001;
  container.innerHTML=Array.from({length:shared?1:size},(_,index)=>{
    const old=shared?previous[0]:previousShared??previous[index];
    const autofill=(!old||old.dataset.invoiceMeasure==='true')&&validInvoiceMeasure;
    const amount=autofill?invoiceMeasure:old?.dataset.invoiceMeasure==='true'?'':(shared?commonAmount:old?.value)??'';
    const label=shared?`${unitLabel} · mesma medida para as ${size} peças`:`Peça ${index+1} · ${unitLabel}`;
    return field(label,
      `<input name="piece-qty-${shared?'shared':index}" type="number" required ${material?'':'disabled'} min="0.001" max="999999999" step="0.001" inputmode="decimal" value="${escape(amount)}"${autofill?' data-invoice-measure="true"':''}>`+
      (autofill?'<small class="invoice-measure-source">Quantidade da NF-e · confirme para esta peça</small>':'')+
      (material?.category==='Malha'?'<small class="piece-estimate"></small>':''));
  }).join('');
  refreshPieceEstimates();
}
let timer;
function notify(message){
  $('#toast').textContent=message;
  clearTimeout(timer);
  timer=setTimeout(()=>{$('#toast').textContent='';},4500);
}
async function save(fields){
  if(real.moves.some(move=>move.id===formMoveId)){
    finishSave();
    return;
  }
  const next=structuredClone(real);
  if(formType==='colors'){
    const {supplier,material}=fields;
    if(![...initialSuppliers,...real.suppliers].includes(supplier)||!materials.some(item=>item.name===material)){
      $('#error').textContent='Selecione o fornecedor e o material.';
      return;
    }
    const rows=new Map(next.colorCatalog.map(row=>[colorCatalogKey(row),row]));
    for(const color of readColorRows(fields['catalog-rows'])){
      const row={supplier,material,...color};
      rows.set(colorCatalogKey(row),row);
    }
    next.colorCatalog=[...rows.values()];
  }else if(formType==='supplier'){
    const name=fields.name.trim();
    if(!name||[...initialSuppliers,...real.suppliers].some(s=>normalize(supplierLabel(s))===normalize(supplierLabel(name)))){
      $('#error').textContent='Informe um nome de fornecedor diferente dos já cadastrados.';
      return;
    }
    next.suppliers.push(name);
  }else{
    let moves;
    if(formType==='entrada'){
      const material=materials.find(m=>m.name===fields.material);
      const color=fields.color?.trim().toLocaleUpperCase('pt-BR');
      if(!color){$('#error').textContent='Informe a cor da peça.';return;}
      if(entryInvoice&&invoiceItemSaved(entryInvoice.key,entryInvoice.line)){
        $('#error').textContent='Este item da nota já foi lançado. Volte à prévia da nota.';
        return;
      }
      let colorRow;
      try{colorRow=entryColorCatalogRow(fields);}
      catch(error){
        showEntryStep(1,true);
        $('#error').textContent=error.message;
        return;
      }
      if(colorRow) next.colorCatalog.push(colorRow);
      const product={...material,format:formatFor(material.category),width:Number(fields.width),supplier:fields.supplier,unit:unitFor(material.category),color,colorCode:(fields['color-code']??'').trim()};
      let id=next.products.find(p=>Object.keys(product).every(key=>p[key]===product[key]))?.id;
      if(entryInvoice&&![...initialSuppliers,...next.suppliers].includes(fields.supplier)) next.suppliers.push(fields.supplier);
      if(!id){
        id=crypto.randomUUID();
        next.products.push({...product,id});
      }
      const count=Number(fields['piece-count']);
      if(!Number.isInteger(count)||count<1||count>maxEntryPieces){
        $('#error').textContent='Informe de 1 a 100 peças.';
        return;
      }
      moves=entryPieceIds.slice(0,count).map((pieceId,index)=>({
        id:pieceId,pieceId,product:id,qty:Number(fields['piece-qty-shared']??fields['piece-qty-'+index]),entryBatch:formMoveId,...(entryInvoice?{invoice:entryInvoice}:{})
      }));
      if(moves.length!==count||moves.some(move=>!Number.isFinite(move.qty)||move.qty<0.001||move.qty>999999999)){
        $('#error').textContent='Informe o peso ou comprimento de todas as peças.';
        return;
      }
    }else{
      const piece=availablePieces(real).find(item=>item.pieceId===fields.piece);
      if(!piece){
        $('#error').textContent=fields.piece?'Essa peça já saiu do estoque. Atualize a busca.':'Selecione uma peça para confirmar a saída.';
        return;
      }
      if(fields.date<piece.date){
        $('#error').textContent=`Esta peça está disponível a partir de ${day(piece.date)}.`;
        return;
      }
      moves=[{id:formMoveId,pieceId:piece.pieceId,product:piece.product,qty:piece.qty}];
    }
    next.moves.push(...moves.map(move=>({...move,type:formType,date:fields.date,note:fields.note.trim()})));
  }
  if(!await writeStock(next)){
    if(real.moves.some(move=>move.id===formMoveId)){
      finishSave();
      return;
    }
    if(formType==='saida') refreshPieceSearch();
    $('#error').textContent='O estoque mudou em outro aparelho. Confira os dados e confirme novamente.';
    return;
  }
  finishSave();
}
function finishSave(){
  $('#dialog').close();
  render();
  if(formType==='colors') notify('Tabela de cores atualizada.');
  else if(formType==='supplier') notify('Fornecedor cadastrado.');
  else {
    const move=real.moves.find(item=>item.id===formMoveId);
    const code=pieceCode(move.pieceId);
    if(formType==='entrada'){
      const ids=real.moves.filter(item=>item.entryBatch===formMoveId).map(item=>item.pieceId);
      openPieceLabels(ids);
      notify(ids.length===1?`Peça ${code} cadastrada.`:`${ids.length} peças cadastradas.`);
    }else notify(`Saída da peça ${code} registrada.`);
  }
}
function navigate(target){
  page=target;
  render();
  window.scrollTo(0,0);
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button) return;
  if(button.dataset.page||button.dataset.link) navigate(button.dataset.page||button.dataset.link);
  if(button.id==='reset-stock') openReset();
  if(button.id==='exit-demo'){demo=false;render();}
  if(button.id==='adjust-entry-width'){
    const width=$('#entry').elements.width;
    $('#entry-width-default').hidden=true;
    width.closest('label').hidden=false;
    width.focus();
  }
  if(button.id==='open-invoice'){$('#dialog').close();showInvoice();}
  if(button.id==='close-invoice') $('#invoice-dialog').close();
  if(button.dataset.invoiceLine&&currentInvoice){
    const {items,...invoice}=currentInvoice;
    const item=items.find(row=>row.line===button.dataset.invoiceLine);
    if(item&&!busy){$('#invoice-dialog').close();openForm('entrada',{...invoice,...item});}
  }
  if(button.dataset.catalogCode){
    $('#catalog-search').value=button.dataset.catalogCode;
    refreshEntryCatalog();
    $('#catalog-search').focus();
  }
  if(button.id==='browse-pieces'){
    browsePieces=!browsePieces;
    pieceResultsLimit=12;
    refreshPieceSearch();
  }
  if(button.id==='more-pieces'){
    const firstNew=pieceResultsLimit;
    pieceResultsLimit+=12;
    refreshPieceSearch();
    $('#piece-results').querySelectorAll('[data-select-piece]')[firstNew]?.focus();
  }
  if(button.id==='change-piece'){
    $('#entry [name="piece"]').value='';
    showSelectedPiece();
    $('#piece-search').focus();
  }
  if(button.dataset.selectPiece){
    stopScanner();
    $('#entry [name="piece"]').value=button.dataset.selectPiece;
    showSelectedPiece(true);
  }
  if(button.id==='sync-stock') refreshStock(true);
  if(button.id==='import-stock') importStock();
  if(button.id==='export-stock') exportStock();
  if(button.id==='import-file-button') $('#import-file').click();
  if(button.id==='new-in') $('#entry-choice').showModal();
  if(button.id==='close-entry-choice') $('#entry-choice').close();
  if(button.id==='choose-invoice'||button.id==='choose-manual'){
    $('#entry-choice').close();
    if(demo||!connected) return;
    if(button.id==='choose-invoice') showInvoice();
    else openForm('entrada');
  }
  if(button.id==='new-out') openForm('saida');
  if(button.id==='start-scan') startScanner();
  if(button.id==='stop-scan'){
    stopScanner();
    $('#scan-panel').hidden=true;
    $('#start-scan').focus();
  }
  if(button.dataset.label) openPieceLabel(button.dataset.label);
  if(button.id==='close-label') $('#label-dialog').close();
  if(button.id==='print-label') window.print();
  if(button.id==='add-supplier') openForm('supplier');
  if(button.id==='add-colors') openForm('colors');
  if(button.id==='close') $('#dialog').close();
  if(button.id==='cancel'){
    if(formType==='entrada'&&$('#entry').dataset.entryStep==='2') showEntryStep(1,true);
    else $('#dialog').close();
  }
});
$('#content').addEventListener('change',event=>{
  const {id,value}=event.target;
  if(id==='period') period=value;
  else if(id==='category') stockCategory=value;
  else if(id==='move-type') moveType=value;
  else return;
  render();
  $('#'+id)?.focus();
});
$('#content').addEventListener('input',event=>{
  if(event.target.id!=='search') return;
  stockSearch=event.target.value;
  const items=data().products.filter(p=>(!stockCategory||p.category===stockCategory)&&normalize(productSearch(p)).includes(normalize(stockSearch)));
  $('#stock-table').innerHTML=inventoryTable(items);
});
$('#dialog').addEventListener('close',()=>{
  stopScanner();
  if(entryInvoice&&!$('#label-dialog').open) showInvoice();
});
$('#label-dialog').addEventListener('close',()=>{
  if(entryInvoice) showInvoice();
});
window.addEventListener('pagehide',stopScanner);
$('#entry').addEventListener('keydown',event=>{
  if(event.key==='Enter'&&['catalog-search','piece-search'].includes(event.target.id)) event.preventDefault();
});
$('#entry').addEventListener('input',event=>{
  if(event.target.id==='piece-search'){pieceResultsLimit=12;refreshPieceSearch();}
  if(event.target.id==='catalog-search') refreshEntryCatalog();
  if(event.target.name.startsWith('piece-qty-')){
    delete event.target.dataset.invoiceMeasure;
    event.target.parentElement.querySelector('.invoice-measure-source')?.remove();
    refreshPieceEstimates();
  }
  if(['color','color-code'].includes(event.target.name)){
    const catalog=$('#entry-color-catalog');
    if(catalog) catalog.dataset.applied='false';
  }
});
$('#entry').addEventListener('change',event=>{
  const {name,value}=event.target;
  if(formType==='saida'&&name==='date') $('#withdrawal-date').textContent=value?day(value):'';
  if(name==='supplier'&&formType==='entrada'){refreshEntryWidth();refreshEntryCatalog(true);return;}
  if(name==='piece'){showSelectedPiece();return;}
  if(name==='piece-count'||name==='individual-measures'){showEntryMeasures();return;}
  if(formType!=='entrada') return;
  const select=$('#entry [name="material"]');
  if(name==='material-type'){
    select.innerHTML=materialOptions(value);
    $('#material-label').textContent=value;
    $('#material-format').textContent=formatFor(value);
  }else if(name!=='material'){
    return;
  }
  refreshEntryWidth();
  showEntryMeasures(true);
  refreshEntryCatalog(true);
});
$('#entry').addEventListener('invalid',event=>{
  if(formType==='saida'&&event.target.name==='date') $('#withdrawal-details').open=true;
},true);
let saving=false;
$('#dialog').addEventListener('cancel',event=>{
  if(saving) event.preventDefault();
});
$('#entry').addEventListener('submit',async event=>{
  event.preventDefault();
  if(saving||formType==='saida'&&!$('#entry [name="piece"]').value) return;
  if(formType==='entrada'){
    const form=event.target;
    const first=form.dataset.entryStep==='1';
    if(first){
      if(validEntryStep('#entry-material-step')){
        const color=form.elements.color;
        if(!color.value.trim()){ $('#error').textContent='Informe a cor da peça.'; color.focus(); return; }
        try{
          entryColorCatalogRow(Object.fromEntries(new FormData(form)));
          showEntryStep(2,true);
        }catch(error){
          $('#error').textContent=error.message;
          form.elements['color-code'].focus();
        }
      }
      return;
    }
    if(!validEntryStep('#entry-pieces-step')) return;
  }
  const fields=Object.fromEntries(new FormData(event.target));
  const controls=[...event.target.elements].filter(control=>!control.disabled);
  saving=true;
  busy=true;
  controls.forEach(control=>{control.disabled=true;});
  $('#error').textContent='';
  try{
    await fetchStock();
    await save(fields);
    updateSync();
  }catch(error){
    $('#error').textContent=error.message;
  }finally{
    controls.forEach(control=>{control.disabled=false;});
    saving=false;
    busy=false;
    $('#import-stock').disabled=false;
  }
});
hydrateIcons();
render();
refreshStock();
window.addEventListener('focus',refreshStock);
window.addEventListener('rosa-auth',refreshStock);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden) refreshStock();
});
setInterval(()=>{
  if(!document.hidden) refreshStock();
}, 8000);
