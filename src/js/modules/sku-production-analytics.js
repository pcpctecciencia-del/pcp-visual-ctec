/**
 * Modulo de Analise de Producao por Produto / SKU (Toneladas Mensais, Media, Unidades e Litragens)
 * Calcula automaticamente a partir de MPS.batches (finalizadas ou todas programadas)
 */
(function () {
  'use strict';

  const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const MAIN_APS = ['1', '5', '20', '50', '200'];
  const AP_COLORS = {
    '1': '#0ea5e9',
    '5': '#2563eb',
    '20': '#16a34a',
    '50': '#d97706',
    '200': '#dc2626',
    '1000': '#7c3aed',
    '150': '#ec4899',
    'OTHER': '#64748b'
  };

  let skuActiveView = 'resumo'; // 'resumo' | 'mensal'
  let skuLastDataset = null;
  let skuSelectedProductKey = null;

  function skuFmtNum(v, maxDec = 0) {
    const n = Number(v) || 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: maxDec });
  }

  function skuFmtTon(v, dec = 2) {
    const n = Number(v) || 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + ' t';
  }

  function skuFmtTonShort(v) {
    const n = Number(v) || 0;
    if (n === 0) return '—';
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function skuFmtLiters(v) {
    const n = Number(v) || 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 }) + ' L';
  }

  function skuCanonicalProduct(rawName) {
    const k = norm(rawName || '');
    if (!k) return 'Produto sem nome';
    const match = (D || []).find(x => !isSampleSku(x) && norm(x.produto) === k);
    return match ? match.produto : String(rawName || '').trim();
  }

  function skuProductMeta(prodName) {
    const k = norm(prodName);
    const rows = (D || []).filter(x => !isSampleSku(x) && norm(x.produto) === k);
    const line = rows[0]?.linha || (typeof batchSectorName === 'function' ? batchSectorName(prodName) : 'Sem setor');
    const isTerc = rows.length ? rows.some(x => typeof isThird === 'function' && isThird(x)) : (typeof productIsThird === 'function' ? productIsThird(prodName) : false);
    const hasKgPack = rows.some(x => apInfo(x.ap || x.item || '').kind === 'KG');
    const dens = typeof productDensity === 'function' ? productDensity(prodName) : null;
    return {
      produto: rows[0]?.produto || prodName,
      linha: line || 'Sem setor',
      tipo: isTerc ? 'Terceirizado' : 'Próprio',
      isThird: isTerc,
      hasKgPack,
      density: dens
    };
  }

  function skuBatchDistBreakdown(b) {
    const units = { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0, '1000': 0, '150': 0 };
    const liters = { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0, '1000': 0, '150': 0 };
    const kgPackUnits = { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0 };
    const other = [];
    let totalLiters = 0;
    let totalKgPack = 0;
    let totalUnits = 0;

    Object.entries(b?.dist || {}).forEach(([item, d]) => {
      const q = (N(d?.mto) || 0) + (N(d?.mts) || 0);
      if (q <= 0) return;
      const x = (D || []).find(z => z.item === item) || (D || []).find(z => norm(z.item) === norm(item));
      const a = apInfo(x?.ap || item);
      totalUnits += q;

      if (a.key === '150ML') {
        units['150'] += q;
        liters['150'] += q * 0.15;
        totalLiters += q * 0.15;
        return;
      }

      if (a.kind === 'L' && Number.isFinite(a.liters) && a.liters > 0) {
        const k = String(Number(a.liters));
        const vol = q * Number(a.liters);
        totalLiters += vol;
        if (['1', '5', '20', '50', '200', '1000'].includes(k)) {
          units[k] += q;
          liters[k] += vol;
        } else {
          other.push({ label: a.label, qty: q, liters: vol, kind: 'L' });
        }
        return;
      }

      if (a.kind === 'KG' && Number.isFinite(a.kg) && a.kg > 0) {
        const k = String(Number(a.kg));
        const massKg = q * Number(a.kg);
        totalKgPack += massKg;
        // Se houver densidade cadastrada, converte tambem para volume equivalente; caso contrario mantem na apresentacao correspondente
        const dens = typeof productDensity === 'function' ? productDensity(b.produto, b) : null;
        const eqLiters = dens && dens > 0 ? (massKg / dens) : massKg;
        totalLiters += eqLiters;
        if (['1', '5', '20', '50', '200'].includes(k)) {
          units[k] += q;
          kgPackUnits[k] += q;
          liters[k] += eqLiters;
        } else {
          other.push({ label: a.label, qty: q, kg: massKg, liters: eqLiters, kind: 'KG' });
        }
        return;
      }

      other.push({ label: a.label || item, qty: q, liters: 0, kind: 'OTHER' });
    });

    return { units, liters, kgPackUnits, other, totalLiters, totalKgPack, totalUnits };
  }

  function skuAvailableYears() {
    const yrs = new Set([String(new Date().getFullYear())]);
    (MPS.batches || []).forEach(b => {
      if (b?.date && /^\d{4}-\d{2}/.test(b.date)) yrs.add(b.date.slice(0, 4));
    });
    return [...yrs].sort();
  }

  function computeSkuAnalytics(opts) {
    const year = String(opts.year || new Date().getFullYear());
    const scope = opts.scope || 'DONE'; // 'DONE' | 'ALL'
    const avgMode = opts.avgMode || 'PLANT_ACTIVE'; // 'PLANT_ACTIVE' | 'PROD_ACTIVE' | 'YEAR_12'

    const allBatches = (MPS.batches || []).filter(b => {
      if (!b || !b.date || !b.date.startsWith(year + '-')) return false;
      if (scope === 'DONE') {
        return b.status === 'Finalizada' || (typeof stageOfBatch === 'function' && stageOfBatch(b) === 'Apontamento');
      }
      return true;
    });

    const plantActiveMonthSet = new Set();
    const byProd = new Map();

    allBatches.forEach(b => {
      const mIdx = Number(b.date.slice(5, 7)) - 1;
      if (mIdx < 0 || mIdx > 11) return;
      const kg = Number(typeof effectiveBatchKg === 'function' ? effectiveBatchKg(b) : (N(b.kg) || 0)) || 0;
      const split = typeof operationalSplitKg === 'function' ? operationalSplitKg(b) : { total: kg, mto: 0, mts: 0 };
      const brk = skuBatchDistBreakdown(b);
      if (kg <= 0 && brk.totalUnits <= 0) return;

      plantActiveMonthSet.add(mIdx);

      const canonProd = skuCanonicalProduct(b.produto);
      const pKey = norm(canonProd);
      if (!byProd.has(pKey)) {
        const meta = skuProductMeta(canonProd);
        byProd.set(pKey, {
          key: pKey,
          produto: meta.produto,
          linha: meta.linha,
          tipo: meta.tipo,
          isThird: meta.isThird,
          hasKgPack: meta.hasKgPack,
          density: meta.density,
          totalKg: 0,
          totalTon: 0,
          mtoKg: 0,
          mtsKg: 0,
          totalBatches: 0,
          totalUnits: 0,
          totalLiters: 0,
          totalKgPack: 0,
          units: { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0, '1000': 0, '150': 0 },
          liters: { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0, '1000': 0, '150': 0 },
          kgPackUnits: { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0 },
          otherMap: new Map(),
          months: Array.from({ length: 12 }, (_, i) => ({
            m: i,
            kg: 0,
            ton: 0,
            batches: 0,
            totalUnits: 0,
            totalLiters: 0,
            units: { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0, '1000': 0, '150': 0 },
            liters: { '1': 0, '5': 0, '20': 0, '50': 0, '200': 0, '1000': 0, '150': 0 }
          })),
          batches: []
        });
      }

      const rec = byProd.get(pKey);
      rec.totalKg += kg;
      rec.totalTon = rec.totalKg / 1000;
      rec.mtoKg += Number(split.mto) || 0;
      rec.mtsKg += Number(split.mts) || 0;
      rec.totalBatches += 1;
      rec.totalUnits += brk.totalUnits;
      rec.totalLiters += brk.totalLiters;
      rec.totalKgPack += brk.totalKgPack;

      const mo = rec.months[mIdx];
      mo.kg += kg;
      mo.ton = mo.kg / 1000;
      mo.batches += 1;
      mo.totalUnits += brk.totalUnits;
      mo.totalLiters += brk.totalLiters;

      ['1', '5', '20', '50', '200', '1000', '150'].forEach(k => {
        rec.units[k] += brk.units[k] || 0;
        rec.liters[k] += brk.liters[k] || 0;
        mo.units[k] += brk.units[k] || 0;
        mo.liters[k] += brk.liters[k] || 0;
      });
      ['1', '5', '20', '50', '200'].forEach(k => {
        rec.kgPackUnits[k] += brk.kgPackUnits[k] || 0;
      });
      brk.other.forEach(o => {
        const ok = o.label;
        const cur = rec.otherMap.get(ok) || { label: ok, qty: 0, liters: 0, kind: o.kind };
        cur.qty += o.qty;
        cur.liters += o.liters || 0;
        rec.otherMap.set(ok, cur);
      });

      rec.batches.push({
        id: b.id,
        date: b.date,
        month: mIdx,
        tank: b.tank || '—',
        lot: b.lot || '—',
        status: b.status || 'Programada',
        stage: typeof stageOfBatch === 'function' ? stageOfBatch(b) : (b.stage || '—'),
        kg,
        ton: kg / 1000,
        liters: brk.totalLiters,
        units: brk.units
      });
    });

    const plantActiveMonths = Math.max(plantActiveMonthSet.size, 1);
    const items = [...byProd.values()].map(rec => {
      const activeMonths = rec.months.filter(m => m.kg > 0 || m.batches > 0).length;
      const denom = avgMode === 'YEAR_12' ? 12 : (avgMode === 'PROD_ACTIVE' ? Math.max(activeMonths, 1) : plantActiveMonths);
      rec.activeMonths = activeMonths;
      rec.avgDenom = denom;
      rec.avgMonthlyTon = rec.totalTon / denom;
      rec.avgMonthlyKg = rec.totalKg / denom;
      rec.avgMonthlyLiters = rec.totalLiters / denom;
      rec.avgMonthlyUnits = rec.totalUnits / denom;
      rec.otherList = [...rec.otherMap.values()];
      return rec;
    });

    const grandTotalTon = items.reduce((a, r) => a + r.totalTon, 0);
    items.forEach(r => {
      r.sharePct = grandTotalTon > 0 ? (r.totalTon / grandTotalTon) * 100 : 0;
    });

    return {
      year,
      scope,
      avgMode,
      plantActiveMonths: plantActiveMonthSet.size,
      plantActiveMonthSet,
      grandTotalTon,
      items
    };
  }

  function skuRenderTopChart(filtered) {
    const el = $('skuTopChart');
    if (!el) return;
    if (!filtered.length) {
      el.innerHTML = '<div class="sku-empty-mini">Nenhuma produção registrada para os filtros selecionados.</div>';
      return;
    }
    const top = filtered.slice().sort((a, b) => b.totalTon - a.totalTon).slice(0, 10);
    const maxTon = Math.max(...top.map(r => r.totalTon), 0.01);
    const totalTon = filtered.reduce((a, r) => a + r.totalTon, 0) || 1;

    el.innerHTML = `<div class="sku-hbar-list">${top.map((r, idx) => {
      const pctBar = Math.max(3, (r.totalTon / maxTon) * 100);
      const share = (r.totalTon / totalTon) * 100;
      return `<div class="sku-hbar-row" data-sku-open="${encodeURIComponent(r.key)}" title="Clique para abrir o Raio-X completo de ${escHtml(r.produto)}">
        <div class="sku-hbar-left">
          <span class="sku-rank">${idx + 1}</span>
          <div class="sku-hbar-title">
            <b>${escHtml(r.produto)}</b>
            <small>${escHtml(r.linha)} • ${r.totalBatches} bat. • média ${skuFmtTon(r.avgMonthlyTon, 2)}/mês</small>
          </div>
        </div>
        <div class="sku-hbar-track"><span style="width:${pctBar.toFixed(1)}%"></span></div>
        <div class="sku-hbar-val">
          <b>${skuFmtTon(r.totalTon, 2)}</b>
          <span class="sku-share-tag">${share.toFixed(1)}%</span>
        </div>
      </div>`;
    }).join('')}</div>`;

    el.querySelectorAll('[data-sku-open]').forEach(row => {
      row.onclick = () => openSkuProductDetail(decodeURIComponent(row.dataset.skuOpen));
    });
  }

  function skuRenderPackMixChart(filtered) {
    const el = $('skuPackMixChart');
    if (!el) return;
    if (!filtered.length) {
      el.innerHTML = '<div class="sku-empty-mini">Sem dados de apresentações no período filtrado.</div>';
      return;
    }

    const buckets = [
      { key: '1', label: '1 L', units: 0, liters: 0, color: AP_COLORS['1'] },
      { key: '5', label: '5 L / 5 KG', units: 0, liters: 0, color: AP_COLORS['5'] },
      { key: '20', label: '20 L / 20 KG', units: 0, liters: 0, color: AP_COLORS['20'] },
      { key: '50', label: '50 L / 50 KG', units: 0, liters: 0, color: AP_COLORS['50'] },
      { key: '200', label: '200 L', units: 0, liters: 0, color: AP_COLORS['200'] },
      { key: '1000', label: '1.000 L (IBC)', units: 0, liters: 0, color: AP_COLORS['1000'] },
      { key: '150', label: 'Amostra 150 ML', units: 0, liters: 0, color: AP_COLORS['150'] }
    ];

    filtered.forEach(r => {
      buckets.forEach(b => {
        b.units += r.units[b.key] || 0;
        b.liters += r.liters[b.key] || 0;
      });
    });

    const active = buckets.filter(b => b.units > 0 || b.liters > 0);
    if (!active.length) {
      el.innerHTML = '<div class="sku-empty-mini">As bateladas filtradas não possuem distribuição por apresentação preenchida.</div>';
      return;
    }

    const totLiters = active.reduce((a, b) => a + b.liters, 0) || 1;
    const maxLiters = Math.max(...active.map(b => b.liters), 1);

    el.innerHTML = `<div class="sku-mix-list">${active.map(b => {
      const pct = (b.liters / totLiters) * 100;
      const barW = Math.max(3, (b.liters / maxLiters) * 100);
      return `<div class="sku-mix-row">
        <div class="sku-mix-head">
          <span class="sku-mix-label"><i style="background:${b.color}"></i><b>${b.label}</b></span>
          <span class="sku-mix-nums"><b>${skuFmtNum(b.units)} un.</b> • <span class="sku-mix-liters">${skuFmtLiters(b.liters)}</span> <span class="sku-share-tag">${pct.toFixed(1)}%</span></span>
        </div>
        <div class="sku-mix-track"><span style="width:${barW.toFixed(1)}%;background:${b.color}"></span></div>
      </div>`;
    }).join('')}</div>`;
  }

  function skuApCellHtml(units, liters, isKgPack) {
    if (!units || units <= 0) return '<span class="sku-zero">—</span>';
    const unitTag = isKgPack ? 'un. (kg)' : 'un.';
    return `<div class="sku-ap-cell"><b>${skuFmtNum(units)} <small>${unitTag}</small></b><span>${skuFmtLiters(liters)}</span></div>`;
  }

  function skuRenderSummaryTable(filtered, ds) {
    const wrap = $('skuTableWrap');
    if (!wrap) return;
    if (!filtered.length) {
      wrap.innerHTML = '<div class="sku-empty-box">Nenhuma batelada encontrada para os filtros selecionados. Tente alterar o <b>Ano</b> ou mudar o escopo para <b>Todas com data (Realizado + Programado)</b>.</div>';
      return;
    }

    const avgLabel = ds.avgMode === 'YEAR_12' ? 'Média / 12m' : (ds.avgMode === 'PROD_ACTIVE' ? 'Média / Mês Prod.' : `Média / ${Math.max(ds.plantActiveMonths, 1)}m`);

    const rowsHtml = filtered.map(r => {
      const extraBits = [];
      if (r.units['1000'] > 0) extraBits.push(`IBC: ${skuFmtNum(r.units['1000'])} un.`);
      if (r.units['150'] > 0) extraBits.push(`Amostra: ${skuFmtNum(r.units['150'])} un.`);
      r.otherList.forEach(o => extraBits.push(`${o.label}: ${skuFmtNum(o.qty)}`));
      const extraSub = extraBits.length ? `<span class="sku-extra-sub">${escHtml(extraBits.join(' • '))}</span>` : '';

      return `<tr class="sku-clickable-tr" data-sku-open="${encodeURIComponent(r.key)}">
        <td>${typeof dashLineBadge === 'function' ? dashLineBadge(r.linha) : escHtml(r.linha)}</td>
        <td>
          <div class="prod-cell">
            <b>${escHtml(r.produto)}</b>
            <span class="prod-sku-sub">${escHtml(r.tipo)} • ${r.totalBatches} batelada(s) • ${r.activeMonths} mês(es) ativo(s)</span>
            ${extraSub}
          </div>
        </td>
        <td class="col-center">
          <div class="sku-ton-cell">
            <b>${skuFmtTon(r.totalTon, 2)}</b>
            <span>${skuFmtNum(r.totalKg, 0)} kg</span>
          </div>
        </td>
        <td class="col-center">
          <div class="sku-avg-cell">
            <b>${skuFmtTon(r.avgMonthlyTon, 2)}</b>
            <span>${skuFmtLiters(r.avgMonthlyLiters)}/mês</span>
          </div>
        </td>
        <td class="col-center">
          <div class="sku-liters-cell">
            <b>${skuFmtLiters(r.totalLiters)}</b>
            <span>${skuFmtNum(r.totalUnits)} un. totais</span>
          </div>
        </td>
        <td class="col-center">${skuApCellHtml(r.units['1'], r.liters['1'], r.kgPackUnits['1'] > 0)}</td>
        <td class="col-center">${skuApCellHtml(r.units['5'], r.liters['5'], r.kgPackUnits['5'] > 0)}</td>
        <td class="col-center">${skuApCellHtml(r.units['20'], r.liters['20'], r.kgPackUnits['20'] > 0)}</td>
        <td class="col-center">${skuApCellHtml(r.units['50'], r.liters['50'], r.kgPackUnits['50'] > 0)}</td>
        <td class="col-center">${skuApCellHtml(r.units['200'], r.liters['200'], r.kgPackUnits['200'] > 0)}</td>
        <td class="col-center"><button type="button" class="smallbtn primary sku-detail-btn" data-sku-open="${encodeURIComponent(r.key)}">Mês a mês</button></td>
      </tr>`;
    }).join('');

    const totTon = filtered.reduce((a, r) => a + r.totalTon, 0);
    const totKg = filtered.reduce((a, r) => a + r.totalKg, 0);
    const totAvgTon = filtered.reduce((a, r) => a + r.avgMonthlyTon, 0);
    const totLiters = filtered.reduce((a, r) => a + r.totalLiters, 0);
    const totUnits = filtered.reduce((a, r) => a + r.totalUnits, 0);
    const totBat = filtered.reduce((a, r) => a + r.totalBatches, 0);
    const sumAp = k => ({
      u: filtered.reduce((a, r) => a + (r.units[k] || 0), 0),
      l: filtered.reduce((a, r) => a + (r.liters[k] || 0), 0)
    });
    const t1 = sumAp('1'), t5 = sumAp('5'), t20 = sumAp('20'), t50 = sumAp('50'), t200 = sumAp('200');

    wrap.innerHTML = `<div class="tablewrap dash-table-wrap sku-table-scroll">
      <table class="dash-product-table sku-main-table">
        <thead>
          <tr>
            <th>Linha / Setor</th>
            <th>Produto</th>
            <th class="col-center">Soma ${escHtml(ds.year)} (t)</th>
            <th class="col-center">${escHtml(avgLabel)}</th>
            <th class="col-center">Litragem Total</th>
            <th class="col-center">1 L</th>
            <th class="col-center">5 L / KG</th>
            <th class="col-center">20 L / KG</th>
            <th class="col-center">50 L / KG</th>
            <th class="col-center">200 L</th>
            <th class="col-center">Detalhes</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr class="sku-foot-row">
            <td colspan="2"><b>TOTAL (${filtered.length} produtos • ${totBat} bateladas)</b></td>
            <td class="col-center"><b>${skuFmtTon(totTon, 2)}</b><br><small>${skuFmtNum(totKg, 0)} kg</small></td>
            <td class="col-center"><b>${skuFmtTon(totAvgTon, 2)}</b><br><small>média/mês</small></td>
            <td class="col-center"><b>${skuFmtLiters(totLiters)}</b><br><small>${skuFmtNum(totUnits)} un.</small></td>
            <td class="col-center"><b>${skuFmtNum(t1.u)}</b><br><small>${skuFmtLiters(t1.l)}</small></td>
            <td class="col-center"><b>${skuFmtNum(t5.u)}</b><br><small>${skuFmtLiters(t5.l)}</small></td>
            <td class="col-center"><b>${skuFmtNum(t20.u)}</b><br><small>${skuFmtLiters(t20.l)}</small></td>
            <td class="col-center"><b>${skuFmtNum(t50.u)}</b><br><small>${skuFmtLiters(t50.l)}</small></td>
            <td class="col-center"><b>${skuFmtNum(t200.u)}</b><br><small>${skuFmtLiters(t200.l)}</small></td>
            <td class="col-center">—</td>
          </tr>
        </tfoot>
      </table>
    </div>`;

    wrap.querySelectorAll('[data-sku-open]').forEach(el => {
      el.onclick = e => {
        e.stopPropagation();
        openSkuProductDetail(decodeURIComponent(el.dataset.skuOpen));
      };
    });
  }

  function skuRenderMonthlyMatrix(filtered, ds) {
    const wrap = $('skuTableWrap');
    if (!wrap) return;
    if (!filtered.length) {
      wrap.innerHTML = '<div class="sku-empty-box">Nenhuma batelada encontrada para os filtros selecionados.</div>';
      return;
    }

    const maxCell = Math.max(...filtered.flatMap(r => r.months.map(m => m.ton)), 0.01);

    const rowsHtml = filtered.map(r => {
      const mCells = r.months.map(m => {
        if (m.ton <= 0) return '<td class="col-center sku-m-zero">—</td>';
        const ratio = Math.min(1, m.ton / maxCell);
        const bgAlpha = (0.08 + ratio * 0.28).toFixed(2);
        return `<td class="col-center sku-m-val" style="background:rgba(37,99,235,${bgAlpha})" title="${escHtml(r.produto)} — ${MONTHS_PT[m.m]}/${ds.year}: ${skuFmtTon(m.ton, 2)} (${m.batches} bat., ${skuFmtLiters(m.totalLiters)})">
          <b>${skuFmtTonShort(m.ton)}</b>
          <span>${m.batches}b</span>
        </td>`;
      }).join('');

      return `<tr class="sku-clickable-tr" data-sku-open="${encodeURIComponent(r.key)}">
        <td class="sku-sticky-prod">
          <div class="prod-cell">
            <b>${escHtml(r.produto)}</b>
            <span class="prod-sku-sub">${escHtml(r.linha)}</span>
          </div>
        </td>
        ${mCells}
        <td class="col-center sku-sum-col"><b>${skuFmtTon(r.totalTon, 2)}</b></td>
        <td class="col-center sku-avg-col"><b>${skuFmtTon(r.avgMonthlyTon, 2)}</b></td>
        <td class="col-center"><span class="sku-liters-mini">${skuFmtLiters(r.totalLiters)}</span></td>
      </tr>`;
    }).join('');

    const monthTotals = Array.from({ length: 12 }, (_, i) => filtered.reduce((a, r) => a + r.months[i].ton, 0));
    const totTon = filtered.reduce((a, r) => a + r.totalTon, 0);
    const totAvg = filtered.reduce((a, r) => a + r.avgMonthlyTon, 0);
    const totLiters = filtered.reduce((a, r) => a + r.totalLiters, 0);

    wrap.innerHTML = `<div class="tablewrap dash-table-wrap sku-table-scroll">
      <table class="dash-product-table sku-matrix-table">
        <thead>
          <tr>
            <th class="sku-sticky-prod">Produto</th>
            ${MONTHS_PT.map(m => `<th class="col-center">${m}</th>`).join('')}
            <th class="col-center">Soma ${escHtml(ds.year)}</th>
            <th class="col-center">Média/Mês</th>
            <th class="col-center">Litragens</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr class="sku-foot-row">
            <td class="sku-sticky-prod"><b>TOTAL (t)</b></td>
            ${monthTotals.map(v => `<td class="col-center"><b>${v > 0 ? skuFmtTonShort(v) : '—'}</b></td>`).join('')}
            <td class="col-center"><b>${skuFmtTon(totTon, 2)}</b></td>
            <td class="col-center"><b>${skuFmtTon(totAvg, 2)}</b></td>
            <td class="col-center"><b>${skuFmtLiters(totLiters)}</b></td>
          </tr>
        </tfoot>
      </table>
    </div>`;

    wrap.querySelectorAll('[data-sku-open]').forEach(el => {
      el.onclick = () => openSkuProductDetail(decodeURIComponent(el.dataset.skuOpen));
    });
  }

  function openSkuProductDetail(prodKey) {
    if (!skuLastDataset) return;
    const rec = skuLastDataset.items.find(r => r.key === prodKey);
    if (!rec) return;
    skuSelectedProductKey = prodKey;

    const dlg = $('skuProdDlg');
    if (!dlg) return;

    if ($('skuDlgTitle')) $('skuDlgTitle').textContent = `${rec.produto} — Produção ${skuLastDataset.year}`;
    if ($('skuDlgBadges')) {
      $('skuDlgBadges').innerHTML = `${typeof dashLineBadge === 'function' ? dashLineBadge(rec.linha) : ''} <span class="tipo-pill ${rec.isThird ? 'terc' : 'prop'}">${escHtml(rec.tipo)}</span> <span class="cigam-pill">${rec.totalBatches} batelada(s)</span> <span class="cigam-pill">${rec.activeMonths}/12 meses ativos</span>`;
    }

    const maxMonthTon = Math.max(...rec.months.map(m => m.ton), rec.avgMonthlyTon, 0.01);
    const avgPctLine = Math.min(100, (rec.avgMonthlyTon / maxMonthTon) * 100);

    const apCardsData = [
      { k: '1', label: '1 L', unit: rec.kgPackUnits['1'] > 0 ? 'un. (1kg)' : 'unidades' },
      { k: '5', label: rec.kgPackUnits['5'] > 0 ? '5 KG' : '5 L', unit: 'unidades' },
      { k: '20', label: rec.kgPackUnits['20'] > 0 ? '20 KG' : '20 L', unit: 'unidades' },
      { k: '50', label: rec.kgPackUnits['50'] > 0 ? '50 KG' : '50 L', unit: 'unidades' },
      { k: '200', label: '200 L', unit: 'unidades' },
      { k: '1000', label: '1.000 L (IBC)', unit: 'unidades' },
      { k: '150', label: 'Amostra 150 ML', unit: 'frascos' }
    ].filter(a => (rec.units[a.k] || 0) > 0);

    const apCardsHtml = apCardsData.length
      ? apCardsData.map(a => {
          const u = rec.units[a.k] || 0;
          const l = rec.liters[a.k] || 0;
          const pct = rec.totalLiters > 0 ? (l / rec.totalLiters) * 100 : 0;
          const col = AP_COLORS[a.k] || '#2563eb';
          return `<div class="sku-dlg-ap-card" style="border-top:4px solid ${col}">
            <div class="sku-dlg-ap-top"><b>${a.label}</b><span class="sku-share-tag">${pct.toFixed(1)}%</span></div>
            <div class="sku-dlg-ap-qty">${skuFmtNum(u)} <small>${a.unit}</small></div>
            <div class="sku-dlg-ap-liters">Litragem total: <b>${skuFmtLiters(l)}</b></div>
            <div class="sku-dlg-ap-bar"><span style="width:${Math.max(4, pct).toFixed(1)}%;background:${col}"></span></div>
          </div>`;
        }).join('')
      : '<div class="sku-empty-mini">Sem distribuição por embalagem registrada nas bateladas deste produto.</div>';

    const monthBarsHtml = `<div class="sku-dlg-chart-wrap">
      <div class="sku-dlg-avg-line" style="bottom:calc(24px + ${(avgPctLine * 0.72).toFixed(1)}%)" title="Média mensal: ${skuFmtTon(rec.avgMonthlyTon, 2)}">
        <span>Média: ${skuFmtTon(rec.avgMonthlyTon, 2)}</span>
      </div>
      <div class="sku-dlg-bars">
        ${rec.months.map(m => {
          const hPct = m.ton > 0 ? Math.max(5, (m.ton / maxMonthTon) * 100) : 0;
          return `<div class="sku-dlg-bar-col" title="${MONTHS_PT[m.m]}/${skuLastDataset.year}: ${skuFmtTon(m.ton, 2)} • ${m.batches} bat. • ${skuFmtLiters(m.totalLiters)}">
            <span class="sku-dlg-bar-val">${m.ton > 0 ? skuFmtTonShort(m.ton) : ''}</span>
            <div class="sku-dlg-bar-track"><span style="height:${hPct.toFixed(1)}%"></span></div>
            <b>${MONTHS_PT[m.m]}</b>
          </div>`;
        }).join('')}
      </div>
    </div>`;

    const monthTableRows = rec.months.map(m => {
      const cls = m.kg > 0 ? '' : 'sku-row-empty';
      return `<tr class="${cls}">
        <td><b>${MONTHS_PT[m.m]}/${skuLastDataset.year.slice(-2)}</b></td>
        <td class="col-center">${m.batches || '—'}</td>
        <td class="col-center"><b>${m.ton > 0 ? skuFmtTon(m.ton, 2) : '—'}</b></td>
        <td class="col-center">${m.units['1'] ? `${skuFmtNum(m.units['1'])} un. <small class="muted">(${skuFmtLiters(m.liters['1'])})</small>` : '—'}</td>
        <td class="col-center">${m.units['5'] ? `${skuFmtNum(m.units['5'])} un. <small class="muted">(${skuFmtLiters(m.liters['5'])})</small>` : '—'}</td>
        <td class="col-center">${m.units['20'] ? `${skuFmtNum(m.units['20'])} un. <small class="muted">(${skuFmtLiters(m.liters['20'])})</small>` : '—'}</td>
        <td class="col-center">${m.units['50'] ? `${skuFmtNum(m.units['50'])} un. <small class="muted">(${skuFmtLiters(m.liters['50'])})</small>` : '—'}</td>
        <td class="col-center">${m.units['200'] ? `${skuFmtNum(m.units['200'])} un. <small class="muted">(${skuFmtLiters(m.liters['200'])})</small>` : '—'}</td>
        <td class="col-center"><b>${m.totalLiters > 0 ? skuFmtLiters(m.totalLiters) : '—'}</b></td>
      </tr>`;
    }).join('');

    if ($('skuDlgBody')) {
      $('skuDlgBody').innerHTML = `
        <div class="sku-dlg-kpis">
          <div class="item-kpi-card kpi-tone-stock">
            <span>Soma no Ano (${escHtml(skuLastDataset.year)})</span>
            <div class="item-kpi-main"><b>${skuFmtTon(rec.totalTon, 2)}</b></div>
            <small class="item-kpi-sub">${skuFmtNum(rec.totalKg, 0)} kg • ${rec.sharePct.toFixed(1)}% da fábrica</small>
          </div>
          <div class="item-kpi-card kpi-tone-ref">
            <span>Média Mensal</span>
            <div class="item-kpi-main"><b>${skuFmtTon(rec.avgMonthlyTon, 2)}</b></div>
            <small class="item-kpi-sub">Base: ${rec.avgDenom} mês(es) • ${skuFmtLiters(rec.avgMonthlyLiters)}/mês</small>
          </div>
          <div class="item-kpi-card kpi-tone-info">
            <span>Litragem Total Envasada</span>
            <div class="item-kpi-main"><b>${skuFmtLiters(rec.totalLiters)}</b></div>
            <small class="item-kpi-sub">${skuFmtNum(rec.totalUnits)} unidades produzidas</small>
          </div>
          <div class="item-kpi-card kpi-tone-date">
            <span>Bateladas no Ano</span>
            <div class="item-kpi-main"><b>${rec.totalBatches}</b></div>
            <small class="item-kpi-sub">Média ${skuFmtNum(rec.totalBatches ? rec.totalKg / rec.totalBatches : 0, 0)} kg/batelada</small>
          </div>
        </div>

        <div class="sku-dlg-section">
          <div class="item-sec-head"><h4>Mix de Produção por Apresentação & Litragem Total (${escHtml(skuLastDataset.year)})</h4><span class="viz-tag">Unidades × Litros</span></div>
          <div class="sku-dlg-ap-grid">${apCardsHtml}</div>
        </div>

        <div class="sku-dlg-section">
          <div class="item-sec-head"><h4>Produção Mensal em Toneladas (Jan – Dez ${escHtml(skuLastDataset.year)})</h4><span class="viz-tag">Comparativo com Média Mensal</span></div>
          ${monthBarsHtml}
        </div>

        <div class="sku-dlg-section">
          <div class="item-sec-head"><h4>Detalhamento Mês a Mês por Apresentação</h4><span class="viz-tag">Toneladas, Unidades e Litros</span></div>
          <div class="tablewrap dash-table-wrap sku-table-scroll">
            <table class="dash-product-table sku-dlg-table">
              <thead>
                <tr>
                  <th>Mês</th>
                  <th class="col-center">Bat.</th>
                  <th class="col-center">Toneladas</th>
                  <th class="col-center">1 L</th>
                  <th class="col-center">5 L / KG</th>
                  <th class="col-center">20 L / KG</th>
                  <th class="col-center">50 L / KG</th>
                  <th class="col-center">200 L</th>
                  <th class="col-center">Litragem Total</th>
                </tr>
              </thead>
              <tbody>${monthTableRows}</tbody>
              <tfoot>
                <tr class="sku-foot-row">
                  <td><b>SOMA ${escHtml(skuLastDataset.year)}</b></td>
                  <td class="col-center"><b>${rec.totalBatches}</b></td>
                  <td class="col-center"><b>${skuFmtTon(rec.totalTon, 2)}</b></td>
                  <td class="col-center"><b>${skuFmtNum(rec.units['1'])}</b><br><small>${skuFmtLiters(rec.liters['1'])}</small></td>
                  <td class="col-center"><b>${skuFmtNum(rec.units['5'])}</b><br><small>${skuFmtLiters(rec.liters['5'])}</small></td>
                  <td class="col-center"><b>${skuFmtNum(rec.units['20'])}</b><br><small>${skuFmtLiters(rec.liters['20'])}</small></td>
                  <td class="col-center"><b>${skuFmtNum(rec.units['50'])}</b><br><small>${skuFmtLiters(rec.liters['50'])}</small></td>
                  <td class="col-center"><b>${skuFmtNum(rec.units['200'])}</b><br><small>${skuFmtLiters(rec.liters['200'])}</small></td>
                  <td class="col-center"><b>${skuFmtLiters(rec.totalLiters)}</b></td>
                </tr>
                <tr class="sku-foot-avg">
                  <td><b>MÉDIA / MÊS (${rec.avgDenom}m)</b></td>
                  <td class="col-center">${skuFmtNum(rec.totalBatches / rec.avgDenom, 1)}</td>
                  <td class="col-center"><b>${skuFmtTon(rec.avgMonthlyTon, 2)}</b></td>
                  <td class="col-center">${skuFmtNum(rec.units['1'] / rec.avgDenom, 1)} un.</td>
                  <td class="col-center">${skuFmtNum(rec.units['5'] / rec.avgDenom, 1)} un.</td>
                  <td class="col-center">${skuFmtNum(rec.units['20'] / rec.avgDenom, 1)} un.</td>
                  <td class="col-center">${skuFmtNum(rec.units['50'] / rec.avgDenom, 1)} un.</td>
                  <td class="col-center">${skuFmtNum(rec.units['200'] / rec.avgDenom, 1)} un.</td>
                  <td class="col-center"><b>${skuFmtLiters(rec.avgMonthlyLiters)}</b></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
    }

    if (!dlg.open) dlg.showModal();
  }

  function exportSkuAnalyticsCsv() {
    if (!skuLastDataset) return;
    const rows = skuLastDataset.filtered || skuLastDataset.items || [];
    const yr = skuLastDataset.year;
    const head = [
      'Ano', 'Linha/Setor', 'Produto', 'Tipo', 'Bateladas', 'Meses Ativos',
      'Soma Ano (t)', 'Soma Ano (kg)', 'Media Mensal (t)', 'Litragem Total (L)', 'Unidades Totais',
      '1L Un.', '1L Litros', '5L/KG Un.', '5L/KG Litros', '20L/KG Un.', '20L/KG Litros',
      '50L/KG Un.', '50L/KG Litros', '200L Un.', '200L Litros', '1000L Un.', 'Amostra 150ML Un.',
      ...MONTHS_PT.map(m => `${m} (t)`)
    ];
    const esc = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const numBr = (v, d = 2) => (Number(v) || 0).toFixed(d).replace('.', ',');
    const lines = [
      head.map(esc).join(';'),
      ...rows.map(r => [
        yr, r.linha, r.produto, r.tipo, r.totalBatches, r.activeMonths,
        numBr(r.totalTon, 3), numBr(r.totalKg, 1), numBr(r.avgMonthlyTon, 3), numBr(r.totalLiters, 1), r.totalUnits,
        r.units['1'], numBr(r.liters['1'], 1),
        r.units['5'], numBr(r.liters['5'], 1),
        r.units['20'], numBr(r.liters['20'], 1),
        r.units['50'], numBr(r.liters['50'], 1),
        r.units['200'], numBr(r.liters['200'], 1),
        r.units['1000'], r.units['150'],
        ...r.months.map(m => numBr(m.ton, 3))
      ].map(esc).join(';'))
    ];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `PCP_CTEC_Producao_por_SKU_${yr}.csv`;
    a.click();
  }

  function renderSkuAnalytics() {
    if (!$('analise_sku')) return;

    // Popular anos disponiveis
    const years = skuAvailableYears();
    const yrSel = $('skuYear');
    let curYear = yrSel?.value;
    if (!curYear || !years.includes(curYear)) curYear = years.at(-1);
    if (yrSel) {
      yrSel.innerHTML = years.map(y => `<option value="${y}" ${y === curYear ? 'selected' : ''}>${y}</option>`).join('');
      curYear = yrSel.value;
    }

    const scope = $('skuScope')?.value || 'DONE';
    const avgMode = $('skuAvgMode')?.value || 'PLANT_ACTIVE';
    const ds = computeSkuAnalytics({ year: curYear, scope, avgMode });

    // Popular setores dinamicamente mantendo selecao
    const lineSel = $('skuLine');
    if (lineSel) {
      const curL = lineSel.value;
      const lines = [...new Set(ds.items.map(r => r.linha).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      lineSel.innerHTML = '<option value="">Todas as linhas</option>' + lines.map(l => `<option value="${escHtml(l)}">${escHtml(l)}</option>`).join('');
      if (lines.includes(curL)) lineSel.value = curL;
    }

    const q = String($('skuQ')?.value || '').trim().toUpperCase();
    const fLine = $('skuLine')?.value || '';
    const fTipo = $('skuTipo')?.value || '';
    const sortBy = $('skuSort')?.value || 'TON_DESC';

    let filtered = ds.items.filter(r => {
      if (q && !`${r.produto} ${r.linha} ${r.tipo}`.toUpperCase().includes(q)) return false;
      if (fLine && r.linha !== fLine) return false;
      if (fTipo && r.tipo !== fTipo) return false;
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === 'AVG_DESC') return b.avgMonthlyTon - a.avgMonthlyTon;
      if (sortBy === 'LITERS_DESC') return b.totalLiters - a.totalLiters;
      if (sortBy === 'BATCH_DESC') return b.totalBatches - a.totalBatches;
      if (sortBy === 'NAME_ASC') return a.produto.localeCompare(b.produto, 'pt-BR', { sensitivity: 'base' });
      return b.totalTon - a.totalTon;
    });

    ds.filtered = filtered;
    skuLastDataset = ds;

    // Atualizar KPIs
    const totTon = filtered.reduce((a, r) => a + r.totalTon, 0);
    const totKg = filtered.reduce((a, r) => a + r.totalKg, 0);
    const totBat = filtered.reduce((a, r) => a + r.totalBatches, 0);
    const totLiters = filtered.reduce((a, r) => a + r.totalLiters, 0);
    const totUnits = filtered.reduce((a, r) => a + r.totalUnits, 0);
    const ownCount = filtered.filter(r => !r.isThird).length;
    const thirdCount = filtered.filter(r => r.isThird).length;
    const globalAvgDenom = avgMode === 'YEAR_12' ? 12 : Math.max(ds.plantActiveMonths, 1);
    const globalAvgTon = totTon / globalAvgDenom;

    // Apresentacao lider em litros
    const apTotals = MAIN_APS.map(k => ({
      k,
      liters: filtered.reduce((a, r) => a + (r.liters[k] || 0), 0),
      units: filtered.reduce((a, r) => a + (r.units[k] || 0), 0)
    })).sort((a, b) => b.liters - a.liters);
    const leadAp = apTotals[0];
    const leadPct = leadAp && totLiters > 0 ? (leadAp.liters / totLiters) * 100 : 0;

    if ($('skuKpiTon')) $('skuKpiTon').textContent = skuFmtTon(totTon, 2);
    if ($('skuKpiTonSub')) $('skuKpiTonSub').textContent = `${skuFmtNum(totKg, 0)} kg • ${totBat} batelada(s)`;
    if ($('skuKpiAvg')) $('skuKpiAvg').textContent = skuFmtTon(globalAvgTon, 2);
    if ($('skuKpiAvgSub')) $('skuKpiAvgSub').textContent = avgMode === 'YEAR_12' ? 'Média sobre 12 meses' : `Base: ${ds.plantActiveMonths} mês(es) com produção`;
    if ($('skuKpiLiters')) $('skuKpiLiters').textContent = skuFmtLiters(totLiters);
    if ($('skuKpiLitersSub')) $('skuKpiLitersSub').textContent = `${skuFmtNum(totUnits)} embalagens produzidas`;
    if ($('skuKpiProds')) $('skuKpiProds').textContent = filtered.length;
    if ($('skuKpiProdsSub')) $('skuKpiProdsSub').textContent = `${ownCount} próprio(s) • ${thirdCount} terceirizado(s)`;
    if ($('skuKpiLead')) $('skuKpiLead').textContent = leadAp && leadAp.liters > 0 ? `${leadAp.k} L` : '—';
    if ($('skuKpiLeadBadge')) $('skuKpiLeadBadge').textContent = leadAp && leadAp.liters > 0 ? `${leadPct.toFixed(1)}% L` : 'Mix';
    if ($('skuKpiLeadSub')) $('skuKpiLeadSub').textContent = leadAp && leadAp.liters > 0 ? `${skuFmtNum(leadAp.units)} un. • ${skuFmtLiters(leadAp.liters)}` : 'Sem envase no filtro';

    if ($('skuHeroMeta')) {
      const scopeTxt = scope === 'DONE' ? 'Bateladas apontadas/finalizadas' : 'Todas as bateladas (realizadas + programadas)';
      $('skuHeroMeta').innerHTML = `<span class="imp-meta-dot"></span><div><small>Escopo ativo • ${escHtml(curYear)}</small><b>${escHtml(scopeTxt)}</b><span>${filtered.length} produto(s) • ${totBat} batelada(s) • ${ds.plantActiveMonths} mês(es) ativos</span></div>`;
    }

    skuRenderTopChart(filtered);
    skuRenderPackMixChart(filtered);

    if (skuActiveView === 'mensal') skuRenderMonthlyMatrix(filtered, ds);
    else skuRenderSummaryTable(filtered, ds);

    if (skuSelectedProductKey && $('skuProdDlg')?.open) {
      openSkuProductDetail(skuSelectedProductKey);
    }
  }

  function bindSkuAnalyticsEvents() {
    ['skuYear', 'skuScope', 'skuAvgMode', 'skuLine', 'skuTipo', 'skuSort'].forEach(id => {
      if ($(id)) $(id).onchange = renderSkuAnalytics;
    });
    if ($('skuQ')) $('skuQ').oninput = renderSkuAnalytics;
    if ($('skuCsv')) $('skuCsv').onclick = exportSkuAnalyticsCsv;
    if ($('skuDlgClose')) $('skuDlgClose').onclick = () => $('skuProdDlg')?.close();

    document.querySelectorAll('[data-skuview]').forEach(btn => {
      btn.onclick = () => {
        skuActiveView = btn.dataset.skuview || 'resumo';
        document.querySelectorAll('[data-skuview]').forEach(b => b.classList.toggle('active', b === btn));
        renderSkuAnalytics();
      };
    });
  }

  window.renderSkuAnalytics = renderSkuAnalytics;
  window.openSkuProductDetail = openSkuProductDetail;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bindSkuAnalyticsEvents(); renderSkuAnalytics(); });
  } else {
    bindSkuAnalyticsEvents();
    setTimeout(renderSkuAnalytics, 0);
  }
})();
