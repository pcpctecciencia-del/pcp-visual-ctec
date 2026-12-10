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

  const LOG_STATUSES = ['A Definir', 'Programado', 'Separando', 'Pronto p/ Carga', 'Faturado'];
  let logActiveView = 'clientes'; // 'clientes' | 'semanal' | 'agenda' | 'skus' | 'faturados'
  let logClientBucket = 'UNSCHEDULED'; // 'UNSCHEDULED' | 'SCHEDULED' | 'ALL'
  let logExpandedClients = new Set();
  let logExpandedInvoiced = new Set();
  let logExpandedWeekLoads = new Set();
  let logSelectedWeek = '';

  function logIsInvoicedStatus(status) {
    return status === 'Faturado' || status === 'Expedido';
  }

  function logEnsureState() {
    if (!OPS.logistics || typeof OPS.logistics !== 'object') {
      OPS.logistics = {
        sourceFile: '',
        updatedAt: '',
        clients: [],
        materials: {},
        schedules: {},
        invoiced: []
      };
    }
    if (!Array.isArray(OPS.logistics.clients)) OPS.logistics.clients = [];
    if (!OPS.logistics.materials || typeof OPS.logistics.materials !== 'object') OPS.logistics.materials = {};
    if (!OPS.logistics.schedules || typeof OPS.logistics.schedules !== 'object') OPS.logistics.schedules = {};
    if (!Array.isArray(OPS.logistics.invoiced)) OPS.logistics.invoiced = [];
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

  function logBrDateToIso(str) {
    const m = String(str || '').match(/(\d{2})\/(\d{2})\/(\d{2,4})/);
    if (!m) return '';
    const yr = m[3].length === 2 ? ('20' + m[3]) : m[3];
    return `${yr}-${m[2]}-${m[1]}`;
  }

  function logIsoWeekFromDate(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return '';
    const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + 4 - (dt.getUTCDay() || 7));
    const yrStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((dt - yrStart) / 86400000) + 1) / 7);
    return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function logCurrentIsoWeek() {
    return logIsoWeekFromDate(logTodayIso(0));
  }

  function logWeekDates(isoWeek, count = 6) {
    const m = String(isoWeek || '').match(/^(\d{4})-W(\d{2})$/);
    if (!m) return [];
    const y = Number(m[1]);
    const w = Number(m[2]);
    const jan4 = new Date(Date.UTC(y, 0, 4));
    const day = jan4.getUTCDay() || 7;
    const mon = new Date(jan4);
    mon.setUTCDate(jan4.getUTCDate() - day + 1 + (w - 1) * 7);
    return Array.from({ length: count }, (_, i) => {
      const dt = new Date(mon);
      dt.setUTCDate(mon.getUTCDate() + i);
      return dt.toISOString().slice(0, 10);
    });
  }

  function logShiftIsoWeek(isoWeek, deltaWeeks) {
    const dates = logWeekDates(isoWeek || logCurrentIsoWeek(), 1);
    if (!dates.length) return logCurrentIsoWeek();
    const [y, m, d] = dates[0].split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + (deltaWeeks * 7));
    return logIsoWeekFromDate(dt.toISOString().slice(0, 10));
  }

  function logFormatWeekRange(isoWeek) {
    const dates = logWeekDates(isoWeek, 6);
    if (!dates.length) return isoWeek || '';
    const m = String(isoWeek).match(/^(\d{4})-W(\d{2})$/);
    const wkLabel = m ? `Semana ${Number(m[2])}/${m[1]}` : isoWeek;
    return `${wkLabel} • ${logFmtDateBR(dates[0]).slice(0, 5)} a ${logFmtDateBR(dates[5]).slice(0, 5)}`;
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
    const prevClients = Array.isArray(st.clients) ? st.clients.slice() : [];
    const parsed = parseLogisticsFromPdfLines(pdfLines);
    const nowLabel = dtStr || new Date().toLocaleString('pt-BR');
    const nowTs = Date.now();
    const newClientMap = new Map(parsed.clients.map(c => [c.key, c]));
    let autoInvoicedCount = 0;

    // Detectar automaticamente clientes/pedidos que sairam do relatorio CIGAM (= Faturados / Baixados)
    if (prevClients.length > 0 && parsed.clients.length > 0) {
      prevClients.forEach(prev => {
        const next = newClientMap.get(prev.key);
        const prevSc = st.schedules[prev.key];
        const wasManualInv = Boolean(prevSc && logIsInvoicedStatus(prevSc.status));

        if (!next) {
          // Cliente inteiro saiu do relatorio CIGAM -> Faturado
          st.invoiced.unshift({
            id: `${prev.key}|${(prev.pedidos || []).join(',')}|${nowTs}`,
            clientKey: prev.key,
            clientCode: prev.clientCode || '',
            clientName: prev.clientName || '',
            pedidos: Array.isArray(prev.pedidos) ? prev.pedidos.slice() : [],
            items: (prev.items || []).map(it => ({
              cod: it.cod,
              nome: it.nome,
              qty: it.qty,
              pedidos: Array.isArray(it.pedidos) ? it.pedidos.slice() : []
            })),
            totalUnits: Number(prev.totalUnits) || 0,
            shipDate: prevSc?.shipDate || '',
            note: prevSc?.note || '',
            invoicedAt: prevSc?.invoicedAt || nowLabel,
            invoicedDateIso: prevSc?.invoicedDateIso || logTodayIso(0),
            invoicedTs: nowTs,
            invoicedBy: wasManualInv ? 'Manual → Confirmado CIGAM' : 'Automático (CIGAM)',
            sourceFile: fileName || '',
            partial: false
          });
          // Limpar agendamento antigo para que um futuro pedido deste cliente inicie zerado
          delete st.schedules[prev.key];
          autoInvoicedCount++;
          return;
        }

        // Cliente continua no PDF: verificar se algum pedido especifico dele foi faturado (baixa parcial)
        const nextPedSet = new Set(next.pedidos || []);
        const removedPeds = (prev.pedidos || []).filter(p => !nextPedSet.has(p));
        if (removedPeds.length > 0) {
          const removedSet = new Set(removedPeds);
          const nextItemByMat = new Map((next.items || []).map(it => [it.matKey, it]));
          const removedItems = [];
          (prev.items || []).forEach(it => {
            const peds = it.pedidos || [];
            const hadRemoved = peds.some(p => removedSet.has(p));
            if (!hadRemoved) return;
            const stillHas = peds.some(p => !removedSet.has(p));
            let qRemoved = Number(it.qty) || 0;
            if (stillHas) {
              const nextIt = nextItemByMat.get(it.matKey);
              qRemoved = Math.max(0, Math.round(((Number(it.qty) || 0) - (Number(nextIt?.qty) || 0)) * 1000) / 1000);
            }
            if (qRemoved > 0) {
              removedItems.push({
                cod: it.cod,
                nome: it.nome,
                qty: qRemoved,
                pedidos: peds.filter(p => removedSet.has(p))
              });
            }
          });
          const totalRemovedUnits = Math.round(removedItems.reduce((s, it) => s + (Number(it.qty) || 0), 0) * 1000) / 1000;
          st.invoiced.unshift({
            id: `${prev.key}|${removedPeds.join(',')}|${nowTs}`,
            clientKey: prev.key,
            clientCode: prev.clientCode || '',
            clientName: prev.clientName || '',
            pedidos: removedPeds,
            items: removedItems,
            totalUnits: totalRemovedUnits,
            shipDate: prevSc?.shipDate || '',
            note: prevSc?.note || '',
            invoicedAt: nowLabel,
            invoicedDateIso: logTodayIso(0),
            invoicedTs: nowTs,
            invoicedBy: 'Automático (CIGAM • Parcial)',
            sourceFile: fileName || '',
            partial: true
          });
          autoInvoicedCount++;
        }

        // Se estava marcado manualmente como Faturado nos pedidos antigos, mas chegou um pedido NOVO no PDF, reabrir automaticamente
        if (wasManualInv) {
          const oldInvPeds = new Set(Array.isArray(prevSc.invoicedPedidos) ? prevSc.invoicedPedidos : (prev.pedidos || []));
          const hasBrandNewOrder = (next.pedidos || []).some(p => !oldInvPeds.has(p));
          if (hasBrandNewOrder) {
            st.schedules[prev.key] = {
              shipDate: '',
              status: 'A Definir',
              note: prevSc?.note || '',
              updatedAt: nowTs
            };
          }
        }
      });

      // Manter historico de ate 500 faturamentos (varios meses de programacao semanal preservados)
      if (st.invoiced.length > 500) {
        st.invoiced = st.invoiced.slice(0, 500);
      }
    }

    st.sourceFile = fileName || '';
    st.updatedAt = nowLabel;
    st.clients = parsed.clients;
    st.materials = parsed.materials;

    // Limpar agendamentos muito antigos (> 45 dias) que nao estao mais no PDF
    const activeKeys = new Set(parsed.clients.map(c => c.key));
    const cutoff = nowTs - 45 * 24 * 60 * 60 * 1000;
    Object.keys(st.schedules).forEach(k => {
      if (!activeKeys.has(k) && Number(st.schedules[k]?.updatedAt || 0) < cutoff) {
        delete st.schedules[k];
      }
    });
    return { ...parsed.stats, invoiced: autoInvoicedCount };
  }

  function logGetSchedule(clientKey) {
    const st = logEnsureState();
    const rec = st.schedules[clientKey];
    if (!rec || typeof rec !== 'object') {
      return { shipDate: '', status: 'A Definir', note: '', invoicedAt: '', invoicedDateIso: '', invoicedPedidos: [] };
    }
    const rawStatus = String(rec.status || (rec.shipDate ? 'Programado' : 'A Definir'));
    return {
      shipDate: String(rec.shipDate || ''),
      status: rawStatus === 'Expedido' ? 'Faturado' : rawStatus,
      note: String(rec.note || ''),
      invoicedAt: String(rec.invoicedAt || ''),
      invoicedDateIso: String(rec.invoicedDateIso || ''),
      invoicedPedidos: Array.isArray(rec.invoicedPedidos) ? rec.invoicedPedidos : []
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
    if (patch.status !== undefined) {
      if (logIsInvoicedStatus(patch.status)) {
        const cli = st.clients.find(c => c.key === clientKey);
        next.status = 'Faturado';
        next.invoicedAt = next.invoicedAt || new Date().toLocaleString('pt-BR');
        next.invoicedDateIso = next.invoicedDateIso || logTodayIso(0);
        next.invoicedPedidos = cli ? (cli.pedidos || []).slice() : (next.invoicedPedidos || []);
      } else {
        next.invoicedAt = '';
        next.invoicedDateIso = '';
        next.invoicedPedidos = [];
      }
    }
    st.schedules[clientKey] = next;
    save();
    renderLogistics();
  }

  function logMarkInvoiced(clientKey, invoiced) {
    const st = logEnsureState();
    const cur = logGetSchedule(clientKey);
    if (invoiced) {
      logUpdateSchedule(clientKey, { status: 'Faturado' });
    } else {
      logUpdateSchedule(clientKey, { status: cur.shipDate ? 'Programado' : 'A Definir' });
    }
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

    // Agrupar clientes por data de saida.
    // Se um cliente do PDF atual ja foi marcado manualmente como Faturado,
    // descontamos suas unidades do estoque fisico (pois ja sairam do galpao) e o tiramos da fila aberta.
    const dayMap = new Map();
    const unscheduledClients = [];

    st.clients.forEach(c => {
      const sc = logGetSchedule(c.key);
      if (logIsInvoicedStatus(sc.status)) {
        (c.items || []).forEach(it => {
          if (runningStock[it.matKey] !== undefined) {
            runningStock[it.matKey] = Math.max(0, Math.round((runningStock[it.matKey] - (Number(it.qty) || 0)) * 1000) / 1000);
          }
        });
        return;
      }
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
    let openClientsCount = 0;
    let scheduledCount = 0;
    let unscheduledCount = 0;
    let manualInvoicedCount = 0;
    let openUnits = 0;
    const openMatKeys = new Set();

    st.clients.forEach(c => {
      const sc = logGetSchedule(c.key);
      if (logIsInvoicedStatus(sc.status)) {
        manualInvoicedCount++;
        return;
      }
      openClientsCount++;
      openUnits += Number(c.totalUnits) || 0;
      (c.items || []).forEach(it => openMatKeys.add(it.matKey));
      if (sc.shipDate) scheduledCount++;
      else unscheduledCount++;
    });

    const autoInvoicedCount = (st.invoiced || []).length;
    const totalInvoicedCount = manualInvoicedCount + autoInvoicedCount;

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

    if ($('logKpiClients')) $('logKpiClients').textContent = openClientsCount.toLocaleString('pt-BR');
    if ($('logKpiClientsSub')) $('logKpiClientsSub').textContent = `${openMatKeys.size} SKUs • ${logFmtQty(openUnits)} un. em aberto`;
    if ($('logKpiUnsched')) $('logKpiUnsched').textContent = unscheduledCount.toLocaleString('pt-BR');
    if ($('logKpiSched')) $('logKpiSched').textContent = scheduledCount.toLocaleString('pt-BR');
    if ($('logKpiSchedSub')) $('logKpiSchedSub').textContent = 'Com dia de saída definido';
    if ($('logKpiDeficit')) $('logKpiDeficit').textContent = scheduledDeficitSkus.size.toLocaleString('pt-BR');
    if ($('logKpiDeficitSub')) {
      $('logKpiDeficitSub').textContent = scheduledDeficitSkus.size > 0
        ? `~${Math.round(scheduledProduceKg).toLocaleString('pt-BR')} kg p/ saídas agendadas (${allDeficitSkus} no geral)`
        : `${allDeficitSkus} SKU(s) com saldo negativo no relatório`;
    }
    if ($('logKpiInvoiced')) $('logKpiInvoiced').textContent = totalInvoicedCount.toLocaleString('pt-BR');
    if ($('logKpiInvoicedSub')) {
      $('logKpiInvoicedSub').textContent = manualInvoicedCount
        ? `${manualInvoicedCount} manual(is) • ${autoInvoicedCount} baixado(s) no CIGAM`
        : `${autoInvoicedCount} baixado(s) automaticamente no CIGAM`;
    }

    if ($('logCountUnsched')) $('logCountUnsched').textContent = unscheduledCount;
    if ($('logCountSched')) $('logCountSched').textContent = scheduledCount;
    if ($('logCountAll')) $('logCountAll').textContent = openClientsCount;
    if ($('logCountInvoiced')) $('logCountInvoiced').textContent = totalInvoicedCount;
    if ($('logCountWeek')) {
      const wk = logSelectedWeek || logCurrentIsoWeek();
      const wkCount = logCollectAllScheduledHistory().filter(e => e.isoWeek === wk).length;
      $('logCountWeek').textContent = wkCount;
    }

    if ($('logHeroMeta')) {
      if (st.sourceFile) {
        const dotCol = scheduledDeficitSkus.size > 0 ? '#f59e0b' : '#22c55e';
        $('logHeroMeta').innerHTML = `
          <span class="imp-meta-dot" style="background:${dotCol};box-shadow:0 0 0 4px ${dotCol}33"></span>
          <div>
            <small>Base CIGAM carregada</small>
            <b>${escHtml(st.sourceFile)}</b>
            <span>${escHtml(st.updatedAt || '')} • ${openClientsCount} abertos • ${scheduledCount} saídas • ${totalInvoicedCount} faturados</span>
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
        <p>Importe o relatório <b>Relação de Pedido/Material (PDF do CIGAM)</b> normalmente na aba <b>Importações CIGAM</b>. A leitura atualiza em conjunto o Estoque, a Dashboard e a Logística, agrupando automaticamente todos os SKUs de cada empresa para você definir o dia de saída.</p>
        <div style="margin-top:12px"><button type="button" id="logEmptyGoImport" class="primary bo-act-btn">Ir para Importações CIGAM</button></div>
      </div>`;
      const goBtn = $('logEmptyGoImport');
      if (goBtn) goBtn.onclick = () => { if (typeof panel === 'function') panel('importacoes'); };
      return;
    }

    const q = norm($('logSearch')?.value || '');
    const onlyDeficit = Boolean($('logOnlyDeficit')?.checked);

    let list = st.clients.filter(c => {
      const sc = logGetSchedule(c.key);
      // Pedidos ja marcados como Faturados saem automaticamente da fila em aberto (vao para a aba 4. Faturados)
      if (logIsInvoicedStatus(sc.status)) return false;
      if (logClientBucket === 'UNSCHEDULED' && sc.shipDate) return false;
      if (logClientBucket === 'SCHEDULED' && !sc.shipDate) return false;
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
      const isCollapsed = !logExpandedClients.has(c.key);
      const statusCls = logIsInvoicedStatus(sc.status) ? 'done' : sc.status === 'Pronto p/ Carga' ? 'ok' : sc.shipDate ? 'sched' : 'pend';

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
            <button type="button" class="log-inv-btn" data-loginvoice="${escHtml(c.key)}" title="Marcar como faturado e retirar da fila em aberto">✓ Faturado</button>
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
        if (logExpandedClients.has(k)) logExpandedClients.delete(k);
        else logExpandedClients.add(k);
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
    wrap.querySelectorAll('[data-loginvoice]').forEach(btn => {
      btn.onclick = () => logMarkInvoiced(btn.dataset.loginvoice, true);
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
      let manualInvQty = 0;
      let firstDate = '';
      const buyers = [];
      st.clients.forEach(c => {
        const sc = logGetSchedule(c.key);
        const it = c.items.find(x => x.matKey === mat.key);
        if (!it) return;
        if (logIsInvoicedStatus(sc.status)) {
          manualInvQty += it.qty;
          return;
        }
        if (sc.shipDate) {
          schedQty += it.qty;
          if (!firstDate || sc.shipDate < firstDate) firstDate = sc.shipDate;
        } else {
          unschedQty += it.qty;
        }
        buyers.push({ name: c.clientName, qty: it.qty, date: sc.shipDate });
      });
      const openOrdered = Math.round((schedQty + unschedQty) * 1000) / 1000;
      const openPhysical = Math.max(0, Math.round((Number(mat.physicalStock || 0) - manualInvQty) * 1000) / 1000);
      const deficitTotal = mat.isAccessory ? 0 : Math.max(0, Math.round((openOrdered - openPhysical) * 1000) / 1000);
      const plannedPmp = logFindPlannedQty(mat, pmpMaps);
      return { mat, schedQty, unschedQty, openOrdered, openPhysical, firstDate, buyers, deficitTotal, plannedPmp };
    }).filter(r => {
      if (r.openOrdered <= 0) return false;
      if (!q) return true;
      return norm(`${r.mat.cod} ${r.mat.nome} ${r.mat.produto} ${r.buyers.map(b => b.name).join(' ')}`).includes(q);
    }).sort((a, b) => {
      if ((b.deficitTotal > 0 ? 1 : 0) !== (a.deficitTotal > 0 ? 1 : 0)) return b.deficitTotal - a.deficitTotal;
      const fa = a.firstDate || '9999-99-99', fb = b.firstDate || '9999-99-99';
      if (fa !== fb) return fa.localeCompare(fb);
      return b.openOrdered - a.openOrdered;
    });

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-table-msg">Nenhum SKU em aberto encontrado.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(r => {
      const m = r.mat;
      return `<tr class="${r.deficitTotal > 0 ? 'log-row-neg' : ''}">
        <td class="col-center"><span class="muted">${escHtml(m.cod)}</span></td>
        <td><b>${escHtml(m.nome)}</b></td>
        <td class="col-center">${r.firstDate ? `<span class="qa-lot-pill">${logFmtDateBR(r.firstDate)}</span>` : '<span class="qa-lot-empty">A definir</span>'}</td>
        <td class="col-center"><b>${logFmtQty(r.openOrdered)}</b></td>
        <td class="col-center">${logFmtQty(r.schedQty)}</td>
        <td class="col-center">${logFmtQty(r.unschedQty)}</td>
        <td class="col-center">${logFmtQty(r.openPhysical)}</td>
        <td class="col-center">${r.deficitTotal > 0 ? `<span class="bo-bal-pill neg">-${logFmtQty(r.deficitTotal)}</span>` : '<span class="bo-bal-pill pos">OK</span>'}</td>
        <td><div class="log-cli-break">${r.buyers.map(b => `<span>${escHtml(b.name)} <b>(${logFmtQty(b.qty)}${b.date ? ' • ' + logFmtDateBR(b.date).slice(0, 5) : ''})</b></span>`).join('')}</div></td>
      </tr>`;
    }).join('');
  }

  function logCollectInvoicedEntries() {
    const st = logEnsureState();
    const list = [];

    // 1. Clientes marcados manualmente como Faturados que ainda constam no PDF atual
    st.clients.forEach(c => {
      const sc = logGetSchedule(c.key);
      if (!logIsInvoicedStatus(sc.status)) return;
      list.push({
        kind: 'MANUAL',
        id: 'manual|' + c.key,
        clientKey: c.key,
        clientCode: c.clientCode || '',
        clientName: c.clientName || '',
        pedidos: Array.isArray(c.pedidos) ? c.pedidos : [],
        items: Array.isArray(c.items) ? c.items : [],
        totalUnits: Number(c.totalUnits) || 0,
        shipDate: sc.shipDate || '',
        note: sc.note || '',
        invoicedAt: sc.invoicedAt || st.updatedAt || '',
        invoicedBy: 'Faturado (Manual — aguardando próximo PDF)',
        sourceFile: st.sourceFile || '',
        partial: false
      });
    });

    // 2. Pedidos baixados automaticamente ao sumirem do PDF CIGAM
    (st.invoiced || []).forEach(rec => {
      list.push({
        kind: 'CIGAM',
        id: rec.id || ('cigam|' + rec.clientKey + '|' + rec.invoicedAt),
        clientKey: rec.clientKey || '',
        clientCode: rec.clientCode || '',
        clientName: rec.clientName || '',
        pedidos: Array.isArray(rec.pedidos) ? rec.pedidos : [],
        items: Array.isArray(rec.items) ? rec.items : [],
        totalUnits: Number(rec.totalUnits) || 0,
        shipDate: rec.shipDate || '',
        note: rec.note || '',
        invoicedAt: rec.invoicedAt || '',
        invoicedBy: rec.invoicedBy || 'Automático (CIGAM)',
        sourceFile: rec.sourceFile || '',
        partial: Boolean(rec.partial)
      });
    });

    return list;
  }

  function logRenderInvoicedView() {
    const wrap = $('logInvoicedList');
    if (!wrap) return;
    const q = norm($('logInvSearch')?.value || '');
    const mode = $('logInvFilter')?.value || 'ALL';

    let entries = logCollectInvoicedEntries().filter(e => {
      if (mode === 'MANUAL' && e.kind !== 'MANUAL') return false;
      if (mode === 'CIGAM' && e.kind !== 'CIGAM') return false;
      if (q) {
        const hay = norm([
          e.clientCode,
          e.clientName,
          e.pedidos.join(' '),
          e.invoicedAt,
          e.invoicedBy,
          e.note,
          e.items.map(it => `${it.cod} ${it.nome}`).join(' ')
        ].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!entries.length) {
      wrap.innerHTML = `<div class="log-empty-card">
        <h3>Nenhum pedido faturado registrado</h3>
        <p>Quando um pedido for faturado no CIGAM e você importar o novo PDF em <b>Importações CIGAM</b>, ele sairá automaticamente da lista em aberto e aparecerá aqui. Você também pode clicar em <b>✓ Faturado</b> no card de qualquer cliente para dar baixa imediata.</p>
      </div>`;
      return;
    }

    wrap.innerHTML = entries.map(e => {
      const isCollapsed = !logExpandedInvoiced.has(e.id);
      const pillCls = e.kind === 'MANUAL' ? 'inv-manual' : 'inv-cigam';
      return `<div class="log-client-card status-invoiced">
        <div class="log-client-head">
          <div class="log-client-title">
            <div class="log-client-name-row">
              <button type="button" class="log-collapse-btn" data-loginvtoggle="${escHtml(e.id)}" title="Recolher / expandir itens">${isCollapsed ? '▸' : '▾'}</button>
              ${e.clientCode ? `<span class="log-code-tag">${escHtml(e.clientCode)}</span>` : ''}
              <b>${escHtml(e.clientName)}</b>
              <span class="log-alert-pill ${pillCls}">✓ ${escHtml(e.invoicedBy)}</span>
            </div>
            <div class="log-client-meta">
              <span>Pedidos: ${e.pedidos.map(p => `<b class="log-ped-chip">#${escHtml(p)}</b>`).join(' ') || '<span class="muted">—</span>'}</span>
              <span>• <b>${e.items.length}</b> SKU(s)</span>
              <span>• <b>${logFmtQty(e.totalUnits)}</b> un.</span>
              ${e.invoicedAt ? `<span>• Baixado em: <b>${escHtml(e.invoicedAt)}</b></span>` : ''}
              ${e.shipDate ? `<span>• Saída prevista: <b>${logFmtDateBR(e.shipDate)}</b></span>` : ''}
              ${e.note ? `<span>• Obs.: ${escHtml(e.note)}</span>` : ''}
            </div>
          </div>
          <div class="log-client-controls">
            ${e.kind === 'MANUAL'
              ? `<button type="button" class="log-reopen-btn" data-logreopen="${escHtml(e.clientKey)}" title="Voltar este pedido para a fila em aberto">↩ Reabrir pedido</button>`
              : `<button type="button" class="log-reopen-btn" data-loginvdel="${escHtml(e.id)}" title="Remover registro do histórico">Remover</button>`}
          </div>
        </div>
        <div class="log-client-body ${isCollapsed ? 'collapsed' : ''}">
          <table class="log-sku-table">
            <thead>
              <tr>
                <th class="col-center">Cód.</th>
                <th>Material / SKU</th>
                <th class="col-center">Pedido(s)</th>
                <th class="col-center">Qtd. Faturada</th>
              </tr>
            </thead>
            <tbody>
              ${e.items.length ? e.items.map(it => `<tr>
                <td class="col-center"><span class="muted">${escHtml(it.cod || '')}</span></td>
                <td><b>${escHtml(it.nome || '')}</b></td>
                <td class="col-center">${(it.pedidos || []).map(p => `<span class="log-ped-mini">#${escHtml(p)}</span>`).join(' ')}</td>
                <td class="col-center"><b class="log-qty-strong">${logFmtQty(it.qty)}</b></td>
              </tr>`).join('') : '<tr><td colspan="4" class="empty-table-msg">Sem detalhamento de itens.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    }).join('');

    wrap.querySelectorAll('[data-loginvtoggle]').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.loginvtoggle;
        if (logExpandedInvoiced.has(id)) logExpandedInvoiced.delete(id);
        else logExpandedInvoiced.add(id);
        logRenderInvoicedView();
      };
    });
    wrap.querySelectorAll('[data-logreopen]').forEach(btn => {
      btn.onclick = () => logMarkInvoiced(btn.dataset.logreopen, false);
    });
    wrap.querySelectorAll('[data-loginvdel]').forEach(btn => {
      btn.onclick = () => {
        const st = logEnsureState();
        st.invoiced = (st.invoiced || []).filter(x => (x.id || ('cigam|' + x.clientKey + '|' + x.invoicedAt)) !== btn.dataset.loginvdel);
        save();
        renderLogistics();
      };
    });
  }

  function logExportInvoicedCsv() {
    const entries = logCollectInvoicedEntries();
    if (!entries.length) {
      alert('Não há pedidos faturados registrados para exportar.');
      return;
    }
    const header = ['Baixado em', 'Origem', 'Cód. Cliente', 'Cliente', 'Pedidos', 'Saída Prevista', 'Obs.', 'Cód. SKU', 'Material / SKU', 'Qtd. Faturada'];
    const lines = [header.join(';')];
    entries.forEach(e => {
      (e.items.length ? e.items : [{ cod: '', nome: '', qty: e.totalUnits }]).forEach(it => {
        lines.push([
          e.invoicedAt,
          e.invoicedBy,
          e.clientCode,
          e.clientName,
          e.pedidos.join(' / '),
          e.shipDate ? logFmtDateBR(e.shipDate) : '',
          e.note,
          it.cod || '',
          it.nome || '',
          logFmtQty(it.qty)
        ].map(escCsv).join(';'));
      });
    });
    downloadTextFile(`Logistica_Pedidos_Faturados_${logTodayIso(0)}.csv`, '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
  }

  // Coletor unificado do historico semanal de cargas (Abertas agendadas + Faturadas manuais + Faturadas CIGAM)
  function logCollectAllScheduledHistory() {
    const st = logEnsureState();
    const list = [];

    const calcLoadKg = (items) => (items || []).reduce((sum, it) => {
      const mat = st.materials[it.matKey] || it;
      return sum + logEstimateItemKg(mat, Number(it.qty) || 0);
    }, 0);

    // 1) Clientes atualmente presentes no PDF CIGAM (com data definida OU ja marcados como Faturados)
    st.clients.forEach(c => {
      const sc = logGetSchedule(c.key);
      const isInv = logIsInvoicedStatus(sc.status);
      const effDate = sc.shipDate || (isInv ? (sc.invoicedDateIso || logBrDateToIso(sc.invoicedAt) || logTodayIso(0)) : '');
      if (!effDate) return;
      const isoWeek = logIsoWeekFromDate(effDate);
      if (!isoWeek) return;
      const deficitCount = isInv
        ? 0
        : (c.items || []).filter(it => !it.isAccessory && Number(st.materials[it.matKey]?.minEst ?? 0) < 0).length;
      list.push({
        id: (isInv ? 'wk_man|' : 'wk_open|') + c.key,
        kind: isInv ? 'MANUAL_INVOICED' : 'OPEN',
        isInvoiced: isInv,
        clientKey: c.key,
        clientCode: c.clientCode || '',
        clientName: c.clientName || '',
        pedidos: Array.isArray(c.pedidos) ? c.pedidos : [],
        items: Array.isArray(c.items) ? c.items : [],
        totalUnits: Number(c.totalUnits) || 0,
        loadKg: calcLoadKg(c.items),
        shipDate: sc.shipDate || '',
        effectiveDate: effDate,
        hasOriginalShipDate: Boolean(sc.shipDate),
        isoWeek,
        status: sc.status || 'Programado',
        note: sc.note || '',
        invoicedAt: sc.invoicedAt || '',
        invoicedBy: isInv ? 'Faturado (Manual)' : '',
        deficitCount
      });
    });

    // 2) Historico permanente de cargas ja baixadas automaticamente pelo CIGAM
    (st.invoiced || []).forEach(rec => {
      const effDate = rec.shipDate || rec.invoicedDateIso || logBrDateToIso(rec.invoicedAt);
      if (!effDate) return;
      const isoWeek = logIsoWeekFromDate(effDate);
      if (!isoWeek) return;
      list.push({
        id: 'wk_cigam|' + (rec.id || `${rec.clientKey}|${effDate}|${(rec.pedidos || []).join(',')}`),
        kind: 'CIGAM_INVOICED',
        isInvoiced: true,
        clientKey: rec.clientKey || '',
        clientCode: rec.clientCode || '',
        clientName: rec.clientName || '',
        pedidos: Array.isArray(rec.pedidos) ? rec.pedidos : [],
        items: Array.isArray(rec.items) ? rec.items : [],
        totalUnits: Number(rec.totalUnits) || 0,
        loadKg: calcLoadKg(rec.items),
        shipDate: rec.shipDate || '',
        effectiveDate: effDate,
        hasOriginalShipDate: Boolean(rec.shipDate),
        isoWeek,
        status: 'Faturado',
        note: rec.note || '',
        invoicedAt: rec.invoicedAt || '',
        invoicedBy: rec.invoicedBy || 'Automático (CIGAM)',
        deficitCount: 0
      });
    });

    return list;
  }

  function logGetActiveWeek() {
    if (!logSelectedWeek || !/^\d{4}-W\d{2}$/.test(logSelectedWeek)) {
      logSelectedWeek = logCurrentIsoWeek();
    }
    return logSelectedWeek;
  }

  function logRenderWeeklyScheduleView() {
    const wrap = $('logWeekDaysWrap');
    if (!wrap) return;
    const wk = logGetActiveWeek();
    if ($('logWeekSelect') && $('logWeekSelect').value !== wk) {
      $('logWeekSelect').value = wk;
    }
    if ($('logWeekRangeLabel')) {
      $('logWeekRangeLabel').textContent = logFormatWeekRange(wk);
    }

    const allLoads = logCollectAllScheduledHistory();

    // Pills rapidos de todas as semanas com cargas (para voltar ou avancar em 1 clique)
    const weekCounts = new Map();
    const curWk = logCurrentIsoWeek();
    weekCounts.set(curWk, 0);
    weekCounts.set(wk, 0);
    allLoads.forEach(e => {
      weekCounts.set(e.isoWeek, (weekCounts.get(e.isoWeek) || 0) + 1);
    });
    const sortedWeeks = [...weekCounts.keys()].sort();
    const pillsEl = $('logWeekQuickPills');
    if (pillsEl) {
      pillsEl.innerHTML = sortedWeeks.map(w => {
        const cnt = weekCounts.get(w) || 0;
        const m = w.match(/^(\d{4})-W(\d{2})$/);
        const shortLbl = m ? `Sem ${Number(m[2])}` : w;
        const isCur = w === curWk ? ' • Atual' : '';
        return `<button type="button" class="log-week-pill-btn ${w === wk ? 'active' : ''}" data-logwkjump="${escHtml(w)}">${escHtml(shortLbl)}${isCur} (${cnt})</button>`;
      }).join('');
      pillsEl.querySelectorAll('[data-logwkjump]').forEach(btn => {
        btn.onclick = () => {
          logSelectedWeek = btn.dataset.logwkjump;
          renderLogistics();
        };
      });
    }

    const q = norm($('logWeekSearch')?.value || '');
    const statusMode = $('logWeekStatusFilter')?.value || 'ALL';
    const sortByRoute = Boolean($('logWeekGroupRoute')?.checked);

    const weekAll = allLoads.filter(e => e.isoWeek === wk);
    const weekFiltered = weekAll.filter(e => {
      if (statusMode === 'OPEN' && e.isInvoiced) return false;
      if (statusMode === 'INVOICED' && !e.isInvoiced) return false;
      if (q) {
        const hay = norm([
          e.clientCode,
          e.clientName,
          e.note,
          e.pedidos.join(' '),
          e.status,
          e.invoicedBy,
          logFmtDateBR(e.effectiveDate),
          e.items.map(it => `${it.cod || ''} ${it.nome || ''}`).join(' ')
        ].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Resumo estatistico da semana selecionada
    const openCount = weekAll.filter(e => !e.isInvoiced).length;
    const invCount = weekAll.filter(e => e.isInvoiced).length;
    const totalUnits = weekAll.reduce((s, e) => s + (Number(e.totalUnits) || 0), 0);
    const totalKg = weekAll.reduce((s, e) => s + (Number(e.loadKg) || 0), 0);
    const pctDone = weekAll.length ? Math.round((invCount / weekAll.length) * 100) : 0;

    if ($('logWeekSummaryStrip')) {
      $('logWeekSummaryStrip').innerHTML = `
        <div class="log-week-stat"><small>Cargas na Semana</small><b>${weekAll.length}</b></div>
        <div class="log-week-stat warn"><small>Em Aberto / Programadas</small><b>${openCount}</b></div>
        <div class="log-week-stat good"><small>Já Faturadas (${pctDone}%)</small><b>${invCount}</b></div>
        <div class="log-week-stat"><small>Volume Total</small><b>${logFmtQty(totalUnits)} un.</b></div>
        <div class="log-week-stat"><small>Peso Estimado</small><b>~${Math.round(totalKg).toLocaleString('pt-BR')} kg</b></div>
      `;
    }

    // Montar dias da semana (Segunda a Sabado + Domingo se houver carga)
    const dates7 = logWeekDates(wk, 7);
    const sundayDate = dates7[6];
    const hasSunday = weekFiltered.some(e => e.effectiveDate === sundayDate);
    const displayDates = hasSunday ? dates7 : dates7.slice(0, 6);
    const todayIso = logTodayIso(0);
    const tomorrowIso = logTodayIso(1);

    wrap.innerHTML = displayDates.map(isoDate => {
      let dayLoads = weekFiltered.filter(e => e.effectiveDate === isoDate);
      if (sortByRoute) {
        dayLoads.sort((a, b) => {
          const ra = norm(a.note || 'zzzz');
          const rb = norm(b.note || 'zzzz');
          if (ra !== rb) return ra.localeCompare(rb, 'pt-BR');
          if (a.isInvoiced !== b.isInvoiced) return a.isInvoiced ? 1 : -1;
          return a.clientName.localeCompare(b.clientName, 'pt-BR');
        });
      } else {
        dayLoads.sort((a, b) => {
          if (a.isInvoiced !== b.isInvoiced) return a.isInvoiced ? 1 : -1;
          return a.clientName.localeCompare(b.clientName, 'pt-BR');
        });
      }

      const dayOpen = dayLoads.filter(x => !x.isInvoiced).length;
      const dayInv = dayLoads.filter(x => x.isInvoiced).length;
      const dayUnits = dayLoads.reduce((s, x) => s + (Number(x.totalUnits) || 0), 0);
      const dayKg = dayLoads.reduce((s, x) => s + (Number(x.loadKg) || 0), 0);
      const isToday = isoDate === todayIso;
      const isEmpty = dayLoads.length === 0;
      const allDone = !isEmpty && dayOpen === 0;

      const cardsHtml = isEmpty
        ? '<div class="log-wday-empty-msg">Nenhuma carga programada para este dia.</div>'
        : `<div class="log-wday-body">${dayLoads.map(e => {
            const isCollapsed = !logExpandedWeekLoads.has(e.id);
            const cardCls = e.isInvoiced ? 'status-invoiced' : (e.status === 'Pronto p/ Carga' ? 'status-ok' : 'status-sched');
            const badgeHtml = e.kind === 'CIGAM_INVOICED'
              ? `<span class="log-alert-pill inv-cigam">✓ ${escHtml(e.invoicedBy)}</span>`
              : e.kind === 'MANUAL_INVOICED'
                ? '<span class="log-alert-pill inv-manual">✓ Faturado (Manual)</span>'
                : (e.deficitCount > 0
                  ? `<span class="log-alert-pill bad">⚠ ${e.deficitCount} item(ns) saldo negativo</span>`
                  : '<span class="log-alert-pill ok">✓ Estoque cobre</span>');

            const controlsHtml = e.kind === 'OPEN'
              ? `<div class="log-client-controls">
                  <label class="log-ctrl-field">
                    <small>Dia de Saída</small>
                    <div class="log-date-group">
                      <input type="date" class="log-wk-date" data-logkey="${escHtml(e.clientKey)}" value="${escHtml(e.shipDate)}">
                      <button type="button" class="log-mini-day" data-logwkqdate="${escHtml(e.clientKey)}" data-qdate="${todayIso}">Hoje</button>
                      <button type="button" class="log-mini-day" data-logwkqdate="${escHtml(e.clientKey)}" data-qdate="${tomorrowIso}">Amanhã</button>
                    </div>
                  </label>
                  <label class="log-ctrl-field">
                    <small>Status</small>
                    <select class="log-wk-status" data-logkey="${escHtml(e.clientKey)}">
                      ${LOG_STATUSES.map(s => `<option value="${escHtml(s)}" ${e.status === s ? 'selected' : ''}>${escHtml(s)}</option>`).join('')}
                    </select>
                  </label>
                  <label class="log-ctrl-field log-note-field">
                    <small>Transportadora / Rota</small>
                    <input type="text" class="log-wk-note" data-logkey="${escHtml(e.clientKey)}" value="${escHtml(e.note)}" placeholder="Ex.: Aldori, rota 04...">
                  </label>
                  <button type="button" class="log-inv-btn" data-logwkinv="${escHtml(e.clientKey)}" title="Marcar como faturado (permanece neste histórico semanal)">✓ Faturado</button>
                </div>`
              : `<div class="log-client-controls">
                  ${e.invoicedAt ? `<span class="muted" style="font-size:12px">Baixado em <b>${escHtml(e.invoicedAt)}</b></span>` : ''}
                  ${e.kind === 'MANUAL_INVOICED'
                    ? `<button type="button" class="log-reopen-btn" data-logwkreopen="${escHtml(e.clientKey)}">↩ Reabrir</button>`
                    : ''}
                </div>`;

            return `<div class="log-client-card ${cardCls}">
              <div class="log-client-head">
                <div class="log-client-title">
                  <div class="log-client-name-row">
                    <button type="button" class="log-collapse-btn" data-logwktoggle="${escHtml(e.id)}" title="Recolher / expandir itens">${isCollapsed ? '▸' : '▾'}</button>
                    ${e.clientCode ? `<span class="log-code-tag">${escHtml(e.clientCode)}</span>` : ''}
                    <b>${escHtml(e.clientName)}</b>
                    ${e.note ? `<span class="log-route-pill">🚛 ${escHtml(e.note)}</span>` : ''}
                    ${badgeHtml}
                    ${!e.hasOriginalShipDate && e.isInvoiced ? '<span class="log-ped-mini" title="Faturado sem data de saída previamente definida">Faturado nesta data</span>' : ''}
                  </div>
                  <div class="log-client-meta">
                    <span>Pedidos: ${e.pedidos.map(p => `<b class="log-ped-chip">#${escHtml(p)}</b>`).join(' ') || '<span class="muted">—</span>'}</span>
                    <span>• <b>${e.items.length}</b> SKU(s)</span>
                    <span>• <b>${logFmtQty(e.totalUnits)}</b> un.</span>
                    ${e.loadKg > 0 ? `<span>• ~<b>${Math.round(e.loadKg).toLocaleString('pt-BR')} kg</b></span>` : ''}
                  </div>
                </div>
                ${controlsHtml}
              </div>
              <div class="log-client-body ${isCollapsed ? 'collapsed' : ''}">
                <table class="log-sku-table">
                  <thead>
                    <tr>
                      <th class="col-center">Cód.</th>
                      <th>Material / SKU</th>
                      <th class="col-center">Pedido(s)</th>
                      <th class="col-center">Quantidade</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${e.items.length ? e.items.map(it => `<tr>
                      <td class="col-center"><span class="muted">${escHtml(it.cod || '')}</span></td>
                      <td><b>${escHtml(it.nome || '')}</b></td>
                      <td class="col-center">${(it.pedidos || []).map(p => `<span class="log-ped-mini">#${escHtml(p)}</span>`).join(' ')}</td>
                      <td class="col-center"><b class="log-qty-strong">${logFmtQty(it.qty)}</b></td>
                    </tr>`).join('') : '<tr><td colspan="4" class="empty-table-msg">Sem detalhamento de itens.</td></tr>'}
                  </tbody>
                </table>
              </div>
            </div>`;
          }).join('')}</div>`;

      return `<div class="log-wday-section ${isEmpty ? 'empty' : ''} ${isToday ? 'today' : ''} ${allDone ? 'all-done' : ''}">
        <div class="log-wday-head">
          <div class="log-wday-head-left">
            <h3>${escHtml(logWeekdayLabel(isoDate))} • ${logFmtDateBR(isoDate)}</h3>
            ${isToday ? '<span class="log-wday-today-tag">HOJE</span>' : ''}
          </div>
          <div class="log-day-kpis">
            ${isEmpty
              ? '<span>0 cargas</span>'
              : `<span><b>${dayLoads.length}</b> carga(s)</span>
                 ${dayOpen > 0 ? `<span class="log-status-tag ready">${dayOpen} aberta(s)</span>` : ''}
                 ${dayInv > 0 ? `<span class="log-day-ok">✓ ${dayInv} faturada(s)</span>` : ''}
                 <span><b>${logFmtQty(dayUnits)}</b> un.</span>
                 ${dayKg > 0 ? `<span>~<b>${Math.round(dayKg).toLocaleString('pt-BR')} kg</b></span>` : ''}`}
          </div>
        </div>
        ${cardsHtml}
      </div>`;
    }).join('');

    wrap.querySelectorAll('[data-logwktoggle]').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.logwktoggle;
        if (logExpandedWeekLoads.has(id)) logExpandedWeekLoads.delete(id);
        else logExpandedWeekLoads.add(id);
        logRenderWeeklyScheduleView();
      };
    });
    wrap.querySelectorAll('.log-wk-date').forEach(inp => {
      inp.onchange = () => logUpdateSchedule(inp.dataset.logkey, { shipDate: inp.value });
    });
    wrap.querySelectorAll('[data-logwkqdate]').forEach(btn => {
      btn.onclick = () => logUpdateSchedule(btn.dataset.logwkqdate, { shipDate: btn.dataset.qdate });
    });
    wrap.querySelectorAll('.log-wk-status').forEach(sel => {
      sel.onchange = () => logUpdateSchedule(sel.dataset.logkey, { status: sel.value });
    });
    wrap.querySelectorAll('.log-wk-note').forEach(inp => {
      inp.onchange = () => logUpdateSchedule(inp.dataset.logkey, { note: inp.value.trim() });
    });
    wrap.querySelectorAll('[data-logwkinv]').forEach(btn => {
      btn.onclick = () => logMarkInvoiced(btn.dataset.logwkinv, true);
    });
    wrap.querySelectorAll('[data-logwkreopen]').forEach(btn => {
      btn.onclick = () => logMarkInvoiced(btn.dataset.logwkreopen, false);
    });
  }

  function logExportWeekCsv() {
    const wk = logGetActiveWeek();
    const loads = logCollectAllScheduledHistory()
      .filter(e => e.isoWeek === wk)
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || norm(a.note || 'zzzz').localeCompare(norm(b.note || 'zzzz')) || a.clientName.localeCompare(b.clientName, 'pt-BR'));
    if (!loads.length) {
      alert('Não há cargas registradas nesta semana para exportar.');
      return;
    }
    const header = ['Semana', 'Dia de Saída', 'Dia Semana', 'Transportadora / Rota', 'Status', 'Cód. Cliente', 'Cliente', 'Pedidos', 'Cód. SKU', 'Material / SKU', 'Quantidade', 'Baixado em'];
    const lines = [header.join(';')];
    loads.forEach(e => {
      (e.items.length ? e.items : [{ cod: '', nome: '', qty: e.totalUnits }]).forEach(it => {
        lines.push([
          wk,
          logFmtDateBR(e.effectiveDate),
          logWeekdayLabel(e.effectiveDate),
          e.note,
          e.isInvoiced ? (e.invoicedBy || 'Faturado') : e.status,
          e.clientCode,
          e.clientName,
          e.pedidos.join(' / '),
          it.cod || '',
          it.nome || '',
          logFmtQty(it.qty),
          e.invoicedAt || ''
        ].map(escCsv).join(';'));
      });
    });
    downloadTextFile(`Logistica_Programacao_${wk}.csv`, '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
  }

  function logPrintWeekPdf() {
    const wk = logGetActiveWeek();
    const loads = logCollectAllScheduledHistory()
      .filter(e => e.isoWeek === wk)
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || norm(a.note || 'zzzz').localeCompare(norm(b.note || 'zzzz')) || a.clientName.localeCompare(b.clientName, 'pt-BR'));
    if (!loads.length) {
      alert('Não há cargas registradas nesta semana para imprimir.');
      return;
    }
    const logoSrc = typeof CTEC_LOGO_BASE64 === 'string' && CTEC_LOGO_BASE64.startsWith('data:image') ? CTEC_LOGO_BASE64 : '';
    const w = window.open('', '_blank', 'width=1180,height=820');
    if (!w) { alert('Permita pop-ups para imprimir/salvar o PDF.'); return; }

    const dates = [...new Set(loads.map(x => x.effectiveDate))].sort();
    const blocksHtml = dates.map(dt => {
      const dayLoads = loads.filter(x => x.effectiveDate === dt);
      const dayUnits = dayLoads.reduce((s, x) => s + (Number(x.totalUnits) || 0), 0);
      const dayKg = dayLoads.reduce((s, x) => s + (Number(x.loadKg) || 0), 0);
      return `<div class="day">
        <div class="day-hdr">
          <div><b>${logWeekdayLabel(dt)} • ${logFmtDateBR(dt)}</b> (${dayLoads.length} carga(s))</div>
          <div>${logFmtQty(dayUnits)} un. • ~${Math.round(dayKg).toLocaleString('pt-BR')} kg</div>
        </div>
        <table>
          <thead><tr><th style="text-align:left">Rota / Transportadora</th><th style="text-align:left">Cliente</th><th>Pedidos</th><th>Situação</th><th>Qtd. Un.</th><th style="text-align:left">Itens / SKUs</th></tr></thead>
          <tbody>
            ${dayLoads.map(e => `<tr class="${e.isInvoiced ? 'inv' : ''}">
              <td><b>${escHtml(e.note || '—')}</b></td>
              <td><b>${escHtml(e.clientName)}</b>${e.clientCode ? ` <span class="m">(${escHtml(e.clientCode)})</span>` : ''}</td>
              <td class="c">${e.pedidos.map(p => '#' + escHtml(p)).join(', ')}</td>
              <td class="c">${e.isInvoiced ? '<b class="ok">FATURADO</b>' : escHtml(e.status)}</td>
              <td class="c"><b>${logFmtQty(e.totalUnits)}</b></td>
              <td>${e.items.map(it => `${escHtml(it.nome)} <b>(${logFmtQty(it.qty)})</b>`).join(' • ')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    }).join('');

    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Programação Semanal de Cargas — ${escHtml(wk)}</title>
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
      th,td{border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top}
      th{background:#f1f5f9;font-size:10px;text-transform:uppercase}
      td.c{text-align:center}
      tr.inv td{background:#f0fdf4}
      .ok{color:#15803d}
      .m{color:#64748b;font-size:10px}
      @media print{@page{size:landscape;margin:10mm} body{margin:0}}
    </style></head><body>
      <div class="hdr">
        <div class="hdr-l">${logoSrc ? `<img src="${logoSrc}">` : ''}<div><h1>Programação Semanal de Cargas — Logística</h1><p>${escHtml(logFormatWeekRange(wk))}</p></div></div>
        <div style="text-align:right;color:#475569">Emitido em ${new Date().toLocaleString('pt-BR')}</div>
      </div>
      ${blocksHtml}
      <script>window.onload=function(){setTimeout(function(){window.print()},250)}</script>
    </body></html>`);
    w.document.close();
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
    else if (logActiveView === 'semanal') logRenderWeeklyScheduleView();
    else if (logActiveView === 'agenda') logRenderAgendaView(days);
    else if (logActiveView === 'skus') logRenderSkuSummaryView();
    else if (logActiveView === 'faturados') logRenderInvoicedView();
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
    if ($('logWeekSelect')) {
      $('logWeekSelect').onchange = () => {
        if ($('logWeekSelect').value) {
          logSelectedWeek = $('logWeekSelect').value;
          renderLogistics();
        }
      };
    }
    if ($('logWeekPrev')) $('logWeekPrev').onclick = () => { logSelectedWeek = logShiftIsoWeek(logGetActiveWeek(), -1); renderLogistics(); };
    if ($('logWeekNext')) $('logWeekNext').onclick = () => { logSelectedWeek = logShiftIsoWeek(logGetActiveWeek(), 1); renderLogistics(); };
    if ($('logWeekCurrent')) $('logWeekCurrent').onclick = () => { logSelectedWeek = logCurrentIsoWeek(); renderLogistics(); };
    if ($('logWeekSearch')) $('logWeekSearch').oninput = logRenderWeeklyScheduleView;
    if ($('logWeekStatusFilter')) $('logWeekStatusFilter').onchange = logRenderWeeklyScheduleView;
    if ($('logWeekGroupRoute')) $('logWeekGroupRoute').onchange = logRenderWeeklyScheduleView;
    if ($('logWeekExportCsv')) $('logWeekExportCsv').onclick = logExportWeekCsv;
    if ($('logWeekPrintPdf')) $('logWeekPrintPdf').onclick = logPrintWeekPdf;

    if ($('logAgendaOnlyNeed')) $('logAgendaOnlyNeed').onchange = () => logRenderAgendaView(logComputeDailyWaterfall());
    if ($('logAgendaIncludeUnsched')) $('logAgendaIncludeUnsched').onchange = () => logRenderAgendaView(logComputeDailyWaterfall());
    if ($('logAgendaSearch')) $('logAgendaSearch').oninput = () => logRenderAgendaView(logComputeDailyWaterfall());
    if ($('logSkuSearch')) $('logSkuSearch').oninput = logRenderSkuSummaryView;
    if ($('logInvSearch')) $('logInvSearch').oninput = logRenderInvoicedView;
    if ($('logInvFilter')) $('logInvFilter').onchange = logRenderInvoicedView;
    if ($('logInvExportCsv')) $('logInvExportCsv').onclick = logExportInvoicedCsv;
    if ($('logExportCsv')) $('logExportCsv').onclick = logExportAgendaCsv;
    if ($('logPrintPdf')) $('logPrintPdf').onclick = logPrintAgendaPdf;

    if ($('logGoImport')) {
      $('logGoImport').onclick = () => {
        if (typeof panel === 'function') panel('importacoes');
      };
    }

    // KPI cards clicaveis para navegacao rapida
    if ($('logCardOpen')) $('logCardOpen').onclick = () => { logClientBucket = 'ALL'; document.querySelectorAll('#logistica [data-logbucket]').forEach(x => x.classList.toggle('active', x.dataset.logbucket === 'ALL')); logSetView('clientes'); };
    if ($('logCardUnsched')) $('logCardUnsched').onclick = () => { logClientBucket = 'UNSCHEDULED'; document.querySelectorAll('#logistica [data-logbucket]').forEach(x => x.classList.toggle('active', x.dataset.logbucket === 'UNSCHEDULED')); logSetView('clientes'); };
    if ($('logCardSched')) $('logCardSched').onclick = () => logSetView('semanal');
    if ($('logCardDeficit')) $('logCardDeficit').onclick = () => { if ($('logAgendaOnlyNeed')) $('logAgendaOnlyNeed').checked = true; logSetView('agenda'); };
    if ($('logCardInvoiced')) $('logCardInvoiced').onclick = () => logSetView('faturados');
  }

  window.syncLogisticsFromPdfLines = syncLogisticsFromPdfLines;
  window.renderLogistics = renderLogistics;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireLogisticsModule);
  } else {
    wireLogisticsModule();
  }
})();
