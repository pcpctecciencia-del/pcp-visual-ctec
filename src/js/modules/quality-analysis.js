/**
 * Modulo Análises Qualidade (#qualidade)
 * - Lancamento e busca de analises fisico-quimicas por batelada (vinculado a PMP, Lote, Produto e Peso)
 * - Campos editaveis: Validade, Aspecto, pH, Densidade (g/ml), Analise Complementar, Observacoes
 * - Classificacao por Setor e Familia:
 *     ANVISA: Neutro, Acido, Alcalino, Sanitizante
 *     MAPA:   Pre-Dipping, Pos-Dipping, Cascos
 *     CROP:   Adjuvantes, Fertilizantes
 * - Relatorio Geral de Producao em kg por Familia (mes a mes Jan-Dez e total anual) com Impressao/PDF e CSV
 * - Configurador de Familias por Produto (salvo em OPS.qaFamilyOverrides e sincronizado na nuvem)
 */
(function () {
  'use strict';

  const QA_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const QA_GROUPS = [
    { key: 'ANVISA', label: 'ANVISA', color: '#2563eb', soft: '#eff6ff', border: '#bfdbfe' },
    { key: 'MAPA', label: 'MAPA', color: '#059669', soft: '#ecfdf5', border: '#a7f3d0' },
    { key: 'CROP', label: 'CROP', color: '#d97706', soft: '#fffbeb', border: '#fde68a' }
  ];

  const QA_FAMILIES = [
    { key: 'ANVISA_NEUTRO', group: 'ANVISA', label: 'Neutro', fullLabel: 'ANVISA • Neutro', color: '#0284c7', soft: '#e0f2fe' },
    { key: 'ANVISA_ACIDO', group: 'ANVISA', label: 'Ácido', fullLabel: 'ANVISA • Ácido', color: '#dc2626', soft: '#fee2e2' },
    { key: 'ANVISA_ALCALINO', group: 'ANVISA', label: 'Alcalino', fullLabel: 'ANVISA • Alcalino', color: '#7c3aed', soft: '#ede9fe' },
    { key: 'ANVISA_SANITIZANTE', group: 'ANVISA', label: 'Sanitizante', fullLabel: 'ANVISA • Sanitizante', color: '#2563eb', soft: '#dbeafe' },
    { key: 'MAPA_PRE', group: 'MAPA', label: 'Pré-Dipping', fullLabel: 'MAPA • Pré-Dipping', color: '#0d9488', soft: '#ccfbf1' },
    { key: 'MAPA_POS', group: 'MAPA', label: 'Pós-Dipping', fullLabel: 'MAPA • Pós-Dipping', color: '#059669', soft: '#d1fae5' },
    { key: 'MAPA_CASCOS', group: 'MAPA', label: 'Cascos', fullLabel: 'MAPA • Cascos', color: '#9a3412', soft: '#ffedd5' },
    { key: 'CROP_ADJUVANTES', group: 'CROP', label: 'Adjuvantes', fullLabel: 'CROP • Adjuvantes', color: '#d97706', soft: '#fef3c7' },
    { key: 'CROP_FERTILIZANTES', group: 'CROP', label: 'Fertilizantes', fullLabel: 'CROP • Fertilizantes', color: '#65a30d', soft: '#ecfccb' }
  ];

  const QA_FAMILY_MAP = Object.fromEntries(QA_FAMILIES.map(f => [f.key, f]));
  const QA_GROUP_MAP = Object.fromEntries(QA_GROUPS.map(g => [g.key, g]));

  let qaActiveView = 'analises'; // 'analises' | 'relatorio' | 'familias'
  let qaEditingBatchId = null;

  function qaEnsureOverrides() {
    if (!OPS.qaFamilyOverrides || typeof OPS.qaFamilyOverrides !== 'object') {
      OPS.qaFamilyOverrides = {};
    }
    return OPS.qaFamilyOverrides;
  }

  function qaFmtKg(v) {
    const n = Number(v) || 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 }) + ' kg';
  }

  function qaFmtKgCell(v) {
    const n = Number(v) || 0;
    if (n <= 0) return '—';
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  }

  function qaFmtTon(v) {
    const n = (Number(v) || 0) / 1000;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' t';
  }

  function qaFmtDateBR(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return 'Sem data';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }

  function qaFmtMonthPmp(iso) {
    if (!iso || !/^\d{4}-\d{2}/.test(iso)) return 'A Fazer';
    const y = iso.slice(0, 4);
    const mIdx = Number(iso.slice(5, 7)) - 1;
    return (QA_MONTHS[mIdx] || iso.slice(5, 7)) + '/' + y;
  }

  function qaCurrentUserName() {
    try {
      const u = window.pcpCloudSync?.getUser?.();
      if (u?.displayName) return u.displayName;
    } catch (e) {}
    return 'QUALIDADE';
  }

  function qaIsAdmin() {
    try {
      const u = window.pcpCloudSync?.getUser?.();
      if (!u) return true;
      return u.role === 'admin';
    } catch (e) {
      return true;
    }
  }

  function qaCanonicalProduct(rawName) {
    const k = norm(rawName || '');
    if (!k) return 'Produto sem nome';
    const match = (D || []).find(x => !isSampleSku(x) && norm(x.produto) === k);
    return match ? match.produto : String(rawName || '').trim();
  }

  function qaProductCatalogLine(prodName) {
    const k = norm(prodName || '');
    const match = (D || []).find(x => !isSampleSku(x) && norm(x.produto) === k);
    if (match?.linha) return match.linha;
    try {
      if (typeof batchSectorName === 'function') {
        const s = batchSectorName(prodName);
        if (s) return s;
      }
    } catch (e) {}
    return '';
  }

  // Classificacao automatica inteligente para ANVISA (Neutro/Acido/Alcalino/Sanitizante),
  // MAPA (Pre-Dipping/Pos-Dipping) e CROP (Adjuvantes/Fertilizantes)
  function qaAutoClassifyFamily(prodName, explicitLine) {
    const p = norm(prodName || '');
    const line = norm(explicitLine || qaProductCatalogLine(prodName) || '');

    // 1) CROP (MAPA Agricola)
    if (line.includes('FERTILIZ')) return 'CROP_FERTILIZANTES';
    if (line.includes('ADJUVANT')) return 'CROP_ADJUVANTES';
    if (/\b(MASTERGREEN|PHYTOMAIS|AMINO DROP|DROP MAX|GRAN ORANGE|GRAN PERFORM|GRAN SAFE|TEC SOIL ENRAIZ|TEC SOIL COMOZINI|DORUM AMINO|DORUM ENRAIZ|DORUM FORCE|DORUM MATUR|DORUM MIX)\b/.test(p)) {
      return 'CROP_FERTILIZANTES';
    }
    if (/\b(SURFA DROP|TEC CLEAN TANK|TEC BIO DESTROY|TEC SOIL BAC|TEC SOIL LIQUIBAC|PEROLA GREEN|PEROLA ULTRA|SANI DROP|DORUM CITRUS|DORUM NEUTRAL|DORUM REDUX)\b/.test(p)) {
      return 'CROP_ADJUVANTES';
    }

    // 2) MAPA (MAPA Veterinario — Cascos, Pre-Dipping e Pos-Dipping)
    if (/\b(PED CASCO|GLOBO CASCO|TEC CASCO|CASCO)\b/.test(p) || p.includes('CASCO')) {
      return 'MAPA_CASCOS';
    }
    if (line.includes('VETERIN')) {
      if (/\b(POS|FILM|GREEN|DIP|GEL|UMBISEC|PROTEX POS|MASTIGREEN|TEC DIP|ROB[O0] TEC DIP)\b/.test(p) && !/\b(PRE|FOAM)\b/.test(p)) {
        return 'MAPA_POS';
      }
      if (/\b(PRE|FOAM|SOLUTION|PEROXITEC|MASTIVAC|MAMILAC|MAMIVAC|BIOCARE|BIOSOFT|DERMACTIVE|ROBO TEC ACTIVE)\b/.test(p)) {
        return 'MAPA_PRE';
      }
      if (p.includes('POS')) return 'MAPA_POS';
      if (p.includes('PRE')) return 'MAPA_PRE';
      return 'MAPA_POS';
    }

    // 3) ANVISA (Sanitizante, Acido, Alcalino, Neutro)
    if (/\b(IODO|OXI|PERACID|SANI|TABLETE|REMOBAC|OXYVET|MAXFILM|PRIME BARRIER)\b/.test(p)) {
      return 'ANVISA_SANITIZANTE';
    }
    if (/\b(ACID|ACIDO|CID|MARTCID|REMOCAL)\b/.test(p) || p.includes('CID')) {
      return 'ANVISA_ACIDO';
    }
    if (/\b(ALCA|ALCALINO|ALCAMART|ALCAFOAM|CLOR|REMOGRAX|MARTCLOR)\b/.test(p)) {
      return 'ANVISA_ALCALINO';
    }
    if (/\b(NEUT|NEUTEC|NEUVET|LEMON|REMOLIMP|SUPREME CLEAN|TEC TOWEL)\b/.test(p)) {
      return 'ANVISA_NEUTRO';
    }

    // Fallback por nome caso nao esteja no catalogo principal
    if (p.includes('POS ') || p.includes('FILM')) return 'MAPA_POS';
    if (p.includes('PRE ') || p.includes('FOAM') || p.includes('PEROXITEC')) return 'MAPA_PRE';
    return 'ANVISA_NEUTRO';
  }

  function qaResolveFamilyKey(prodName) {
    const k = norm(prodName || '');
    const overrides = qaEnsureOverrides();
    if (k && overrides[k] && QA_FAMILY_MAP[overrides[k]]) {
      return overrides[k];
    }
    return qaAutoClassifyFamily(prodName);
  }

  function qaResolveFamily(prodName) {
    return QA_FAMILY_MAP[qaResolveFamilyKey(prodName)] || QA_FAMILIES[0];
  }

  function qaBatchHasData(qa) {
    if (!qa || typeof qa !== 'object') return false;
    return ['validade', 'aspecto', 'ph', 'densidade', 'complementar', 'observacoes'].some(
      k => String(qa[k] || '').trim() !== ''
    );
  }

  function qaBatchStatus(b) {
    const qa = b?.qa;
    const raw = String(qa?.status || '').trim();
    if (raw && ['Pendente', 'Em Análise', 'Aprovado', 'Reprovado'].includes(raw)) {
      if (raw === 'Pendente' && qaBatchHasData(qa)) return 'Em Análise';
      return raw;
    }
    return qaBatchHasData(qa) ? 'Aprovado' : 'Pendente';
  }

  function qaStatusBadgeHtml(status) {
    const map = {
      'Aprovado': { cls: 'ok', label: 'Aprovado' },
      'Em Análise': { cls: 'warn', label: 'Em Análise' },
      'Reprovado': { cls: 'bad', label: 'Reprovado' },
      'Pendente': { cls: 'pend', label: 'Pendente' }
    };
    const info = map[status] || map['Pendente'];
    return `<span class="qa-status-pill ${info.cls}">${info.label}</span>`;
  }

  function qaAvailableYears() {
    const yrs = new Set([String(new Date().getFullYear())]);
    (MPS.batches || []).forEach(b => {
      if (b?.date && /^\d{4}-\d{2}/.test(b.date)) yrs.add(b.date.slice(0, 4));
    });
    return [...yrs].sort().reverse();
  }

  function qaPopulateYearSelect(selId) {
    const sel = $(selId);
    if (!sel) return String(new Date().getFullYear());
    const years = qaAvailableYears();
    const cur = sel.value;
    const includeAll = selId === 'qaYearFilter';
    const opts = (includeAll ? '<option value="">Todos os anos</option>' : '') +
      years.map(y => `<option value="${y}">${y}</option>`).join('');
    if (sel.dataset.yearsKey !== years.join(',')) {
      sel.innerHTML = opts;
      sel.dataset.yearsKey = years.join(',');
      if (cur && (cur === '' || years.includes(cur))) {
        sel.value = cur;
      } else {
        sel.value = years[0] || String(new Date().getFullYear());
      }
    }
    return sel.value;
  }

  function qaIsBatchDone(b) {
    if (!b) return false;
    const st = typeof stageOfBatch === 'function' ? stageOfBatch(b) : String(b.stage || '');
    return String(b.status || '').trim() === 'Finalizada' || st === 'Apontamento';
  }

  function qaBatchKg(b) {
    try {
      if (typeof effectiveBatchKg === 'function') {
        return Math.max(0, Number(effectiveBatchKg(b)) || 0);
      }
    } catch (e) {}
    return Math.max(0, Number(N(b?.kg)) || 0);
  }

  function qaFilteredAnalysisBatches() {
    const q = norm($('qaSearch')?.value || '');
    const year = $('qaYearFilter')?.value || '';
    const month = $('qaMonthFilter')?.value || '';
    const group = $('qaGroupFilter')?.value || '';
    const fam = $('qaFamilyFilter')?.value || '';
    const stFilter = $('qaStatusFilter')?.value || '';
    const scope = $('qaScopeFilter')?.value || 'DATED';

    const list = (MPS.batches || []).filter(b => {
      if (!b || !b.produto) return false;
      const done = qaIsBatchDone(b);
      const st = typeof stageOfBatch === 'function' ? stageOfBatch(b) : String(b.stage || '');
      if (scope === 'DONE' && !done) return false;
      if (scope === 'DATED' && !b.date && !String(b.lot || '').trim()) return false;
      if (scope === 'IN_PROGRESS' && (done || !b.date)) return false;

      if (year && (!b.date || !b.date.startsWith(year + '-'))) return false;
      if (month && (!b.date || b.date.slice(5, 7) !== month)) return false;

      const family = qaResolveFamily(b.produto);
      if (group && family.group !== group) return false;
      if (fam && family.key !== fam) return false;

      const qaSt = qaBatchStatus(b);
      if (stFilter === 'LANCADA' && qaSt === 'Pendente') return false;
      else if (stFilter && stFilter !== 'LANCADA' && qaSt !== stFilter) return false;

      if (q) {
        const qa = b.qa || {};
        const hay = norm([
          b.produto,
          b.lot,
          b.tank,
          b.date,
          qaFmtDateBR(b.date),
          qaFmtMonthPmp(b.date),
          st,
          b.status,
          family.group,
          family.label,
          qa.validade,
          qa.aspecto,
          qa.ph,
          qa.densidade,
          qa.complementar,
          qa.observacoes,
          qa.analista
        ].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Ordenar da data mais recente para a mais antiga (com lote/producao recente no topo)
    return list.sort((a, b) => {
      const da = a.date || '0000-00-00';
      const db = b.date || '0000-00-00';
      if (db !== da) return db.localeCompare(da);
      return (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0));
    });
  }

  function qaUpdateFamilyDropdown() {
    const grp = $('qaGroupFilter')?.value || '';
    const sel = $('qaFamilyFilter');
    if (!sel) return;
    const prev = sel.value;
    const fams = grp ? QA_FAMILIES.filter(f => f.group === grp) : QA_FAMILIES;
    sel.innerHTML = '<option value="">Todas as famílias</option>' +
      fams.map(f => `<option value="${f.key}">${escHtml(f.fullLabel)}</option>`).join('');
    if (fams.some(f => f.key === prev)) sel.value = prev;
  }

  function qaRenderAnalysesView() {
    qaPopulateYearSelect('qaYearFilter');
    qaUpdateFamilyDropdown();

    const rows = qaFilteredAnalysisBatches();
    const totalBatches = rows.length;
    const doneQa = rows.filter(b => qaBatchStatus(b) !== 'Pendente').length;
    const pendQa = totalBatches - doneQa;
    const approvedQa = rows.filter(b => qaBatchStatus(b) === 'Aprovado').length;
    const reprovedQa = rows.filter(b => qaBatchStatus(b) === 'Reprovado').length;
    const totalKg = rows.reduce((s, b) => s + qaBatchKg(b), 0);
    const covPct = totalBatches ? (doneQa / totalBatches) * 100 : 0;

    if ($('qaKpiTotal')) $('qaKpiTotal').textContent = totalBatches.toLocaleString('pt-BR');
    if ($('qaKpiKg')) $('qaKpiKg').textContent = qaFmtKg(totalKg);
    if ($('qaKpiKgSub')) $('qaKpiKgSub').textContent = `${qaFmtTon(totalKg)} no filtro atual`;
    if ($('qaKpiDone')) $('qaKpiDone').textContent = doneQa.toLocaleString('pt-BR');
    if ($('qaKpiCovPct')) $('qaKpiCovPct').textContent = covPct.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
    if ($('qaKpiCovBar')) $('qaKpiCovBar').style.width = Math.min(100, covPct) + '%';
    if ($('qaKpiPend')) $('qaKpiPend').textContent = pendQa.toLocaleString('pt-BR');
    if ($('qaKpiApproved')) $('qaKpiApproved').textContent = approvedQa.toLocaleString('pt-BR');
    if ($('qaKpiReprovedSub')) {
      $('qaKpiReprovedSub').textContent = reprovedQa > 0
        ? `${reprovedQa} reprovada(s) • atenção`
        : 'Nenhuma batelada reprovada';
    }

    if ($('qaHeroMeta')) {
      const dotCol = pendQa === 0 && totalBatches > 0 ? '#22c55e' : (reprovedQa > 0 ? '#ef4444' : '#38bdf8');
      $('qaHeroMeta').innerHTML = `
        <span class="imp-meta-dot" style="background:${dotCol};box-shadow:0 0 0 4px ${dotCol}33"></span>
        <div>
          <small>Cobertura de Análises (Filtro Atual)</small>
          <b>${doneQa.toLocaleString('pt-BR')} de ${totalBatches.toLocaleString('pt-BR')} bateladas (${covPct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)</b>
          <span>${qaFmtKg(totalKg)} • ${pendQa.toLocaleString('pt-BR')} pendente(s)</span>
        </div>`;
    }

    const tbody = $('qaTableBody');
    if (!tbody) return;

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty-table-msg">Nenhuma batelada encontrada para os filtros selecionados.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(b => {
      const fam = qaResolveFamily(b.produto);
      const grp = QA_GROUP_MAP[fam.group];
      const kg = qaBatchKg(b);
      const stStage = typeof stageOfBatch === 'function' ? stageOfBatch(b) : String(b.stage || b.status || '—');
      const qa = b.qa || {};
      const qaSt = qaBatchStatus(b);
      const hasAny = qaBatchHasData(qa);
      const lotTxt = String(b.lot || '').trim();

      const chips = [];
      if (String(qa.validade || '').trim()) chips.push(`<span><b>Val.:</b> ${escHtml(qa.validade)}</span>`);
      if (String(qa.aspecto || '').trim()) chips.push(`<span><b>Aspecto:</b> ${escHtml(qa.aspecto)}</span>`);
      if (String(qa.ph || '').trim()) chips.push(`<span><b>pH:</b> ${escHtml(qa.ph)}</span>`);
      if (String(qa.densidade || '').trim()) chips.push(`<span><b>Dens.:</b> ${escHtml(qa.densidade)}</span>`);
      if (String(qa.complementar || '').trim()) chips.push(`<span><b>Comp.:</b> ${escHtml(qa.complementar)}</span>`);
      if (String(qa.observacoes || '').trim()) chips.push(`<span class="qa-obs-chip"><b>Obs.:</b> ${escHtml(qa.observacoes)}</span>`);

      const summaryHtml = chips.length
        ? `<div class="qa-chip-list">${chips.join('')}</div>${qa.analista ? `<div class="qa-meta-by">Por ${escHtml(qa.analista)}${qa.updatedAt ? ' • ' + new Date(qa.updatedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}</div>` : ''}`
        : '<span class="qa-empty-hint">Aguardando lançamento da Qualidade</span>';

      return `<tr class="qa-row qa-row-${qaSt === 'Aprovado' ? 'ok' : qaSt === 'Reprovado' ? 'bad' : qaSt === 'Em Análise' ? 'warn' : 'pend'}">
        <td class="col-center">
          <div class="qa-date-cell">
            <b>${qaFmtDateBR(b.date)}</b>
            <span class="qa-pmp-tag">PMP ${qaFmtMonthPmp(b.date)}</span>
          </div>
        </td>
        <td class="col-center">
          ${lotTxt ? `<span class="qa-lot-pill">${escHtml(lotTxt)}</span>` : '<span class="qa-lot-empty">Sem lote</span>'}
        </td>
        <td>
          <div class="qa-prod-cell">
            <button type="button" class="qa-prod-link" data-qaprod="${escHtml(b.produto)}" title="Clique para filtrar todas as análises deste produto">${escHtml(b.produto)}</button>
            <div class="qa-prod-sub">${b.tank ? 'Tanque ' + escHtml(b.tank) + ' • ' : ''}<span class="qa-stage-mini">${escHtml(stStage)}</span></div>
          </div>
        </td>
        <td class="col-center">
          <div class="qa-fam-stack">
            <span class="qa-grp-pill" style="background:${grp.soft};color:${grp.color};border-color:${grp.border}">${grp.label}</span>
            <span class="qa-fam-pill" style="background:${fam.soft};color:${fam.color}">${escHtml(fam.label)}</span>
          </div>
        </td>
        <td class="col-center"><b class="qa-kg-val">${qaFmtKg(kg)}</b></td>
        <td class="qa-summary-td">${summaryHtml}</td>
        <td class="col-center">${qaStatusBadgeHtml(qaSt)}</td>
        <td class="col-center">
          <button type="button" class="qa-edit-btn ${hasAny ? 'secondary' : 'primary'}" data-qaid="${escHtml(b.id)}">${hasAny ? 'Editar' : 'Lançar'}</button>
        </td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('.qa-edit-btn').forEach(btn => {
      btn.onclick = () => openQaModal(btn.dataset.qaid);
    });
    tbody.querySelectorAll('.qa-prod-link').forEach(btn => {
      btn.onclick = () => {
        if ($('qaSearch')) {
          $('qaSearch').value = btn.dataset.qaprod || '';
          qaRenderAnalysesView();
        }
      };
    });
  }

  function qaComputeFamilyReport(year, scope) {
    const yr = String(year || new Date().getFullYear());
    const batches = (MPS.batches || []).filter(b => {
      if (!b || !b.produto || !b.date || !b.date.startsWith(yr + '-')) return false;
      if (scope === 'DONE') return qaIsBatchDone(b);
      return true;
    });

    const famData = {};
    QA_FAMILIES.forEach(f => {
      famData[f.key] = {
        ...f,
        months: Array(12).fill(0),
        totalKg: 0,
        batches: 0
      };
    });

    const grpData = {};
    QA_GROUPS.forEach(g => {
      grpData[g.key] = {
        ...g,
        months: Array(12).fill(0),
        totalKg: 0,
        batches: 0
      };
    });

    const grandMonths = Array(12).fill(0);
    let grandKg = 0;
    let grandBatches = 0;

    batches.forEach(b => {
      const mIdx = Number(b.date.slice(5, 7)) - 1;
      if (mIdx < 0 || mIdx > 11) return;
      const kg = qaBatchKg(b);
      if (kg <= 0) return;
      const fam = qaResolveFamily(b.produto);
      const fd = famData[fam.key];
      const gd = grpData[fam.group];
      fd.months[mIdx] += kg;
      fd.totalKg += kg;
      fd.batches += 1;
      gd.months[mIdx] += kg;
      gd.totalKg += kg;
      gd.batches += 1;
      grandMonths[mIdx] += kg;
      grandKg += kg;
      grandBatches += 1;
    });

    return { year: yr, scope, famData, grpData, grandMonths, grandKg, grandBatches };
  }

  function qaRenderReportView() {
    const yr = qaPopulateYearSelect('qaReportYear');
    const scope = $('qaReportScope')?.value || 'DONE';
    const rep = qaComputeFamilyReport(yr, scope);

    // Cards de resumo por Grupo (ANVISA, MAPA, CROP, TOTAL GERAL)
    const cardsEl = $('qaReportGroupCards');
    if (cardsEl) {
      const gCards = QA_GROUPS.map(g => {
        const d = rep.grpData[g.key];
        const pct = rep.grandKg > 0 ? (d.totalKg / rep.grandKg) * 100 : 0;
        return `<div class="card dash-kpi-card qa-rep-card" style="border-top:4px solid ${g.color}">
          <div class="dash-kpi-top"><small>${g.label}</small><span class="dash-kpi-badge" style="background:${g.soft};color:${g.color}">${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span></div>
          <b>${qaFmtKg(d.totalKg)}</b>
          <div class="dash-kpi-bar"><span style="width:${Math.min(100, pct)}%;background:${g.color}"></span></div>
          <span class="dash-kpi-sub">${qaFmtTon(d.totalKg)} • ${d.batches} batelada(s)</span>
        </div>`;
      }).join('');
      const totalCard = `<div class="card dash-kpi-card qa-rep-card qa-rep-total">
        <div class="dash-kpi-top"><small>TOTAL GERAL (${rep.year})</small><span class="dash-kpi-badge good">100%</span></div>
        <b>${qaFmtKg(rep.grandKg)}</b>
        <div class="dash-kpi-bar"><span style="width:100%;background:#0f172a"></span></div>
        <span class="dash-kpi-sub">${qaFmtTon(rep.grandKg)} • ${rep.grandBatches} batelada(s)</span>
      </div>`;
      cardsEl.innerHTML = gCards + totalCard;
    }

    // Grafico de barras horizontais por familia
    const chartEl = $('qaReportBarChart');
    if (chartEl) {
      const sortedFams = QA_FAMILIES.map(f => rep.famData[f.key]).sort((a, b) => b.totalKg - a.totalKg);
      const maxKg = Math.max(1, sortedFams[0]?.totalKg || 0);
      if (rep.grandKg <= 0) {
        chartEl.innerHTML = '<div class="sku-empty-mini">Nenhuma produção registrada para o ano/filtro selecionado.</div>';
      } else {
        chartEl.innerHTML = `<div class="qa-bar-list">${sortedFams.map(fd => {
          const w = (fd.totalKg / maxKg) * 100;
          const share = rep.grandKg > 0 ? (fd.totalKg / rep.grandKg) * 100 : 0;
          return `<div class="qa-bar-row" data-famclick="${fd.key}" title="Clique para ver as análises desta família">
            <div class="qa-bar-label">
              <span class="qa-fam-pill" style="background:${fd.soft};color:${fd.color}">${escHtml(fd.fullLabel)}</span>
            </div>
            <div class="qa-bar-track"><span style="width:${Math.max(fd.totalKg > 0 ? 2 : 0, w)}%;background:${fd.color}"></span></div>
            <div class="qa-bar-val"><b>${qaFmtKg(fd.totalKg)}</b><small>${share.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% • ${fd.batches} bat.</small></div>
          </div>`;
        }).join('')}</div>`;
        chartEl.querySelectorAll('[data-famclick]').forEach(el => {
          el.onclick = () => qaJumpToFamily(el.dataset.famclick, rep.year);
        });
      }
    }

    // Tabela Matriz Mensal e Anual (Jan-Dez + Total Anual kg)
    const tbody = $('qaReportBody');
    const tfoot = $('qaReportFoot');
    if (!tbody || !tfoot) return;

    let bodyHtml = '';
    QA_GROUPS.forEach(g => {
      const gd = rep.grpData[g.key];
      const fams = QA_FAMILIES.filter(f => f.group === g.key);
      bodyHtml += `<tr class="qa-rep-grp-hdr"><td colspan="16"><span class="qa-grp-dot" style="background:${g.color}"></span><b>${g.label}</b></td></tr>`;
      fams.forEach(f => {
        const fd = rep.famData[f.key];
        const share = rep.grandKg > 0 ? (fd.totalKg / rep.grandKg) * 100 : 0;
        bodyHtml += `<tr class="qa-rep-fam-row" data-famclick="${f.key}" title="Clique para abrir as bateladas de ${escHtml(f.fullLabel)}">
          <td><span class="qa-fam-pill" style="background:${f.soft};color:${f.color}">${escHtml(f.label)}</span></td>
          ${fd.months.map(v => `<td class="col-center ${v > 0 ? 'has-val' : 'zero-val'}">${qaFmtKgCell(v)}</td>`).join('')}
          <td class="col-center qa-col-total"><b>${qaFmtKg(fd.totalKg)}</b></td>
          <td class="col-center">${share.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</td>
          <td class="col-center">${fd.batches}</td>
        </tr>`;
      });
      const gShare = rep.grandKg > 0 ? (gd.totalKg / rep.grandKg) * 100 : 0;
      bodyHtml += `<tr class="qa-rep-subtotal">
        <td><b>Subtotal ${g.label}</b></td>
        ${gd.months.map(v => `<td class="col-center"><b>${qaFmtKgCell(v)}</b></td>`).join('')}
        <td class="col-center qa-col-total"><b>${qaFmtKg(gd.totalKg)}</b></td>
        <td class="col-center"><b>${gShare.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</b></td>
        <td class="col-center"><b>${gd.batches}</b></td>
      </tr>`;
    });

    tbody.innerHTML = bodyHtml;
    tbody.querySelectorAll('[data-famclick]').forEach(el => {
      el.onclick = () => qaJumpToFamily(el.dataset.famclick, rep.year);
    });

    tfoot.innerHTML = `<tr class="bo-foot-row">
      <td><b>TOTAL GERAL (kg)</b></td>
      ${rep.grandMonths.map(v => `<td class="col-center"><b>${qaFmtKgCell(v)}</b></td>`).join('')}
      <td class="col-center"><b>${qaFmtKg(rep.grandKg)}</b></td>
      <td class="col-center"><b>100%</b></td>
      <td class="col-center"><b>${rep.grandBatches}</b></td>
    </tr>`;
  }

  function qaJumpToFamily(famKey, year) {
    const fam = QA_FAMILY_MAP[famKey];
    if (!fam) return;
    qaSetView('analises');
    if ($('qaYearFilter') && year) $('qaYearFilter').value = year;
    if ($('qaGroupFilter')) $('qaGroupFilter').value = fam.group;
    qaUpdateFamilyDropdown();
    if ($('qaFamilyFilter')) $('qaFamilyFilter').value = fam.key;
    qaRenderAnalysesView();
  }

  function qaAllUniqueProducts() {
    const map = new Map();
    (D || []).forEach(x => {
      if (!x || !x.produto || isSampleSku(x)) return;
      const k = norm(x.produto);
      if (!map.has(k)) {
        map.set(k, { key: k, produto: x.produto, linha: x.linha || '' });
      }
    });
    (MPS.batches || []).forEach(b => {
      if (!b || !b.produto) return;
      const k = norm(b.produto);
      if (!map.has(k)) {
        map.set(k, { key: k, produto: b.produto, linha: qaProductCatalogLine(b.produto) });
      }
    });
    return [...map.values()].sort((a, b) => a.produto.localeCompare(b.produto, 'pt-BR'));
  }

  function qaRenderFamiliesConfigView() {
    const q = norm($('qaFamSearch')?.value || '');
    const grpFilter = $('qaFamGroupFilter')?.value || '';
    const overrides = qaEnsureOverrides();
    const prods = qaAllUniqueProducts().filter(p => {
      const fam = qaResolveFamily(p.produto);
      if (grpFilter && fam.group !== grpFilter) return false;
      if (q && !norm(p.produto + ' ' + p.linha + ' ' + fam.fullLabel).includes(q)) return false;
      return true;
    });

    const tbody = $('qaFamConfigBody');
    if (!tbody) return;
    if (!prods.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-table-msg">Nenhum produto encontrado.</td></tr>';
      return;
    }

    const optsHtml = QA_GROUPS.map(g => {
      const fams = QA_FAMILIES.filter(f => f.group === g.key);
      return `<optgroup label="${g.label}">${fams.map(f => `<option value="${f.key}">${escHtml(f.fullLabel)}</option>`).join('')}</optgroup>`;
    }).join('');

    tbody.innerHTML = prods.map(p => {
      const curKey = qaResolveFamilyKey(p.produto);
      const fam = QA_FAMILY_MAP[curKey];
      const isCustom = Boolean(overrides[p.key]);
      return `<tr>
        <td><b>${escHtml(p.produto)}</b>${isCustom ? ' <span class="qa-custom-tag">Ajustado</span>' : ''}</td>
        <td><span class="muted">${escHtml(p.linha || '—')}</span></td>
        <td class="col-center"><span class="qa-fam-pill" style="background:${fam.soft};color:${fam.color}">${escHtml(fam.fullLabel)}</span></td>
        <td class="col-center">
          <select class="qa-fam-select" data-prodkey="${escHtml(p.key)}">${optsHtml}</select>
        </td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('.qa-fam-select').forEach(sel => {
      const k = sel.dataset.prodkey;
      const p = prods.find(x => x.key === k);
      sel.value = qaResolveFamilyKey(p?.produto || '');
      sel.onchange = () => {
        const ov = qaEnsureOverrides();
        ov[k] = sel.value;
        save();
        qaRenderFamiliesConfigView();
      };
    });
  }

  function openQaModal(batchId) {
    const b = (MPS.batches || []).find(x => String(x.id) === String(batchId));
    if (!b) return;
    qaEditingBatchId = b.id;
    const dlg = $('qaEditDlg');
    if (!dlg) return;

    const fam = qaResolveFamily(b.produto);
    const grp = QA_GROUP_MAP[fam.group];
    const kg = qaBatchKg(b);
    const densRef = typeof productDensity === 'function' ? productDensity(b.produto, b) : null;
    const qa = b.qa || {};
    const curStatus = qaBatchStatus(b);

    if ($('qaDlgTitle')) $('qaDlgTitle').textContent = b.produto;
    if ($('qaDlgBadges')) {
      $('qaDlgBadges').innerHTML = `
        <span class="qa-lot-pill">${b.lot ? 'Lote ' + escHtml(b.lot) : 'Sem lote'}</span>
        <span class="qa-pmp-tag">PMP ${qaFmtMonthPmp(b.date)} (${qaFmtDateBR(b.date)})</span>
        <span class="qa-fam-pill" style="background:${fam.soft};color:${fam.color}">${escHtml(fam.fullLabel)}</span>
        <span class="cigam-pill">${qaFmtKg(kg)}</span>`;
    }

    if ($('qaDlgRefHint')) {
      $('qaDlgRefHint').innerHTML = densRef
        ? `Densidade padrão cadastrada na Engenharia: <b>${Number(densRef).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} g/ml</b>${b.tank ? ` • Tanque: <b>${escHtml(b.tank)}</b>` : ''}`
        : `${b.tank ? `Tanque: <b>${escHtml(b.tank)}</b> • ` : ''}Informe os valores obtidos nas análises laboratoriais.`;
    }

    // Seletor de familia do produto dentro do modal (facilita ajuste rapido!)
    const famSel = $('qaDlgFamily');
    if (famSel) {
      famSel.innerHTML = QA_GROUPS.map(g => {
        const fams = QA_FAMILIES.filter(f => f.group === g.key);
        return `<optgroup label="${g.label}">${fams.map(f => `<option value="${f.key}">${escHtml(f.fullLabel)}</option>`).join('')}</optgroup>`;
      }).join('');
      famSel.value = fam.key;
    }

    if ($('qaInpValidade')) $('qaInpValidade').value = qa.validade || '';
    if ($('qaInpAspecto')) $('qaInpAspecto').value = qa.aspecto || '';
    if ($('qaInpPh')) $('qaInpPh').value = qa.ph || '';
    if ($('qaInpDensidade')) $('qaInpDensidade').value = qa.densidade || '';
    if ($('qaInpComplementar')) $('qaInpComplementar').value = qa.complementar || '';
    if ($('qaInpObs')) $('qaInpObs').value = qa.observacoes || '';

    // Status pills
    const initialStatus = curStatus === 'Pendente' ? 'Aprovado' : curStatus;
    if ($('qaInpStatus')) $('qaInpStatus').value = initialStatus;
    document.querySelectorAll('#qaStatusPills button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.qast === initialStatus);
    });

    if ($('qaDlgAudit')) {
      $('qaDlgAudit').textContent = qa.updatedAt
        ? `Último registro por ${qa.analista || 'Qualidade'} em ${new Date(qa.updatedAt).toLocaleString('pt-BR')}`
        : 'Nenhuma análise salva ainda para esta batelada.';
    }

    dlg.showModal();
  }

  function saveQaModal(e) {
    if (e) e.preventDefault();
    const b = (MPS.batches || []).find(x => String(x.id) === String(qaEditingBatchId));
    if (!b) return;

    const validade = String($('qaInpValidade')?.value || '').trim();
    const aspecto = String($('qaInpAspecto')?.value || '').trim();
    const ph = String($('qaInpPh')?.value || '').trim();
    const densidade = String($('qaInpDensidade')?.value || '').trim();
    const complementar = String($('qaInpComplementar')?.value || '').trim();
    const observacoes = String($('qaInpObs')?.value || '').trim();
    const status = String($('qaInpStatus')?.value || 'Aprovado').trim();

    b.qa = {
      validade,
      aspecto,
      ph,
      densidade,
      complementar,
      observacoes,
      status: (!validade && !aspecto && !ph && !densidade && !complementar && !observacoes && status === 'Pendente') ? 'Pendente' : status,
      analista: qaCurrentUserName(),
      updatedAt: Date.now()
    };
    b.updatedAt = Date.now();
    b.updatedBy = qaCurrentUserName();

    // Se alterou a familia do produto no modal, salvar override para todo o produto
    const newFam = $('qaDlgFamily')?.value || '';
    const oldFam = qaResolveFamilyKey(b.produto);
    if (newFam && QA_FAMILY_MAP[newFam] && newFam !== oldFam) {
      const ov = qaEnsureOverrides();
      ov[norm(b.produto)] = newFam;
    }

    save();
    try { $('qaEditDlg').close(); } catch (err) {}
    renderQuality();
  }

  function qaExportAnalysesCsv() {
    const rows = qaFilteredAnalysisBatches();
    const header = [
      'Data', 'PMP', 'Lote', 'Produto', 'Grupo', 'Família', 'Tanque', 'Etapa', 'Peso (kg)',
      'Status Qualidade', 'Validade', 'Aspecto', 'pH', 'Densidade (g/ml)',
      'Análise Complementar', 'Observações', 'Analista'
    ];
    const lines = [header.join(';')];
    rows.forEach(b => {
      const fam = qaResolveFamily(b.produto);
      const qa = b.qa || {};
      const stStage = typeof stageOfBatch === 'function' ? stageOfBatch(b) : String(b.stage || '');
      lines.push([
        qaFmtDateBR(b.date),
        qaFmtMonthPmp(b.date),
        b.lot || '',
        b.produto || '',
        fam.group,
        fam.label,
        b.tank || '',
        stStage,
        qaBatchKg(b).toFixed(1).replace('.', ','),
        qaBatchStatus(b),
        qa.validade || '',
        qa.aspecto || '',
        qa.ph || '',
        qa.densidade || '',
        qa.complementar || '',
        qa.observacoes || '',
        qa.analista || ''
      ].map(escCsv).join(';'));
    });
    downloadTextFile(`Analises_Qualidade_CTEC_${new Date().toISOString().slice(0, 10)}.csv`, '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
  }

  function qaExportReportCsv() {
    const yr = $('qaReportYear')?.value || String(new Date().getFullYear());
    const scope = $('qaReportScope')?.value || 'DONE';
    const rep = qaComputeFamilyReport(yr, scope);
    const header = ['Grupo', 'Família', ...QA_MONTHS.map(m => `${m}/${yr} (kg)`), `Total ${yr} (kg)`, '% Participação', 'Bateladas'];
    const lines = [header.join(';')];

    QA_GROUPS.forEach(g => {
      const gd = rep.grpData[g.key];
      QA_FAMILIES.filter(f => f.group === g.key).forEach(f => {
        const fd = rep.famData[f.key];
        const share = rep.grandKg > 0 ? (fd.totalKg / rep.grandKg) * 100 : 0;
        lines.push([
          g.label,
          f.label,
          ...fd.months.map(v => v.toFixed(1).replace('.', ',')),
          fd.totalKg.toFixed(1).replace('.', ','),
          share.toFixed(1).replace('.', ',') + '%',
          fd.batches
        ].map(escCsv).join(';'));
      });
      const gShare = rep.grandKg > 0 ? (gd.totalKg / rep.grandKg) * 100 : 0;
      lines.push([
        g.label,
        `SUBTOTAL ${g.label}`,
        ...gd.months.map(v => v.toFixed(1).replace('.', ',')),
        gd.totalKg.toFixed(1).replace('.', ','),
        gShare.toFixed(1).replace('.', ',') + '%',
        gd.batches
      ].map(escCsv).join(';'));
    });

    lines.push([
      'GERAL',
      'TOTAL GERAL PRODUZIDO',
      ...rep.grandMonths.map(v => v.toFixed(1).replace('.', ',')),
      rep.grandKg.toFixed(1).replace('.', ','),
      '100,0%',
      rep.grandBatches
    ].map(escCsv).join(';'));

    downloadTextFile(`Relatorio_Producao_Familias_Qualidade_${yr}.csv`, '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
  }

  function qaPrintReportPdf() {
    const yr = $('qaReportYear')?.value || String(new Date().getFullYear());
    const scope = $('qaReportScope')?.value || 'DONE';
    const rep = qaComputeFamilyReport(yr, scope);
    const scopeTxt = scope === 'DONE' ? 'Somente bateladas Finalizadas / Apontadas' : 'Todas as bateladas programadas e finalizadas';
    const logoSrc = typeof CTEC_LOGO_BASE64 === 'string' && CTEC_LOGO_BASE64.startsWith('data:image') ? CTEC_LOGO_BASE64 : '';

    let tableRows = '';
    QA_GROUPS.forEach(g => {
      const gd = rep.grpData[g.key];
      tableRows += `<tr class="grp"><td colspan="16">${g.label}</td></tr>`;
      QA_FAMILIES.filter(f => f.group === g.key).forEach(f => {
        const fd = rep.famData[f.key];
        const share = rep.grandKg > 0 ? (fd.totalKg / rep.grandKg) * 100 : 0;
        tableRows += `<tr>
          <td><b>${escHtml(f.label)}</b></td>
          ${fd.months.map(v => `<td class="num">${qaFmtKgCell(v)}</td>`).join('')}
          <td class="num tot">${qaFmtKg(fd.totalKg)}</td>
          <td class="num">${share.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</td>
          <td class="num">${fd.batches}</td>
        </tr>`;
      });
      const gShare = rep.grandKg > 0 ? (gd.totalKg / rep.grandKg) * 100 : 0;
      tableRows += `<tr class="sub">
        <td>Subtotal ${g.label}</td>
        ${gd.months.map(v => `<td class="num">${qaFmtKgCell(v)}</td>`).join('')}
        <td class="num tot">${qaFmtKg(gd.totalKg)}</td>
        <td class="num">${gShare.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</td>
        <td class="num">${gd.batches}</td>
      </tr>`;
    });

    const w = window.open('', '_blank', 'width=1200,height=820');
    if (!w) { alert('Permita pop-ups para gerar o relatório de impressão/PDF.'); return; }
    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Relatório Geral de Produção por Família — ${yr}</title>
    <style>
      body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:20px;font-size:11px}
      .hdr{display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #d71920;padding-bottom:12px;margin-bottom:14px}
      .hdr-left{display:flex;align-items:center;gap:14px}
      .hdr img{height:44px}
      .hdr h1{margin:0;font-size:18px;color:#0f172a}
      .hdr p{margin:3px 0 0;color:#475569;font-size:11.5px}
      .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}
      .kpi{border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;background:#f8fafc}
      .kpi small{display:block;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase}
      .kpi b{display:block;font-size:17px;margin-top:3px;color:#0f172a}
      .kpi span{font-size:10.5px;color:#475569}
      table{width:100%;border-collapse:collapse;margin-top:8px}
      th,td{border:1px solid #cbd5e1;padding:6px 5px}
      th{background:#181c24;color:#fff;font-size:10px;text-transform:uppercase}
      td.num{text-align:right;font-variant-numeric:tabular-nums}
      td.tot{font-weight:700;background:#f8fafc}
      tr.grp td{background:#e2e8f0;font-weight:800;font-size:11px;letter-spacing:.04em}
      tr.sub td{background:#f1f5f9;font-weight:700}
      tfoot td{background:#0f172a;color:#fff;font-weight:800}
      .foot{margin-top:14px;display:flex;justify-content:space-between;font-size:10px;color:#64748b}
      @media print{@page{size:landscape;margin:10mm} body{margin:0}}
    </style></head><body>
      <div class="hdr">
        <div class="hdr-left">
          ${logoSrc ? `<img src="${logoSrc}" alt="Grupo C-TEC">` : ''}
          <div>
            <h1>Relatório Geral de Produção por Família — Qualidade (${yr})</h1>
            <p>${scopeTxt} • Classificação ANVISA, MAPA e CROP (valores em kg)</p>
          </div>
        </div>
        <div style="text-align:right;font-size:10.5px;color:#475569">
          Emitido em: <b>${new Date().toLocaleString('pt-BR')}</b><br>
          Usuário: <b>${escHtml(qaCurrentUserName())}</b>
        </div>
      </div>
      <div class="kpis">
        ${QA_GROUPS.map(g => {
          const gd = rep.grpData[g.key];
          return `<div class="kpi" style="border-top:3px solid ${g.color}"><small>${g.label}</small><b>${qaFmtKg(gd.totalKg)}</b><span>${qaFmtTon(gd.totalKg)} • ${gd.batches} bateladas</span></div>`;
        }).join('')}
        <div class="kpi" style="border-top:3px solid #0f172a"><small>TOTAL GERAL ${yr}</small><b>${qaFmtKg(rep.grandKg)}</b><span>${qaFmtTon(rep.grandKg)} • ${rep.grandBatches} bateladas</span></div>
      </div>
      <table>
        <thead>
          <tr>
            <th style="text-align:left">Família</th>
            ${QA_MONTHS.map(m => `<th>${m}</th>`).join('')}
            <th>Total ${yr}</th>
            <th>%</th>
            <th>Bat.</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
        <tfoot>
          <tr>
            <td>TOTAL GERAL (kg)</td>
            ${rep.grandMonths.map(v => `<td class="num">${qaFmtKgCell(v)}</td>`).join('')}
            <td class="num">${qaFmtKg(rep.grandKg)}</td>
            <td class="num">100%</td>
            <td class="num">${rep.grandBatches}</td>
          </tr>
        </tfoot>
      </table>
      <div class="foot">
        <span>PCP Visual C-TEC • Módulo Análises Qualidade</span>
        <span>Valores em quilogramas (kg) consolidados a partir das bateladas do PMP</span>
      </div>
      <script>window.onload=function(){setTimeout(function(){window.print()},250)}</script>
    </body></html>`);
    w.document.close();
  }

  function qaSetView(view) {
    qaActiveView = view;
    document.querySelectorAll('#qualidade [data-qaview]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.qaview === view);
    });
    document.querySelectorAll('#qualidade .qa-view').forEach(sec => {
      sec.classList.toggle('active', sec.id === 'qa_view_' + view);
    });
    renderQuality();
  }

  function renderQuality() {
    if (!$('qualidade')) return;
    qaEnsureOverrides();
    if (qaActiveView === 'analises') {
      qaRenderAnalysesView();
    } else if (qaActiveView === 'relatorio') {
      qaRenderReportView();
    } else if (qaActiveView === 'familias') {
      qaRenderFamiliesConfigView();
    }
  }

  function wireQualityModule() {
    if (window.__pcpQaWired) return;
    if (!$('qualidade')) return;
    window.__pcpQaWired = true;

    document.querySelectorAll('#qualidade [data-qaview]').forEach(btn => {
      btn.onclick = () => qaSetView(btn.dataset.qaview);
    });

    ['qaSearch'].forEach(id => {
      if ($(id)) $(id).oninput = () => qaRenderAnalysesView();
    });
    ['qaYearFilter', 'qaMonthFilter', 'qaGroupFilter', 'qaFamilyFilter', 'qaStatusFilter', 'qaScopeFilter'].forEach(id => {
      if ($(id)) $(id).onchange = () => qaRenderAnalysesView();
    });
    if ($('qaClearFilters')) {
      $('qaClearFilters').onclick = () => {
        if ($('qaSearch')) $('qaSearch').value = '';
        if ($('qaMonthFilter')) $('qaMonthFilter').value = '';
        if ($('qaGroupFilter')) $('qaGroupFilter').value = '';
        qaUpdateFamilyDropdown();
        if ($('qaFamilyFilter')) $('qaFamilyFilter').value = '';
        if ($('qaStatusFilter')) $('qaStatusFilter').value = '';
        if ($('qaScopeFilter')) $('qaScopeFilter').value = 'DATED';
        qaRenderAnalysesView();
      };
    }

    // KPI cards clicaveis para filtro rapido
    document.querySelectorAll('#qualidade [data-qastfilter]').forEach(card => {
      card.onclick = () => {
        qaSetView('analises');
        if ($('qaStatusFilter')) $('qaStatusFilter').value = card.dataset.qastfilter || '';
        qaRenderAnalysesView();
      };
    });

    if ($('qaExportCsv')) $('qaExportCsv').onclick = qaExportAnalysesCsv;
    if ($('qaReportYear')) $('qaReportYear').onchange = qaRenderReportView;
    if ($('qaReportScope')) $('qaReportScope').onchange = qaRenderReportView;
    if ($('qaReportCsv')) $('qaReportCsv').onclick = qaExportReportCsv;
    if ($('qaReportPrint')) $('qaReportPrint').onclick = qaPrintReportPdf;

    if ($('qaFamSearch')) $('qaFamSearch').oninput = qaRenderFamiliesConfigView;
    if ($('qaFamGroupFilter')) $('qaFamGroupFilter').onchange = qaRenderFamiliesConfigView;

    // Modal de edicao
    const dlg = $('qaEditDlg');
    if ($('qaDlgClose') && dlg) $('qaDlgClose').onclick = () => dlg.close();
    if ($('qaDlgCancel') && dlg) $('qaDlgCancel').onclick = () => dlg.close();
    if ($('qaEditForm')) $('qaEditForm').onsubmit = saveQaModal;
    document.querySelectorAll('#qaStatusPills button').forEach(btn => {
      btn.onclick = () => {
        const st = btn.dataset.qast;
        if ($('qaInpStatus')) $('qaInpStatus').value = st;
        document.querySelectorAll('#qaStatusPills button').forEach(x => x.classList.toggle('active', x === btn));
      };
    });
  }

  window.renderQuality = renderQuality;
  window.openQaModal = openQaModal;
  window.qaResolveFamily = qaResolveFamily;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireQualityModule);
  } else {
    wireQualityModule();
  }
})();
