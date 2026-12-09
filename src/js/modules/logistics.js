/**
 * Modulo Logística & Expedição (#logistica)
 * - Extrai automaticamente todos os pedidos por Cliente + SKU + Quantidade do mesmo PDF CIGAM
 * - Agrupa todos os SKUs de cada empresa em um unico card (estilo Bateladas a Fazer)
 * - Permite alinhar a Data de Saida de cada cliente/pedido com a Logistica
 * - Calcula em cascata cronologica (dia a dia) o estoque fisico disponivel e EXATAMENTE
 *   o que falta produzir primeiro para cada dia de saida (PCP x Expedicao)
 * - Integracao direta com Bateladas do PMP (+ Criar Batelada), Impressao/PDF e Excel/CSV
 */
(function () {
  'use strict';

  const LOG_STATUSES = ['A Definir', 'Programado', 'Separando', 'Pronto p/ Carga', 'Expedido'];
  let logActiveView = 'clientes'; // 'clientes' | 'agenda' | 'skus'
  let logClientBucket = 'UNSCHEDULED'; // 'UNSCHEDULED' | 'SCHEDULED' | 'ALL'
  let logCollapsedClients = new Set();

  function logEnsureState() {
    if (!OPS.logistics || typeof OPS.logistics !== 'object') {
      OPS.logistics = {
        sourceFile: '',
        updatedAt: '',
        clients: [],
        materials: {},
        schedules: {}
      };
    }
    if (!Array.isArray(OPS.logistics.clients)) OPS.logistics.clients = [];
    if (!OPS.logistics.materials || typeof OPS.logistics.materials !== 'object') OPS.logistics.materials = {};
    if (!OPS.logistics.schedules || typeof OPS.logistics.schedules !== 'object') OPS.logistics.schedules = {};
    return OPS.logistics;
  }

  function logFmtQty(v) {
    const n = Number(v) || 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function logFmtDateBR(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return 'Sem data';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }

  function logWeekdayLabel(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
    try {
      const dt = new Date(iso + 'T12:00:00');
      const names = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
      return names[dt.getDay()] || '';
    } catch (e) {
      return '';
    }
  }

  function logTodayIso(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function logParseBrNum(str) {
    if (str === null || str === undefined) return NaN;
    return Number(String(str).replace(/\./g, '').replace(',', '.'));
  }

  function logIsNoiseLine(l) {
    if (!l) return true;
    return /^(Emitido em|Empresa:|Unidade de Neg|Rela[çc][ãa]o de Pedido|Pedido\s+Emiss|Cliente\s+Complemento|Total\b|Fim do Relat|R$)/i.test(l);
  }

  // Extrai todas as linhas de Pedido + Cliente + Quantidade + Estoque do PDF CIGAM
  function parseLogisticsFromPdfLines(ls) {
    const matMap = new Map();
    const clientMap = new Map();
    let curMat = null;
    let pendingOrder = null;

    const commitOrder = (ord, clientCode, clientName) => {
      if (!ord || !curMat) return;
      const cCode = String(clientCode || '').trim();
      const cName = String(clientName || 'CLIENTE NÃO IDENTIFICADO').trim();
      const cKey = cCode ? `${cCode}|${norm(cName)}` : norm(cName);
      const mKey = `${curMat.cod}|${norm(curMat.nome)}`;

      // Acumular totais do material para calcular estoque fisico real: estMin + totalPedido
      let mRec = matMap.get(mKey);
      if (!mRec) {
        let linked = null;
        try { if (typeof find === 'function') linked = find(curMat.cod, curMat.nome); } catch (e) {}
        const isAcc = typeof ignore === 'function' ? ignore(curMat.nome, curMat.cod) : false;
        mRec = {
          key: mKey,
          cod: curMat.cod,
          nome: curMat.nome,
          produto: linked?.produto || '',
          ap: linked?.ap || '',
          linha: linked?.linha || (isAcc ? 'ACESSÓRIOS' : ''),
          isAccessory: Boolean(isAcc),
          minEst: ord.estAfter,
          totalOrdered: 0
        };
        matMap.set(mKey, mRec);
      }
      if (Number.isFinite(ord.estAfter) && ord.estAfter < mRec.minEst) {
        mRec.minEst = ord.estAfter;
      }
      mRec.totalOrdered += ord.qty;

      // Agrupar tudo por empresa/cliente
      let cRec = clientMap.get(cKey);
      if (!cRec) {
        cRec = {
          key: cKey,
          clientCode: cCode,
          clientName: cName,
          pedidos: [],
          emissaoMin: ord.emissao || '',
          entregaCigam: ord.entrega || '',
          items: []
        };
        clientMap.set(cKey, cRec);
      }
      if (ord.pedido && !cRec.pedidos.includes(ord.pedido)) {
        cRec.pedidos.push(ord.pedido);
      }
      if (ord.entrega && !cRec.entregaCigam) {
        cRec.entregaCigam = ord.entrega;
      }

      // Somar se o mesmo cliente pediu o mesmo SKU em mais de um pedido, guardando os numeros de pedido
      let existingItem = cRec.items.find(it => it.matKey === mKey);
      if (existingItem) {
        existingItem.qty += ord.qty;
        if (ord.pedido && !existingItem.pedidos.includes(ord.pedido)) {
          existingItem.pedidos.push(ord.pedido);
        }
      } else {
        cRec.items.push({
          matKey: mKey,
          cod: curMat.cod,
          nome: curMat.nome,
          produto: mRec.produto,
          ap: mRec.ap,
          linha: mRec.linha,
          isAccessory: mRec.isAccessory,
          qty: ord.qty,
          pedidos: ord.pedido ? [ord.pedido] : []
        });
      }
    };

    for (let i = 0; i < (ls || []).length; i++) {
      const l = String(ls[i] || '').trim();
      if (!l) continue;

      const matMatch = l.match(/Material:\s*([0-9]+)\s*[-–—]?\s*(.+)/i);
      if (matMatch) {
        if (pendingOrder) {
          commitOrder(pendingOrder, '', 'CLIENTE NÃO IDENTIFICADO');
          pendingOrder = null;
        }
        const cleanNome = matMatch[2].replace(/\s+(?:Unid\.?|Un\.?|UM|Página|Pag\.?)\s*:.*$/i, '').trim();
        curMat = { cod: matMatch[1].trim(), nome: cleanNome };
        continue;
      }
      if (!curMat) continue;

      // Linha de pedido: <Pedido> <Emissao> <Quantidade> <Estoque> [<ValUnit> <ValTotal> <Entrega>]
      const ordMatch = l.match(/^\s*(\d{3,9})\s+(\d{2}\/\d{2}\/\d{2,4})\s+(-?[\d.]+,\d+)\s+(-?[\d.]+,\d{1,6})\b/) ||
                       l.match(/\b(\d{3,9})\s+(\d{2}\/\d{2}\/\d{2,4})\s+(-?[\d.]+,\d+)\s+(-?[\d.]+,\d{1,6})\b/);
      if (ordMatch) {
        if (pendingOrder) {
          commitOrder(pendingOrder, '', 'CLIENTE NÃO IDENTIFICADO');
        }
        const qty = logParseBrNum(ordMatch[3]);
        const estAfter = logParseBrNum(ordMatch[4]);
        const dates = l.match(/\d{2}\/\d{2}\/\d{2,4}/g) || [];
        const entrega = dates.length >= 2 ? dates[dates.length - 1] : (ordMatch[2] || '');
        if (Number.isFinite(qty) && qty > 0) {
          pendingOrder = {
            pedido: ordMatch[1],
            emissao: ordMatch[2],
            qty,
            estAfter: Number.isFinite(estAfter) ? estAfter : 0,
            entrega
          };
        } else {
          pendingOrder = null;
        }
        continue;
      }

      // Linha do cliente imediatamente apos a linha de pedido: "<012345> <RAZAO SOCIAL>"
      if (pendingOrder) {
        if (logIsNoiseLine(l)) continue;
        const cliMatch = l.match(/^(\d{4,8})\s+(.+)$/);
        if (cliMatch) {
          commitOrder(pendingOrder, cliMatch[1], cliMatch[2]);
          pendingOrder = null;
          continue;
        }
        // Fallback: linha com nome de cliente sem codigo numerico
        if (/[A-ZÀ-ÿ]{3,}/i.test(l) && !/^\d+,\d+/.test(l)) {
          commitOrder(pendingOrder, '', l);
          pendingOrder = null;
          continue;
        }
      }
    }

    if (pendingOrder) {
      commitOrder(pendingOrder, '', 'CLIENTE NÃO IDENTIFICADO');
    }

    // Consolidar materiais com estoque fisico real = max(0, minEst + totalOrdered)
    const materials = {};
    matMap.forEach((m, k) => {
      const physical = Math.max(0, Math.round((m.minEst + m.totalOrdered) * 1000) / 1000);
      materials[k] = {
        ...m,
        totalOrdered: Math.round(m.totalOrdered * 1000) / 1000,
        physicalStock: physical
      };
    });

    // Ordenar clientes por nome e seus SKUs por nome
    const clients = [...clientMap.values()].map(c => {
      c.pedidos.sort();
      c.items.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      c.totalUnits = Math.round(c.items.reduce((s, it) => s + (Number(it.qty) || 0), 0) * 1000) / 1000;
      return c;
    }).sort((a, b) => a.clientName.localeCompare(b.clientName, 'pt-BR'));

    const uniquePedidos = new Set();
    clients.forEach(c => c.pedidos.forEach(p => uniquePedidos.add(p)));

    return {
      clients,
      materials,
      stats: {
        clients: clients.length,
        pedidos: uniquePedidos.size,
        materials: Object.keys(materials).length
      }
    };
  }

  function syncLogisticsFromPdfLines(pdfLines, fileName, dtStr) {
    const st = logEnsureState();
    const parsed = parseLogisticsFromPdfLines(pdfLines);
    st.sourceFile = fileName || '';
    st.updatedAt = dtStr || new Date().toLocaleString('pt-BR');
    st.clients = parsed.clients;
    st.materials = parsed.materials;

    // Preservar agendamentos (shipDate, status, note) ja definidos para clientes que continuam em aberto
    // e limpar agendamentos muito antigos (> 45 dias) que nao estao mais no PDF
    const activeKeys = new Set(parsed.clients.map(c => c.key));
    const cutoff = Date.now() - 45 * 24 * 60 * 60 * 1000;
    Object.keys(st.schedules).forEach(k => {
      if (!activeKeys.has(k) && Number(st.schedules[k]?.updatedAt || 0) < cutoff) {
        delete st.schedules[k];
      }
    });
    return parsed.stats;
  }

  function logGetSchedule(clientKey) {
    const st = logEnsureState();
    const rec = st.schedules[clientKey];
    if (!rec || typeof rec !== 'object') {
      return { shipDate: '', status: 'A Definir', note: '' };
    }
    return {
      shipDate: String(rec.shipDate || ''),
      status: String(rec.status || (rec.shipDate ? 'Programado' : 'A Definir')),
      note: String(rec.note || '')
    };
  }

  function logUpdateSchedule(clientKey, patch) {
    const st = logEnsureState();
    const cur = logGetSchedule(clientKey);
    const next = Object.assign({}, cur, patch, { updatedAt: Date.now() });
    if (patch.shipDate !== undefined) {
      if (patch.shipDate && next.status === 'A Definir') next.status = 'Programado';
      if (!patch.shipDate && next.status === 'Programado') next.status = 'A Definir';
    }
    st.schedules[clientKey] = next;
    save();
    renderLogistics();
  }

  // Mapa de unidades ja programadas no PMP / Programacao Semanal (bateladas ainda nao finalizadas)
  function logOpenPmpUnitsBySku() {
    const byNormItem = new Map();
    const byProdAp = new Map();
    (MPS.batches || []).forEach(b => {
      if (!b || !b.dist) return;
      const stStage = typeof stageOfBatch === 'function' ? stageOfBatch(b) : String(b.stage || '');
      if (String(b.status || '').trim() === 'Finalizada' || stStage === 'Apontamento') return;
      Object.entries(b.dist).forEach(([item, d]) => {
        const q = (N(d?.mto) || 0) + (N(d?.mts) || 0);
        if (q <= 0) return;
        const nk = norm(item);
        byNormItem.set(nk, (byNormItem.get(nk) || 0) + q);
        const info = apInfo(item);
        const sz = info.kind === 'KG' ? `${info.kg}KG` : (info.kind === 'L' ? `${info.liters}L` : info.key);
        const pk = `${norm(b.produto)}|${sz}`;
        byProdAp.set(pk, (byProdAp.get(pk) || 0) + q);
      });
    });
    return { byNormItem, byProdAp };
  }

  function logFindPlannedQty(mat, pmpMaps) {
    if (!mat) return 0;
    const direct = pmpMaps.byNormItem.get(norm(mat.nome)) || 0;
    if (direct > 0) return direct;
    if (mat.produto) {
      const info = apInfo(mat.ap || mat.nome);
      const sz = info.kind === 'KG' ? `${info.kg}KG` : (info.kind === 'L' ? `${info.liters}L` : info.key);
      return pmpMaps.byProdAp.get(`${norm(mat.produto)}|${sz}`) || 0;
    }
    return 0;
  }

  function logEstimateItemKg(mat, qty) {
    if (!mat || !qty || mat.isAccessory) return 0;
    const info = apInfo(mat.ap || mat.nome);
    if (info.kind === 'KG' && info.kg) return qty * info.kg;
    if (info.kind === 'L' && info.liters) {
      const dens = (mat.produto && typeof productDensity === 'function' ? productDensity(mat.produto) : null) || 1.05;
      return qty * info.liters * dens;
    }
    return 0;
  }

  // Cascata cronologica de estoque fisico por dia de saida (PCP x Expedicao)
  function logComputeDailyWaterfall() {
    const st = logEnsureState();
    const pmpMaps = logOpenPmpUnitsBySku();
    const runningStock = {};
    Object.entries(st.materials).forEach(([k, m]) => {
      runningStock[k] = Number(m.physicalStock) || 0;
    });

    // Agrupar clientes por data de saida (excluindo ja "Expedido" da fila de producao)
    const dayMap = new Map();
    const unscheduledClients = [];

    st.clients.forEach(c => {
      const sc = logGetSchedule(c.key);
      if (sc.status === 'Expedido') return;
      if (sc.shipDate) {
        if (!dayMap.has(sc.shipDate)) dayMap.set(sc.shipDate, []);
        dayMap.get(sc.shipDate).push({ client: c, schedule: sc });
      } else {
        unscheduledClients.push({ client: c, schedule: sc });
      }
    });

    const sortedDates = [...dayMap.keys()].sort();
    const buckets = sortedDates.map(d => ({ date: d, entries: dayMap.get(d), isUnscheduled: false }));
    if (unscheduledClients.length) {
      buckets.push({ date: '', entries: unscheduledClients, isUnscheduled: true });
    }

    const days = buckets.map(bucket => {
      const skuMap = new Map();
      bucket.entries.forEach(({ client }) => {
        client.items.forEach(it => {
          let rec = skuMap.get(it.matKey);
          if (!rec) {
            const mat = st.materials[it.matKey] || it;
            rec = {
              matKey: it.matKey,
              cod: mat.cod || it.cod,
              nome: mat.nome || it.nome,
              produto: mat.produto || it.produto || '',
              ap: mat.ap || it.ap || '',
              linha: mat.linha || it.linha || '',
              isAccessory: Boolean(mat.isAccessory || it.isAccessory),
              qtyDay: 0,
              clients: []
            };
            skuMap.set(it.matKey, rec);
          }
          rec.qtyDay += Number(it.qty) || 0;
          rec.clients.push({
            clientName: client.clientName,
            clientCode: client.clientCode,
            pedidos: it.pedidos || [],
            qty: Number(it.qty) || 0
          });
        });
      });

      const items = [...skuMap.values()].map(rec => {
        const stockBefore = Number(runningStock[rec.matKey] ?? 0);
        const needProduce = rec.isAccessory ? 0 : Math.max(0, Math.round((rec.qtyDay - stockBefore) * 1000) / 1000);
        const stockAfter = Math.round((stockBefore - rec.qtyDay) * 1000) / 1000;
        runningStock[rec.matKey] = Math.max(0, stockAfter);
        const plannedPmp = logFindPlannedQty(rec, pmpMaps);
        const produceKg = logEstimateItemKg(rec, needProduce);
        return {
          ...rec,
          stockBefore,
          needProduce,
          stockAfter,
          plannedPmp,
          produceKg
        };
      }).sort((a, b) => (b.needProduce - a.needProduce) || a.nome.localeCompare(b.nome, 'pt-BR'));

      const totalUnits = items.reduce((s, x) => s + x.qtyDay, 0);
      const deficitSkus = items.filter(x => x.needProduce > 0);
      const totalProduceUnits = deficitSkus.reduce((s, x) => s + x.needProduce, 0);
      const totalProduceKg = deficitSkus.reduce((s, x) => s + x.produceKg, 0);

      return {
        date: bucket.date,
        isUnscheduled: bucket.isUnscheduled,
        entries: bucket.entries,
        items,
        totalUnits,
        deficitCount: deficitSkus.length,
        totalProduceUnits,
        totalProduceKg
      };
    });

    return days;
  }

  function logOpenQuickBatch(prodName) {
    if (!prodName) return;
    if (typeof openBatch === 'function') {
      openBatch();
      setTimeout(() => {
        const sel = $('batchProduct');
        if (!sel) return;
        const opt = [...sel.options].find(o => norm(o.value) === norm(prodName));
        if (opt) {
          sel.value = opt.value;
          if (typeof sel.onchange === 'function') sel.onchange();
        }
      }, 40);
    }
  }

  function logRenderKpisAndHero(days) {
    const st = logEnsureState();
    const totalClients = st.clients.length;
    let scheduledCount = 0;
    let unscheduledCount = 0;
    let shippedCount = 0;
    let totalUnits = 0;

    st.clients.forEach(c => {
      const sc = logGetSchedule(c.key);
      totalUnits += Number(c.totalUnits) || 0;
      if (sc.status === 'Expedido') shippedCount++;
      else if (sc.shipDate) scheduledCount++;
      else unscheduledCount++;
    });

    const scheduledDeficitSkus = new Set();
    let scheduledProduceKg = 0;
    days.filter(d => !d.isUnscheduled).forEach(d => {
      d.items.forEach(it => {
        if (it.needProduce > 0) {
          scheduledDeficitSkus.add(it.matKey);
          scheduledProduceKg += it.produceKg;
        }
      });
    });

    const allDeficitSkus = Object.values(st.materials).filter(m => !m.isAccessory && m.minEst < 0).length;

    if ($('logKpiClients')) $('logKpiClients').textContent = totalClients.toLocaleString('pt-BR');
    if ($('logKpiClientsSub')) $('logKpiClientsSub').textContent = `${Object.keys(st.materials).length} SKUs em pedidos abertos`;
    if ($('logKpiUnsched')) $('logKpiUnsched').textContent = unscheduledCount.toLocaleString('pt-BR');
    if ($('logKpiSched')) $('logKpiSched').textContent = scheduledCount.toLocaleString('pt-BR');
    if ($('logKpiSchedSub')) $('logKpiSchedSub').textContent = shippedCount ? `${shippedCount} marcado(s) como expedido` : 'Com dia de saída definido';
    if ($('logKpiDeficit')) $('logKpiDeficit').textContent = scheduledDeficitSkus.size.toLocaleString('pt-BR');
    if ($('logKpiDeficitSub')) {
      $('logKpiDeficitSub').textContent = scheduledDeficitSkus.size > 0
        ? `~${Math.round(scheduledProduceKg).toLocaleString('pt-BR')} kg p/ saídas agendadas (${allDeficitSkus} no geral)`
        : `${allDeficitSkus} SKU(s) com saldo negativo no relatório`;
    }
    if ($('logKpiUnits')) $('logKpiUnits').textContent = logFmtQty(totalUnits);

    if ($('logCountUnsched')) $('logCountUnsched').textContent = unscheduledCount;
    if ($('logCountSched')) $('logCountSched').textContent = scheduledCount;
    if ($('logCountAll')) $('logCountAll').textContent = totalClients;

    if ($('logHeroMeta')) {
      if (st.sourceFile) {
        const dotCol = scheduledDeficitSkus.size > 0 ? '#f59e0b' : '#22c55e';
        $('logHeroMeta').innerHTML = `
          <span class="imp-meta-dot" style="background:${dotCol};box-shadow:0 0 0 4px ${dotCol}33"></span>
          <div>
            <small>Base CIGAM carregada</small>
            <b>${escHtml(st.sourceFile)}</b>
            <span>${escHtml(st.updatedAt || '')} • ${totalClients} clientes • ${scheduledCount} saídas definidas</span>
          </div>`;
      } else {
        $('logHeroMeta').innerHTML = `
          <span class="imp-meta-dot" style="background:#94a3b8"></span>
          <div>
            <small>Aguardando relatório CIGAM</small>
            <b>Importe o PDF Relação de Pedido/Material</b>
            <span>Os pedidos serão agrupados automaticamente por cliente</span>
          </div>`;
      }
    }
  }

  function logRenderClientsView() {
    const st = logEnsureState();
    const wrap = $('logClientsList');
    if (!wrap) return;

    if (!st.clients.length) {
      wrap.innerHTML = `<div class="log-empty-card">
        <h3>Nenhum pedido de cliente carregado ainda</h3>
        <p>Importe o relatório <b>Relação de Pedido/Material (PDF do CIGAM)</b> usando o botão <b>Importar PDF CIGAM</b> acima (ou na aba <b>Importações CIGAM</b>). O sistema agrupará automaticamente todos os SKUs de cada empresa para você definir o dia de saída.</p>
      </div>`;
      return;
    }

    const q = norm($('logSearch')?.value || '');
    const onlyDeficit = Boolean($('logOnlyDeficit')?.checked);

    let list = st.clients.filter(c => {
      const sc = logGetSchedule(c.key);
      if (logClientBucket === 'UNSCHEDULED' && (sc.shipDate || sc.status === 'Expedido')) return false;
      if (logClientBucket === 'SCHEDULED' && (!sc.shipDate && sc.status !== 'Expedido')) return false;
      if (onlyDeficit) {
        const hasDef = c.items.some(it => !it.isAccessory && Number(st.materials[it.matKey]?.minEst ?? 0) < 0);
        if (!hasDef) return false;
      }
      if (q) {
        const hay = norm([
          c.clientCode,
          c.clientName,
          c.pedidos.join(' '),
          sc.shipDate,
          logFmtDateBR(sc.shipDate),
          sc.status,
          sc.note,
          c.items.map(it => `${it.cod} ${it.nome} ${it.produto}`).join(' ')
        ].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Ordenar: se estiver em Com Saida Programada, ordenar cronologicamente por data de saida; senao por quantidade de itens em falta + nome
    if (logClientBucket === 'SCHEDULED') {
      list.sort((a, b) => {
        const da = logGetSchedule(a.key).shipDate || '9999-99-99';
        const db = logGetSchedule(b.key).shipDate || '9999-99-99';
        return da.localeCompare(db) || a.clientName.localeCompare(b.clientName, 'pt-BR');
      });
    } else {
      list.sort((a, b) => {
        const da = a.items.filter(it => !it.isAccessory && Number(st.materials[it.matKey]?.minEst ?? 0) < 0).length;
        const db = b.items.filter(it => !it.isAccessory && Number(st.materials[it.matKey]?.minEst ?? 0) < 0).length;
        return (db - da) || (b.totalUnits - a.totalUnits) || a.clientName.localeCompare(b.clientName, 'pt-BR');
      });
    }

    if (!list.length) {
      wrap.innerHTML = '<div class="log-empty-card"><p>Nenhum cliente encontrado para os filtros selecionados.</p></div>';
      return;
    }

    const todayIso = logTodayIso(0);
    const tomorrowIso = logTodayIso(1);

    wrap.innerHTML = list.map(c => {
      const sc = logGetSchedule(c.key);
      const deficitItems = c.items.filter(it => !it.isAccessory && Number(st.materials[it.matKey]?.minEst ?? 0) < 0);
      const isCollapsed = logCollapsedClients.has(c.key);
      const statusCls = sc.status === 'Expedido' ? 'done' : sc.status === 'Pronto p/ Carga' ? 'ok' : sc.shipDate ? 'sched' : 'pend';

      return `<div class="log-client-card status-${statusCls}">
        <div class="log-client-head">
          <div class="log-client-title">
            <div class="log-client-name-row">
              <button type="button" class="log-collapse-btn" data-logtoggle="${escHtml(c.key)}" title="Recolher / expandir itens">${isCollapsed ? '▸' : '▾'}</button>
              ${c.clientCode ? `<span class="log-code-tag">${escHtml(c.clientCode)}</span>` : ''}
              <b>${escHtml(c.clientName)}</b>
              ${deficitItems.length
                ? `<span class="log-alert-pill bad">⚠ ${deficitItems.length} item(ns) com saldo negativo</span>`
                : '<span class="log-alert-pill ok">✓ Estoque cobre</span>'}
            </div>
            <div class="log-client-meta">
              <span>Pedidos: ${c.pedidos.map(p => `<b class="log-ped-chip">#${escHtml(p)}</b>`).join(' ')}</span>
              <span>• <b>${c.items.length}</b> SKU(s)</span>
              <span>• <b>${logFmtQty(c.totalUnits)}</b> un. totais</span>
              ${c.entregaCigam ? `<span>• Entrega CIGAM: <b>${escHtml(c.entregaCigam)}</b></span>` : ''}
            </div>
          </div>
          <div class="log-client-controls">
            <label class="log-ctrl-field">
              <small>Dia de Saída</small>
              <div class="log-date-group">
                <input type="date" class="log-date-inp" data-logkey="${escHtml(c.key)}" value="${escHtml(sc.shipDate)}">
                <button type="button" class="log-mini-day" data-logquickdate="${escHtml(c.key)}" data-qdate="${todayIso}" title="Definir saída para Hoje">Hoje</button>
                <button type="button" class="log-mini-day" data-logquickdate="${escHtml(c.key)}" data-qdate="${tomorrowIso}" title="Definir saída para Amanhã">Amanhã</button>
              </div>
            </label>
            <label class="log-ctrl-field">
              <small>Status Expedição</small>
              <select class="log-status-sel" data-logkey="${escHtml(c.key)}">
                ${LOG_STATUSES.map(s => `<option value="${escHtml(s)}" ${sc.status === s ? 'selected' : ''}>${escHtml(s)}</option>`).join('')}
              </select>
            </label>
            <label class="log-ctrl-field log-note-field">
              <small>Transportadora / Obs.</small>
              <input type="text" class="log-note-inp" data-logkey="${escHtml(c.key)}" value="${escHtml(sc.note)}" placeholder="Ex.: Retira manhã, Transp. X...">
            </label>
          </div>
        </div>
        <div class="log-client-body ${isCollapsed ? 'collapsed' : ''}">
          <table class="log-sku-table">
            <thead>
              <tr>
                <th class="col-center">Cód.</th>
                <th>Material / SKU</th>
                <th class="col-center">Pedido(s)</th>
                <th class="col-center">Qtd. Cliente</th>
                <th class="col-center">Est. Físico</th>
                <th class="col-center">Saldo CIGAM</th>
                <th class="col-center">Situação</th>
              </tr>
            </thead>
            <tbody>
              ${c.items.map(it => {
                const mat = st.materials[it.matKey] || {};
                const phys = Number(mat.physicalStock ?? 0);
                const minEst = Number(mat.minEst ?? 0);
                const isNeg = !it.isAccessory && minEst < 0;
                const badgeHtml = it.isAccessory
                  ? '<span class="qa-status-pill pend">Acessório</span>'
                  : isNeg
                    ? `<span class="qa-status-pill bad">Produzir (falta ${logFmtQty(-minEst)} geral)</span>`
                    : '<span class="qa-status-pill ok">Em Estoque</span>';
                return `<tr class="${isNeg ? 'log-row-neg' : ''}">
                  <td class="col-center"><span class="muted">${escHtml(it.cod)}</span></td>
                  <td><b>${escHtml(it.nome)}</b></td>
                  <td class="col-center">${(it.pedidos || []).map(p => `<span class="log-ped-mini">#${escHtml(p)}</span>`).join(' ')}</td>
                  <td class="col-center"><b class="log-qty-strong">${logFmtQty(it.qty)}</b></td>
                  <td class="col-center">${logFmtQty(phys)}</td>
                  <td class="col-center"><span class="bo-bal-pill ${minEst < 0 ? 'neg' : minEst > 0 ? 'pos' : 'zero'}">${logFmtQty(minEst)}</span></td>
                  <td class="col-center">${badgeHtml}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    }).join('');

    wrap.querySelectorAll('[data-logtoggle]').forEach(btn => {
      btn.onclick = () => {
        const k = btn.dataset.logtoggle;
        if (logCollapsedClients.has(k)) logCollapsedClients.delete(k);
        else logCollapsedClients.add(k);
        logRenderClientsView();
      };
    });
    wrap.querySelectorAll('.log-date-inp').forEach(inp => {
      inp.onchange = () => logUpdateSchedule(inp.dataset.logkey, { shipDate: inp.value });
    });
    wrap.querySelectorAll('[data-logquickdate]').forEach(btn => {
      btn.onclick = () => logUpdateSchedule(btn.dataset.logquickdate, { shipDate: btn.dataset.qdate });
    });
    wrap.querySelectorAll('.log-status-sel').forEach(sel => {
      sel.onchange = () => logUpdateSchedule(sel.dataset.logkey, { status: sel.value });
    });
    wrap.querySelectorAll('.log-note-inp').forEach(inp => {
      inp.onchange = () => logUpdateSchedule(inp.dataset.logkey, { note: inp.value.trim() });
    });
  }

  function logRenderAgendaView(days) {
    const wrap = $('logAgendaWrap');
    if (!wrap) return;

    const onlyNeed = Boolean($('logAgendaOnlyNeed')?.checked);
    const includeUnsched = Boolean($('logAgendaIncludeUnsched')?.checked);
    const q = norm($('logAgendaSearch')?.value || '');

    const filteredDays = days.filter(d => includeUnsched || !d.isUnscheduled);

    if (!filteredDays.length) {
      wrap.innerHTML = `<div class="log-empty-card">
        <h3>Nenhuma saída agendada ainda</h3>
        <p>Volte na aba <b>Pedidos por Cliente</b> e preencha o campo <b>Dia de Saída</b> dos pedidos já alinhados com a Logística. Assim que você colocar as datas, esta tela calculará automaticamente a prioridade de produção dia a dia!</p>
      </div>`;
      return;
    }

    const todayIso = logTodayIso(0);

    wrap.innerHTML = filteredDays.map(d => {
      const visItems = d.items.filter(it => {
        if (onlyNeed && it.needProduce <= 0) return false;
        if (q) {
          const hay = norm(`${it.cod} ${it.nome} ${it.produto} ${it.clients.map(x => x.clientName).join(' ')}`);
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const isToday = d.date === todayIso;
      const isPast = d.date && d.date < todayIso;
      const dayTitle = d.isUnscheduled
        ? 'Pedidos Sem Data de Saída Definida (Aguardando Logística)'
        : `${logFmtDateBR(d.date)} • ${logWeekdayLabel(d.date)}${isToday ? ' — HOJE' : isPast ? ' — ATRASADO' : ''}`;

      return `<div class="log-day-block ${d.isUnscheduled ? 'unsched' : isPast ? 'past' : isToday ? 'today' : ''}">
        <div class="log-day-head">
          <div>
            <h3>${escHtml(dayTitle)}</h3>
            <div class="log-day-clients">
              ${d.entries.map(({ client, schedule }) => `<span class="log-day-cli-pill" title="${escHtml(schedule.note || '')}"><b>${escHtml(client.clientName)}</b> (${logFmtQty(client.totalUnits)} un.)${schedule.note ? ' • ' + escHtml(schedule.note) : ''}</span>`).join('')}
            </div>
          </div>
          <div class="log-day-kpis">
            <span><b>${d.entries.length}</b> cliente(s)</span>
            <span><b>${logFmtQty(d.totalUnits)}</b> un. saída</span>
            ${d.deficitCount > 0
              ? `<span class="log-day-bad">PRODUZIR: <b>${d.deficitCount}</b> SKU(s) • <b>${logFmtQty(d.totalProduceUnits)}</b> un. (~${Math.round(d.totalProduceKg).toLocaleString('pt-BR')} kg)</span>`
              : '<span class="log-day-ok">✓ 100% atendido pelo estoque</span>'}
          </div>
        </div>
        <div class="tablewrap" style="margin:0;border:0;border-radius:0 0 12px 12px">
          <table class="dash-product-table bo-main-table log-agenda-table">
            <thead>
              <tr>
                <th class="col-center">Cód.</th>
                <th>Material / SKU</th>
                <th>Clientes deste Dia</th>
                <th class="col-center">Saída no Dia</th>
                <th class="col-center">Est. Disponível</th>
                <th class="col-center">Falta Produzir</th>
                <th class="col-center">Já no PMP</th>
                <th class="col-center">Ação PCP</th>
              </tr>
            </thead>
            <tbody>
              ${visItems.length ? visItems.map(it => {
                const needCls = it.needProduce > 0 ? 'log-row-urgent' : '';
                const canBatch = Boolean(it.produto && !it.isAccessory);
                return `<tr class="${needCls}">
                  <td class="col-center"><span class="muted">${escHtml(it.cod)}</span></td>
                  <td><b>${escHtml(it.nome)}</b>${it.isAccessory ? ' <span class="qa-pmp-tag">Acessório</span>' : ''}</td>
                  <td><div class="log-cli-break">${it.clients.map(cl => `<span>${escHtml(cl.clientName)} <b>(${logFmtQty(cl.qty)})</b></span>`).join('')}</div></td>
                  <td class="col-center"><b class="log-qty-strong">${logFmtQty(it.qtyDay)}</b></td>
                  <td class="col-center">${logFmtQty(it.stockBefore)}</td>
                  <td class="col-center">${it.needProduce > 0
                    ? `<span class="bo-bal-pill neg">PRODUZIR ${logFmtQty(it.needProduce)}</span>`
                    : '<span class="bo-bal-pill pos">OK (0)</span>'}</td>
                  <td class="col-center">${it.plannedPmp > 0 ? `<span class="qa-status-pill warn">${logFmtQty(it.plannedPmp)} un.</span>` : '<span class="muted">—</span>'}</td>
                  <td class="col-center">${canBatch && it.needProduce > 0
                    ? `<button type="button" class="primary qa-edit-btn log-mk-batch" data-logprod="${escHtml(it.produto)}">+ Batelada</button>`
                    : '<span class="muted">—</span>'}</td>
                </tr>`;
              }).join('') : '<tr><td colspan="8" class="empty-table-msg">Nenhum item em falta neste dia (tudo coberto pelo estoque).</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    }).join('');

    wrap.querySelectorAll('.log-mk-batch').forEach(btn => {
      btn.onclick = () => logOpenQuickBatch(btn.dataset.logprod);
    });
  }

  function logRenderSkuSummaryView() {
    const st = logEnsureState();
    const tbody = $('logSkuSummaryBody');
    if (!tbody) return;
    const q = norm($('logSkuSearch')?.value || '');
    const pmpMaps = logOpenPmpUnitsBySku();

    const rows = Object.values(st.materials).map(mat => {
      let schedQty = 0;
      let unschedQty = 0;
      let firstDate = '';
      const buyers = [];
      st.clients.forEach(c => {
        const sc = logGetSchedule(c.key);
        if (sc.status === 'Expedido') return;
        const it = c.items.find(x => x.matKey === mat.key);
        if (!it) return;
        if (sc.shipDate) {
          schedQty += it.qty;
          if (!firstDate || sc.shipDate < firstDate) firstDate = sc.shipDate;
        } else {
          unschedQty += it.qty;
        }
        buyers.push({ name: c.clientName, qty: it.qty, date: sc.shipDate });
      });
      const deficitTotal = mat.isAccessory ? 0 : Math.max(0, -mat.minEst);
      const plannedPmp = logFindPlannedQty(mat, pmpMaps);
      return { mat, schedQty, unschedQty, firstDate, buyers, deficitTotal, plannedPmp };
    }).filter(r => {
      if (!q) return true;
      return norm(`${r.mat.cod} ${r.mat.nome} ${r.mat.produto} ${r.buyers.map(b => b.name).join(' ')}`).includes(q);
    }).sort((a, b) => {
      if ((b.deficitTotal > 0 ? 1 : 0) !== (a.deficitTotal > 0 ? 1 : 0)) return b.deficitTotal - a.deficitTotal;
      const fa = a.firstDate || '9999-99-99', fb = b.firstDate || '9999-99-99';
      if (fa !== fb) return fa.localeCompare(fb);
      return b.mat.totalOrdered - a.mat.totalOrdered;
    });

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-table-msg">Nenhum SKU encontrado.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(r => {
      const m = r.mat;
      return `<tr class="${r.deficitTotal > 0 ? 'log-row-neg' : ''}">
        <td class="col-center"><span class="muted">${escHtml(m.cod)}</span></td>
        <td><b>${escHtml(m.nome)}</b></td>
        <td class="col-center">${r.firstDate ? `<span class="qa-lot-pill">${logFmtDateBR(r.firstDate)}</span>` : '<span class="qa-lot-empty">A definir</span>'}</td>
        <td class="col-center"><b>${logFmtQty(m.totalOrdered)}</b></td>
        <td class="col-center">${logFmtQty(r.schedQty)}</td>
        <td class="col-center">${logFmtQty(r.unschedQty)}</td>
        <td class="col-center">${logFmtQty(m.physicalStock)}</td>
        <td class="col-center">${r.deficitTotal > 0 ? `<span class="bo-bal-pill neg">-${logFmtQty(r.deficitTotal)}</span>` : '<span class="bo-bal-pill pos">OK</span>'}</td>
        <td><div class="log-cli-break">${r.buyers.map(b => `<span>${escHtml(b.name)} <b>(${logFmtQty(b.qty)}${b.date ? ' • ' + logFmtDateBR(b.date).slice(0, 5) : ''})</b></span>`).join('')}</div></td>
      </tr>`;
    }).join('');
  }

  function logExportAgendaCsv() {
    const days = logComputeDailyWaterfall();
    const header = ['Dia de Saída', 'Cód.', 'Material / SKU', 'Saída no Dia', 'Estoque Disponível', 'Falta Produzir', 'Já no PMP', 'Clientes'];
    const lines = [header.join(';')];
    days.forEach(d => {
      const dLabel = d.isUnscheduled ? 'Sem Data Definida' : logFmtDateBR(d.date);
      d.items.forEach(it => {
        lines.push([
          dLabel,
          it.cod,
          it.nome,
          logFmtQty(it.qtyDay),
          logFmtQty(it.stockBefore),
          logFmtQty(it.needProduce),
          logFmtQty(it.plannedPmp),
          it.clients.map(c => `${c.clientName} (${logFmtQty(c.qty)})`).join(' | ')
        ].map(escCsv).join(';'));
      });
    });
    downloadTextFile(`Logistica_Programacao_Saidas_${logTodayIso(0)}.csv`, '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
  }

  function logPrintAgendaPdf() {
    const st = logEnsureState();
    const days = logComputeDailyWaterfall().filter(d => !d.isUnscheduled);
    if (!days.length) {
      alert('Defina a Data de Saída de pelo menos um cliente antes de imprimir a programação de expedição.');
      return;
    }
    const logoSrc = typeof CTEC_LOGO_BASE64 === 'string' && CTEC_LOGO_BASE64.startsWith('data:image') ? CTEC_LOGO_BASE64 : '';
    const w = window.open('', '_blank', 'width=1180,height=820');
    if (!w) { alert('Permita pop-ups para imprimir/salvar o PDF.'); return; }

    const blocksHtml = days.map(d => `
      <div class="day">
        <div class="day-hdr">
          <div><b>${logFmtDateBR(d.date)} — ${logWeekdayLabel(d.date)}</b> (${d.entries.length} cliente(s): ${d.entries.map(e => escHtml(e.client.clientName)).join(', ')})</div>
          <div>${d.deficitCount > 0 ? `<span class="bad">PRODUZIR: ${d.deficitCount} SKU(s) / ${logFmtQty(d.totalProduceUnits)} un.</span>` : '<span class="ok">100% em estoque</span>'}</div>
        </div>
        <table>
          <thead><tr><th>Cód.</th><th style="text-align:left">Material / SKU</th><th style="text-align:left">Clientes</th><th>Saída</th><th>Est. Disp.</th><th>Falta Produzir</th><th>Já no PMP</th></tr></thead>
          <tbody>
            ${d.items.map(it => `<tr class="${it.needProduce > 0 ? 'urg' : ''}">
              <td class="c">${escHtml(it.cod)}</td>
              <td><b>${escHtml(it.nome)}</b></td>
              <td>${it.clients.map(c => `${escHtml(c.clientName)} (${logFmtQty(c.qty)})`).join(' • ')}</td>
              <td class="c"><b>${logFmtQty(it.qtyDay)}</b></td>
              <td class="c">${logFmtQty(it.stockBefore)}</td>
              <td class="c">${it.needProduce > 0 ? `<b class="bad">PRODUZIR ${logFmtQty(it.needProduce)}</b>` : 'OK'}</td>
              <td class="c">${it.plannedPmp > 0 ? logFmtQty(it.plannedPmp) : '—'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`).join('');

    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Alinhamento PCP × Expedição — Grupo C-TEC</title>
    <style>
      body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:18px;font-size:11px}
      .hdr{display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #d71920;padding-bottom:10px;margin-bottom:14px}
      .hdr-l{display:flex;align-items:center;gap:12px}
      .hdr img{height:40px}
      .hdr h1{margin:0;font-size:17px}
      .hdr p{margin:2px 0 0;color:#475569}
      .day{margin-bottom:16px;page-break-inside:avoid}
      .day-hdr{background:#181c24;color:#fff;padding:8px 10px;display:flex;justify-content:space-between;border-radius:6px 6px 0 0;font-size:11.5px}
      table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #cbd5e1;padding:5px 6px}
      th{background:#f1f5f9;font-size:10px;text-transform:uppercase}
      td.c{text-align:center}
      tr.urg td{background:#fef2f2}
      .bad{color:#dc2626;font-weight:800}
      .ok{color:#16a34a;font-weight:800}
      @media print{@page{size:landscape;margin:10mm} body{margin:0}}
    </style></head><body>
      <div class="hdr">
        <div class="hdr-l">${logoSrc ? `<img src="${logoSrc}">` : ''}<div><h1>Programação de Expedição × Necessidade de Produção</h1><p>Base CIGAM: ${escHtml(st.sourceFile || '—')} (${escHtml(st.updatedAt || '')})</p></div></div>
        <div style="text-align:right;color:#475569">Emitido em ${new Date().toLocaleString('pt-BR')}</div>
      </div>
      ${blocksHtml}
      <script>window.onload=function(){setTimeout(function(){window.print()},250)}</script>
    </body></html>`);
    w.document.close();
  }

  function logSetView(view) {
    logActiveView = view;
    document.querySelectorAll('#logistica [data-logview]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.logview === view);
    });
    document.querySelectorAll('#logistica .log-view').forEach(sec => {
      sec.classList.toggle('active', sec.id === 'log_view_' + view);
    });
    renderLogistics();
  }

  function renderLogistics() {
    if (!$('logistica')) return;
    logEnsureState();
    const days = logComputeDailyWaterfall();
    logRenderKpisAndHero(days);
    if (logActiveView === 'clientes') logRenderClientsView();
    else if (logActiveView === 'agenda') logRenderAgendaView(days);
    else if (logActiveView === 'skus') logRenderSkuSummaryView();
  }

  function wireLogisticsModule() {
    if (window.__pcpLogWired) return;
    if (!$('logistica')) return;
    window.__pcpLogWired = true;

    document.querySelectorAll('#logistica [data-logview]').forEach(btn => {
      btn.onclick = () => logSetView(btn.dataset.logview);
    });
    document.querySelectorAll('#logistica [data-logbucket]').forEach(btn => {
      btn.onclick = () => {
        logClientBucket = btn.dataset.logbucket;
        document.querySelectorAll('#logistica [data-logbucket]').forEach(x => x.classList.toggle('active', x === btn));
        logRenderClientsView();
      };
    });

    if ($('logSearch')) $('logSearch').oninput = logRenderClientsView;
    if ($('logOnlyDeficit')) $('logOnlyDeficit').onchange = logRenderClientsView;
    if ($('logAgendaOnlyNeed')) $('logAgendaOnlyNeed').onchange = () => logRenderAgendaView(logComputeDailyWaterfall());
    if ($('logAgendaIncludeUnsched')) $('logAgendaIncludeUnsched').onchange = () => logRenderAgendaView(logComputeDailyWaterfall());
    if ($('logAgendaSearch')) $('logAgendaSearch').oninput = () => logRenderAgendaView(logComputeDailyWaterfall());
    if ($('logSkuSearch')) $('logSkuSearch').oninput = logRenderSkuSummaryView;
    if ($('logExportCsv')) $('logExportCsv').onclick = logExportAgendaCsv;
    if ($('logPrintPdf')) $('logPrintPdf').onclick = logPrintAgendaPdf;

    if ($('logPdfImport')) {
      $('logPdfImport').onchange = async e => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          if ($('logImportMsg')) $('logImportMsg').textContent = 'Lendo PDF do CIGAM...';
          if (typeof window.importPDF === 'function') {
            await window.importPDF(f);
            if ($('logImportMsg')) $('logImportMsg').textContent = `✓ ${f.name} importado com sucesso!`;
          }
        } catch (err) {
          console.error(err);
          if ($('logImportMsg')) $('logImportMsg').textContent = 'Erro ao importar PDF: ' + err.message;
        }
        e.target.value = '';
      };
    }

    // KPI cards clicaveis para navegacao rapida
    if ($('logCardUnsched')) $('logCardUnsched').onclick = () => { logClientBucket = 'UNSCHEDULED'; document.querySelectorAll('#logistica [data-logbucket]').forEach(x => x.classList.toggle('active', x.dataset.logbucket === 'UNSCHEDULED')); logSetView('clientes'); };
    if ($('logCardSched')) $('logCardSched').onclick = () => { logClientBucket = 'SCHEDULED'; document.querySelectorAll('#logistica [data-logbucket]').forEach(x => x.classList.toggle('active', x.dataset.logbucket === 'SCHEDULED')); logSetView('clientes'); };
    if ($('logCardDeficit')) $('logCardDeficit').onclick = () => { if ($('logAgendaOnlyNeed')) $('logAgendaOnlyNeed').checked = true; logSetView('agenda'); };
  }

  window.syncLogisticsFromPdfLines = syncLogisticsFromPdfLines;
  window.renderLogistics = renderLogistics;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireLogisticsModule);
  } else {
    wireLogisticsModule();
  }
})();
