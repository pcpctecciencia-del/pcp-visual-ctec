/**
 * Modulo de Pendencias Cadastrais e Grafico SVG de Historico de Estoque (Ultimos 20 Pontos)
 */
function pendingReasons(x){
  if(isThird(x)&&x.semPedido)return [];
  let a=[];
  if(!String(x.cod||'').trim())a.push('SEM CÓDIGO');
  let refBlank=x.ref===null||x.ref===undefined||String(x.ref).trim()==='',attBlank=x.att===null||x.att===undefined||String(x.att).trim()==='';
  if(refBlank||attBlank)a.push('PARÂMETRO');
  if(String(x.cod||'').trim()&&(x.est===null||x.est===undefined||String(x.est).trim()===''))a.push('SEM ESTOQUE');
  return a;
}
function pendingRows(){
  let out=[];
  D.forEach(x=>{let rs=pendingReasons(x);if(rs.length)out.push({kind:'produto',x,reasons:rs})});
  R.forEach(r=>out.push({kind:'revisar',x:{linha:'REVISAR PDF',produto:r.nome,ap:'',item:r.nome,cod:r.cod,est:r.est,ref:'',att:'',tipo:'Novo',atual:''},reasons:['REVISAR']}));
  return out;
}
function pendPillClass(reason){
  if(reason==='PARÂMETRO')return 'param';
  if(reason==='SEM CÓDIGO')return 'cod';
  if(reason==='SEM ESTOQUE')return 'stock';
  if(reason==='REVISAR')return 'rev';
  return 'neutral';
}
function pendRowTone(reasons){
  if(reasons.includes('REVISAR')||reasons.includes('PARÂMETRO'))return 'pend-row-crit';
  if(reasons.includes('SEM ESTOQUE'))return 'pend-row-purple';
  return 'pend-row-warn';
}
function pendBindEventsOnce(){
  if(window.__pendEventsBound)return;
  window.__pendEventsBound=true;
  if($('pline'))$('pline').onchange=renderPendencias;
  if($('pkind'))$('pkind').onchange=renderPendencias;
  if($('pClear'))$('pClear').onclick=()=>{
    if($('pq'))$('pq').value='';
    if($('pline'))$('pline').value='';
    if($('ptype'))$('ptype').value='';
    if($('pkind'))$('pkind').value='';
    renderPendencias();
  };
  document.querySelectorAll('#pendencias .pend-kpi-cards .card[data-pf]').forEach(c=>{
    c.onclick=()=>{
      if(!$('ptype'))return;
      let val=c.dataset.pf||'';
      $('ptype').value=($('ptype').value===val&&val!=='')?'':val;
      renderPendencias();
    };
  });
  document.querySelectorAll('#pendencias .pend-guide-item[data-pf-guide]').forEach(g=>{
    g.onclick=()=>{
      if(!$('ptype'))return;
      let val=g.dataset.pfGuide||'';
      $('ptype').value=($('ptype').value===val&&val!=='')?'':val;
      renderPendencias();
    };
  });
}
function pendFilteredRows(all){
  let q=($('pq')?.value||'').trim().toUpperCase();
  let t=$('ptype')?.value||'';
  let l=$('pline')?.value||'';
  let k=$('pkind')?.value||'';
  return all.filter(r=>{
    if(q && !`${r.x.linha||''} ${r.x.produto||''} ${r.x.item||''} ${r.x.cod||''} ${r.reasons.join(' ')}`.toUpperCase().includes(q))return false;
    if(t && !r.reasons.includes(t))return false;
    if(l && (r.x.linha||'Sem linha')!==l)return false;
    if(k && (r.x.tipo||'Próprio')!==k)return false;
    return true;
  });
}
function renderPendencias(){
  pendBindEventsOnce();
  let all=pendingRows();

  // Popular dropdown de linhas mantendo selecao
  if($('pline')){
    let curL=$('pline').value;
    let lines=[...new Set(all.map(r=>r.x.linha||'Sem linha'))].sort((a,b)=>{
      if(typeof v114LineNameRank==='function'){
        let d=v114LineNameRank(a)-v114LineNameRank(b);
        if(d!==0)return d;
      }
      return a.localeCompare(b,'pt-BR');
    });
    $('pline').innerHTML='<option value="">Todas as linhas</option>'+lines.map(ln=>`<option value="${escHtml(ln)}">${escHtml(ln)}</option>`).join('');
    if(lines.includes(curL))$('pline').value=curL;
  }

  let f=pendFilteredRows(all);
  let totalAll=all.length;
  let denom=Math.max(totalAll,1);
  let nCod=all.filter(r=>r.reasons.includes('SEM CÓDIGO')).length;
  let nParam=all.filter(r=>r.reasons.includes('PARÂMETRO')).length;
  let nStock=all.filter(r=>r.reasons.includes('SEM ESTOQUE')).length;
  let nRev=all.filter(r=>r.reasons.includes('REVISAR')).length;
  let pct=n=>totalAll?Math.round((n*100)/denom):0;

  if($('ptotal'))$('ptotal').textContent=totalAll;
  if($('ptotalPct'))$('ptotalPct').textContent=totalAll?'100%':'0%';
  if($('ptotalBar'))$('ptotalBar').style.width=totalAll?'100%':'0%';

  if($('pcod'))$('pcod').textContent=nCod;
  if($('pcodPct'))$('pcodPct').textContent=`${pct(nCod)}%`;
  if($('pcodBar'))$('pcodBar').style.width=`${pct(nCod)}%`;

  if($('pparam'))$('pparam').textContent=nParam;
  if($('pparamPct'))$('pparamPct').textContent=`${pct(nParam)}%`;
  if($('pparamBar'))$('pparamBar').style.width=`${pct(nParam)}%`;

  if($('pstock'))$('pstock').textContent=nStock;
  if($('pstockPct'))$('pstockPct').textContent=`${pct(nStock)}%`;
  if($('pstockBar'))$('pstockBar').style.width=`${pct(nStock)}%`;

  if($('prev'))$('prev').textContent=nRev;
  if($('prevBadge')){
    $('prevBadge').textContent=nRev>0?`${pct(nRev)}%`:'Em dia';
    $('prevBadge').className=`dash-kpi-badge ${nRev>0?'bad':'good'}`;
  }
  if($('prevBar'))$('prevBar').style.width=`${pct(nRev)}%`;

  // Indice de integridade cadastral no Hero
  if($('pendHealthMeta')){
    let activeCatalog=D.filter(x=>!(isThird(x)&&x.semPedido));
    let totalActive=activeCatalog.length;
    let completeCount=activeCatalog.filter(x=>pendingReasons(x).length===0).length;
    let healthPct=totalActive?Math.round((completeCount*100)/totalActive):100;
    let dotColor=healthPct>=80?'#22c55e':healthPct>=55?'#f59e0b':'#ef4444';
    $('pendHealthMeta').innerHTML=`<span class="imp-meta-dot" style="background:${dotColor};box-shadow:0 0 0 4px ${dotColor}33"></span><div><small>Integridade do catálogo ativo</small><b>${healthPct}% completo (${completeCount}/${totalActive} SKUs)</b><span>${totalAll} pendência(s) • ${nParam} parâmetro(s) • ${nRev} a revisar</span></div>`;
  }

  // Destaque ativo nos cards KPI e itens do guia
  let activeType=$('ptype')?.value||'';
  let activeLine=$('pline')?.value||'';
  let activeKind=$('pkind')?.value||'';
  let activeQ=($('pq')?.value||'').trim();
  document.querySelectorAll('#pendencias .pend-kpi-cards .card[data-pf]').forEach(c=>{
    c.classList.toggle('active-filter',(c.dataset.pf||'')===activeType&&(activeType!==''||c.dataset.pf===''));
  });
  document.querySelectorAll('#pendencias .pend-guide-item[data-pf-guide]').forEach(g=>{
    g.classList.toggle('active-guide',(g.dataset.pfGuide||'')===activeType);
  });

  // Grafico interativo: Pendencias por Linha / Setor
  if($('pendSectorChart')){
    let secMap=new Map();
    all.forEach(r=>{
      let ln=r.x.linha||'Sem linha';
      let cur=secMap.get(ln)||{line:ln,total:0,cod:0,param:0,stock:0,rev:0};
      cur.total++;
      if(r.reasons.includes('SEM CÓDIGO'))cur.cod++;
      if(r.reasons.includes('PARÂMETRO'))cur.param++;
      if(r.reasons.includes('SEM ESTOQUE'))cur.stock++;
      if(r.reasons.includes('REVISAR'))cur.rev++;
      secMap.set(ln,cur);
    });
    let secArr=[...secMap.values()].sort((a,b)=>b.total-a.total);
    let maxSec=Math.max(...secArr.map(s=>s.total),1);
    $('pendSectorChart').innerHTML=secArr.length?`<div class="pend-sector-list">${secArr.map(s=>{
      let w=Math.max(4,(s.total/maxSec)*100);
      let isAct=activeLine===s.line;
      let pills=[];
      if(s.param)pills.push(`<span class="pend-mini-pill param">${s.param} parâm.</span>`);
      if(s.cod)pills.push(`<span class="pend-mini-pill cod">${s.cod} s/ cód.</span>`);
      if(s.stock)pills.push(`<span class="pend-mini-pill stock">${s.stock} s/ est.</span>`);
      if(s.rev)pills.push(`<span class="pend-mini-pill rev">${s.rev} rev.</span>`);
      return `<div class="pend-sec-row ${isAct?'active-sec':''}" data-pend-sec="${escHtml(s.line)}" title="Clique para filtrar pendências de ${escHtml(s.line)}">
        <div class="pend-sec-top">
          <div class="pend-sec-name">${typeof dashLineBadge==='function'?dashLineBadge(s.line):`<b>${escHtml(s.line)}</b>`}</div>
          <div class="pend-sec-pills">${pills.join('')} <b class="pend-sec-tot">${s.total}</b></div>
        </div>
        <div class="pend-sec-bar"><span style="width:${w.toFixed(1)}%"></span></div>
      </div>`;
    }).join('')}</div>`:'<div class="sku-empty-mini">Nenhuma pendência cadastral encontrada. Catálogo 100% em dia!</div>';
    $('pendSectorChart').querySelectorAll('[data-pend-sec]').forEach(row=>{
      row.onclick=()=>{
        if(!$('pline'))return;
        let ln=row.dataset.pendSec||'';
        $('pline').value=($('pline').value===ln)?'':ln;
        renderPendencias();
      };
    });
  }

  // Barra de filtros ativos e contagem
  let hasFilter=Boolean(activeQ||activeLine||activeType||activeKind);
  if($('pClear'))$('pClear').style.display=hasFilter?'inline-flex':'none';
  if($('pendCountInfo'))$('pendCountInfo').innerHTML=`Exibindo <b>${f.length}</b> de <b>${totalAll}</b> pendência(s)`;
  if($('pendActiveChip')){
    if(hasFilter){
      let parts=[];
      if(activeLine)parts.push(`Linha: ${activeLine}`);
      if(activeType)parts.push(`Pendência: ${activeType}`);
      if(activeKind)parts.push(`Tipo: ${activeKind}`);
      if(activeQ)parts.push(`Busca: "${activeQ}"`);
      $('pendActiveChip').textContent=`Filtro ativo (${parts.join(' • ')})`;
      $('pendActiveChip').style.display='inline-flex';
    }else{
      $('pendActiveChip').style.display='none';
    }
  }

  // Renderizacao da tabela executiva
  if($('pbody')){
    if(!f.length){
      $('pbody').innerHTML=`<tr><td colspan="9" class="empty-table-msg">${totalAll?'Nenhuma pendência encontrada para os filtros selecionados.':'Excelente! Nenhuma pendência de cadastro no momento.'}</td></tr>`;
    }else{
      $('pbody').innerHTML=f.map(r=>{
        let x=r.x;
        let isProd=r.kind==='produto';
        let codTxt=String(x.cod||'').trim();
        let refBlank=x.ref===null||x.ref===undefined||String(x.ref).trim()==='';
        let attBlank=x.att===null||x.att===undefined||String(x.att).trim()==='';
        let estVal=N(x.est);
        let refAttHtml=isProd
          ?`<div class="pend-param-pair"><span class="${refBlank?'pend-miss':'pend-ok'}">Ref: ${refBlank?'Falta':escHtml(x.ref)}</span><span class="${attBlank?'pend-miss':'pend-ok'}">At: ${attBlank?'Falta':escHtml(x.att)}</span></div>`
          :'<span class="muted">—</span>';
        let estHtml=estVal!==null
          ?`<b class="stock-val ${estVal<0?'val-critico':'val-normal'}">${estVal}</b>`
          :'<span class="pend-zero-txt">Sem leitura</span>';
        let dateHtml=typeof dashDateCell==='function'?dashDateCell(x.atual):(escHtml(x.atual||'—'));
        let actionHtml=isProd
          ?`<button type="button" class="smallbtn primary pend-fix-btn" data-fix="${encodeURIComponent(x.item)}">Corrigir</button>`
          :`<span class="pend-pill rev">Vincular</span>`;
        return `<tr class="${isProd?'pendrow':''} ${pendRowTone(r.reasons)}" data-i="${isProd?encodeURIComponent(x.item):''}">
          <td>${typeof dashLineBadge==='function'?dashLineBadge(x.linha||'Sem linha'):escHtml(x.linha||'—')}</td>
          <td>
            <div class="prod-cell">
              <b>${escHtml(x.produto||x.item||'—')}</b>
              <span class="prod-sku-sub">${escHtml(x.item||'')} ${isProd?`• ${escHtml(x.tipo||'Próprio')}`:'• Novo no PDF'}</span>
            </div>
          </td>
          <td class="col-center">${typeof dashApBadge==='function'?dashApBadge(x.ap,x.item):escHtml(x.ap||'—')}</td>
          <td class="col-center">${codTxt?`<span class="cigam-pill">${escHtml(codTxt)}</span>`:'<span class="pend-miss-tag">Sem código</span>'}</td>
          <td class="col-center">${refAttHtml}</td>
          <td class="col-center">${estHtml}</td>
          <td class="col-center"><div class="reason pend-reason-wrap">${r.reasons.map(z=>`<span class="pend-pill ${pendPillClass(z)}">${escHtml(z)}</span>`).join('')}</div></td>
          <td>${dateHtml}</td>
          <td class="col-center">${actionHtml}</td>
        </tr>`;
      }).join('');
      $('pbody').querySelectorAll('tr.pendrow').forEach(tr=>tr.onclick=()=>openItem(decodeURIComponent(tr.dataset.i)));
      $('pbody').querySelectorAll('button.pend-fix-btn').forEach(btn=>btn.onclick=e=>{e.stopPropagation();openItem(decodeURIComponent(btn.dataset.fix))});
    }
  }
}
function escCsv(v){return `"${String(v??'').replaceAll('"','""')}"`}
function exportPendencias(){
  let rows=pendFilteredRows(pendingRows());
  let csv=[['Linha','Produto','Item','Apresentação','Tipo','Código','Referência','Atenção','Estoque','Pendência','Atualização'].join(';'),...rows.map(r=>[r.x.linha,r.x.produto||'',r.x.item,r.x.ap||'',r.x.tipo||'',r.x.cod,r.x.ref??'',r.x.att??'',r.x.est??'',r.reasons.join(' + '),r.x.atual].map(escCsv).join(';'))].join('\n');
  let a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'}));a.download='PCP_CTEC_Pendencias.csv';a.click();
}
function svgStockChart(x){
  let allPts=(x.hist||[]).map(h=>({label:h.data||'',rel:h.rel||'',v:N(h.estoque)})).filter(p=>p.v!==null);
  if(!allPts.length&&N(x.est)!==null)allPts=[{label:x.atual||'Atual',rel:'Saldo atual',v:N(x.est)}];
  // Limita estritamente aos ultimos 20 pontos para visualizacao limpa e didatica
  let raw=allPts.slice(-20);
  let kpiBox=$('stockChartKpis');
  if(raw.length<2){
    if(kpiBox)kpiBox.innerHTML='';
    return `<div class=chartempty>${raw.length===1?'Ainda há somente 1 leitura de estoque. O gráfico ficará disponível após novas importações.':'Sem histórico de estoque disponível para este item.'}</div>`;
  }
  let ref=N(x.ref),att=N(x.att);
  let stockVals=raw.map(p=>p.v);
  let minStock=Math.min(...stockVals),maxStock=Math.max(...stockVals);
  let lastVal=raw.at(-1).v,prevVal=raw.length>1?raw.at(-2).v:lastVal,delta=lastVal-prevVal;
  let firstVal=raw[0].v,periodDelta=lastVal-firstVal;
  if(kpiBox){
    let dCls=delta>0?'pos':delta<0?'neg':'neutral';
    let pCls=periodDelta>0?'pos':periodDelta<0?'neg':'neutral';
    kpiBox.innerHTML=`
      <div class="sc-kpi"><span>Pontos exibidos</span><b>${raw.length}${allPts.length>20?` <small>de ${allPts.length}</small>`:''}</b></div>
      <div class="sc-kpi"><span>Menor / Maior (últ. ${raw.length})</span><b>${minStock.toLocaleString('pt-BR')} / ${maxStock.toLocaleString('pt-BR')}</b></div>
      <div class="sc-kpi"><span>Última movimentação</span><b class="${dCls}">${delta>0?'+':''}${delta.toLocaleString('pt-BR')} <small>(${prevVal} → ${lastVal})</small></b></div>
      <div class="sc-kpi"><span>Saldo no período (${raw.length} leit.)</span><b class="${pCls}">${periodDelta>0?'+':''}${periodDelta.toLocaleString('pt-BR')} <small>(${firstVal} → ${lastVal})</small></b></div>
    `;
  }
  let vals=stockVals.concat([ref,att].filter(v=>v!==null&&v>0));
  let min=Math.min(...vals),max=Math.max(...vals);
  if(min>=0)min=0; else min=Math.floor(min*1.15);
  max=Math.ceil(Math.max(max*1.15,min+4));
  const W=820,H=255,L=48,R=22,T=26,B=46;
  const px=i=>L+(W-L-R)*(raw.length===1?0.5:i/(raw.length-1));
  const py=v=>T+(H-T-B)*(max-v)/Math.max(1,max-min);
  let mid=Math.round((max+min)/2);
  let ticks=[max,mid,min];
  let lines=ticks.map(v=>`<line x1="${L}" y1="${py(v).toFixed(1)}" x2="${W-R}" y2="${py(v).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/><text x="${L-8}" y="${(py(v)+4).toFixed(1)}" text-anchor="end" font-size="11" font-weight="600" fill="#64748b">${v.toLocaleString('pt-BR')}</text>`).join('');
  let threshold=(v,cls,label)=>{
    if(v===null||v===undefined||v===''|| (v===0&&ref===0&&att===0))return '';
    let y=py(v).toFixed(1),col=cls==='att'?'#d97706':'#2563eb',bg=cls==='att'?'#fef3c7':'#dbeafe',fg=cls==='att'?'#92400e':'#1e40af';
    return `<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="${col}" stroke-width="1.5" stroke-dasharray="6 4"/><rect x="${W-R-78}" y="${(py(v)-17).toFixed(1)}" width="76" height="15" rx="4" fill="${bg}"/><text x="${W-R-40}" y="${(py(v)-6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="${fg}">${label}: ${v}</text>`;
  };
  let path=raw.map((p,i)=>`${i?'L':'M'} ${px(i).toFixed(1)} ${py(p.v).toFixed(1)}`).join(' ');
  let areaPath=`${path} L ${px(raw.length-1).toFixed(1)} ${(H-B).toFixed(1)} L ${px(0).toFixed(1)} ${(H-B).toFixed(1)} Z`;
  let shortDate=s=>{let m=String(s||'').match(/(\d{2}\/\d{2})/);return m?m[1]:String(s||'').slice(0,10)};
  let stepX=raw.length<=10?1:raw.length<=15?2:3;
  let xLabels=raw.map((p,i)=>{
    if(i!==0&&i!==raw.length-1&&i%stepX!==0)return '';
    return `<text x="${px(i).toFixed(1)}" y="${H-14}" text-anchor="${i===0?'start':i===raw.length-1?'end':'middle'}" font-size="10" font-weight="600" fill="#64748b">${escHtml(shortDate(p.label))}</text>`;
  }).join('');
  let dots=raw.map((p,i)=>{
    let cx=px(i).toFixed(1),cy=py(p.v).toFixed(1);
    let isLast=i===raw.length-1,prev=i>0?raw[i-1].v:null;
    let showVal=i===0||isLast||p.v!==prev||raw.length<=12;
    let dotCol=p.v<0?'#dc2626':(att!==null&&att>0&&p.v<=att)?'#ea580c':(ref!==null&&ref>0&&p.v<ref)?'#ca8a04':'#16a34a';
    if(ref===0&&att===0)dotCol='#2563eb';
    let valLbl=showVal?`<text x="${cx}" y="${(py(p.v)-9).toFixed(1)}" text-anchor="middle" font-size="${isLast?'11':'10'}" font-weight="800" fill="${isLast?'#0f172a':'#334155'}">${p.v}</text>`:'';
    return `${valLbl}<circle cx="${cx}" cy="${cy}" r="${isLast?5.5:4}" fill="${dotCol}" stroke="#ffffff" stroke-width="1.8"><title>${escHtml(p.label)}${p.rel?' ('+escHtml(p.rel)+')':''} • Estoque: ${p.v}</title></circle>`;
  }).join('');
  return `<svg class=stockchart viewBox="0 0 ${W} ${H}" role=img aria-label="Evolução do estoque (últimos 20 pontos)"><defs><linearGradient id="stockAreaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#dc2626" stop-opacity="0.16"/><stop offset="100%" stop-color="#dc2626" stop-opacity="0.01"/></linearGradient></defs><rect width="${W}" height="${H}" fill="white"/>${lines}${threshold(ref,'ref','Ref.')}${threshold(att,'att','Atenção')}<path d="${areaPath}" fill="url(#stockAreaGrad)"/><path d="${path}" fill="none" stroke="#dc2626" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>${dots}${xLabels}</svg>`;
}
