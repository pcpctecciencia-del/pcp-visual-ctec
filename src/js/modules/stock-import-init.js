/**
 * Modulo de Controle de Estoque, Leitor PDF de Pedidos/Material CIGAM, Backup e Inicializacao
 */
function panel(id){document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active',p.id===id));document.querySelectorAll('.nav button[data-p]').forEach(b=>b.classList.toggle('active',b.dataset.p===id));if(id==='importacoes')rh();if(id==='pendencias')renderPendencias();if(id==='mps')renderMPS();if(id==='semanal')renderWeekly();if(id==='logistica'&&typeof renderLogistics==='function')renderLogistics();if(id==='qualidade'&&typeof renderQuality==='function')renderQuality();if(id==='bombonas')renderBombonas();if(id==='producao')renderProduction();if(id==='analise_sku'&&typeof renderSkuAnalytics==='function')renderSkuAnalytics();if(id==='engenharia')renderEngineering();if(id==='materiais')renderMaterials();if(id==='mrp')renderMRP()}

function dashLineTone(linha){
  let u=String(linha||'').toUpperCase();
  if(u.includes('ANVISA'))return'sector-anvisa';
  if(u.includes('VETERIN'))return'sector-vet';
  if(u.includes('ADJUV'))return'sector-adj';
  if(u.includes('FERTIL'))return'sector-fert';
  if(u.includes('AMOSTRA'))return'sector-amostra';
  return'sector-default';
}
function dashLineBadge(linha){
  let txt=String(linha||'Sem linha').trim();
  return `<span class="sector-pill ${dashLineTone(txt)}">${escHtml(txt)}</span>`;
}
function dashApBadge(ap,item){
  let raw=String(ap??'').trim();
  if(!raw)return'<span class="ap-pill">—</span>';
  let upperItem=String(item||'').toUpperCase();
  let label=raw;
  if(/^\d+([.,]\d+)?$/.test(raw)){
    label=upperItem.includes('KG')?`${raw} KG`:`${raw} L`;
  }
  return `<span class="ap-pill">${escHtml(label)}</span>`;
}
function dashTipoBadge(x){
  let t=String(x?.tipo||'Próprio').trim();
  return `<span class="tipo-pill ${isThird(x)?'terc':'prop'}">${escHtml(t)}</span>`;
}
function dashStockCell(x){
  let e=N(x?.est),s=stat(x);
  let valCls='val-normal';
  if(s==='CRÍTICO')valCls='val-critico';
  else if(s==='ATENÇÃO')valCls='val-atencao';
  else if(s==='ABAIXO DA REFERÊNCIA')valCls='val-abaixo';
  else if(s!=='NORMAL')valCls='val-outros';
  let valTxt=e!==null?e:(x?.est!==''&&x?.est!==undefined&&x?.est!==null?escHtml(x.est):'—');
  return `<b class="stock-val ${valCls}">${valTxt}</b>`;
}
function dashDateCell(atual){
  let raw=String(atual||'').trim();
  if(!raw)return'<span class="muted">—</span>';
  let parts=raw.split(/[,\s]+/).filter(Boolean);
  if(parts.length>=2){
    return `<div class="date-cell"><b>${escHtml(parts[0])}</b><span>${escHtml(parts[1].slice(0,5))}</span></div>`;
  }
  return `<div class="date-cell"><b>${escHtml(raw)}</b></div>`;
}
function dashRowTone(x){
  let s=stat(x);
  if(s==='CRÍTICO')return'row-crit';
  if(s==='ATENÇÃO')return'row-att';
  if(s==='ABAIXO DA REFERÊNCIA')return'row-below';
  if(s==='NORMAL')return'row-normal';
  return'row-other';
}

function render(){
  let q=($('q')?.value||'').toUpperCase(),l=$('linha')?.value||'',s=$('st')?.value||'';
  let baseVis=vis();
  let f=baseVis.filter(x=>(!q||`${x.produto} ${x.item} ${x.cod}`.toUpperCase().includes(q))&&(!l||x.linha===l)&&(!s||stat(x)===s));
  if($('body')){
    $('body').innerHTML=f.length?f.map(x=>`<tr data-i="${encodeURIComponent(x.item)}" class="${dashRowTone(x)}">
      <td>${dashLineBadge(x.linha)}</td>
      <td><div class="prod-cell"><b>${escHtml(x.produto||x.item||'')}</b><span class="prod-sku-sub">${escHtml(x.item||'')}</span></div></td>
      <td>${dashTipoBadge(x)}</td>
      <td class="col-center">${dashApBadge(x.ap,x.item)}</td>
      <td class="col-center"><span class="cigam-pill">${escHtml(x.cod||'—')}</span></td>
      <td class="col-center"><span class="num-ref">${x.ref!==''&&x.ref!==null&&x.ref!==undefined?x.ref:'—'}</span></td>
      <td class="col-center"><span class="num-att">${x.att!==''&&x.att!==null&&x.att!==undefined?x.att:'—'}</span></td>
      <td class="col-center">${dashStockCell(x)}</td>
      <td class="col-center">${badge(stat(x))}</td>
      <td>${dashDateCell(x.atual)}</td>
    </tr>`).join(''):`<tr><td colspan="10" class="empty-table-msg">Nenhum item encontrado para os filtros selecionados.</td></tr>`;
    $('body').querySelectorAll('tr[data-i]').forEach(t=>t.onclick=()=>openItem(decodeURIComponent(t.dataset.i)));
  }
  let totalF=f.length,nNorm=f.filter(x=>stat(x)==='NORMAL').length,nBelow=f.filter(x=>stat(x)==='ABAIXO DA REFERÊNCIA').length,nAtt=f.filter(x=>stat(x)==='ATENÇÃO').length,nCrit=f.filter(x=>stat(x)==='CRÍTICO').length;
  let denom=Math.max(totalF,1);
  if($('ct'))$('ct').textContent=totalF;
  if($('cn'))$('cn').textContent=nNorm;
  if($('ca'))$('ca').textContent=nBelow;
  if($('cat'))$('cat').textContent=nAtt;
  if($('cc'))$('cc').textContent=nCrit;
  const fmtPct=n=>totalF?Math.round((n*100)/denom)+'%':'0%';
  if($('cnPct'))$('cnPct').textContent=fmtPct(nNorm);
  if($('caPct'))$('caPct').textContent=fmtPct(nBelow);
  if($('catPct'))$('catPct').textContent=fmtPct(nAtt);
  if($('ccPct'))$('ccPct').textContent=fmtPct(nCrit);
  if($('cnBar'))$('cnBar').style.width=(totalF?(nNorm*100/denom):0)+'%';
  if($('caBar'))$('caBar').style.width=(totalF?(nBelow*100/denom):0)+'%';
  if($('catBar'))$('catBar').style.width=(totalF?(nAtt*100/denom):0)+'%';
  if($('ccBar'))$('ccBar').style.width=(totalF?(nCrit*100/denom):0)+'%';
  document.querySelectorAll('#dashboard .card[data-f]').forEach(c=>c.classList.toggle('active-filter',c.dataset.f===s&&(s!==''||c.dataset.f==='')));
  let hasFilter=Boolean(q||l||s);
  if($('clearDashFilters'))$('clearDashFilters').style.display=hasFilter?'inline-flex':'none';
  if($('dashActiveFilterChip')){
    if(hasFilter){
      let parts=[];
      if(l)parts.push(`Linha: ${l}`);
      if(s)parts.push(`Status: ${s}`);
      if(q)parts.push(`Busca: "${$('q').value}"`);
      $('dashActiveFilterChip').textContent=`Filtro ativo (${parts.join(' • ')}) — ${totalF} itens`;
      $('dashActiveFilterChip').style.display='inline-flex';
    }else{
      $('dashActiveFilterChip').style.display='none';
    }
  }

  let q2=($('q2')?.value||'').toUpperCase(),t2=$('tipo2')?.value||'',sl=$('stockLine')?.value||'',ss=$('stockStatus')?.value||'';
  let f2=D.filter(x=>(!q2||`${x.produto} ${x.item} ${x.cod}`.toUpperCase().includes(q2))&&(!t2||(x.tipo||'Próprio')===t2)&&(!sl||x.linha===sl)&&(!ss||stat(x)===ss));
  if($('body2')){
    $('body2').innerHTML=f2.length?f2.map(x=>`<tr data-i="${encodeURIComponent(x.item)}" class="${dashRowTone(x)}">
      <td>${dashLineBadge(x.linha)}</td>
      <td><div class="prod-cell"><b>${escHtml(x.produto||x.item||'')}</b><span class="prod-sku-sub">${escHtml(x.item||'')}</span></div></td>
      <td class="col-center">${dashApBadge(x.ap,x.item)}</td>
      <td>${dashTipoBadge(x)}</td>
      <td class="col-center"><span class="cigam-pill">${escHtml(x.cod||'—')}</span></td>
      <td class="col-center"><span class="num-ref">${x.ref!==''&&x.ref!==null&&x.ref!==undefined?x.ref:'—'}</span></td>
      <td class="col-center"><span class="num-att">${x.att!==''&&x.att!==null&&x.att!==undefined?x.att:'—'}</span></td>
      <td class="col-center">${dashStockCell(x)}</td>
      <td class="col-center">${badge(stat(x))}</td>
      <td>${dashDateCell(x.atual)}</td>
    </tr>`).join(''):`<tr><td colspan="10" class="empty-table-msg">Nenhum item encontrado para os filtros selecionados.</td></tr>`;
    $('body2').querySelectorAll('tr[data-i]').forEach(t=>t.onclick=()=>openItem(decodeURIComponent(t.dataset.i)));
  }
  if($('stockTotal'))$('stockTotal').textContent=f2.length;
  if($('stockWithValue'))$('stockWithValue').textContent=f2.filter(x=>N(x.est)!==null).length;
  if($('stockCritical'))$('stockCritical').textContent=f2.filter(x=>stat(x)==='CRÍTICO').length;
  if($('stockAttention'))$('stockAttention').textContent=f2.filter(x=>stat(x)==='ATENÇÃO').length;
  if($('stockDemand'))$('stockDemand').textContent=f2.filter(x=>stat(x)==='SOB DEMANDA').length;
  document.querySelectorAll('#estoque .card[data-sf]').forEach(c=>c.classList.toggle('active-filter',c.dataset.sf===ss&&(ss!==''||c.dataset.sf==='')));

  try{renderDashboardCharts(f)}catch(e){console.error(e)}
  try{rh()}catch(e){console.error(e)}
  try{renderPendencias()}catch(e){console.error(e)}
  try{renderMPS()}catch(e){console.error(e)}
}

function openItem(item){
  let x=D.find(z=>z.item===item);if(!x)return;
  editingItem=x.item;
  $('mt').textContent=x.item;
  if($('mtBadges')){
    $('mtBadges').innerHTML=`${dashLineBadge(x.linha)} <span class="cigam-pill">Cód. CIGAM: ${escHtml(x.cod||'—')}</span> ${dashApBadge(x.ap,x.item)} ${dashTipoBadge(x)} ${badge(stat(x))}`;
  }
  let e=N(x.est),r=N(x.ref),a=N(x.att),s=stat(x);
  let gapTxt='Sem meta definida';
  let gapCls='muted';
  if(e!==null&&r!==null&&r>0){
    let diff=Math.round((e-r)*100)/100;
    if(diff<0){gapTxt=`Faltam ${Math.abs(diff)} un. para atingir a referência`;gapCls=s==='CRÍTICO'||s==='ATENÇÃO'?'bad':'warn';}
    else if(diff===0){gapTxt='Exatamente na meta de referência';gapCls='good';}
    else{gapTxt=`+${diff} un. acima da referência`;gapCls='good';}
  }else if(s==='SOB DEMANDA'){
    gapTxt='Produzido sob demanda (meta 0)';
  }
  $('mg').innerHTML=`
    <div class="item-kpi-card kpi-tone-stock">
      <span>Estoque Atual</span>
      <div class="item-kpi-main"><b>${x.est!==''&&x.est!==null&&x.est!==undefined?escHtml(x.est):'—'}</b>${x.ajusteManualEstoque?'<span class="manual-stock-note">AJUSTADO</span>':''}</div>
      <small class="item-kpi-sub ${gapCls}">${escHtml(gapTxt)}</small>
    </div>
    <div class="item-kpi-card kpi-tone-ref">
      <span>Referência (Meta)</span>
      <div class="item-kpi-main"><b>${x.ref!==''&&x.ref!==null&&x.ref!==undefined?escHtml(x.ref):'0'}</b></div>
      <small class="item-kpi-sub">Nível ideal de cobertura</small>
    </div>
    <div class="item-kpi-card kpi-tone-att">
      <span>Ponto de Atenção</span>
      <div class="item-kpi-main"><b>${x.att!==''&&x.att!==null&&x.att!==undefined?escHtml(x.att):'0'}</b></div>
      <small class="item-kpi-sub">Gatilho de reposição prioritária</small>
    </div>
    <div class="item-kpi-card kpi-tone-status">
      <span>Diagnóstico Atual</span>
      <div class="item-kpi-main">${badge(s)}</div>
      <small class="item-kpi-sub">Classificação automática de cobertura</small>
    </div>
    <div class="item-kpi-card kpi-tone-info">
      <span>Apresentação & Linha</span>
      <div class="item-kpi-main">${dashApBadge(x.ap,x.item)} ${dashTipoBadge(x)}</div>
      <small class="item-kpi-sub">Setor: ${escHtml(x.linha||'—')} • Cód. ${escHtml(x.cod||'—')}</small>
    </div>
    <div class="item-kpi-card kpi-tone-date">
      <span>Última Atualização</span>
      <div class="item-kpi-main"><b class="date-val">${escHtml(x.atual||'Sem leitura')}</b></div>
      <small class="item-kpi-sub">${x.ultimoSaldoEncerrado!==undefined&&x.ultimoSaldoEncerrado!==''?`Últ. saldo encerrado: ${escHtml(x.ultimoSaldoEncerrado)}`:'Sincronizado via relatório / sistema'}</small>
    </div>
  `;
  $('mRef').value=x.ref??'';
  $('mAtt').value=x.att??'';
  $('mTipo').value=x.tipo||'Próprio';
  $('stockChart').innerHTML=svgStockChart(x);
  let allH=(x.hist||[]).slice().reverse();
  let h=allH.slice(0,20);
  if($('mhistCountTag'))$('mhistCountTag').textContent=`Exibindo ${h.length} de ${allH.length} leitura(s)`;
  $('mhist').innerHTML=h.length?`<table class="item-hist-table"><thead><tr><th>Data / Hora</th><th>Estoque Lido</th><th>Variação (Δ)</th><th>Relatório / Origem</th><th>Evento / Observação</th></tr></thead><tbody>${h.map((z,idx)=>{
    let curV=N(z.estoque),prevEntry=allH[idx+1],prevV=prevEntry?N(prevEntry.estoque):null;
    let deltaPill='<span class="hist-delta-pill eq">—</span>';
    if(curV!==null&&prevV!==null){
      let d=Math.round((curV-prevV)*100)/100;
      if(d>0)deltaPill=`<span class="hist-delta-pill up">+${d}</span>`;
      else if(d<0)deltaPill=`<span class="hist-delta-pill down">${d}</span>`;
      else deltaPill=`<span class="hist-delta-pill eq">= 0</span>`;
    }
    let isManual=String(z.rel||'').toLowerCase().includes('manual');
    return `<tr>
      <td>${dashDateCell(z.data)}</td>
      <td><b class="hist-stock-num">${z.estoque??'—'}</b></td>
      <td>${deltaPill}</td>
      <td><span class="hist-rel-pill ${isManual?'manual':''}">${escHtml(z.rel||'—')}</span></td>
      <td class="hist-event-cell">${escHtml(z.evento||'Leitura de saldo')}</td>
    </tr>`;
  }).join('')}</tbody></table>`:'<div class="chartempty">Sem histórico registrado para este item.</div>';
  $('dlg').showModal();
}

function saveParams(){let x=D.find(z=>z.item===editingItem);if(!x)return;let r=$('mRef').value.trim(),a=$('mAtt').value.trim();x.ref=r===''?'':Number(r);x.att=a===''?'':Number(a);x.tipo=$('mTipo').value||'Próprio';if(!isThird(x))x.semPedido=false;save();render();openItem(x.item)}
function rh(){
  const MAX_HIST=20;
  let totalHist=Array.isArray(H)?H.length:0;
  let last=totalHist?H[totalHist-1]:null;
  let lastItems=Number(last?.items||0),lastUpd=Number(last?.upd||0),lastRev=Number(last?.rev||0),lastIgn=Number(last?.ign||0),lastTerc=Number(last?.tercEnc||0);
  let lastDenom=Math.max(lastItems-lastIgn,1);
  let lastPct=last?Math.min(100,Math.round((lastUpd/lastDenom)*100)):0;

  if($('rc'))$('rc').textContent=totalHist;
  if($('rcSub'))$('rcSub').textContent=totalHist>MAX_HIST?`Exibindo últimos ${MAX_HIST} de ${totalHist} registros`:`${totalHist} relatório(s) no histórico`;
  if($('lu'))$('lu').textContent=lastUpd;
  if($('luPct'))$('luPct').textContent=last?`${lastPct}%`:'0%';
  if($('luBar'))$('luBar').style.width=last?`${lastPct}%`:'0%';
  if($('luSub'))$('luSub').textContent=last?`${lastUpd} de ${lastItems} itens lidos no PDF`:'Itens conciliados com sucesso';
  if($('lr'))$('lr').textContent=lastRev;
  if($('lrBadge')){
    $('lrBadge').textContent=lastRev>0?'Atenção':'Em dia';
    $('lrBadge').className=`dash-kpi-badge ${lastRev>0?'bad':'good'}`;
  }
  if($('impCardRev')){
    $('impCardRev').classList.toggle('kpi-crit',lastRev>0);
    $('impCardRev').classList.toggle('kpi-att',lastRev===0);
  }
  if($('li'))$('li').textContent=lastIgn;
  if($('lt'))$('lt').textContent=lastTerc;

  if($('impLastMeta')){
    $('impLastMeta').innerHTML=last
      ?`<span class="imp-meta-dot"></span><div><small>Último relatório sincronizado</small><b>${escHtml(last.file||'Relatório CIGAM')}</b><span>${escHtml(last.data||'—')} • ${lastItems} itens lidos</span></div>`
      :`<div><small>Status de importação</small><b>Aguardando primeiro PDF</b><span>Selecione um relatório CIGAM abaixo</span></div>`;
  }

  let recent=totalHist?H.slice(-MAX_HIST).reverse():[];
  let q=String($('impHistQ')?.value||'').trim().toUpperCase();
  let shown=q?recent.filter(h=>`${h.file||''} ${h.data||''}`.toUpperCase().includes(q)):recent;

  if($('impHistBadge')){
    if(!totalHist)$('impHistBadge').textContent='0 relatórios';
    else if(q)$('impHistBadge').textContent=`${shown.length} de ${recent.length} (últimos ${MAX_HIST})`;
    else $('impHistBadge').textContent=totalHist>MAX_HIST?`Últimos ${recent.length} de ${totalHist}`:`${recent.length} relatório(s)`;
  }

  if($('hlist')){
    if(!totalHist){
      $('hlist').innerHTML='<div class="imp-empty">Nenhum relatório importado ainda. Selecione um PDF CIGAM acima para começar.</div>';
    }else if(!shown.length){
      $('hlist').innerHTML='<div class="imp-empty">Nenhum relatório encontrado nos últimos 20 para o filtro digitado.</div>';
    }else{
      let rowsHtml=shown.map((h,idx)=>{
        let isLatest=!q&&idx===0;
        let items=Number(h.items||0),upd=Number(h.upd||0),rev=Number(h.rev||0),ign=Number(h.ign||0),terc=Number(h.tercEnc||0);
        let pct=items?Math.min(100,Math.round((upd/Math.max(items-ign,1))*100)):0;
        let seqNum=totalHist-recent.indexOf(h);
        return `<tr class="${isLatest?'imp-row-latest':''}">
          <td class="col-center"><span class="imp-seq">#${seqNum}</span></td>
          <td>
            <div class="imp-file-cell">
              <span class="imp-file-badge">PDF</span>
              <div>
                <div class="imp-file-name"><b>${escHtml(h.file||'Relatório CIGAM')}</b>${isLatest?'<span class="imp-latest-tag">MAIS RECENTE</span>':''}</div>
                <span class="imp-file-sub">Conciliação: ${pct}% dos itens produtivos</span>
              </div>
            </div>
          </td>
          <td>${dashDateCell(h.data)}</td>
          <td class="col-center"><span class="imp-metric-pill neutral">${items}</span></td>
          <td class="col-center"><span class="imp-metric-pill good">${upd}</span></td>
          <td class="col-center"><span class="imp-metric-pill ${rev>0?'bad':'muted'}">${rev}</span></td>
          <td class="col-center"><span class="imp-metric-pill ${ign>0?'info':'muted'}">${ign}</span></td>
          <td class="col-center">${terc>0?`<span class="imp-metric-pill purple">${terc}</span>`:'<span class="muted">—</span>'}</td>
        </tr>`;
      }).join('');
      let footerNote=totalHist>MAX_HIST?`<div class="imp-hist-foot">Mostrando os <b>${MAX_HIST} relatórios mais recentes</b> de um total de <b>${totalHist}</b> importações registradas no histórico do sistema.</div>`:'';
      $('hlist').innerHTML=`<div class="tablewrap dash-table-wrap imp-table-wrap"><table class="dash-product-table imp-hist-table"><thead><tr><th class="col-center" style="width:62px">Seq.</th><th>Arquivo PDF</th><th>Data / Hora</th><th class="col-center">Lidos</th><th class="col-center">Atualizados</th><th class="col-center">Revisar</th><th class="col-center">Ignorados</th><th class="col-center">Terc. Encerrados</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>${footerNote}`;
    }
  }

  if($('rbox'))$('rbox').style.display=R.length?'block':'none';
  if($('rCountBadge'))$('rCountBadge').textContent=`${R.length} ${R.length===1?'item':'itens'}`;
  if($('rlist')){
    $('rlist').innerHTML=R.length?`<div class="tablewrap imp-subtable-wrap"><table class="dash-product-table imp-subtable"><thead><tr><th class="col-center" style="width:130px">Cód. CIGAM</th><th>Descrição no relatório</th><th class="col-center" style="width:130px">Estoque lido</th></tr></thead><tbody>${R.map(r=>`<tr><td class="col-center"><span class="cigam-pill">${escHtml(r.cod||'—')}</span></td><td><b>${escHtml(r.nome||'—')}</b></td><td class="col-center"><span class="imp-metric-pill ${Number(r.est)<0?'bad':'neutral'}">${escHtml(r.est)}</span></td></tr>`).join('')}</tbody></table></div>`:'';
  }

  if($('ibox'))$('ibox').style.display=I.length?'block':'none';
  if($('iCountBadge'))$('iCountBadge').textContent=`${I.length} ${I.length===1?'item':'itens'}`;
  if($('ilist')){
    $('ilist').innerHTML=I.length?`<div class="tablewrap imp-subtable-wrap"><table class="dash-product-table imp-subtable"><thead><tr><th class="col-center" style="width:130px">Cód. CIGAM</th><th>Descrição no relatório</th><th>Motivo</th></tr></thead><tbody>${I.map(r=>`<tr><td class="col-center"><span class="cigam-pill">${escHtml(r.cod||'—')}</span></td><td>${escHtml(r.nome||'—')}</td><td><span class="imp-metric-pill muted">Ignorado pela regra do sistema</span></td></tr>`).join('')}</tbody></table></div>`:'';
  }
}
function expCSV(){let h=['Linha','Produto','Tipo','Apresentação','Código','Referência','Atenção','Estoque','Status','Último saldo encerrado','Atualização'],esc=v=>`"${String(v??'').replaceAll('"','""')}"`,csv=[h.join(';'),...vis().map(x=>[x.linha,x.produto,x.tipo||'Próprio',x.ap,x.cod,x.ref,x.att,x.est,stat(x),x.ultimoSaldoEncerrado??'',x.atual].map(esc).join(';'))].join('\n'),a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'}));a.download='PCP_CTEC_Estoque.csv';a.click()}
function backup(){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({dados:D,importacoes:H,mps:MPS,batchRefs:BATCH_REFS,mp:MP,ops:OPS,versao:'V106'},null,2)],{type:'application/json'}));a.download='PCP_CTEC_Backup_V106.json';a.click()}
async function restoreBackup(file){
  let j=JSON.parse(await file.text());if(!j||!Array.isArray(j.dados))throw Error('Backup inválido: campo dados não encontrado.');
  D=sanitizeData(structuredClone(j.dados));H=Array.isArray(j.importacoes)?structuredClone(j.importacoes):[];MPS=j.mps&&typeof j.mps==='object'?structuredClone(j.mps):{items:{},batches:[]};BATCH_REFS=j.batchRefs&&typeof j.batchRefs==='object'?structuredClone(j.batchRefs):BATCH_REFS;MP=j.mp&&typeof j.mp==='object'?structuredClone(j.mp):MP;OPS=j.ops&&typeof j.ops==='object'?structuredClone(j.ops):OPS;
  if(!OPS.density)OPS.density={};if(!OPS.packStock)OPS.packStock={};if(!OPS.areaOverrides)OPS.areaOverrides={};if(!OPS.stockOverrides)OPS.stockOverrides={};if(!OPS.v63AreaOverrides)OPS.v63AreaOverrides={};if(!OPS.v63StockOverrides)OPS.v63StockOverrides={};if(!OPS.formulaLinks)OPS.formulaLinks={};if(!OPS.weekWorkdays)OPS.weekWorkdays={};window.OPS=OPS;if(!MP.stock)MP=mpInitialState();if(!MPS.items)MPS.items={};if(!MPS.plans)MPS.plans={};if(!MPS.masterPlans)MPS.masterPlans={};if(!Array.isArray(MPS.batches))MPS.batches=[];R=[];I=[];
  try{if(typeof window.v102Run==='function')window.v102Run()}catch(e){console.error('V102 restore',e)}
  try{if(typeof window.v104ApplyProFormulaLinks==='function')window.v104ApplyProFormulaLinks()}catch(e){console.error('V104 restore',e)}
  try{if(typeof window.v106MergeAliases==='function')window.v106MergeAliases()}catch(e){console.error('V106 restore',e)}
  try{if(typeof window.v63ApplyAll==='function')window.v63ApplyAll()}catch(e){console.error('V63 restore',e)}
  save();
  let ls=[...new Set(D.map(x=>x.linha).filter(Boolean))].sort();$('linha').innerHTML='<option value="">Todas as linhas</option>'+ls.map(x=>`<option>${x}</option>`).join('');if($('mpsLinha'))$('mpsLinha').innerHTML='<option value="">Todos os setores</option>'+ls.map(x=>`<option>${x}</option>`).join('');if($('stockLine'))$('stockLine').innerHTML='<option value="">Todas as linhas</option>'+ls.map(x=>`<option>${x}</option>`).join('');if($('pmpMonth')&&!$('pmpMonth').value)$('pmpMonth').value=pmpDefaultMonth();
  if(!OPS.week)OPS.week=currentIsoWeek();if($('weekSelect'))$('weekSelect').value=OPS.week;if($('boWeek'))$('boWeek').value=OPS.week;
  try{render()}catch(e){console.error('Render geral',e)}
  try{renderEngineering()}catch(e){console.error('Engenharia',e)}
  try{renderMaterials()}catch(e){console.error('Materiais',e)}
  try{renderMRP()}catch(e){console.error('MRP',e)}
  try{renderWeekly()}catch(e){console.error('Semanal',e)}
  try{renderBombonas()}catch(e){console.error('Bombonas',e)}
  try{renderProduction()}catch(e){console.error('Produção',e)}
  try{if(typeof renderSkuAnalytics==='function')renderSkuAnalytics()}catch(e){console.error('Análise SKU',e)}alert('Backup restaurado com sucesso. As regras atuais foram aplicadas.')
}
async function linesPDF(file){
  if(!window.pdfjsLib)throw Error('Leitor PDF não carregou. Verifique a internet.');
  let pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise,out=[];
  for(let p=1;p<=pdf.numPages;p++){
    let pg=await pdf.getPage(p),c=await pg.getTextContent();
    let it=(c.items||[]).map(i=>({t:String(i.str||''),x:Number(i.transform?.[4]||0),y:Number(i.transform?.[5]||0)})).filter(i=>i.t.trim().length>0);
    it.sort((a,b)=>b.y-a.y);
    let groups=[];
    for(let z of it){
      let g=groups.find(row=>Math.abs(row.y-z.y)<=2.5);
      if(g){g.items.push(z);}else{groups.push({y:z.y,items:[z]});}
    }
    groups.sort((a,b)=>b.y-a.y);
    for(let g of groups){
      g.items.sort((a,b)=>a.x-b.x);
      let txt=g.items.map(v=>v.t).join(' ').replace(/\s+/g,' ').trim();
      if(txt)out.push(txt);
    }
  }
  return out;
}
function parse(ls){
  let map=new Map(),order=[],c=null;
  const pushCurrent=()=>{
    if(!c||!c.s.length)return;
    let k=`${c.cod}|${norm(c.nome)}`;
    if(map.has(k)){
      map.get(k).s.push(...c.s);
    }else{
      let entry={cod:c.cod,nome:c.nome,s:[...c.s]};
      map.set(k,entry);
      order.push(entry);
    }
  };
  for(let i=0;i<ls.length;i++){
    let l=String(ls[i]||'').trim();
    let m=l.match(/Material:\s*([0-9]+)\s*[-–—]?\s*(.+)/i);
    if(m){
      pushCurrent();
      let cleanNome=m[2].replace(/\s+(?:Unid\.?|Un\.?|UM|Página|Pag\.?)\s*:.*$/i,'').trim();
      c={cod:m[1].trim(),nome:cleanNome,s:[]};
      continue;
    }
    if(!c)continue;
    let o=l.match(/^\s*\d{3,9}\s+\d{2}\/\d{2}\/\d{2,4}\s+(-?[\d.]+,\d+)\s+(-?[\d.]+,\d{1,6})\b/) ||
          l.match(/\b\d{3,9}\s+\d{2}\/\d{2}\/\d{2,4}\s+(-?[\d.]+,\d+)\s+(-?[\d.]+,\d{1,6})\b/);
    if(o){
      let v=Number(o[2].replace(/\./g,'').replace(',','.'));
      if(Number.isFinite(v))c.s.push(v);
    }
  }
  pushCurrent();
  return order.map(r=>{r.est=Math.min(...r.s);return r;});
}
function key(n){return norm(n)
.replace(/\bMAMI IODO 10000\b/,'MAMI IODO')
.replace(/\bIODO BLOCK 10000\b/,'IODO BLOCK')
.replace(/^TEC SOIL BAC 1KG$/,'TEC SOIL BAC 1L')}
function find(c,n){let x=D.find(z=>String(z.cod||'')===String(c));if(x)return x;let k=key(n);return D.find(z=>key(z.item)===k)||null}
function ignore(n,c){return String(c)==='229'||/BOMBA EXTRATORA|APLICADOR SEM RETORNO POS DIPPING/i.test(n)}
function sample(n,c,e){
  if(!/150\s*ML|AMOSTRA/i.test(n))return null;
  let raw=n.replace(/\bAMOSTRA\b/ig,'').replace(/\b150\s*ML\b/ig,'').replace(/^[-–—:\s]+|[-–—:\s]+$/g,'').trim();
  let rawKey=key(raw);
  let prod=D.find(z=>!isSampleSku(z)&&key(z.produto)===rawKey)?.produto||batchProductOptions().find(p=>key(p)===rawKey)||raw;
  let existing=D.find(z=>isSampleSku(z)&&(String(z.cod||'').replace(/^0+/,'')===String(c||'').replace(/^0+/,'')||key(z.produto)===key(prod)));
  if(existing){existing.linha='AMOSTRAS';existing.produto=prod;existing.ap='150 ML';existing.item=sampleItemName(prod);existing.cod=c;existing.est=e;existing.pedidoAtivo=true;existing.semPedido=false;existing.sampleCancelled=false;existing.virtualSample=false;return existing}
  let x={linha:'AMOSTRAS',produto:prod,ap:'150 ML',item:sampleItemName(prod),cod:c,ref:75,att:40,est:e,atual:'',pedidoAtivo:true,semPedido:false,sampleCancelled:false,hist:[],virtualSample:false};D.push(x);return x
}
async function importPDF(file){if($('msg'))$('msg').textContent=' Lendo relatório...';R=[];I=[];D.forEach(x=>{if(demand(x)||isThird(x))x.pedidoAtivo=false});let pdfLines=await linesPDF(file),rec=parse(pdfLines),upd=0,rev=0,ign=0,tercEnc=0,dt=new Date().toLocaleString('pt-BR');for(let r of rec){if(ignore(r.nome,r.cod)){I.push({cod:r.cod,nome:r.nome,est:r.est});ign++;continue}let x=find(r.cod,r.nome)||sample(r.nome,r.cod,r.est);if(!x){R.push({cod:r.cod,nome:r.nome,est:r.est});rev++;continue}x.cod=r.cod;x.est=r.est;x.atual=dt;x.semPedido=false;if(demand(x)||isThird(x))x.pedidoAtivo=true;x.hist=x.hist||[];x.hist.push({data:dt,estoque:r.est,rel:file.name});upd++}
D.forEach(x=>{if(isThird(x)&&!x.pedidoAtivo){let old=N(x.est);if(!x.semPedido){if(old!==null)x.ultimoSaldoEncerrado=old;x.hist=x.hist||[];x.hist.push({data:dt,estoque:old!==null?old:'',rel:file.name,evento:'ENCERRADO — não consta no relatório atual'});tercEnc++}x.est='';x.semPedido=true;x.atual=dt;}});
let logStat=null;try{if(typeof window.syncLogisticsFromPdfLines==='function')logStat=window.syncLogisticsFromPdfLines(pdfLines,file.name,dt)}catch(e){console.error('syncLogisticsFromPdfLines',e)}
H.push({file:file.name,data:dt,items:rec.length,upd,rev,ign,tercEnc,ignorados:I.slice()});save();render();try{if(typeof window.renderLogistics==='function')window.renderLogistics()}catch(e){}
let logTxt=logStat?` • Logística: ${logStat.clients} cliente(s) / ${logStat.pedidos} pedido(s)`:'';
if($('msg'))$('msg').textContent=` Importado: ${rec.length} itens, ${upd} atualizados, ${rev} revisar, ${ign} ignorados, ${tercEnc} terceirizados encerrados${logTxt}.`}
window.importPDF=importPDF;
document.querySelectorAll('.nav button[data-p]').forEach(b=>b.onclick=()=>panel(b.dataset.p));document.querySelectorAll('[data-engview]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-engview]').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.engview').forEach(v=>v.classList.toggle('active',v.id==='eng_'+b.dataset.engview));renderEngineering()});if($('engQ'))$('engQ').oninput=renderEngineering;if($('engType'))$('engType').onchange=renderEngineering;if($('engProdQ'))$('engProdQ').oninput=renderEngineering;if($('engProdRel'))$('engProdRel').onchange=renderEngineering;if($('engPackQ'))$('engPackQ').oninput=renderEngineering;if($('matQ'))$('matQ').oninput=renderMaterials;if($('matFreq'))$('matFreq').onchange=renderMaterials;if($('matCadastro'))$('matCadastro').onchange=renderMaterials;if($('mpPdf'))$('mpPdf').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{await importMpPDF(f)}catch(err){console.error(err);$('mpMsg').textContent=' Erro: '+err.message}e.target.value=''};if($('mrpBatchFilter'))$('mrpBatchFilter').onchange=renderMRP;if($('mrpView'))$('mrpView').onchange=renderMRP;if($('mrpQ'))$('mrpQ').oninput=renderMRP;if($('mrpCsv'))$('mrpCsv').onclick=()=>exportMrpXlsx(false);if($('mrpBuyCsv'))$('mrpBuyCsv').onclick=()=>exportMrpXlsx(true);if($('formulaClose'))$('formulaClose').onclick=()=>$('formulaDlg').close();
document.querySelectorAll('.card[data-f]').forEach(c=>c.onclick=()=>{$('st').value=($('st').value===c.dataset.f&&c.dataset.f!=='')?'':c.dataset.f;render()});
document.querySelectorAll('.card[data-sf]').forEach(c=>c.onclick=()=>{if($('stockStatus')){$('stockStatus').value=($('stockStatus').value===c.dataset.sf&&c.dataset.sf!=='')?'':c.dataset.sf;render()}});
if($('clearDashFilters'))$('clearDashFilters').onclick=()=>{if($('q'))$('q').value='';if($('linha'))$('linha').value='';if($('st'))$('st').value='';render()};
$('q').oninput=render;$('linha').onchange=render;$('st').onchange=render;if($('mpsQ'))$('mpsQ').oninput=renderMPS;if($('mpsLinha'))$('mpsLinha').onchange=renderMPS;if($('mpsNeedFilter'))$('mpsNeedFilter').onchange=renderMPS;if($('pmpMonth'))$('pmpMonth').onchange=renderMPS;if($('pmpCopyPrev'))$('pmpCopyPrev').onclick=copyPreviousPmpMonth;if($('mpsCsv'))$('mpsCsv').onclick=exportMpsCsv;document.querySelectorAll('[data-mpsview]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-mpsview]').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.mpsview').forEach(v=>v.classList.toggle('active',v.id==='mps_'+b.dataset.mpsview));if(b.dataset.mpsview==='bateladas')renderBatches()});$('newBatch').onclick=()=>openBatch();$('batchClose').onclick=()=>$('batchDlg').close();$('batchProduct').onchange=()=>{let d=productDensity($('batchProduct').value);$('batchDensity').value=d??'';updateBatchTankOptions();renderBatchDist()};if($('batchDate'))$('batchDate').onchange=()=>renderBatchDist({dist:currentDialogDist()});$('batchFill').onclick=fillBatchNeeds;$('batchSave').onclick=saveBatch;$('batchStatusFilter').onchange=renderBatches;if($('batchSectorFilter'))$('batchSectorFilter').onchange=renderBatches;if($('batchNameFilter'))$('batchNameFilter').oninput=renderBatches;if($('q2'))$('q2').oninput=render;if($('tipo2'))$('tipo2').onchange=render;if($('stockLine'))$('stockLine').onchange=render;if($('stockStatus'))$('stockStatus').onchange=render;$('pq').oninput=renderPendencias;$('ptype').onchange=renderPendencias;$('pcsv').onclick=exportPendencias;$('showDemand').onchange=e=>setShowDemand(e.target.checked);$('showDemand2').onchange=e=>setShowDemand(e.target.checked);$('showThirdClosed').onchange=e=>setShowThirdClosed(e.target.checked);$('showThirdClosed2').onchange=e=>setShowThirdClosed(e.target.checked);$('goImp').onclick=()=>panel('importacoes');$('csv').onclick=expCSV;$('csv2').onclick=expCSV;$('backup').onclick=backup;$('restore').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{await restoreBackup(f)}catch(err){alert('Erro ao restaurar backup: '+err.message)}e.target.value=''};$('close').onclick=()=>$('dlg').close();$('saveParam').onclick=saveParams;$('pdf').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{await importPDF(f)}catch(err){console.error(err);$('msg').textContent=' Erro: '+err.message}e.target.value=''}
if($('impHistQ'))$('impHistQ').oninput=rh;
if($('impDropzone')){
  let dz=$('impDropzone');
  ['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('is-dragover')}));
  ['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('is-dragover')}));
  dz.addEventListener('drop',async e=>{
    let f=e.dataTransfer?.files?.[0];
    if(!f)return;
    if(!/\.pdf$/i.test(f.name||'')&&f.type!=='application/pdf'){if($('msg'))$('msg').textContent=' Selecione um arquivo PDF válido do CIGAM.';return}
    try{await importPDF(f)}catch(err){console.error(err);if($('msg'))$('msg').textContent=' Erro: '+err.message}
  });
}

if($('topBackup'))$('topBackup').onclick=backup;
if($('topRestore'))$('topRestore').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{await restoreBackup(f)}catch(err){alert('Erro ao restaurar backup: '+err.message)}e.target.value=''};
if($('batchDensity'))$('batchDensity').oninput=refreshBatchCalc;
if($('batchTank'))$('batchTank').onchange=refreshBatchCalc;
if($('weekSelect'))$('weekSelect').onchange=()=>{OPS.week=$('weekSelect').value;if($('boWeek'))$('boWeek').value=OPS.week;save();renderWeekly();renderBombonas()};
if($('weekCopy'))$('weekCopy').onclick=()=>copyText(weeklyText());
if($('weekCsv'))$('weekCsv').onclick=exportWeeklyCsv;
if($('weekPrint'))$('weekPrint').onclick=printWeekly;
if($('weekSharePng'))$('weekSharePng').onclick=downloadWeeklyPng;
if($('weekShareCopy'))$('weekShareCopy').onclick=()=>copyText(weeklyShareText());
if($('weekSharePrint'))$('weekSharePrint').onclick=printWeeklyShare;
if($('weekShareDay'))$('weekShareDay').onchange=()=>renderDailyShare($('weekSelect').value,weeklyBatches($('weekSelect').value),isoWeekDates($('weekSelect').value));
if($('dayCopy'))$('dayCopy').onclick=()=>copyText(dailyText());
if($('dayPrint'))$('dayPrint').onclick=printDaily;
if($('boWeek'))$('boWeek').onchange=()=>{OPS.week=$('boWeek').value;if($('weekSelect'))$('weekSelect').value=OPS.week;save();renderBombonas();renderWeekly()};
if($('boScope'))$('boScope').onchange=()=>{OPS.packScope=$('boScope').value;save();renderBombonas()};
if($('boUseStock'))$('boUseStock').onchange=()=>{OPS.packUseStock=$('boUseStock').checked;save();renderBombonas()};
if($('boComplete'))$('boComplete').onchange=()=>{OPS.packComplete=$('boComplete').value;save();renderBombonas()};
if($('boCopy'))$('boCopy').onclick=()=>copyText(bombonaText());
if($('boCsv'))$('boCsv').onclick=exportBombCsv;
if($('prodSaveTargets'))$('prodSaveTargets').onclick=()=>{if(typeof saveProdTargets==='function')saveProdTargets();else{let s=prodDashState();s.targetSales=Math.max(0,N($('prodGoalSales').value)||0);s.targetProduction=Math.max(0,N($('prodGoalProduction').value)||0);s.baseProduction2025=Math.max(0,N($('prodBaseProduction').value)||0);s.note=$('prodDashNote').value||'';save();renderProduction()}};if($('prodYear'))$('prodYear').onchange=renderProduction;
let ls=[...new Set(D.map(x=>x.linha).filter(Boolean))].sort();$('linha').innerHTML='<option value="">Todas as linhas</option>'+ls.map(x=>`<option>${x}</option>`).join('');if($('mpsLinha'))$('mpsLinha').innerHTML='<option value="">Todos os setores</option>'+ls.map(x=>`<option>${x}</option>`).join('');if($('stockLine'))$('stockLine').innerHTML='<option value="">Todas as linhas</option>'+ls.map(x=>`<option>${x}</option>`).join('');if($('pmpMonth')&&!$('pmpMonth').value)$('pmpMonth').value=pmpDefaultMonth();$('showDemand').checked=showDemand;if($('showDemand2'))$('showDemand2').checked=showDemand;$('clock').textContent=new Date().toLocaleString('pt-BR');$('showDemand').checked=showDemand;if($('showDemand2'))$('showDemand2').checked=showDemand;$('showThirdClosed').checked=showThirdClosed;if($('showThirdClosed2'))$('showThirdClosed2').checked=showThirdClosed;if(!OPS.week)OPS.week=currentIsoWeek();(MPS.batches||[]).forEach(b=>{if(b.status==='Finalizada'&&!b.stage)b.stage='Apontamento'});if($('weekSelect'))$('weekSelect').value=OPS.week;if($('boWeek'))$('boWeek').value=OPS.week;render();renderEngineering();renderMaterials();renderMRP();renderWeekly();renderBombonas();renderProduction();
