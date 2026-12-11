/**
 * Camada de Regras V99-V106: Cadastro de Embalagens, Migracao Ultra Premium, Ficha de Engenharia e Alias Protevet
 */

// ============================================================================
// Patch Block #43 [id="v99-packaging-registry-script"]
// ============================================================================
(function(){
'use strict';
const V99_PACK_KEY='pcp_ctec_pack_custom_v99';
let V99_PACK={};
try{V99_PACK=JSON.parse(localStorage.getItem(V99_PACK_KEY)||'{}')||{}}catch(e){V99_PACK={}}
function v99Key(product){return norm(String(product||''))}
function v99ApKey(ap){const a=apInfo(ap);return a.kind==='L'&&[5,20,50,200].includes(Number(a.liters))?String(Number(a.liters))+'L':''}
function v99Custom(product,ap){const pk=v99Key(product),ak=v99ApKey(ap);return ak?(V99_PACK[pk]?.[ak]||null):null}
function v99Save(){localStorage.setItem(V99_PACK_KEY,JSON.stringify(V99_PACK));try{renderBombonas()}catch(e){}try{renderWeekly()}catch(e){}try{if(typeof save==='function')save()}catch(e){}}
function v99Set(product,ap,data){const pk=v99Key(product),ak=v99ApKey(ap);if(!ak)return;if(!V99_PACK[pk])V99_PACK[pk]={};if(!data){delete V99_PACK[pk][ak];if(!Object.keys(V99_PACK[pk]).length)delete V99_PACK[pk]}else V99_PACK[pk][ak]=data;v99Save()}
const v99PackagingSpecPrev=packagingSpec;
packagingSpec=function(product,ap){const c=v99Custom(product,ap);if(c){if(c.none)return null;if(c.color)return{size:apInfo(ap).liters,color:c.color,model:c.model||'C',brand:'CADASTRO MANUAL',note:'Cadastro manual V99'}}return v99PackagingSpecPrev(product,ap)};
const v99BoxSpecPrev=boxSpec;
boxSpec=function(product){const c=v99Custom(product,'5');if(c){if(c.none)return null;if(c.box)return{type:c.box,units:BOX_RULE.units}}return v99BoxSpecPrev(product)};
function v99Products(){const map=new Map();(D||[]).forEach(x=>{if(isSampleSku(x))return;const ak=v99ApKey(x.ap);if(!ak)return;const key=v99Key(x.produto)+'|'+ak;if(!map.has(key))map.set(key,{line:x.linha||'',product:x.produto||'',ap:ak,code:x.cod||''});else if(!map.get(key).code&&x.cod)map.get(key).code=x.cod});return[...map.values()].sort((a,b)=>String(a.line).localeCompare(String(b.line),'pt-BR')||String(a.product).localeCompare(String(b.product),'pt-BR')||Number(a.ap.replace('L',''))-Number(b.ap.replace('L','')))}
function v99BaseRec(row){const custom=v99Custom(row.product,row.ap);if(custom?.none)return{none:true,color:'',model:'',box:'',custom:true};let spec=null,bx=null;try{spec=packagingSpec(row.product,row.ap)}catch(e){}if(row.ap==='5L'){try{bx=boxSpec(row.product)}catch(e){}}return{none:false,color:spec?.color||'',model:spec?.model||'',box:row.ap==='5L'?(bx?.type||''):'',custom:!!custom}}
function v99State(row){const c=v99Custom(row.product,row.ap);if(c?.none)return'NA';let spec=null;try{spec=packagingSpec(row.product,row.ap)}catch(e){}if(!spec)return'PENDING';if(row.ap==='5L'){let bx=null;try{bx=boxSpec(row.product)}catch(e){}if(!bx)return'PENDING'}return'OK'}
function v99Opt(vals,current,label='Selecione'){return`<option value="">${label}</option>`+vals.map(v=>`<option value="${v}"${String(v)===String(current)?' selected':''}>${v}</option>`).join('')}
function v99Render(){const body=document.getElementById('v99PackBody');if(!body)return;const q=(document.getElementById('v99PackQ')?.value||'').trim().toUpperCase();const filter=document.getElementById('v99PackFilter')?.value||'ALL';let rows=v99Products().map(r=>({...r,state:v99State(r)}));if(q)rows=rows.filter(r=>`${r.line} ${r.product} ${r.ap} ${r.code}`.toUpperCase().includes(q));if(filter==='PENDING')rows=rows.filter(r=>r.state==='PENDING');if(filter==='OK')rows=rows.filter(r=>r.state==='OK');if(filter==='NA')rows=rows.filter(r=>r.state==='NA');body.innerHTML=rows.map(r=>{const rec=v99BaseRec(r),st=r.state;const colorVal=rec.none?'NÃO USA':rec.color;const status=st==='OK'?'<span class="v99-pack-status ok">CADASTRADO</span>':st==='NA'?'<span class="v99-pack-status na">NÃO USA</span>':'<span class="v99-pack-status pending">SEM CADASTRO</span>';const boxCell=r.ap==='5L'?`<select class=v99-box data-product="${encodeURIComponent(r.product)}" data-ap="${r.ap}">${v99Opt(['C-TEC','GLOBO VAC','CROP','SEM EMBLEMA','OUTRA'],rec.box,'—')}</select>`:'—';return`<tr class="${st==='PENDING'?'v99-pending-row':''}"><td>${escHtml(r.line||'—')}</td><td class=v99-prod>${escHtml(r.product)}</td><td><b>${r.ap}</b></td><td class=v99-code>${escHtml(r.code||'—')}</td><td><select class=v99-color data-product="${encodeURIComponent(r.product)}" data-ap="${r.ap}">${v99Opt(['BRANCA','PRATA','AZUL','PRETA','OUTRA','NÃO USA'],colorVal,'—')}</select></td><td><select class=v99-model data-product="${encodeURIComponent(r.product)}" data-ap="${r.ap}" ${rec.none?'disabled':''}>${v99Opt(['B','C','OUTRO'],rec.model,'—')}</select></td><td>${boxCell}</td><td>${status}</td></tr>`}).join('')||'<tr><td colspan=8 class=muted>Nenhum item encontrado.</td></tr>';const all=v99Products();const pending=all.filter(r=>v99State(r)==='PENDING').length;const ok=all.filter(r=>v99State(r)==='OK').length;const na=all.filter(r=>v99State(r)==='NA').length;if(document.getElementById('v99PackTotal'))document.getElementById('v99PackTotal').textContent=all.length;if(document.getElementById('v99PackPending'))document.getElementById('v99PackPending').textContent=pending;if(document.getElementById('v99PackOk'))document.getElementById('v99PackOk').textContent=ok+' / '+na;body.querySelectorAll('.v99-color').forEach(sel=>sel.onchange=()=>{const product=decodeURIComponent(sel.dataset.product),ap=sel.dataset.ap;const old=v99Custom(product,ap)||{};if(sel.value==='')v99Set(product,ap,null);else if(sel.value==='NÃO USA')v99Set(product,ap,{none:true});else v99Set(product,ap,{...old,none:false,color:sel.value,model:old.model||'C',box:old.box||''});v99Render()});body.querySelectorAll('.v99-model').forEach(sel=>sel.onchange=()=>{const product=decodeURIComponent(sel.dataset.product),ap=sel.dataset.ap;let old=v99Custom(product,ap);if(!old){let cur=v99BaseRec({product,ap});old={none:false,color:cur.color||'',model:cur.model||'',box:cur.box||''}}if(!old.color){alert('Selecione primeiro a bombona/cor.');v99Render();return}v99Set(product,ap,{...old,model:sel.value||'C'});v99Render()});body.querySelectorAll('.v99-box').forEach(sel=>sel.onchange=()=>{const product=decodeURIComponent(sel.dataset.product),ap=sel.dataset.ap;let old=v99Custom(product,ap);if(!old){let cur=v99BaseRec({product,ap});old={none:false,color:cur.color||'',model:cur.model||'C',box:cur.box||''}}if(!old.color){alert('Cadastre primeiro a bombona de 5L.');v99Render();return}v99Set(product,ap,{...old,box:sel.value||''});v99Render()})}
function v99Export(){const rows=v99Products().map(r=>{const rec=v99BaseRec(r),state=v99State(r);return[r.line,r.product,r.ap,r.code,rec.none?'NÃO USA':rec.color,rec.none?'':rec.model,r.ap==='5L'?(rec.box||''):'',state]});const csv=[['Linha','Produto','Apresentação','Código CIGAM','Bombona/Cor','Modelo','Caixa 5L','Status'],...rows].map(r=>r.map(escCsv).join(';')).join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'}));a.download='PCP_CTEC_Cadastro_Embalagens.csv';a.click()}
function v99Setup(){const host=document.getElementById('eng_embalagens');if(!host)return;if(!host.dataset.v99){host.dataset.v99='1';host.innerHTML=`<div class=notice><b>Cadastro de embalagens:</b> cada apresentação precisa ter a bombona correta. Para 5L, também é necessário informar a caixa. Itens sem cadastro ficam destacados e <b>não entram na necessidade de bombonas/caixas</b> até serem preenchidos. Use <b>NÃO USA</b> quando a apresentação não utilizar bombona.</div><div class=v99-pack-summary><div class=v99-pack-kpi><small>Apresentações</small><b id=v99PackTotal>0</b></div><div class=v99-pack-kpi><small>Sem cadastro</small><b id=v99PackPending>0</b></div><div class=v99-pack-kpi><small>Cadastradas / não usam</small><b id=v99PackOk>0</b></div></div><div class=toolbar><input id=v99PackQ placeholder="Buscar produto, código ou apresentação"><select id=v99PackFilter><option value=ALL>Todos</option><option value=PENDING>Somente sem cadastro</option><option value=OK>Somente cadastrados</option><option value=NA>Somente não usa</option></select><button id=v99PackExport class=secondary>Exportar cadastro CSV</button></div><div class=tablewrap><table class=v99-pack-table><thead><tr><th>Linha</th><th>Produto</th><th>Apres.</th><th>Código</th><th>Bombona / cor</th><th>Modelo</th><th>Caixa 5L</th><th>Status</th></tr></thead><tbody id=v99PackBody></tbody></table></div><div class=v99-help>As alterações são salvas automaticamente neste navegador e passam a valer na Programação Semanal e em Pedidos de Bombonas.</div>`;document.getElementById('v99PackQ').oninput=v99Render;document.getElementById('v99PackFilter').onchange=v99Render;document.getElementById('v99PackExport').onclick=v99Export}v99Render()}
const v99RenderEngineeringPrev=renderEngineering;
renderEngineering=function(){const r=v99RenderEngineeringPrev.apply(this,arguments);v99Setup();return r};
function v99Wire(){v99Setup();const tab=document.querySelector('[data-engview="embalagens"]');if(tab)tab.addEventListener('click',()=>setTimeout(v99Setup,0))}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',v99Wire);else v99Wire();setTimeout(v99Wire,100);
})();

// ============================================================================
// Patch Block #44 [id="v102-ultra-premium-clean-migration"]
// ============================================================================
(function(){
'use strict';
const V102_PAIRS=[
  {old:'Acid Ultra',name:'Acid Ultra Premium',formula:'TEC CID',codes:{'5':'002322','20':'002200','50':'002201'}},
  {old:'Alca Ultra',name:'Alca Ultra Premium',formula:'TEC CLOR PREMIUM',codes:{'5':'002202','20':'002203','50':'002204'}}
];
const v102N=v=>norm(String(v||''));
const v102Ap=x=>String(apInfo(x?.ap).liters||String(x?.ap||'').match(/\d+/)?.[0]||'');
function v102MergeData(){
  V102_PAIRS.forEach(p=>{
    D.forEach(x=>{
      if(v102N(x.produto)===v102N(p.old)){
        x.produto=p.name;
        if(x.item)x.item=String(x.item).replace(new RegExp(p.old,'ig'),p.name);
      }
    });
    ['5','20','50','200'].forEach(ap=>{
      const rows=D.filter(x=>v102N(x.produto)===v102N(p.name)&&v102Ap(x)===ap&&!isSampleSku(x));
      if(!rows.length)return;
      const expected=p.codes[ap]||'';
      let target=rows.find(x=>expected&&String(x.cod||'').replace(/^0+/,'')===expected.replace(/^0+/,''))||rows.find(x=>String(x.cod||'').trim())||rows[0];
      rows.forEach(x=>{
        if(x===target)return;
        if((target.est===''||target.est===null||target.est===undefined) && x.est!==''&&x.est!==null&&x.est!==undefined)target.est=x.est;
        if(!target.atual&&x.atual)target.atual=x.atual;
        if(Array.isArray(x.hist)&&x.hist.length)target.hist=[...(target.hist||[]),...x.hist];
        if(x.pedidoAtivo===true)target.pedidoAtivo=true;
        if(x.semPedido===false)target.semPedido=false;
      });
      target.linha='ANVISA';target.produto=p.name;target.tipo='Terceirizado';target.marca='Terceirizada';target.fabricacao='Interna';target.terceiroPedido=true;
      target.ap=ap;target.item=p.name+' '+ap+'L';if(expected)target.cod=expected;
      for(let i=D.length-1;i>=0;i--)if(D[i]!==target&&rows.includes(D[i]))D.splice(i,1);
    });
  });
}
function v102MigratePlans(){
  if(typeof MPS==='undefined'||!MPS)return;
  (MPS.batches||[]).forEach(b=>V102_PAIRS.forEach(p=>{if(v102N(b.produto)===v102N(p.old))b.produto=p.name}));
  const containers=[];
  if(MPS.masterPlans&&typeof MPS.masterPlans==='object')containers.push(...Object.values(MPS.masterPlans));
  if(MPS.plans&&typeof MPS.plans==='object')containers.push(...Object.values(MPS.plans));
  containers.forEach(obj=>{
    if(!obj||typeof obj!=='object')return;
    V102_PAIRS.forEach(p=>{
      Object.keys(obj).forEach(k=>{
        if(v102N(k).includes(v102N(p.old))&&!v102N(k).includes(v102N(p.name))){
          const nk=k.replace(new RegExp(p.old,'ig'),p.name);
          if(!(nk in obj))obj[nk]=obj[k];
          delete obj[k];
        }
      });
    });
  });
}
function v102MigrateOverrides(){
  if(typeof OPS!=='undefined'&&OPS){
    OPS.formulaLinks=OPS.formulaLinks||{};
    V102_PAIRS.forEach(p=>{
      const ok=v102N(p.old),nk=v102N(p.name);
      if(OPS.formulaLinks[ok]&&!OPS.formulaLinks[nk])OPS.formulaLinks[nk]={...OPS.formulaLinks[ok],product:p.name,formula:p.formula,relation:'IGUAL',active:true,line:'ANVISA'};
      delete OPS.formulaLinks[ok];
    });
  }
  try{
    const key='pcp_ctec_pack_custom_v99',o=JSON.parse(localStorage.getItem(key)||'{}')||{};let changed=false;
    V102_PAIRS.forEach(p=>{const ok=v102N(p.old),nk=v102N(p.name);if(o[ok]){o[nk]={...(o[ok]||{}),...(o[nk]||{})};delete o[ok];changed=true}});
    if(changed)localStorage.setItem(key,JSON.stringify(o));
  }catch(e){}
}
function v102Run(){
  try{v102MergeData();v102MigratePlans();v102MigrateOverrides();save()}catch(e){console.error('V102 migração',e)}
  try{render()}catch(e){}
  try{renderEngineering()}catch(e){}
  try{renderMPS()}catch(e){}
  try{renderBatches()}catch(e){}
  try{renderWeekly()}catch(e){}
  try{renderBombonas()}catch(e){}
  try{renderMRP()}catch(e){}
}
window.v102Run=v102Run;
v102Run();
setTimeout(v102Run,100);
})();

// ============================================================================
// Patch Block #45 [id="v104-pro-formula-links"]
// ============================================================================
(function(){
'use strict';
function v104ApplyProFormulaLinks(){
  if(!window.OPS || typeof v61Key!=='function' || typeof save!=='function'){
    setTimeout(v104ApplyProFormulaLinks,100);return;
  }
  OPS.formulaLinks=OPS.formulaLinks||{};
  const defs=[
    {product:'Acid Pro',formula:'TEC CID'},
    {product:'Alca Pro',formula:'TEC CLOR PREMIUM'}
  ];
  let changed=false;
  defs.forEach(d=>{
    const k=v61Key(d.product);
    const cur=OPS.formulaLinks[k]||{};
    if(cur.product!==d.product || cur.formula!==d.formula || cur.relation!=='IGUAL' || cur.active===false || cur.line!=='ANVISA'){
      OPS.formulaLinks[k]={...cur,product:d.product,formula:d.formula,relation:'IGUAL',note:'Produto terceirizado ANVISA com fabricação interna.',active:true,line:'ANVISA',updatedAt:Date.now()};
      changed=true;
    }
  });
  if(changed){
    save();
    try{renderEngineering()}catch(e){}
    try{renderMRP()}catch(e){}
  }
}
window.v104ApplyProFormulaLinks=v104ApplyProFormulaLinks;
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',v104ApplyProFormulaLinks);else v104ApplyProFormulaLinks();
})();

// ============================================================================
// Patch Block #46 [id="v105-product-sheet-script"]
// ============================================================================
(function(){
'use strict';
const $105=id=>document.getElementById(id);
function v105Rows(product){return (D||[]).filter(x=>norm(x.produto)===norm(product)).sort((a,b)=>{let aa=apInfo(a.ap||''),bb=apInfo(b.ap||'');return Number(aa.liters||aa.kg||999)-Number(bb.liters||bb.kg||999)})}
function v105Manufacturing(product){let t=typeof tankMaster==='function'?tankMaster(product):null;if(t?.manufacturing)return t.manufacturing;let rows=v105Rows(product);if(rows.length&&typeof isThird==='function')return rows.some(x=>isThird(x))?'Terceirizado • fabricação interna':'Próprio';return '—'}
function v105TankReference(product,link){let own=typeof tankMaster==='function'?tankMaster(product):null;if(own)return {tank:own,source:'Cadastro do produto'};if(link?.formula){let candidates=(TANK_MASTER||[]).filter(t=>{try{let l=productFormulaLink(t.product);return l?.formula===link.formula&&t.mainTank&&norm(t.mainTank)!=='NAO HA'}catch(e){return false}});if(candidates.length){let base=candidates.find(t=>norm(t.product)===norm(link.formula))||candidates[0];return {tank:base,source:'Referência pela mesma fórmula — confirmar para este produto'}}}return {tank:null,source:'Sem tanque cadastrado'}}
function v105PackStatus(product,ap){let spec=null,bx=null;try{spec=packagingSpec(product,ap)}catch(e){}let info=apInfo(ap||'');if(info.kind!=='L'||![5,20,50,200].includes(Number(info.liters)))return {spec:null,bx:null,status:'N/A'};if(Number(info.liters)===5){try{bx=boxSpec(product)}catch(e){}}let ok=!!spec&&(Number(info.liters)!==5||!!bx);return {spec,bx,status:ok?'OK':'PENDENTE'}}
function v105PresentationTable(product){
  let rows=v105Rows(product);if(!rows.length)return '<div class=v105-note>Sem apresentações cadastradas na base de produtos.</div>';
  let out=rows.map(x=>{let p=v105PackStatus(product,x.ap),spec=p.spec,bx=p.bx,st=p.status==='OK'?'<span class="v105-status v105-ok">OK</span>':p.status==='PENDENTE'?'<span class="v105-status v105-miss">SEM DEFINIÇÃO</span>':'<span class="v105-status v105-na">N/A</span>';let stock=x.est===null||x.est===undefined||x.est===''?'—':Number(x.est).toLocaleString('pt-BR');let bomb=spec?escHtml(spec.color||'—'):(p.status==='PENDENTE'?'<b style="color:#b91c1c">SEM DEFINIÇÃO</b>':'—');let model=spec?escHtml(spec.model||'—'):'—';let caixa=bx?escHtml((bx.type||'')+(bx.units?' • '+bx.units+' un.':'')):(apInfo(x.ap).liters===5&&p.status==='PENDENTE'?'<b style="color:#b91c1c">SEM DEFINIÇÃO</b>':'—');return '<tr><td><b>'+escHtml(x.ap||'—')+'</b></td><td>'+escHtml(x.cod||'—')+'</td><td>'+stock+'</td><td>'+bomb+'</td><td>'+model+'</td><td>'+caixa+'</td><td>'+st+'</td></tr>'}).join('');
  return '<table class=v105-sheet-table><thead><tr><th>Apresentação</th><th>Código CIGAM</th><th>Estoque</th><th>Bombona</th><th>Modelo</th><th>Caixa</th><th>Status embalagem</th></tr></thead><tbody>'+out+'</tbody></table>';
}
function v105FormulaTable(link){if(!link?.formula)return '<div class=v105-note><b style="color:#b91c1c">Produto sem fórmula vinculada.</b></div>';let f=formulaGet(link.formula);if(!f||f.pending)return '<div class=v105-note><b style="color:#b91c1c">Fórmula '+escHtml(link.formula)+' pendente ou não encontrada.</b></div>';let comps=(f.components||[]).filter(c=>Number(c.pct)>0);return '<table class=v105-sheet-table><thead><tr><th>Matéria-prima</th><th>% na fórmula</th></tr></thead><tbody>'+comps.map(c=>'<tr><td>'+escHtml(c.material)+'</td><td><b>'+Number(c.pct).toLocaleString('pt-BR',{maximumFractionDigits:5})+'%</b></td></tr>').join('')+'</tbody></table>'}
function v105Open(product){
  product=decodeURIComponent(product||'');let link=productFormulaLink(product)||{},f=link.formula?formulaGet(link.formula):null,ref=v105TankReference(product,link),t=ref.tank,rows=v105Rows(product),dens=typeof productDensity==='function'?productDensity(product):null,br=BATCH_REFS?.[product];let packPending=rows.filter(x=>v105PackStatus(product,x.ap).status==='PENDENTE').length;
  $105('v105SheetTitle').textContent=product;$105('v105SheetSub').textContent='Ficha completa de engenharia do produto';
  let tankWarn=ref.source.startsWith('Referência')?'<div class=v105-note><b>Atenção:</b> o tanque exibido foi localizado por produto com a mesma fórmula e ainda deve ser confirmado para este produto.</div>':'';
  $105('v105SheetBody').innerHTML=`<div class=v105-kpis>
    <div class=v105-kpi><small>Linha</small><b>${escHtml(link.line||rows[0]?.linha||'—')}</b></div><div class=v105-kpi><small>Fabricação</small><b>${escHtml(v105Manufacturing(product))}</b></div><div class=v105-kpi><small>Fórmula</small><b>${escHtml(link.formula||'SEM FÓRMULA')}</b></div><div class=v105-kpi><small>Relação</small><b>${escHtml(link.relation||'—')}</b></div><div class=v105-kpi><small>Densidade</small><b>${dens?Number(dens).toLocaleString('pt-BR',{maximumFractionDigits:4})+' kg/L':'—'}</b></div><div class=v105-kpi><small>Embalagens pendentes</small><b style="${packPending?'color:#b91c1c':''}">${packPending}</b></div></div>
    <div class=v105-two><div class=v105-section><div class=v105-section-head><h4>Produção / tanque</h4><span>${escHtml(ref.source)}</span></div><table class=v105-sheet-table><tbody><tr><td>Tanque principal</td><td><b>${escHtml(t?.mainTank||'SEM DEFINIÇÃO')}</b></td></tr><tr><td>Tanque alternativo</td><td>${escHtml(t?.altTank||'—')}</td></tr><tr><td>Capacidade</td><td>${t?.capacityL?Number(t.capacityL).toLocaleString('pt-BR')+' L':'—'}</td></tr><tr><td>Batelada cheia</td><td>${t?.fullKg?Number(t.fullKg).toLocaleString('pt-BR')+' kg':'—'}</td></tr><tr><td>Meia batelada</td><td>${t?.halfKg?Number(t.halfKg).toLocaleString('pt-BR')+' kg':'—'}</td></tr><tr><td>Mínimo operacional</td><td>${t?.minKg?Number(t.minKg).toLocaleString('pt-BR')+' kg':'—'}</td></tr><tr><td>Referência cadastrada</td><td>${br!==undefined&&br!==''?Number(br).toLocaleString('pt-BR')+' kg':'—'}</td></tr></tbody></table>${tankWarn}</div>
    <div class=v105-section><div class=v105-section-head><h4>Resumo da fórmula</h4><span>${f&&!f.pending?(f.components||[]).filter(c=>Number(c.pct)>0).length+' componentes':'—'}</span></div><table class=v105-sheet-table><tbody><tr><td>Fórmula utilizada</td><td><b>${escHtml(link.formula||'SEM FÓRMULA')}</b></td></tr><tr><td>Tipo</td><td>${escHtml(link.relation||'—')}</td></tr><tr><td>Base da variação</td><td>${escHtml(f?.base||'—')}</td></tr><tr><td>Soma da fórmula</td><td>${f&&!f.pending?formulaSum(f).toLocaleString('pt-BR',{maximumFractionDigits:5})+'%':'—'}</td></tr><tr><td>Observação</td><td>${escHtml(link.note||f?.note||'—')}</td></tr></tbody></table></div></div>
    <div class=v105-section><div class=v105-section-head><h4>Apresentações, códigos e embalagens utilizadas</h4><div class=v105-actions><button class=primary id=v105GoPack>Editar embalagens</button></div></div>${v105PresentationTable(product)}</div><div class=v105-section><div class=v105-section-head><h4>Matérias-primas da fórmula (${escHtml(link.formula||'SEM FÓRMULA')})</h4><div class=v105-actions>${link.formula?`<button class=primary id=v105EditFormula data-f="${encodeURIComponent(link.formula)}">✏️ Editar composição da fórmula</button>`:''}</div></div>${v105FormulaTable(link)}</div>`;
  $105('v105GoPack').onclick=()=>{$105('v105ProductSheet').close();let tab=document.querySelector('[data-engview="embalagens"]');if(tab)tab.click();setTimeout(()=>{let q=$105('v99PackQ')||$105('engPackQ');if(q){q.value=product;q.dispatchEvent(new Event('input',{bubbles:true}));q.focus()}},80)};
  if($105('v105EditFormula'))$105('v105EditFormula').onclick=e=>{let fn=decodeURIComponent(e.currentTarget.dataset.f||'');$105('v105ProductSheet').close();if(typeof openFormula==='function')openFormula(fn,false)};
  $105('v105ProductSheet').showModal();
}
window.v105OpenProductSheet=v105Open;
function v105AddButtons(){let body=$105('engProductBody');if(!body)return;body.querySelectorAll('tr').forEach(tr=>{let sel=tr.querySelector('.v61-formula-select');if(!sel)return;let host=tr.querySelector('.eng-row-actions')||tr.lastElementChild;if(!host||host.querySelector('.v105-sheet-btn'))return;let b=document.createElement('button');b.className='smallbtn primary v105-sheet-btn';b.textContent='Ficha';b.dataset.product=sel.dataset.product;b.onclick=e=>{e.stopPropagation();v105Open(b.dataset.product)};host.insertBefore(b,host.firstChild)})}
const v105RenderEngineeringPrev=renderEngineering;renderEngineering=function(){let r=v105RenderEngineeringPrev.apply(this,arguments);setTimeout(v105AddButtons,0);return r};
$105('v105SheetClose').onclick=()=>$105('v105ProductSheet').close();if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(v105AddButtons,100));else setTimeout(v105AddButtons,100);
})();

// ============================================================================
// Patch Block #47 [id="v106-protevet-desincrustante-alias"]
// ============================================================================
(function(){
'use strict';
const V106_PROTEVET=[
  {code:'899',report:'PROTEVET ALCALINO DESINCRUSTANTE',product:'Protevet Alcalino',ap:'5',stock:-48},
  {code:'900',report:'PROTEVET ALCALINO DESINCRUSTANTE',product:'Protevet Alcalino',ap:'20',stock:-80},
  {code:'901',report:'PROTEVET ALCALINO DESINCRUSTANTE',product:'Protevet Alcalino',ap:'50',stock:-29},
  {code:'903',report:'PROTEVET ACIDO DESINCRUSTANTE',product:'Protevet Ácido',ap:'5',stock:-48},
  {code:'904',report:'PROTEVET ACIDO DESINCRUSTANTE',product:'Protevet Ácido',ap:'20',stock:-68},
  {code:'905',report:'PROTEVET ACIDO DESINCRUSTANTE',product:'Protevet Ácido',ap:'50',stock:-24}
];
function v106Code(v){return String(v||'').replace(/\D/g,'').replace(/^0+/,'')||'0'}
function v106RuleByCode(c){const k=v106Code(c);return V106_PROTEVET.find(r=>v106Code(r.code)===k)||null}
function v106RuleByName(n){
  const s=norm(n||'');
  const size=(s.match(/\b(5|20|50)\s*L\b/)||[])[1];
  if(!size)return null;
  return V106_PROTEVET.find(r=>r.ap===size && (s.includes(norm(r.report))||s.includes(norm(r.product))))||null;
}
function v106CanonicalRow(rule){
  let x=(D||[]).find(z=>norm(z.produto)===norm(rule.product) && apInfo(z.ap||z.item||'').kind==='L' && Number(apInfo(z.ap||z.item||'').liters)===Number(rule.ap));
  if(!x){
    x={linha:'ANVISA',produto:rule.product,ap:rule.ap,item:`${rule.product} ${rule.ap}L`,cod:'',ref:0,att:0,est:'',atual:'',pedidoAtivo:false,hist:[]};
    D.push(x);
  }
  return x;
}
function v106MergeAliases(){
  const first=!OPS.protevetDesincrustanteV106;
  const now=new Date().toLocaleString('pt-BR');
  V106_PROTEVET.forEach(rule=>{
    const target=v106CanonicalRow(rule);
    const aliases=(D||[]).filter(z=>z!==target && (
      v106Code(z.cod)===v106Code(rule.code) ||
      (norm(z.produto||'').includes(norm(rule.report)) && Number(apInfo(z.ap||z.item||'').liters)===Number(rule.ap)) ||
      (norm(z.item||'').includes(norm(rule.report)) && Number(apInfo(z.ap||z.item||'').liters)===Number(rule.ap))
    ));
    aliases.forEach(a=>{
      if((target.est===''||target.est===null||target.est===undefined) && a.est!==''&&a.est!==null&&a.est!==undefined)target.est=a.est;
      if(a.atual && (!target.atual || String(a.atual)>String(target.atual)))target.atual=a.atual;
      target.hist=target.hist||[];
      (Array.isArray(a.hist)?a.hist:[]).forEach(h=>target.hist.push(h));
    });
    target.linha='ANVISA';
    target.produto=rule.product;
    target.ap=rule.ap;
    target.item=`${rule.product} ${rule.ap}L`;
    target.cod=rule.code;
    target.tipo='Terceirizado';
    target.terceiroPedido=true;
    target.nomeRelatorio=rule.report;
    target.ref=target.ref||0;
    target.att=target.att||0;
    if(first){
      target.est=rule.stock;
      target.atual=now;
      target.pedidoAtivo=true;
      target.semPedido=false;
      target.hist=target.hist||[];
      target.hist.push({data:now,estoque:rule.stock,rel:'Cadastro V106',evento:'Alias DESINCRUSTANTE consolidado no PROTEVET'});
    }
  });
  for(let i=D.length-1;i>=0;i--){
    const z=D[i],r=v106RuleByCode(z.cod)||v106RuleByName(z.item||z.produto||'');
    if(!r)continue;
    const canonical=norm(z.produto)===norm(r.product) && Number(apInfo(z.ap||z.item||'').liters)===Number(r.ap);
    if(!canonical && (norm(z.produto||'').includes('DESINCRUSTANTE')||norm(z.item||'').includes('DESINCRUSTANTE')))D.splice(i,1);
  }
  OPS.protevetDesincrustanteV106=true;

  // V108: Unificacao definitiva de Tablet Clor (5L/20L/50L/200L) + 001256 TABLETE CLOR 150GR em Tablete Clor 150GR
  try{
    [typeof PACKAGING_MASTER!=='undefined'?PACKAGING_MASTER:null,typeof TANK_MASTER!=='undefined'?TANK_MASTER:null,typeof PROD_FORMULA!=='undefined'?PROD_FORMULA:null].forEach(arr=>{
      if(Array.isArray(arr))arr.forEach(o=>{if(o&&norm(o.product)==='TABLET CLOR')o.product='Tablete Clor'});
    });
    const isTc=z=>{
      if(!z)return false;
      const p=norm(z.produto||''),it=norm(z.item||''),cd=v106Code(z.cod);
      return p==='TABLET CLOR'||p==='TABLETE CLOR'||it.includes('TABLET CLOR')||it.includes('TABLETE CLOR')||cd==='1256';
    };
    const tcRows=(D||[]).filter(isTc);
    let tcTarget=tcRows.find(z=>String(z.ap||'').toUpperCase().includes('150GR'))||tcRows.find(z=>Number(z.ref)>0)||tcRows[0];
    if(!tcTarget){
      tcTarget={linha:'ANVISA',produto:'Tablete Clor',ap:'150GR',item:'Tablete Clor 150GR',cod:'001256',ref:24,att:10,est:-24,atual:now,pedidoAtivo:false,hist:[],tipo:'Próprio',semPedido:false};
      D.push(tcTarget);
    }
    tcRows.forEach(r=>{
      if(r===tcTarget)return;
      if((tcTarget.est===''||tcTarget.est===null||tcTarget.est===undefined)&&r.est!==''&&r.est!==null&&r.est!==undefined)tcTarget.est=r.est;
      if((!tcTarget.ref||Number(tcTarget.ref)===0)&&Number(r.ref)>0)tcTarget.ref=r.ref;
      if((!tcTarget.att||Number(tcTarget.att)===0)&&Number(r.att)>0)tcTarget.att=r.att;
      if(r.atual&&(!tcTarget.atual||String(r.atual)>String(tcTarget.atual)))tcTarget.atual=r.atual;
      if(Array.isArray(r.hist)&&r.hist.length)tcTarget.hist=[...(tcTarget.hist||[]),...r.hist];
    });
    if(Array.isArray(R)&&R.length){
      const revIdx=R.findIndex(r=>v106Code(r.cod)==='1256'||/\bTABLETE?\s+CLOR\b/i.test(norm(r.nome||'')));
      if(revIdx>=0){
        const rev=R[revIdx];
        if(rev.est!==undefined&&rev.est!==null&&rev.est!==''){tcTarget.est=rev.est;tcTarget.atual=now;}
        R.splice(revIdx,1);
      }
    }
    tcTarget.linha=tcTarget.linha&&norm(tcTarget.linha)!=='AMOSTRAS'?tcTarget.linha:'ANVISA';
    tcTarget.produto='Tablete Clor';
    tcTarget.ap='150GR';
    tcTarget.item='Tablete Clor 150GR';
    tcTarget.cod='001256';
    tcTarget.tipo='Próprio';
    tcTarget.semPedido=false;
    if(tcTarget.ref===''||tcTarget.ref===null||tcTarget.ref===undefined||Number(tcTarget.ref)===0)tcTarget.ref=24;
    if(tcTarget.att===''||tcTarget.att===null||tcTarget.att===undefined||Number(tcTarget.att)===0)tcTarget.att=10;
    if(!OPS.tableteClorUnificadoV108 || tcTarget.est==='' || tcTarget.est===null || tcTarget.est===undefined){
      if(tcTarget.est===''||tcTarget.est===null||tcTarget.est===undefined)tcTarget.est=-24;
      if(!tcTarget.atual)tcTarget.atual=now;
      tcTarget.hist=tcTarget.hist||[];
      if(!tcTarget.hist.some(h=>String(h.evento||'').includes('150GR'))){
        tcTarget.hist.push({data:now,estoque:tcTarget.est,rel:'001256 — TABLETE CLOR 150GR',evento:'Unificado Tablet Clor + 001256 TABLETE CLOR 150GR (apresentação única 150GR)'});
      }
      OPS.tableteClorUnificadoV108=true;
    }
    for(let i=D.length-1;i>=0;i--){
      if(D[i]!==tcTarget && isTc(D[i]))D.splice(i,1);
    }
    if(typeof MPS!=='undefined'&&MPS){
      (MPS.batches||[]).forEach(b=>{
        if(norm(b.produto)==='TABLET CLOR')b.produto='Tablete Clor';
        if(b.dist&&typeof b.dist==='object'){
          ['Tablet Clor 5L','Tablet Clor 20L','Tablet Clor 50L','Tablet Clor 200L','Tablete Clor 5L'].forEach(oldK=>{
            if(b.dist[oldK]){
              if(!b.dist['Tablete Clor 150GR'])b.dist['Tablete Clor 150GR']=b.dist[oldK];
              delete b.dist[oldK];
            }
          });
        }
      });
      [MPS.plans,MPS.masterPlans].filter(Boolean).forEach(group=>{
        Object.values(group).forEach(monthObj=>{
          if(!monthObj||typeof monthObj!=='object')return;
          if(monthObj['Tablet Clor 5L']&&!monthObj['Tablete Clor 150GR'])monthObj['Tablete Clor 150GR']=monthObj['Tablet Clor 5L'];
          ['Tablet Clor 5L','Tablet Clor 20L','Tablet Clor 50L','Tablet Clor 200L'].forEach(k=>delete monthObj[k]);
          if(monthObj['Tablet Clor']&&!monthObj['Tablete Clor'])monthObj['Tablete Clor']=monthObj['Tablet Clor'];
          delete monthObj['Tablet Clor'];
        });
      });
    }
  }catch(e){console.error('V108 Tablete Clor merge',e)}

  // V111 + V116: Unificacao de "Peracid Oxi Dorum" + 001094 (5KG/5L), 001095 (20KG/20L) e 001096 (50KG/50L) em "Dorum Peracid Oxi"
  try{
    const OLD='Peracid Oxi Dorum',NEW='Dorum Peracid Oxi',OLDN=norm(OLD),NEWN=norm(NEW);
    const isOldName=s=>norm(s||'')===OLDN;
    [typeof PACKAGING_MASTER!=='undefined'?PACKAGING_MASTER:null,typeof TANK_MASTER!=='undefined'?TANK_MASTER:null,typeof PROD_FORMULA!=='undefined'?PROD_FORMULA:null].forEach(arr=>{
      if(Array.isArray(arr))arr.forEach(o=>{if(o&&isOldName(o.product))o.product=NEW});
    });
    const renameKeys=obj=>{
      if(!obj||typeof obj!=='object')return;
      Object.keys(obj).forEach(k=>{
        if(norm(k).startsWith(OLDN)){
          const nk=NEW+k.slice(OLD.length);
          if(!(nk in obj))obj[nk]=obj[k];
          delete obj[k];
        }
      });
    };
    if(typeof BATCH_REFS!=='undefined')renameKeys(BATCH_REFS);
    if(OPS&&OPS.formulaLinks){
      if(OPS.formulaLinks[OLDN]&&!OPS.formulaLinks[NEWN])OPS.formulaLinks[NEWN]={...OPS.formulaLinks[OLDN],product:NEW};
      delete OPS.formulaLinks[OLDN];
    }
    try{
      const key='pcp_ctec_pack_custom_v99',o=JSON.parse(localStorage.getItem(key)||'{}')||{};
      if(o[OLDN]){o[NEWN]={...(o[OLDN]||{}),...(o[NEWN]||{})};delete o[OLDN];localStorage.setItem(key,JSON.stringify(o));}
    }catch(e){}
    (D||[]).forEach(z=>{
      if(isOldName(z.produto)){
        z.produto=NEW;
        z.item=String(z.item||'').replace(new RegExp(OLD,'ig'),NEW);
      }
    });
    const DORUM_PERACID_SKUS=[
      {ap:'5',cod:'001094',report:'DORUM PERACID OXI 5KG',stock:-80},
      {ap:'20',cod:'001095',report:'DORUM PERACID OXI 20KG',stock:-40},
      {ap:'50',cod:'001096',report:'DORUM PERACID OXI 50KG',stock:-32}
    ];
    DORUM_PERACID_SKUS.forEach(s=>{
      let dTarget=(D||[]).find(z=>norm(z.produto||'')===NEWN&&Number(apInfo(z.ap||z.item||'').liters||apInfo(z.ap||z.item||'').kg)===Number(s.ap));
      if(!dTarget){
        dTarget={linha:'ANVISA',produto:NEW,ap:s.ap,item:`${NEW} ${s.ap}L`,cod:s.cod,ref:0,att:0,est:s.stock,atual:now,pedidoAtivo:true,hist:[],tipo:'Terceirizado',marca:'Terceirizada',fabricacao:'Interna',semPedido:false,terceiroPedido:true};
        D.push(dTarget);
      }
      // Remove duplicatas criadas pela importacao para esta mesma apresentacao
      for(let i=D.length-1;i>=0;i--){
        const z=D[i];
        if(z===dTarget||!z)continue;
        const zSize=Number(apInfo(z.ap||z.item||'').liters||apInfo(z.ap||z.item||'').kg)||0;
        const sameCode=v106Code(z.cod)===v106Code(s.cod);
        const sameFam=(norm(z.produto||'')===NEWN||/DORUM PERACID OXI|PERACID OXI DORUM/.test(norm(z.item||z.produto||'')))&&zSize===Number(s.ap);
        if(sameCode||sameFam){
          if(z.est!==''&&z.est!==null&&z.est!==undefined){dTarget.est=z.est;if(z.atual)dTarget.atual=z.atual;}
          if(Array.isArray(z.hist)&&z.hist.length)dTarget.hist=[...(dTarget.hist||[]),...z.hist];
          D.splice(i,1);
        }
      }
      if(Array.isArray(R)&&R.length){
        const revIdx=R.findIndex(r=>v106Code(r.cod)===v106Code(s.cod)||(/DORUM PERACID OXI/.test(norm(r.nome||''))&&Number((norm(r.nome||'').match(/\b(5|20|50|200)\s*(L|KG)\b/)||[])[1])===Number(s.ap)));
        if(revIdx>=0){
          const rev=R[revIdx];
          if(rev.est!==undefined&&rev.est!==null&&rev.est!==''){dTarget.est=rev.est;dTarget.atual=now;}
          R.splice(revIdx,1);
        }
      }
      dTarget.linha=dTarget.linha&&norm(dTarget.linha)!=='AMOSTRAS'?dTarget.linha:'ANVISA';
      dTarget.produto=NEW;dTarget.ap=s.ap;dTarget.item=`${NEW} ${s.ap}L`;dTarget.cod=s.cod;
      dTarget.tipo='Terceirizado';dTarget.terceiroPedido=true;dTarget.marca='Terceirizada';dTarget.fabricacao='Interna';dTarget.nomeRelatorio=s.report;
      if(!OPS.dorumPeracidAllSizesV116){
        dTarget.est=s.stock;
        dTarget.atual=now;
        dTarget.pedidoAtivo=true;dTarget.semPedido=false;
        dTarget.hist=dTarget.hist||[];
        dTarget.hist.push({data:now,estoque:s.stock,rel:`${s.cod} — ${s.report}`,evento:`Vinculado ${s.report} em ${NEW} ${s.ap}L`});
      }
    });
    OPS.dorumPeracidUnificadoV111=true;
    OPS.dorumPeracidAllSizesV116=true;
    if(typeof MPS!=='undefined'&&MPS){
      (MPS.batches||[]).forEach(b=>{
        if(isOldName(b.produto))b.produto=NEW;
        renameKeys(b.dist);renameKeys(b.counts);
      });
      [MPS.plans,MPS.masterPlans].filter(Boolean).forEach(group=>Object.values(group).forEach(renameKeys));
    }
  }catch(e){console.error('V111/V116 Dorum Peracid Oxi merge',e)}

  // V113: Cadastro completo de PEROLA ULTRA (20438/20439/20440) e PEROLA GREEN (002387/20441, 002388/20442, 20443)
  try{
    const PEROLA_SKUS=[
      {produto:'PEROLA ULTRA',ap:'1',item:'PEROLA ULTRA 1L',cod:'20438',altCodes:['20438'],formula:'PEROLA ULTRA',base:'SURFA DROP ACELERA FIX',refKg:2800},
      {produto:'PEROLA ULTRA',ap:'5',item:'PEROLA ULTRA 5L',cod:'20439',altCodes:['20439'],formula:'PEROLA ULTRA',base:'SURFA DROP ACELERA FIX',refKg:2800},
      {produto:'PEROLA ULTRA',ap:'20',item:'PEROLA ULTRA 20L',cod:'20440',altCodes:['20440'],formula:'PEROLA ULTRA',base:'SURFA DROP ACELERA FIX',refKg:2800},
      {produto:'PEROLA GREEN',ap:'1',item:'PEROLA GREEN 1L',cod:'002387',altCodes:['2387','20441'],formula:'PEROLA GREEN',base:'SURFA DROP CONTROL',refKg:2800},
      {produto:'PEROLA GREEN',ap:'5',item:'PEROLA GREEN 5L',cod:'002388',altCodes:['2388','20442'],formula:'PEROLA GREEN',base:'SURFA DROP CONTROL',refKg:2800},
      {produto:'PEROLA GREEN',ap:'20',item:'PEROLA GREEN 20L',cod:'20443',altCodes:['20443'],formula:'PEROLA GREEN',base:'SURFA DROP CONTROL',refKg:2800}
    ];
    PEROLA_SKUS.forEach(s=>{
      let row=(D||[]).find(z=>s.altCodes.includes(v106Code(z.cod))||(norm(z.produto)===norm(s.produto)&&Number(apInfo(z.ap||z.item||'').liters)===Number(s.ap)&&apInfo(z.ap||z.item||'').kind==='L'));
      if(!row){
        row={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:s.produto,ap:s.ap,item:s.item,cod:s.cod,ref:0,att:0,est:'',atual:now,pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna',sampleCancelled:false};
        D.push(row);
      }else{
        row.linha=row.linha&&norm(row.linha)!=='AMOSTRAS'?row.linha:'MAPA AGRÍCOLA ADJUVANTES';
        row.produto=s.produto;
        row.ap=s.ap;
        row.item=s.item;
        if(!String(row.cod||'').trim()||s.altCodes.includes(v106Code(row.cod)))row.cod=s.cod;
        row.tipo='Terceirizado';
        row.terceiroPedido=true;
        row.marca='Terceirizada';
        row.fabricacao='Interna';
        if(!OPS.perolaCadastroV113){
          row.pedidoAtivo=true;
          row.semPedido=false;
        }
      }
      if(Array.isArray(R)&&R.length){
        const rIdx=R.findIndex(r=>s.altCodes.includes(v106Code(r.cod))||norm(r.nome||'')===norm(s.item));
        if(rIdx>=0){
          const rev=R[rIdx];
          if(rev.est!==undefined&&rev.est!==null&&rev.est!==''){row.est=rev.est;row.atual=now;row.pedidoAtivo=true;row.semPedido=false;}
          R.splice(rIdx,1);
        }
      }
      if(typeof BATCH_REFS!=='undefined' && (BATCH_REFS[s.produto]===undefined||BATCH_REFS[s.produto]==='')){
        BATCH_REFS[s.produto]=s.refKg;
      }
      if(OPS){
        OPS.formulaLinks=OPS.formulaLinks||{};
        const fk=norm(s.produto);
        if(!OPS.formulaLinks[fk]){
          OPS.formulaLinks[fk]={product:s.produto,formula:s.formula,relation:'VARIAÇÃO',note:`Terceirizado — variação baseada em ${s.base}.`,active:true,line:'MAPA AGRÍCOLA ADJUVANTES',updatedAt:Date.now()};
        }
      }
    });
    if(typeof window.applyFormulaOverrides==='function')window.applyFormulaOverrides();
    OPS.perolaCadastroV113=true;
  }catch(e){console.error('V113 Perola Ultra/Green init',e)}

  // V127: Cadastro completo de PHYTOMAIS (Fertilizante CROP terceirizado, 2.800 kg, liberado para producao semanal)
  try{
    const PHYTOMAIS_APS=['1','5','20','50','200'];
    PHYTOMAIS_APS.forEach(ap=>{
      const itemName=`PHYTOMAIS ${ap}L`;
      let row=(D||[]).find(z=>norm(z.produto)==='PHYTOMAIS'&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(ap)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!row){
        row={linha:'MAPA AGRÍCOLA FERTILIZANTES',produto:'PHYTOMAIS',ap,item:itemName,cod:'',ref:0,att:0,est:'',atual:now,pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna',sampleCancelled:false};
        D.push(row);
      }else{
        row.linha='MAPA AGRÍCOLA FERTILIZANTES';
        row.produto='PHYTOMAIS';
        row.ap=ap;
        row.item=itemName;
        row.tipo='Terceirizado';
        row.terceiroPedido=true;
        row.marca='Terceirizada';
        row.fabricacao='Interna';
        if(!OPS.phytomaisCadastroV127){
          row.pedidoAtivo=true;
          row.semPedido=false;
        }
      }
    });
    if(typeof BATCH_REFS!=='undefined' && (BATCH_REFS['PHYTOMAIS']===undefined||BATCH_REFS['PHYTOMAIS']==='')){
      BATCH_REFS['PHYTOMAIS']=2800;
    }
    if(OPS){
      OPS.formulaLinks=OPS.formulaLinks||{};
      if(!OPS.formulaLinks['PHYTOMAIS']){
        OPS.formulaLinks['PHYTOMAIS']={product:'PHYTOMAIS',formula:'PHYTOMAIS',relation:'BASE',note:'Fertilizante CROP terceirizado (2.800 kg padrão).',active:true,line:'MAPA AGRÍCOLA FERTILIZANTES',updatedAt:Date.now()};
      }
    }
    if(typeof window.applyFormulaOverrides==='function')window.applyFormulaOverrides();
    OPS.phytomaisCadastroV127=true;
  }catch(e){console.error('V127 Phytomais init',e)}

  // V129: Cadastro completo de SURFA DROP NEUTROL (BOL) com mesma formula do Surfa Drop Neutrol
  try{
    const NBOL_PROD='SURFA DROP NEUTROL (BOL)';
    ['1','5','20','50','200'].forEach(ap=>{
      const itemName=`${NBOL_PROD} ${ap}L`;
      let row=(D||[]).find(z=>norm(z.produto)===norm(NBOL_PROD)&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(ap)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!row){
        row={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:NBOL_PROD,ap,item:itemName,cod:'',ref:0,att:0,est:'',atual:now,pedidoAtivo:false,semPedido:false,hist:[],tipo:'Próprio',sobDemanda:true,marca:'C-TEC CROP',fabricacao:'Interna',sampleCancelled:false};
        D.push(row);
      }
    });
    if(typeof BATCH_REFS!=='undefined' && (BATCH_REFS[NBOL_PROD]===undefined||BATCH_REFS[NBOL_PROD]==='')){
      BATCH_REFS[NBOL_PROD]=2800;
    }
    if(OPS){
      OPS.formulaLinks=OPS.formulaLinks||{};
      if(!OPS.formulaLinks[norm(NBOL_PROD)]){
        OPS.formulaLinks[norm(NBOL_PROD)]={product:NBOL_PROD,formula:'SURFA DROP NEUTROL',relation:'IGUAL',note:'Bolívia — usa a mesma fórmula do Surfa Drop Neutrol.',active:true,line:'MAPA AGRÍCOLA ADJUVANTES',updatedAt:Date.now()};
      }
      OPS.density=OPS.density||{};
      if(!OPS.density[norm(NBOL_PROD)])OPS.density[norm(NBOL_PROD)]=1.02;
    }
    if(typeof window.applyFormulaOverrides==='function')window.applyFormulaOverrides();
    OPS.neutrolBolCadastroV129=true;
  }catch(e){console.error('V129 Neutrol BOL init',e)}

  // V130: Cadastro completo de MASTERGREEN (Fertilizante CROP terceirizado, 2.800 kg, densidade 1,20)
  // + Cadastro das novas materias-primas UAN 32 e PROPIONATO DE POTASSIO
  try{
    if(typeof MP!=='undefined'&&MP){
      MP.stock=MP.stock||{};
      if(MP.stock['UAN 32']===undefined)MP.stock['UAN 32']=0;
      if(MP.stock['PROPIONATO DE POTASSIO']===undefined)MP.stock['PROPIONATO DE POTASSIO']=0;
    }
    ['1','5','20','50','200'].forEach(ap=>{
      const itemName=`MASTERGREEN ${ap}L`;
      let row=(D||[]).find(z=>norm(z.produto)==='MASTERGREEN'&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(ap)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!row){
        row={linha:'MAPA AGRÍCOLA FERTILIZANTES',produto:'MASTERGREEN',ap,item:itemName,cod:'',ref:0,att:0,est:'',atual:now,pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna',sampleCancelled:false};
        D.push(row);
      }else{
        row.linha='MAPA AGRÍCOLA FERTILIZANTES';
        row.produto='MASTERGREEN';
        row.ap=ap;
        row.item=itemName;
        row.tipo='Terceirizado';
        row.terceiroPedido=true;
        row.marca='Terceirizada';
        row.fabricacao='Interna';
        if(!OPS.mastergreenCadastroV130){
          row.pedidoAtivo=true;
          row.semPedido=false;
        }
      }
    });
    if(typeof BATCH_REFS!=='undefined' && (BATCH_REFS['MASTERGREEN']===undefined||BATCH_REFS['MASTERGREEN']==='')){
      BATCH_REFS['MASTERGREEN']=2800;
    }
    if(OPS){
      OPS.formulaLinks=OPS.formulaLinks||{};
      if(!OPS.formulaLinks['MASTERGREEN']){
        OPS.formulaLinks['MASTERGREEN']={product:'MASTERGREEN',formula:'MASTERGREEN',relation:'BASE',note:'Fertilizante CROP terceirizado (2.800 kg padrão, densidade 1,20).',active:true,line:'MAPA AGRÍCOLA FERTILIZANTES',updatedAt:Date.now()};
      }
      OPS.density=OPS.density||{};
      if(!OPS.density['MASTERGREEN'])OPS.density['MASTERGREEN']=1.2;
    }
    if(typeof window.applyFormulaOverrides==='function')window.applyFormulaOverrides();
    OPS.mastergreenCadastroV130=true;
  }catch(e){console.error('V130 Mastergreen init',e)}

  // V136: Cadastro de 002393 TEC CLEAN TANK 5L (BOL) (-400) e 002395 SURFA DROP CONTROL 5L (BOL) (-400)
  try{
    const BOL_5L_SPECS=[
      {cod:'002393',produto:'Tec Clean Tank (BOL)',ap:'5',item:'Tec Clean Tank 5L (BOL)',report:'TEC CLEAN TANK 5L (BOL)',formula:'TEC CLEAN TANK',dens:1.03,est:-400},
      {cod:'002395',produto:'Surfa Drop Control (BOL)',ap:'5',item:'Surfa Drop Control 5L (BOL)',report:'SURFA DROP CONTROL 5L (BOL)',formula:'SURFA DROP CONTROL',dens:1.1,est:-400}
    ];
    BOL_5L_SPECS.forEach(spec=>{
      let row=(D||[]).find(z=>!isSampleSku(z)&&(v106Code(z.cod)===v106Code(spec.cod)||(norm(z.produto)===norm(spec.produto)&&Number(apInfo(z.ap||z.item||'').liters)===Number(spec.ap)&&apInfo(z.ap||z.item||'').kind==='L')));
      if(!row){
        row={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:spec.produto,ap:spec.ap,item:spec.item,cod:spec.cod,ref:0,att:0,est:spec.est,atual:now,pedidoAtivo:true,semPedido:false,hist:[],tipo:'Próprio',sobDemanda:true,marca:'C-TEC CROP',fabricacao:'Interna',sampleCancelled:false};
        D.push(row);
      }else{
        row.linha='MAPA AGRÍCOLA ADJUVANTES';
        row.produto=spec.produto;
        row.ap=spec.ap;
        row.item=spec.item;
        row.cod=spec.cod;
        row.sobDemanda=true;
        row.marca='C-TEC CROP';
        row.fabricacao='Interna';
        if(!OPS.bolControlCleanTank5LV136){
          if(N(row.est)===null)row.est=spec.est;
          row.atual=row.atual||now;
          row.pedidoAtivo=true;
          row.semPedido=false;
        }
      }
      if(Array.isArray(R)&&R.length){
        for(let i=R.length-1;i>=0;i--){
          const r=R[i];
          if(v106Code(r?.cod)===v106Code(spec.cod)||norm(r?.nome||'')===norm(spec.report)){
            if(r.est!==undefined&&r.est!==null&&r.est!==''){row.est=r.est;row.atual=now;row.pedidoAtivo=true;row.semPedido=false;}
            R.splice(i,1);
          }
        }
      }
      if(typeof BATCH_REFS!=='undefined'&&(BATCH_REFS[spec.produto]===undefined||BATCH_REFS[spec.produto]==='')){
        BATCH_REFS[spec.produto]=2800;
      }
      if(OPS){
        OPS.formulaLinks=OPS.formulaLinks||{};
        if(!OPS.formulaLinks[norm(spec.produto)]){
          OPS.formulaLinks[norm(spec.produto)]={product:spec.produto,formula:spec.formula,relation:'IGUAL',note:`Bolívia — usa a mesma fórmula de ${spec.formula}.`,active:true,line:'MAPA AGRÍCOLA ADJUVANTES',updatedAt:Date.now()};
        }
        OPS.density=OPS.density||{};
        if(!OPS.density[norm(spec.produto)])OPS.density[norm(spec.produto)]=spec.dens;
      }
    });
    if(typeof window.applyFormulaOverrides==='function')window.applyFormulaOverrides();
    OPS.bolControlCleanTank5LV136=true;
  }catch(e){console.error('V136 BOL 5L init',e)}

  // V139: Cadastro completo de CEPAL CONTROL (mesma formula Surfa Drop Control) e CEPAL NEUTROL (mesma formula Surfa Drop Neutrol), ja liberados para producao
  try{
    const CEPAL_SPECS=[
      {produto:'CEPAL CONTROL',formula:'SURFA DROP CONTROL',dens:1.1,note:'Terceirizado CEPAL — mesma fórmula do Surfa Drop Control.'},
      {produto:'CEPAL NEUTROL',formula:'SURFA DROP NEUTROL',dens:1.02,note:'Terceirizado CEPAL — mesma fórmula do Surfa Drop Neutrol.'}
    ];
    CEPAL_SPECS.forEach(spec=>{
      ['1','5','20','50','200'].forEach(ap=>{
        const itemName=`${spec.produto} ${ap}L`;
        let row=(D||[]).find(z=>norm(z.produto)===norm(spec.produto)&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(ap)&&apInfo(z.ap||z.item||'').kind==='L');
        if(!row){
          row={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:spec.produto,ap,item:itemName,cod:'',ref:0,att:0,est:'',atual:now,pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna',sampleCancelled:false};
          D.push(row);
        }else{
          row.linha='MAPA AGRÍCOLA ADJUVANTES';
          row.produto=spec.produto;
          row.ap=ap;
          row.item=itemName;
          row.tipo='Terceirizado';
          row.terceiroPedido=true;
          row.marca='Terceirizada';
          row.fabricacao='Interna';
          if(!OPS.cepalControlNeutrolV139){
            row.pedidoAtivo=true;
            row.semPedido=false;
          }
        }
      });
      if(typeof BATCH_REFS!=='undefined'&&(BATCH_REFS[spec.produto]===undefined||BATCH_REFS[spec.produto]==='')){
        BATCH_REFS[spec.produto]=2800;
      }
      if(OPS){
        OPS.formulaLinks=OPS.formulaLinks||{};
        if(!OPS.formulaLinks[norm(spec.produto)]){
          OPS.formulaLinks[norm(spec.produto)]={product:spec.produto,formula:spec.formula,relation:'IGUAL',note:spec.note,active:true,line:'MAPA AGRÍCOLA ADJUVANTES',updatedAt:Date.now()};
        }
        OPS.density=OPS.density||{};
        if(!OPS.density[norm(spec.produto)])OPS.density[norm(spec.produto)]=spec.dens;
      }
    });
    if(typeof window.applyFormulaOverrides==='function')window.applyFormulaOverrides();
    OPS.cepalControlNeutrolV139=true;
  }catch(e){console.error('V139 Cepal init',e)}

  // V114: Vinculo completo de todos os produtos com suas amostras 150 ML (incluindo Iodo Block 212) + Ordenacao padrao de setores
  try{
    v114UnifySamplesAndSortSectors(false);
    OPS.amostrasVinculadasOrdenadasV114=true;
  }catch(e){console.error('V114 samples & sort',e)}

  // V115: Vinculo de 000024 DORUM PRE FORTY 20L (-50) e 000025 DORUM PRE FORTY 50L (-36) ao Pré Forty
  try{
    const PRE_FORTY_RULES=[
      {ap:'20',cod:'000024',report:'DORUM PRE FORTY 20L',stock:-50},
      {ap:'50',cod:'000025',report:'DORUM PRE FORTY 50L',stock:-36}
    ];
    PRE_FORTY_RULES.forEach(rule=>{
      let target=(D||[]).find(z=>norm(z.produto)===norm('Pré Forty')&&Number(apInfo(z.ap||z.item||'').liters)===Number(rule.ap)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!target){
        target={linha:'MAPA VETERINÁRIO',produto:'Pré Forty',ap:rule.ap,item:`Pré Forty ${rule.ap}L`,cod:rule.cod,ref:0,att:0,est:rule.stock,atual:now,pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna',sampleCancelled:false};
        D.push(target);
      }
      // Remover eventuais duplicatas criadas como "DORUM PRE FORTY"
      for(let i=D.length-1;i>=0;i--){
        const z=D[i];
        if(z===target||!z)continue;
        const sameCode=String(z.cod||'').trim()===rule.cod;
        const sameAlias=/DORUM\s+PRE\s+FORTY/i.test(norm(z.produto||z.item||''))&&Number(apInfo(z.ap||z.item||'').liters)===Number(rule.ap);
        if(sameCode||sameAlias){
          if(N(z.est)!==null){target.est=z.est;if(z.atual)target.atual=z.atual;}
          if(Array.isArray(z.hist)&&z.hist.length)target.hist=[...(target.hist||[]),...z.hist];
          D.splice(i,1);
        }
      }
      if(Array.isArray(R)&&R.length){
        const rIdx=R.findIndex(r=>String(r.cod||'').trim()===rule.cod||(/PRE\s+FORTY/i.test(norm(r.nome||''))&&Number(apInfo(r.nome||'').liters)===Number(rule.ap)));
        if(rIdx>=0){
          const rev=R[rIdx];
          if(rev.est!==undefined&&rev.est!==null&&rev.est!==''){target.est=rev.est;target.atual=now;}
          R.splice(rIdx,1);
        }
      }
      target.linha='MAPA VETERINÁRIO';
      target.produto='Pré Forty';
      target.ap=rule.ap;
      target.item=`Pré Forty ${rule.ap}L`;
      target.cod=rule.cod;
      target.tipo='Terceirizado';
      target.terceiroPedido=true;
      target.marca='Terceirizada';
      target.fabricacao='Interna';
      target.nomeRelatorio=rule.report;
      if(!OPS.preFortyVinculadoV115){
        if(N(target.est)===null)target.est=rule.stock;
        target.atual=target.atual||now;
        target.pedidoAtivo=true;
        target.semPedido=false;
        target.hist=target.hist||[];
        target.hist.push({data:now,estoque:target.est,rel:`${rule.cod} — ${rule.report}`,evento:`Vinculado ${rule.report} ao cadastro Pré Forty ${rule.ap}L`});
      }
    });
    OPS.preFortyVinculadoV115=true;
    v114SortCatalog();
  }catch(e){console.error('V115 Pre Forty merge',e)}

  // V116: Sincronizacao completa dos terceirizados e codigos presentes no relatorio 3011TARDE2.pdf (30/11/2026 13:03:20)
  try{
    const V116_THIRD_ACTIVE=[
      {produto:'Pré Forty',ap:'20',cod:'000024',report:'DORUM PRE FORTY 20L',est:-50},
      {produto:'Pré Forty',ap:'50',cod:'000025',report:'DORUM PRE FORTY 50L',est:-36},
      {produto:'Clor Premium Dorum',ap:'20',cod:'001087',report:'DORUM CLOR PREMIUM 20L',est:-140},
      {produto:'Clor Premium Dorum',ap:'50',cod:'001088',report:'DORUM CLOR PREMIUM 50L',est:-56},
      {produto:'Acid Dorum',ap:'50',cod:'001092',report:'DORUM ACID 50L',est:-56},
      {produto:'Dorum Peracid Oxi',ap:'5',cod:'001094',report:'DORUM PERACID OXI 5KG',est:-80},
      {produto:'Dorum Peracid Oxi',ap:'20',cod:'001095',report:'DORUM PERACID OXI 20KG',est:-40},
      {produto:'Dorum Peracid Oxi',ap:'50',cod:'001096',report:'DORUM PERACID OXI 50KG',est:-32},
      {produto:'Dorum Pos Green',ap:'50',cod:'001112',report:'DORUM POS GREEN 50L',est:-56},
      {produto:'Farma Green Premium',ap:'20',cod:'001764',report:'FARMA GREEN PREMIUM 20L',est:-75},
      {produto:'Farma Green Premium',ap:'50',cod:'001765',report:'FARMA GREEN PREMIUM 50L',est:-30},
      {produto:'DORUM NEUTRAL',ap:'1',cod:'001980',report:'DORUM NEUTRAL 1L',est:-624},
      {produto:'DORUM NEUTRAL',ap:'5',cod:'001981',report:'DORUM NEUTRAL 5L',est:-320},
      {produto:'DORUM NEUTRAL',ap:'20',cod:'001982',report:'DORUM NEUTRAL 20L',est:-80},
      {produto:'DORUM REDUX PH',ap:'1',cod:'001984',report:'DORUM REDUX PH 1L',est:-348},
      {produto:'DORUM REDUX PH',ap:'5',cod:'001985',report:'DORUM REDUX PH 5L',est:-280},
      {produto:'DORUM MIX',ap:'5',cod:'001988',report:'DORUM MIX 5L',est:-300},
      {produto:'DORUM MIX',ap:'20',cod:'001989',report:'DORUM MIX 20L',est:-250},
      {produto:'PEROLA GREEN',ap:'1',cod:'002387',report:'PEROLA GREEN 1L',est:0},
      {produto:'PEROLA GREEN',ap:'5',cod:'002388',report:'PEROLA GREEN 5L',est:0},
      {produto:'Protevet Alcalino',ap:'5',cod:'899',report:'PROTEVET ALCALINO DESINCRUSTANTE 5L',est:-8},
      {produto:'Protevet Alcalino',ap:'20',cod:'900',report:'PROTEVET ALCALINO DESINCRUSTANTE 20L',est:0},
      {produto:'Protevet Alcalino',ap:'50',cod:'901',report:'PROTEVET ALCALINO DESINCRUSTANTE 50L',est:0},
      {produto:'Protevet Pré Foam',ap:'5',cod:'911',report:'PROTEVET PRE FOAM 5L',est:-60},
      {produto:'Protevet Pré Foam',ap:'20',cod:'912',report:'PROTEVET PRE FOAM 20L',est:-60},
      {produto:'Protevet Pré Foam',ap:'50',cod:'913',report:'PROTEVET PRE FOAM 50L',est:-26},
      {produto:'Protevet Green',ap:'20',cod:'920',report:'PROTEVET GREEN 20L',est:2},
      {produto:'Protevet Green',ap:'50',cod:'921',report:'PROTEVET GREEN 50L',est:0}
    ];
    V116_THIRD_ACTIVE.forEach(item=>{
      let row=(D||[]).find(z=>norm(z.produto)===norm(item.produto)&&Number(apInfo(z.ap||z.item||'').liters||apInfo(z.ap||z.item||'').kg)===Number(item.ap));
      if(!row)return;
      row.cod=item.cod;
      row.nomeRelatorio=item.report;
      row.tipo='Terceirizado';
      row.terceiroPedido=true;
      if(!OPS.relatorio3011Tarde2SyncV116){
        row.est=item.est;
        row.atual='30/11/2026, 13:23:00';
        row.pedidoAtivo=true;
        row.semPedido=false;
      }
      if(Array.isArray(R)&&R.length){
        for(let i=R.length-1;i>=0;i--){
          if(String(R[i]?.cod||'').trim()===item.cod||norm(R[i]?.nome||'')===norm(item.report))R.splice(i,1);
        }
      }
    });
    if(Array.isArray(R)&&R.length){
      for(let i=R.length-1;i>=0;i--){
        if(['194','201','228','229','31000070','31000071'].includes(v106Code(R[i]?.cod)))R.splice(i,1);
      }
    }
    OPS.relatorio3011Tarde2SyncV116=true;
    v114SortCatalog();
  }catch(e){console.error('V116 sync 3011TARDE2',e)}

  try{save()}catch(e){console.error('V106 save',e)}
}

function v114SampleBaseKey(s){
  return norm(String(s||''))
    .replace(/^AMOSTRA\s*[-–—:]?\s*/i,'')
    .replace(/\b150\s*ML\b/ig,'')
    .replace(/\bIODO BLOCK 10000\b/g,'IODO BLOCK')
    .replace(/\bMAMI IODO 10000\b/g,'MAMI IODO')
    .replace(/\s+/g,' ')
    .trim();
}
function v114SectorRank(x){
  if(!x)return 99;
  if(typeof isSampleSku==='function'&&isSampleSku(x))return 5;
  const l=norm(x.linha||'');
  if(l==='AMOSTRAS')return 5;
  if(l==='ANVISA')return 1;
  if(l.includes('VETERIN'))return 2;
  if(l.includes('FERTILIZ'))return 3;
  if(l.includes('ADJUV'))return 4;
  return 4.5;
}
function v114LineNameRank(line){
  const l=norm(line||'');
  if(l==='ANVISA')return 1;
  if(l.includes('VETERIN'))return 2;
  if(l.includes('FERTILIZ'))return 3;
  if(l.includes('ADJUV'))return 4;
  if(l==='AMOSTRAS')return 5;
  return 4.5;
}
function v114ApRank(x){
  if(typeof isSampleSku==='function'&&isSampleSku(x))return 150000;
  const a=apInfo(x?.ap||x?.item||'');
  if(a.kind==='L')return Number(a.liters)||9999;
  if(a.kind==='KG')return 10000+(Number(a.kg)||9999);
  return 99999;
}
function v114SortCatalog(){
  if(!Array.isArray(D))return;
  D.sort((a,b)=>{
    const ra=v114SectorRank(a),rb=v114SectorRank(b);
    if(ra!==rb)return ra-rb;
    const pa=String(a?.produto||''),pb=String(b?.produto||'');
    const pc=pa.localeCompare(pb,'pt-BR',{sensitivity:'base'});
    if(pc!==0)return pc;
    return v114ApRank(a)-v114ApRank(b);
  });
  const lines=[...new Set(D.map(x=>x.linha).filter(Boolean))].sort((a,b)=>v114LineNameRank(a)-v114LineNameRank(b)||a.localeCompare(b,'pt-BR'));
  ['linha','stockLine'].forEach(id=>{
    const sel=document.getElementById(id);
    if(!sel)return;
    const cur=sel.value;
    sel.innerHTML='<option value="">Todas as linhas</option>'+lines.map(x=>`<option value="${escHtml(x)}">${escHtml(x)}</option>`).join('');
    if(lines.includes(cur))sel.value=cur;
  });
}
function v114UnifySamplesAndSortSectors(doSave=false){
  if(!Array.isArray(D))return;
  const mainByKey=new Map();
  const mainRowByKey=new Map();
  D.forEach(x=>{
    if(!x||isSampleSku(x))return;
    const k=v114SampleBaseKey(x.produto);
    if(k&&!mainByKey.has(k)){
      mainByKey.set(k,x.produto);
      mainRowByKey.set(k,x);
    }
  });
  (PACKAGING_MASTER||[]).forEach(p=>{
    const k=v114SampleBaseKey(p?.product);
    if(k&&!mainByKey.has(k))mainByKey.set(k,p.product);
  });

  // 1) Normalizar todas as amostras existentes em D e vincular ao nome canonico do produto
  const sampleGroups=new Map();
  for(let i=D.length-1;i>=0;i--){
    const x=D[i];
    if(!x||!isSampleSku(x))continue;
    let baseKey=v114SampleBaseKey(x.produto||x.item||'');
    if(v106Code(x.cod)==='212')baseKey=v114SampleBaseKey('Iodo Block');
    const canonicalProd=mainByKey.get(baseKey)||String(x.produto||'').replace(/\b10000\b/g,'').trim()||'Produto';
    const canonicalKey=v114SampleBaseKey(canonicalProd);
    const mainRow=mainRowByKey.get(canonicalKey);

    x.linha='AMOSTRAS';
    x.ap='150 ML';
    x.produto=canonicalProd;
    x.item=`Amostra - ${canonicalProd} 150ML`;
    if(mainRow&&!isThird(mainRow)){
      x.tipo='Próprio';
      x.semPedido=false;
      x.sampleCancelled=false;
      x.pedidoAtivo=true;
      x.virtualSample=false;
    }else if(!isThird(x)){
      x.semPedido=false;
      x.sampleCancelled=false;
      x.pedidoAtivo=true;
      x.virtualSample=false;
    }
    const isBol=/\(BOL\)/i.test(canonicalProd);
    if(!isBol && !isThird(x)){
      if(x.ref===''||x.ref===null||x.ref===undefined||Number(x.ref)===0)x.ref=75;
      if(x.att===''||x.att===null||x.att===undefined||Number(x.att)===0)x.att=40;
    }
    if(!sampleGroups.has(canonicalKey))sampleGroups.set(canonicalKey,[]);
    sampleGroups.get(canonicalKey).push(x);
  }

  // 2) Mesclar duplicatas de amostra do mesmo produto (ex.: IODO BLOCK 10000 + Iodo Block virtual)
  sampleGroups.forEach((rows,k)=>{
    if(rows.length<=1)return;
    rows.sort((a,b)=>{
      const ca=String(a.cod||'').trim()?10:0, cb=String(b.cod||'').trim()?10:0;
      const ea=N(a.est)!==null?5:0, eb=N(b.est)!==null?5:0;
      return (cb+eb)-(ca+ea);
    });
    const target=rows[0];
    rows.slice(1).forEach(r=>{
      if(!String(target.cod||'').trim()&&String(r.cod||'').trim())target.cod=r.cod;
      if(N(target.est)===null&&N(r.est)!==null){target.est=r.est;if(r.atual)target.atual=r.atual;}
      if((!target.ref||Number(target.ref)===0)&&Number(r.ref)>0)target.ref=r.ref;
      if((!target.att||Number(target.att)===0)&&Number(r.att)>0)target.att=r.att;
      if(Array.isArray(r.hist)&&r.hist.length)target.hist=[...(target.hist||[]),...r.hist];
      const idx=D.indexOf(r);
      if(idx>=0)D.splice(idx,1);
    });
  });

  // 3) Garantir que os produtos proprios (e produtos com amostra na Engenharia de Embalagens) tenham sua amostra vinculada em D
  const packSampleKeys=new Set((PACKAGING_MASTER||[]).filter(p=>p&&p.sample&&p.sample!=='-').map(p=>v114SampleBaseKey(p.product)));
  mainRowByKey.forEach((mainRow,k)=>{
    const prod=mainRow.produto;
    if(!prod||/TABLETE?\s+CLOR/i.test(norm(prod)))return;
    if(/EXPORTAC|EXPORTAÇÃO|\(BOL\)|\bPY\b/i.test(norm(prod)))return;
    const isOwn=!isThird(mainRow);
    const hasPackSample=packSampleKeys.has(k);
    if(!isOwn && !hasPackSample)return;
    const exists=D.find(z=>isSampleSku(z)&&v114SampleBaseKey(z.produto)===k);
    if(!exists){
      D.push({
        linha:'AMOSTRAS',
        produto:prod,
        ap:'150 ML',
        item:`Amostra - ${prod} 150ML`,
        cod:'',
        ref:isOwn?75:0,
        att:isOwn?40:0,
        est:'',
        atual:'',
        pedidoAtivo:isOwn,
        semPedido:!isOwn,
        sampleCancelled:false,
        virtualSample:false,
        tipo:mainRow.tipo||'Próprio',
        hist:[]
      });
    }
  });

  // 4) Reconciliar chaves de amostra nas bateladas do PMP (ex.: Amostra - IODO BLOCK 10000 150ML -> Amostra - Iodo Block 150ML)
  if(typeof MPS!=='undefined'&&MPS&&Array.isArray(MPS.batches)){
    MPS.batches.forEach(b=>{
      if(!b||!b.dist||typeof b.dist!=='object')return;
      const bKey=v114SampleBaseKey(b.produto);
      const canonicalProd=mainByKey.get(bKey)||b.produto;
      const targetSampleItem=`Amostra - ${canonicalProd} 150ML`;
      Object.keys(b.dist).forEach(itemKey=>{
        if(/150\s*ML|AMOSTRA/i.test(itemKey) && itemKey!==targetSampleItem){
          if(!b.dist[targetSampleItem])b.dist[targetSampleItem]=b.dist[itemKey];
          delete b.dist[itemKey];
        }
      });
    });
  }

  // 5) Limpar qualquer override de area em OPS que tenha marcado produto principal como AMOSTRAS
  if(OPS){
    [OPS.areaOverrides,OPS.v63AreaOverrides].filter(Boolean).forEach(map=>{
      Object.keys(map).forEach(k=>{
        if(norm(map[k])==='AMOSTRAS')delete map[k];
      });
    });
  }

  // 6) Ordenar todo o catalogo na ordem padrao: ANVISA -> MAPA VETERINARIO -> FERTILIZANTES -> ADJUVANTES -> AMOSTRAS
  v114SortCatalog();
  if(doSave){try{save()}catch(e){}}
}
window.v114UnifySamplesAndSortSectors=v114UnifySamplesAndSortSectors;
window.v114SortCatalog=v114SortCatalog;

// Garante que sampleSkuForProduct no PMP/Nova Batelada retorne sempre a amostra real vinculada em D
sampleSkuForProduct=function(prod){
  const k=v114SampleBaseKey(prod);
  let x=(D||[]).find(z=>isSampleSku(z)&&v114SampleBaseKey(z.produto)===k);
  if(x)return x;
  const mainRow=(D||[]).find(z=>!isSampleSku(z)&&v114SampleBaseKey(z.produto)===k);
  const canonicalProd=mainRow?.produto||prod;
  const isOwn=!mainRow||!isThird(mainRow);
  x={
    linha:'AMOSTRAS',
    produto:canonicalProd,
    ap:'150 ML',
    item:`Amostra - ${canonicalProd} 150ML`,
    cod:'',
    ref:isOwn?75:0,
    att:isOwn?40:0,
    est:'',
    atual:'',
    pedidoAtivo:isOwn,
    semPedido:!isOwn,
    sampleCancelled:false,
    virtualSample:false,
    tipo:mainRow?.tipo||'Próprio',
    hist:[]
  };
  D.push(x);
  v114SortCatalog();
  return x;
};

// Garante que todas as amostras proprias e amostras ativas aparecam na Dashboard na ordem correta
const v114VisPrev=vis;
vis=function(){
  v114SortCatalog();
  return D.filter(x=>{
    if(isSampleSku(x)){
      if(isThird(x)&&x.semPedido&&!showThirdClosed)return false;
      if(/\(BOL\)/i.test(x.produto||'') && N(x.est)===0 && !x.ref && !x.att && !showDemand)return true;
      return true;
    }
    if(isThird(x)&&x.semPedido&&!showThirdClosed)return false;
    let e=N(x.est);
    if(e!==null&&e<0)return true;
    if(!demand(x))return true;
    return !!x.pedidoAtivo||showDemand;
  });
};

const v114RenderPrev=render;
render=function(){
  v114UnifySamplesAndSortSectors(false);
  return v114RenderPrev.apply(this,arguments);
};

window.v106MergeAliases=v106MergeAliases;
v106MergeAliases();
const v106FindPrev=find;
find=function(c,n){
  if(v106Code(c)==='1256' || /\bTABLETE?\s+CLOR\b/i.test(norm(n||''))){
    let x=(D||[]).find(z=>norm(z.produto)==='TABLETE CLOR'||v106Code(z.cod)==='1256');
    if(!x){
      x={linha:'ANVISA',produto:'Tablete Clor',ap:'150GR',item:'Tablete Clor 150GR',cod:'001256',ref:24,att:10,est:'',atual:'',pedidoAtivo:false,hist:[],tipo:'Próprio',semPedido:false};
      D.push(x);
    }
    x.produto='Tablete Clor';x.ap='150GR';x.item='Tablete Clor 150GR';x.cod='001256';
    return x;
  }
  const rule=v106RuleByCode(c)||v106RuleByName(n);
  if(['1094','1095','1096'].includes(v106Code(c)) || /DORUM PERACID OXI|PERACID OXI DORUM/.test(norm(n||''))){
    const cStrip=v106Code(c);
    const sNorm=norm(n||'');
    const dpAp=cStrip==='1094'?'5':cStrip==='1095'?'20':cStrip==='1096'?'50':((sNorm.match(/\b(5|20|50|200)\s*(L|KG)\b/)||[])[1]||'50');
    const dpCod=dpAp==='5'?'001094':dpAp==='20'?'001095':dpAp==='50'?'001096':(String(c||'').trim()||'');
    let x=(D||[]).find(z=>norm(z.produto)===norm('Dorum Peracid Oxi')&&Number(apInfo(z.ap||z.item||'').liters||apInfo(z.ap||z.item||'').kg)===Number(dpAp))||(dpCod?(D||[]).find(z=>v106Code(z.cod)===v106Code(dpCod)):null);
    if(!x){
      x={linha:'ANVISA',produto:'Dorum Peracid Oxi',ap:dpAp,item:`Dorum Peracid Oxi ${dpAp}L`,cod:dpCod,ref:0,att:0,est:'',atual:'',pedidoAtivo:true,hist:[],tipo:'Terceirizado',marca:'Terceirizada',fabricacao:'Interna',semPedido:false};
      D.push(x);
    }
    x.linha='ANVISA';x.produto='Dorum Peracid Oxi';x.ap=dpAp;x.item=`Dorum Peracid Oxi ${dpAp}L`;if(dpCod)x.cod=dpCod;x.tipo='Terceirizado';x.terceiroPedido=true;x.nomeRelatorio=`DORUM PERACID OXI ${dpAp}KG`;
    return x;
  }
  const perolaMap={'20438':['PEROLA ULTRA','1','20438'],'20439':['PEROLA ULTRA','5','20439'],'20440':['PEROLA ULTRA','20','20440'],'2387':['PEROLA GREEN','1','002387'],'20441':['PEROLA GREEN','1','002387'],'2388':['PEROLA GREEN','5','002388'],'20442':['PEROLA GREEN','5','002388'],'20443':['PEROLA GREEN','20','20443']};
  let pMatch=perolaMap[v106Code(c)];
  if(!pMatch){
    const sNorm=norm(n||'');
    const sz=(sNorm.match(/\b(1|5|20)\s*L\b/)||[])[1];
    if(sz&&sNorm.includes('PEROLA ULTRA'))pMatch=['PEROLA ULTRA',sz,sz==='1'?'20438':sz==='5'?'20439':'20440'];
    else if(sz&&sNorm.includes('PEROLA GREEN'))pMatch=['PEROLA GREEN',sz,sz==='1'?'002387':sz==='5'?'002388':'20443'];
  }
  if(pMatch){
    const [pName,pAp,pDefaultCod]=pMatch;
    const pCod=String(c||'').trim()||pDefaultCod;
    let x=(D||[]).find(z=>norm(z.produto)===pName&&Number(apInfo(z.ap||z.item||'').liters)===Number(pAp)&&apInfo(z.ap||z.item||'').kind==='L')||(D||[]).find(z=>v106Code(z.cod)===v106Code(pCod));
    if(!x){
      x={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:pName,ap:pAp,item:`${pName} ${pAp}L`,cod:pCod,ref:0,att:0,est:'',atual:'',pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna'};
      D.push(x);
    }
    x.linha='MAPA AGRÍCOLA ADJUVANTES';x.produto=pName;x.ap=pAp;x.item=`${pName} ${pAp}L`;x.cod=pCod;x.tipo='Terceirizado';x.terceiroPedido=true;
    return x;
  }
  // V127: Reconhecimento automatico de PHYTOMAIS no importador CIGAM assim que pedidos aparecerem no PDF
  const phytoNorm=norm(n||'');
  if(phytoNorm.includes('PHYTOMAIS')&&!(/150\s*ML|\bAMOSTRA\b/i.test(String(n||'')))){
    const phSz=(phytoNorm.match(/\b(1|5|20|50|200)\s*(?:L|KG)\b/)||[])[1];
    if(phSz){
      let px=(D||[]).find(z=>norm(z.produto)==='PHYTOMAIS'&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(phSz)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!px){
        px={linha:'MAPA AGRÍCOLA FERTILIZANTES',produto:'PHYTOMAIS',ap:phSz,item:`PHYTOMAIS ${phSz}L`,cod:String(c||'').trim(),ref:0,att:0,est:'',atual:'',pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna'};
        D.push(px);
      }
      if(c&&!String(px.cod||'').trim())px.cod=String(c||'').trim();
      px.linha='MAPA AGRÍCOLA FERTILIZANTES';px.produto='PHYTOMAIS';px.ap=phSz;px.item=`PHYTOMAIS ${phSz}L`;px.tipo='Terceirizado';px.terceiroPedido=true;px.pedidoAtivo=true;px.semPedido=false;
      return px;
    }
  }
  // V129: Reconhecimento automatico de SURFA DROP NEUTROL (BOL) no importador CIGAM
  if(phytoNorm.includes('NEUTROL')&&/\bBOL\b|\(BOL\)|BOLIVIA/.test(phytoNorm)&&!(/150\s*ML|\bAMOSTRA\b/i.test(String(n||'')))){
    const nbSz=(phytoNorm.match(/\b(1|5|20|50|200)\s*L\b/)||[])[1];
    if(nbSz){
      const nbProd='SURFA DROP NEUTROL (BOL)';
      let nx=(D||[]).find(z=>norm(z.produto)===norm(nbProd)&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(nbSz)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!nx){
        nx={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:nbProd,ap:nbSz,item:`${nbProd} ${nbSz}L`,cod:String(c||'').trim(),ref:0,att:0,est:'',atual:'',pedidoAtivo:true,semPedido:false,hist:[],tipo:'Próprio',sobDemanda:true,marca:'C-TEC CROP',fabricacao:'Interna'};
        D.push(nx);
      }
      if(c&&!String(nx.cod||'').trim())nx.cod=String(c||'').trim();
      nx.linha='MAPA AGRÍCOLA ADJUVANTES';nx.produto=nbProd;nx.ap=nbSz;nx.item=`${nbProd} ${nbSz}L`;nx.pedidoAtivo=true;nx.semPedido=false;
      return nx;
    }
  }
  // V130: Reconhecimento automatico de MASTERGREEN no importador CIGAM
  if(/MASTER\s*GREEN/.test(phytoNorm)&&!(/150\s*ML|\bAMOSTRA\b/i.test(String(n||'')))){
    const mgSz=(phytoNorm.match(/\b(1|5|20|50|200)\s*(?:L|KG)\b/)||[])[1];
    if(mgSz){
      let mx=(D||[]).find(z=>norm(z.produto)==='MASTERGREEN'&&!isSampleSku(z)&&Number(apInfo(z.ap||z.item||'').liters)===Number(mgSz)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!mx){
        mx={linha:'MAPA AGRÍCOLA FERTILIZANTES',produto:'MASTERGREEN',ap:mgSz,item:`MASTERGREEN ${mgSz}L`,cod:String(c||'').trim(),ref:0,att:0,est:'',atual:'',pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna'};
        D.push(mx);
      }
      if(c&&!String(mx.cod||'').trim())mx.cod=String(c||'').trim();
      mx.linha='MAPA AGRÍCOLA FERTILIZANTES';mx.produto='MASTERGREEN';mx.ap=mgSz;mx.item=`MASTERGREEN ${mgSz}L`;mx.tipo='Terceirizado';mx.terceiroPedido=true;mx.pedidoAtivo=true;mx.semPedido=false;
      return mx;
    }
  }
  // V136: Reconhecimento automatico de TEC CLEAN TANK (BOL) (002393) e SURFA DROP CONTROL (BOL) (002395) no importador CIGAM
  if(!(/150\s*ML|\bAMOSTRA\b/i.test(String(n||'')))){
    const cStrip136=v106Code(c);
    const isBolName=/\bBOL\b|\(BOL\)|BOLIVIA/.test(phytoNorm);
    let bol136Prod='';
    let bol136DefaultSz='';
    if(cStrip136==='2393'||(phytoNorm.includes('TEC CLEAN TANK')&&isBolName)){bol136Prod='Tec Clean Tank (BOL)';bol136DefaultSz='5';}
    else if(cStrip136==='2395'||(phytoNorm.includes('SURFA DROP CONTROL')&&isBolName)){bol136Prod='Surfa Drop Control (BOL)';bol136DefaultSz='5';}
    if(bol136Prod){
      const bSz=(phytoNorm.match(/\b(1|5|20|50|200)\s*L\b/)||[])[1]||bol136DefaultSz;
      const bBase=bol136Prod.replace(/\s*\(BOL\)\s*$/i,'').trim();
      const bItem=`${bBase} ${bSz}L (BOL)`;
      let bx=(D||[]).find(z=>!isSampleSku(z)&&((cStrip136!=='0'&&v106Code(z.cod)===cStrip136)||(norm(z.produto)===norm(bol136Prod)&&Number(apInfo(z.ap||z.item||'').liters)===Number(bSz)&&apInfo(z.ap||z.item||'').kind==='L')));
      if(!bx){
        bx={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:bol136Prod,ap:bSz,item:bItem,cod:String(c||'').trim(),ref:0,att:0,est:'',atual:'',pedidoAtivo:true,semPedido:false,hist:[],tipo:'Próprio',sobDemanda:true,marca:'C-TEC CROP',fabricacao:'Interna'};
        D.push(bx);
      }
      if(c&&!String(bx.cod||'').trim())bx.cod=String(c||'').trim();
      bx.linha='MAPA AGRÍCOLA ADJUVANTES';bx.produto=bol136Prod;bx.ap=bSz;bx.item=bItem;bx.sobDemanda=true;bx.pedidoAtivo=true;bx.semPedido=false;
      return bx;
    }
  }
  // V139: Reconhecimento automatico de CEPAL CONTROL e CEPAL NEUTROL no importador CIGAM
  if(/\bCEPAL\b/.test(phytoNorm)&&!(/150\s*ML|\bAMOSTRA\b/i.test(String(n||'')))){
    let cepalProd='';
    if(/\bCONTROL\b/.test(phytoNorm))cepalProd='CEPAL CONTROL';
    else if(/\bNEUTROL\b/.test(phytoNorm))cepalProd='CEPAL NEUTROL';
    const cpSz=(phytoNorm.match(/\b(1|5|20|50|200)\s*(?:L|KG)\b/)||[])[1];
    if(cepalProd&&cpSz){
      const cpItem=`${cepalProd} ${cpSz}L`;
      let cx=(D||[]).find(z=>!isSampleSku(z)&&norm(z.produto)===norm(cepalProd)&&Number(apInfo(z.ap||z.item||'').liters)===Number(cpSz)&&apInfo(z.ap||z.item||'').kind==='L');
      if(!cx){
        cx={linha:'MAPA AGRÍCOLA ADJUVANTES',produto:cepalProd,ap:cpSz,item:cpItem,cod:String(c||'').trim(),ref:0,att:0,est:'',atual:'',pedidoAtivo:true,semPedido:false,hist:[],tipo:'Terceirizado',terceiroPedido:true,marca:'Terceirizada',fabricacao:'Interna'};
        D.push(cx);
      }
      if(c&&!String(cx.cod||'').trim())cx.cod=String(c||'').trim();
      cx.linha='MAPA AGRÍCOLA ADJUVANTES';cx.produto=cepalProd;cx.ap=cpSz;cx.item=cpItem;cx.tipo='Terceirizado';cx.terceiroPedido=true;cx.pedidoAtivo=true;cx.semPedido=false;
      return cx;
    }
  }
  if(rule){
    const x=v106CanonicalRow(rule);
    x.cod=rule.code;x.nomeRelatorio=rule.report;x.tipo='Terceirizado';x.terceiroPedido=true;
    return x;
  }
  if(v106Code(c)==='212' || /150\s*ML|\bAMOSTRA\b/i.test(String(n||''))){
    let sKey=v106Code(c)==='212'?v114SampleBaseKey('Iodo Block'):v114SampleBaseKey(n||'');
    let sx=(D||[]).find(z=>isSampleSku(z)&&((v106Code(c)!=='0'&&v106Code(z.cod)===v106Code(c))||(sKey&&v114SampleBaseKey(z.produto)===sKey)));
    if(sx){
      sx.linha='AMOSTRAS';
      sx.ap='150 ML';
      if(c&&!String(sx.cod||'').trim())sx.cod=c;
      return sx;
    }
  }
  // Regra especifica e segura para 000024 / 000025 (DORUM PRE FORTY) sem colidir com cod 24 (Tec Cid 50L)
  const rawCode=String(c||'').trim();
  const repNorm=norm(n||'');
  if(rawCode==='000024'||rawCode==='000025'||/PRE\s+FORTY/.test(repNorm)){
    let pfAp=rawCode==='000024'?'20':rawCode==='000025'?'50':((repNorm.match(/\b(5|20|50|200)\s*L\b/)||[])[1]||'');
    if(pfAp && (!/TEC\s+CID/.test(repNorm))){
      let pfx=(D||[]).find(z=>norm(z.produto)===norm('Pré Forty')&&Number(apInfo(z.ap||z.item||'').liters)===Number(pfAp)&&apInfo(z.ap||z.item||'').kind==='L');
      if(pfx){
        if(rawCode)pfx.cod=rawCode;
        pfx.tipo='Terceirizado';pfx.terceiroPedido=true;pfx.nomeRelatorio=String(n||`DORUM PRE FORTY ${pfAp}L`).trim();
        return pfx;
      }
    }
  }
  const hit=v106FindPrev(c,n);
  if(hit)return hit;

  // Fallback inteligente para outros produtos (Dorum / terceirizados / codigos com ou sem zeros a esquerda)
  if(rawCode){
    let stripC=v106Code(rawCode);
    // Evita colisao de codigo antigo de 2 digitos (ex: 23, 24) com codigo 0000xx de outra familia
    let byCode=(D||[]).find(z=>{
      if(!z||!String(z.cod||'').trim()||v106Code(z.cod)!==stripC)return false;
      if(rawCode.startsWith('0000')&&String(z.cod).trim().length<=2){
        let pWords=norm(z.produto||'').split(' ').filter(w=>w.length>=3);
        return pWords.some(w=>repNorm.includes(w));
      }
      return true;
    });
    if(byCode)return byCode;
  }
  if(repNorm && !/150\s*ML|\bAMOSTRA\b/.test(repNorm)){
    const apParsed=apInfo(repNorm);
    const cleanRep=repNorm
      .replace(/\b(DORUM|BYOMASTY|ORDECLEAN|VETSELL|SUIFARMA|MARTINI|AMAMILK|PRIME|GLOBO\s+VAC)\b/g,' ')
      .replace(/\b\d+\s*(L|KG|ML|GR)\b/g,' ')
      .replace(/\bFILME\b/g,'FILM')
      .replace(/\s+/g,' ')
      .trim();
    if(cleanRep.length>=4 && (apParsed.kind==='L'||apParsed.kind==='KG')){
      let byBrandless=(D||[]).find(z=>{
        if(!z||isSampleSku(z))return false;
        const za=apInfo(z.ap||z.item||'');
        const sameSize=(za.kind===apParsed.kind&&(za.liters===apParsed.liters&&za.kg===apParsed.kg)) ||
                       (za.kind==='L'&&apParsed.kind==='KG'&&Number(za.liters)===Number(apParsed.kg));
        if(!sameSize)return false;
        const cleanProd=norm(z.produto||'')
          .replace(/\b(DORUM|BYOMASTY|ORDECLEAN|VETSELL|SUIFARMA|MARTINI|AMAMILK|PRIME|GLOBO\s+VAC)\b/g,' ')
          .replace(/\bFILME\b/g,'FILM')
          .replace(/\s+/g,' ')
          .trim();
        return cleanProd===cleanRep;
      });
      if(byBrandless){
        if(rawCode&&!String(byBrandless.cod||'').trim())byBrandless.cod=rawCode;
        return byBrandless;
      }
    }
  }
  return null;
};
try{render();renderEngineering();}catch(e){console.error('V106 render',e)}
})();
