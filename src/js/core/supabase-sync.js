/**
 * Modulo de Autenticacao (Supabase Auth), Controle de Perfil (Admin / PCP2)
 * e Sincronizacao em Nuvem Multi-Usuario com Merge Inteligente Anti-Conflito (CAS + Broadcast).
 */
(function () {
  'use strict';

  const SUPABASE_URL = 'https://awfdugynqaowlrupddgu.supabase.co';
  const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF3ZmR1Z3lucWFvd2xydXBkZGd1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5NzAyNTcsImV4cCI6MjEwOTU0NjI1N30.eWLO-5Yda8krDSoQI3uvMeYY0qYB9RpKEZy8hYN86MY';
  const INTERNAL_DOMAIN = 'pcp.ctec.local';
  const STATE_ROW_ID = 'ctec_main';
  const REV_KEY = 'pcp_ctec_cloud_revision_v2';
  const CLIENT_ID = 'cli_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);

  let sbClient = null;
  let realtimeChannel = null;
  let broadcastChannel = null;
  let pollingInterval = null;

  // Estado de sessao (SOMENTE em memoria — exige login a cada abertura/atualizacao da pagina)
  let authSession = null;
  let authProfile = null; // { email, role, displayName, allowedTabs }

  // Estado de sincronizacao e controle de conflitos
  let isApplyingRemote = false;
  let isPushing = false;
  let pendingPush = false;
  let pushTimer = null;
  let retryTimer = null;
  let retryAttempts = 0;
  let initialPullDone = false;
  let deferredRemotePull = false;
  let localRevision = 0;
  let lastRemoteRow = null;

  // Rastreador de alteracoes locais desde a ultima revisao sincronizada (para merge sem sobrescrita)
  let syncedBatchMap = new Map(); // id -> JSON string
  let localDirtyBatchIds = new Set();
  let localDeletedBatches = {}; // id -> timestamp ms
  let localDirtyAreas = {
    dados: false,
    importacoes: false,
    mpsPlans: false,
    mp: false,
    ops: false
  };

  function isAutomatedTestEnv() {
    if (typeof window === 'undefined' || !window.location) return true;
    if (navigator.webdriver) return true;
    return false;
  }

  function getAccessToken() {
    return authSession?.access_token || '';
  }

  function getUserName() {
    return authProfile?.displayName || 'PCP C-TEC';
  }

  function isRestrictedUser() {
    return Boolean(authProfile && authProfile.role !== 'admin');
  }

  function isTabAllowed(tabId) {
    if (!authProfile) return false;
    const tabs = authProfile.allowedTabs || [];
    if (tabs.includes('*')) return true;
    return tabs.includes(tabId);
  }

  function ensureSupabaseClient() {
    if (sbClient) return sbClient;
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      throw new Error('Biblioteca Supabase não carregou. Verifique a conexão com a internet.');
    }
    // persistSession: false garante que TODA vez que abrir ou recarregar o sistema sera preciso digitar usuario e senha
    sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false
      }
    });
    sbClient.auth.onAuthStateChange((_event, session) => {
      if (session && session.access_token) {
        authSession = session;
      }
    });
    return sbClient;
  }

  function normalizeLoginEmail(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean) return '';
    if (clean.includes('@')) return clean;
    return clean.replace(/\s+/g, '') + '@' + INTERNAL_DOMAIN;
  }

  function parseProfileFromUser(user) {
    const appMeta = user?.app_metadata || {};
    const role = String(appMeta.role || 'pcp2').toLowerCase();
    const displayName = String(appMeta.display_name || (user?.email || '').split('@')[0] || 'PCP').toUpperCase();
    const allowedTabs = Array.isArray(appMeta.allowed_tabs)
      ? appMeta.allowed_tabs
      : (role === 'admin' ? ['*'] : ['dashboard', 'mps', 'semanal']);
    return {
      id: user?.id || '',
      email: user?.email || '',
      role,
      displayName,
      allowedTabs
    };
  }

  function setCloudStatus(state, text) {
    const dot = document.getElementById('cloudSyncDot');
    const lbl = document.getElementById('cloudSyncText');
    if (!dot || !lbl) return;
    const colors = {
      online: '#16a34a',
      syncing: '#eab308',
      remote: '#2563eb',
      error: '#dc2626',
      offline: '#9ca3af'
    };
    dot.style.background = colors[state] || colors.offline;
    lbl.textContent = text;
  }

  function formatShortTime(isoStr) {
    if (!isoStr) return '';
    try {
      return new Date(isoStr).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function readJsonStorage(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function applyBrandLogoToLogin() {
    const img = document.getElementById('authBrandLogo');
    if (img && typeof CTEC_LOGO_BASE64 === 'string' && CTEC_LOGO_BASE64.startsWith('data:image')) {
      img.src = CTEC_LOGO_BASE64;
    }
  }

  // Guarda de navegacao: impede usuario restrito (PCP2) de acessar qualquer aba nao liberada
  function installNavigationGuard() {
    if (window.__pcpAuthNavGuardInstalled) return;
    window.__pcpAuthNavGuardInstalled = true;
    const prevPanel = window.panel || panel;
    if (typeof prevPanel === 'function') {
      const guardedPanel = function (id) {
        if (authProfile && !isTabAllowed(id)) {
          const fallback = (authProfile.allowedTabs && authProfile.allowedTabs[0]) || 'dashboard';
          return prevPanel.call(this, fallback);
        }
        return prevPanel.apply(this, arguments);
      };
      window.panel = guardedPanel;
      try { panel = guardedPanel; } catch (e) {}
    }
  }

  function applyRolePermissions() {
    installNavigationGuard();
    const restricted = isRestrictedUser();

    document.querySelectorAll('.nav button[data-p]').forEach(btn => {
      const tabId = btn.dataset.p;
      const ok = isTabAllowed(tabId);
      btn.style.display = ok ? '' : 'none';
      btn.disabled = !ok;
    });

    // Ocultar acoes administrativas (Backup / Restaurar / Importar CIGAM) para PCP2
    const topBackup = document.getElementById('topBackup');
    if (topBackup) topBackup.style.display = restricted ? 'none' : '';
    const topRestore = document.getElementById('topRestore');
    if (topRestore && topRestore.closest('label')) {
      topRestore.closest('label').style.display = restricted ? 'none' : '';
    }
    const goImp = document.getElementById('goImp');
    if (goImp) goImp.style.display = restricted ? 'none' : '';

    // Se a aba ativa atual nao e permitida, redirecionar para dashboard
    const activePanel = document.querySelector('.panel.active');
    if (activePanel && !isTabAllowed(activePanel.id)) {
      const fallback = (authProfile?.allowedTabs && authProfile.allowedTabs[0]) || 'dashboard';
      if (typeof panel === 'function') panel(fallback);
    }

    document.body.classList.toggle('role-pcp2', restricted);
    document.body.classList.toggle('role-admin', !restricted);
  }

  function ensureCloudBar() {
    let bar = document.getElementById('cloudSyncBar');
    if (!bar) {
      const topRight = document.querySelector('.top > div:last-child') || document.querySelector('.top');
      if (!topRight) return;
      bar = document.createElement('div');
      bar.id = 'cloudSyncBar';
      bar.className = 'cloud-sync-bar';
      topRight.prepend(bar);
    }
    const roleLabel = authProfile?.role === 'admin' ? 'Admin' : 'Operação';
    const roleClass = authProfile?.role === 'admin' ? 'admin' : 'oper';
    const userDisplay = authProfile ? authProfile.displayName : 'Desconectado';

    bar.innerHTML = `
      <span id="cloudSyncDot" class="cloud-dot"></span>
      <span id="cloudSyncText" class="cloud-text">Conectando nuvem...</span>
      <span class="cloud-sep">|</span>
      <span class="cloud-user-chip ${roleClass}" title="Usuário autenticado (${escHtml(authProfile?.email || '')})">
        <b>${escHtml(userDisplay)}</b><small>${roleLabel}</small>
      </span>
      <button id="cloudSyncBtn" type="button" class="cloud-mini-btn" title="Buscar atualizações da nuvem agora">Sincronizar</button>
      <button id="cloudPwdBtn" type="button" class="cloud-mini-btn" title="Alterar sua senha de acesso">Senha</button>
      <button id="cloudLogoutBtn" type="button" class="cloud-mini-btn danger" title="Encerrar sessão e voltar ao login">Sair</button>
    `;

    const syncBtn = document.getElementById('cloudSyncBtn');
    if (syncBtn) syncBtn.onclick = () => pullFromCloud(true);
    const pwdBtn = document.getElementById('cloudPwdBtn');
    if (pwdBtn) pwdBtn.onclick = openPasswordDialog;
    const outBtn = document.getElementById('cloudLogoutBtn');
    if (outBtn) outBtn.onclick = handleLogout;
  }

  function openPasswordDialog() {
    const dlg = document.getElementById('pwdChangeDlg');
    if (!dlg || !authProfile) return;
    const badge = document.getElementById('pwdUserBadge');
    if (badge) badge.textContent = `${authProfile.displayName} (${authProfile.role === 'admin' ? 'Administrador' : 'Operação'})`;
    const n1 = document.getElementById('pwdNewInput');
    const n2 = document.getElementById('pwdConfirmInput');
    const msg = document.getElementById('pwdMsgBox');
    if (n1) n1.value = '';
    if (n2) n2.value = '';
    if (msg) { msg.style.display = 'none'; msg.className = 'auth-error-box'; msg.textContent = ''; }
    dlg.showModal();
  }

  function wirePasswordDialog() {
    const dlg = document.getElementById('pwdChangeDlg');
    const form = document.getElementById('pwdChangeForm');
    const closeBtn = document.getElementById('pwdDlgClose');
    const cancelBtn = document.getElementById('pwdCancelBtn');
    if (closeBtn && dlg) closeBtn.onclick = () => dlg.close();
    if (cancelBtn && dlg) cancelBtn.onclick = () => dlg.close();
    if (form && !form.__wired) {
      form.__wired = true;
      form.onsubmit = async (e) => {
        e.preventDefault();
        const p1 = String(document.getElementById('pwdNewInput')?.value || '');
        const p2 = String(document.getElementById('pwdConfirmInput')?.value || '');
        const msg = document.getElementById('pwdMsgBox');
        const saveBtn = document.getElementById('pwdSaveBtn');
        const showMsg = (txt, ok = false) => {
          if (!msg) return;
          msg.textContent = txt;
          msg.className = ok ? 'auth-ok-box' : 'auth-error-box';
          msg.style.display = 'block';
        };
        if (p1.length < 6) { showMsg('A nova senha deve ter no mínimo 6 caracteres.'); return; }
        if (p1 !== p2) { showMsg('As duas senhas digitadas não conferem.'); return; }
        if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Salvando...'; }
        try {
          const client = ensureSupabaseClient();
          const { error } = await client.auth.updateUser({ password: p1 });
          if (error) throw error;
          showMsg('Senha atualizada com sucesso! Use a nova senha no próximo acesso.', true);
          setTimeout(() => { try { dlg.close(); } catch (err) {} }, 1300);
        } catch (err) {
          showMsg('Não foi possível alterar a senha: ' + (err?.message || err));
        } finally {
          if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Salvar nova senha'; }
        }
      };
    }
  }

  async function restFetch(path, options = {}) {
    const token = getAccessToken();
    if (!token) throw new Error('Sessão não autenticada.');
    const headers = Object.assign({
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json'
    }, options.headers || {});
    const res = await fetch(SUPABASE_URL + '/rest/v1/' + path, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      // Tentar renovar token uma vez antes de falhar
      try {
        const client = ensureSupabaseClient();
        const { data } = await client.auth.refreshSession();
        if (data?.session?.access_token) {
          authSession = data.session;
          headers['Authorization'] = 'Bearer ' + authSession.access_token;
          const retry = await fetch(SUPABASE_URL + '/rest/v1/' + path, Object.assign({}, options, { headers }));
          if (retry.ok) {
            const ct = retry.headers.get('content-type') || '';
            return ct.includes('application/json') ? await retry.json() : null;
          }
        }
      } catch (e) {}
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt}`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return await res.json();
    }
    return null;
  }

  function isDialogEditing() {
    const openDialogs = [...document.querySelectorAll('dialog[open]')].filter(d => d.id !== 'pwdChangeDlg');
    return openDialogs.length > 0;
  }

  // Snapshot das bateladas sincronizadas para detectar EXATAMENTE quais bateladas este usuario alterou/excluiu
  function rebuildSyncedBatchSnapshot(batches) {
    syncedBatchMap = new Map();
    (Array.isArray(batches) ? batches : []).forEach(b => {
      if (!b || !b.id) return;
      syncedBatchMap.set(String(b.id), JSON.stringify(b));
    });
  }

  function trackLocalBatchMutations() {
    const now = Date.now();
    const who = getUserName();
    const curBatches = Array.isArray(MPS?.batches) ? MPS.batches : [];
    const curIds = new Set();

    curBatches.forEach(b => {
      if (!b) return;
      if (!b.id) b.id = 'bat_' + Math.random().toString(36).slice(2, 10) + '_' + now.toString(36);
      const id = String(b.id);
      curIds.add(id);
      const serialized = JSON.stringify(b);
      const prev = syncedBatchMap.get(id);
      if (prev !== serialized) {
        b.updatedAt = now;
        b.updatedBy = who;
        localDirtyBatchIds.add(id);
      }
    });

    // Detectar bateladas excluidas localmente desde a ultima sincronizacao
    syncedBatchMap.forEach((_val, oldId) => {
      if (!curIds.has(oldId)) {
        MPS.deletedBatches = MPS.deletedBatches || {};
        MPS.deletedBatches[oldId] = now;
        localDeletedBatches[oldId] = now;
      }
    });

    localDirtyAreas.mpsPlans = true;
    localDirtyAreas.ops = true;
    if (!isRestrictedUser()) {
      localDirtyAreas.dados = true;
      localDirtyAreas.importacoes = true;
      localDirtyAreas.mp = true;
    }
  }

  // Merge inteligente de bateladas + planos + catalogo para impedir sobrescrita entre usuarios simultaneos
  function mergeMpsState(localMps, remoteMps) {
    const lMps = localMps && typeof localMps === 'object' ? structuredClone(localMps) : { items: {}, plans: {}, masterPlans: {}, batches: [], deletedBatches: {} };
    const rMps = remoteMps && typeof remoteMps === 'object' ? structuredClone(remoteMps) : { items: {}, plans: {}, masterPlans: {}, batches: [], deletedBatches: {} };

    // 1) Tombstones de exclusao (manter ultimos 90 dias)
    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const mergedDeleted = {};
    [rMps.deletedBatches, lMps.deletedBatches, localDeletedBatches].forEach(src => {
      if (!src || typeof src !== 'object') return;
      Object.entries(src).forEach(([id, ts]) => {
        const t = Number(ts) || 0;
        if (t >= cutoff && (!mergedDeleted[id] || t > mergedDeleted[id])) {
          mergedDeleted[id] = t;
        }
      });
    });

    // 2) Mesclar bateladas individualmente pelo ID + updatedAt + localDirtyBatchIds
    const remoteById = new Map();
    (Array.isArray(rMps.batches) ? rMps.batches : []).forEach(b => {
      if (b && b.id) remoteById.set(String(b.id), b);
    });
    const localById = new Map();
    (Array.isArray(lMps.batches) ? lMps.batches : []).forEach(b => {
      if (b && b.id) localById.set(String(b.id), b);
    });

    const allIds = new Set([...remoteById.keys(), ...localById.keys()]);
    const mergedBatches = [];

    allIds.forEach(id => {
      const rb = remoteById.get(id);
      const lb = localById.get(id);
      const delTs = Number(mergedDeleted[id] || 0);
      const rTs = Number(rb?.updatedAt || rb?.createdAt || 0);
      const lTs = Number(lb?.updatedAt || lb?.createdAt || 0);

      // Se foi excluida depois da ultima edicao, respeitar exclusao
      if (delTs > 0 && delTs >= Math.max(rTs, lTs)) return;

      if (rb && !lb) {
        // Batelada criada/atualizada pelo outro colega -> preservar!
        mergedBatches.push(rb);
      } else if (lb && !rb) {
        // Batelada criada localmente -> preservar!
        mergedBatches.push(lb);
      } else if (rb && lb) {
        // Existe nos dois lados: quem editou localmente tem prioridade se esta batelada estiver marcada como dirty e for >= remota
        const isDirtyLocal = localDirtyBatchIds.has(id);
        if (isDirtyLocal && lTs >= rTs) {
          mergedBatches.push(lb);
        } else if (!isDirtyLocal) {
          // Este usuario NAO mexeu nesta batelada -> adotar versao remota do colega!
          mergedBatches.push(rb);
        } else {
          // Ambos mexeram na mesma batelada -> vence o timestamp mais recente
          mergedBatches.push(lTs >= rTs ? lb : rb);
        }
      }
    });

    // 3) Mesclar planos mensais e itens do PMP
    const mergeNestedObj = (rem, loc) => {
      const out = structuredClone(rem && typeof rem === 'object' ? rem : {});
      if (loc && typeof loc === 'object') {
        Object.entries(loc).forEach(([k, v]) => {
          if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
            out[k] = Object.assign({}, out[k], v);
          } else if (v !== undefined) {
            out[k] = v;
          }
        });
      }
      return out;
    };

    return {
      items: mergeNestedObj(rMps.items, lMps.items),
      plans: mergeNestedObj(rMps.plans, lMps.plans),
      masterPlans: mergeNestedObj(rMps.masterPlans, lMps.masterPlans),
      batches: mergedBatches,
      deletedBatches: mergedDeleted
    };
  }

  function mergeDadosIfAdmin(localD, remoteD) {
    if (!Array.isArray(remoteD) || !remoteD.length) return localD;
    if (!Array.isArray(localD) || !localD.length) return remoteD;
    const byItem = new Map();
    remoteD.forEach(x => { if (x && x.item) byItem.set(x.item, structuredClone(x)); });
    localD.forEach(lx => {
      if (!lx || !lx.item) return;
      const rx = byItem.get(lx.item);
      if (!rx) {
        byItem.set(lx.item, structuredClone(lx));
        return;
      }
      // Preserva a versao com historico mais completo ou leitura mais recente
      const lLen = Array.isArray(lx.hist) ? lx.hist.length : 0;
      const rLen = Array.isArray(rx.hist) ? rx.hist.length : 0;
      if (lLen >= rLen) {
        byItem.set(lx.item, structuredClone(lx));
      }
    });
    return [...byItem.values()];
  }

  function applyRemoteRow(row, sourceLabel = 'nuvem', preserveLocalDirty = false) {
    if (!row || !Array.isArray(row.dados)) return;
    isApplyingRemote = true;
    try {
      lastRemoteRow = structuredClone(row);

      if (preserveLocalDirty && (localDirtyBatchIds.size > 0 || Object.keys(localDeletedBatches).length > 0)) {
        MPS = mergeMpsState(MPS, row.mps);
      } else {
        MPS = row.mps && typeof row.mps === 'object' ? structuredClone(row.mps) : { items: {}, batches: [] };
      }

      D = sanitizeData(structuredClone(row.dados));
      H = Array.isArray(row.importacoes) ? structuredClone(row.importacoes) : [];
      BATCH_REFS = row.batch_refs && typeof row.batch_refs === 'object' ? structuredClone(row.batch_refs) : BATCH_REFS;
      MP = row.mp && typeof row.mp === 'object' ? structuredClone(row.mp) : MP;
      OPS = row.ops && typeof row.ops === 'object' ? structuredClone(row.ops) : OPS;

      if (!OPS.density) OPS.density = {};
      if (!OPS.packStock) OPS.packStock = {};
      if (!OPS.areaOverrides) OPS.areaOverrides = {};
      if (!OPS.stockOverrides) OPS.stockOverrides = {};
      if (!OPS.v63AreaOverrides) OPS.v63AreaOverrides = {};
      if (!OPS.v63StockOverrides) OPS.v63StockOverrides = {};
      if (!OPS.formulaLinks) OPS.formulaLinks = {};
      if (!OPS.formulaOverrides) OPS.formulaOverrides = {};
      if (!OPS.weekWorkdays) OPS.weekWorkdays = {};
      window.OPS = OPS;

      if (!MP.stock) MP = mpInitialState();
      if (!MPS.items) MPS.items = {};
      if (!MPS.plans) MPS.plans = {};
      if (!MPS.masterPlans) MPS.masterPlans = {};
      if (!Array.isArray(MPS.batches)) MPS.batches = [];
      if (!MPS.deletedBatches || typeof MPS.deletedBatches !== 'object') MPS.deletedBatches = {};

      if (row.pack_custom && typeof row.pack_custom === 'object' && Object.keys(row.pack_custom).length > 0) {
        localStorage.setItem('pcp_ctec_pack_custom_v99', JSON.stringify(row.pack_custom));
      }
      if (row.mp_policy && typeof row.mp_policy === 'object' && Object.keys(row.mp_policy).length > 0) {
        localStorage.setItem('pcp_ctec_mp_policy_v90', JSON.stringify(row.mp_policy));
      }

      const hadFlags = Boolean(
        OPS?.tableteClorUnificadoV108 &&
        OPS?.dorumPeracidUnificadoV111 &&
        OPS?.perolaCadastroV113 &&
        OPS?.amostrasVinculadasOrdenadasV114 &&
        OPS?.preFortyVinculadoV115 &&
        OPS?.dorumPeracidAllSizesV116 &&
        OPS?.relatorio3011Tarde2SyncV116
      );
      try { if (typeof window.applyFormulaOverrides === 'function') window.applyFormulaOverrides(); } catch (e) {}
      try { if (typeof window.v102Run === 'function') window.v102Run(); } catch (e) {}
      try { if (typeof window.v104ApplyProFormulaLinks === 'function') window.v104ApplyProFormulaLinks(); } catch (e) {}
      try { if (typeof window.v106MergeAliases === 'function') window.v106MergeAliases(); } catch (e) {}
      try { if (typeof window.v63ApplyAll === 'function') window.v63ApplyAll(); } catch (e) {}
      try { if (typeof window.v114UnifySamplesAndSortSectors === 'function') window.v114UnifySamplesAndSortSectors(false); } catch (e) {}

      const hasNewMigration = !isRestrictedUser() && !hadFlags && Boolean(
        OPS?.tableteClorUnificadoV108 ||
        OPS?.dorumPeracidAllSizesV116 ||
        OPS?.relatorio3011Tarde2SyncV116
      );

      origSave();

      localRevision = Number(row.revision || 1);
      localStorage.setItem(REV_KEY, String(localRevision));

      if (!preserveLocalDirty) {
        rebuildSyncedBatchSnapshot(MPS.batches);
        localDirtyBatchIds.clear();
        localDeletedBatches = {};
        localDirtyAreas = { dados: false, importacoes: false, mpsPlans: false, mp: false, ops: false };
      }

      // Atualizar seletores e telas
      const ls = [...new Set(D.map(x => x.linha).filter(Boolean))].sort();
      ['linha', 'stockLine'].forEach(id => {
        if ($(id)) {
          const cur = $(id).value;
          $(id).innerHTML = '<option value="">Todas as linhas</option>' + ls.map(x => `<option>${escHtml(x)}</option>`).join('');
          if (ls.includes(cur)) $(id).value = cur;
        }
      });
      if ($('mpsLinha')) {
        const cur = $('mpsLinha').value;
        $('mpsLinha').innerHTML = '<option value="">Todos os setores</option>' + ls.map(x => `<option>${escHtml(x)}</option>`).join('');
        if (ls.includes(cur)) $('mpsLinha').value = cur;
      }
      if (!OPS.week) OPS.week = currentIsoWeek();
      if ($('weekSelect')) $('weekSelect').value = OPS.week;
      if ($('boWeek')) $('boWeek').value = OPS.week;

      try { render(); } catch (e) { console.error(e); }
      try { renderBatches(); } catch (e) { console.error(e); }
      try { renderWeekly(); } catch (e) { console.error(e); }
      if (!isRestrictedUser()) {
        try { renderEngineering(); } catch (e) { console.error(e); }
        try { renderMaterials(); } catch (e) { console.error(e); }
        try { renderMRP(); } catch (e) { console.error(e); }
        try { renderBombonas(); } catch (e) { console.error(e); }
        try { renderProduction(); } catch (e) { console.error(e); }
        try { if (typeof renderSkuAnalytics === 'function') renderSkuAnalytics(); } catch (e) { console.error(e); }
      }

      applyRolePermissions();

      const who = row.updated_by || 'Nuvem';
      const when = formatShortTime(row.updated_at);
      setCloudStatus(
        sourceLabel === 'realtime' ? 'remote' : 'online',
        `Nuvem On • Rev #${localRevision} (${who}${when ? ' às ' + when : ''})`
      );

      if (hasNewMigration) {
        setTimeout(() => { try { scheduleCloudPush(); } catch (e) {} }, 350);
      }
    } finally {
      isApplyingRemote = false;
    }
  }

  async function pullFromCloud(force = false) {
    try {
      if (isAutomatedTestEnv() || !getAccessToken()) return;
      if (!force && isDialogEditing()) {
        deferredRemotePull = true;
        return;
      }
      setCloudStatus('syncing', 'Sincronizando nuvem...');
      const rows = await restFetch(`pcp_cloud_state?id=eq.${STATE_ROW_ID}&select=*`);
      if (!Array.isArray(rows) || !rows.length) {
        initialPullDone = true;
        if (!isRestrictedUser()) await pushToCloudNow('Carga Inicial');
        return;
      }
      const row = rows[0];
      const remoteRev = Number(row.revision || 1);
      if (force || remoteRev !== localRevision || !initialPullDone) {
        const hasPendingLocal = Boolean(pushTimer || pendingPush || localDirtyBatchIds.size > 0);
        applyRemoteRow(row, force ? 'realtime' : 'pull', hasPendingLocal);
      } else {
        const when = formatShortTime(row.updated_at);
        setCloudStatus('online', `Nuvem On • Rev #${localRevision} (${row.updated_by || 'Nuvem'}${when ? ' às ' + when : ''})`);
      }
      initialPullDone = true;
      deferredRemotePull = false;
    } catch (err) {
      console.warn('Falha ao buscar estado na nuvem:', err);
      setCloudStatus('error', 'Sem conexão com a nuvem — tente Sincronizar');
    }
  }

  function broadcastUpdate(revision, updatedBy) {
    try {
      if (broadcastChannel) {
        broadcastChannel.send({
          type: 'broadcast',
          event: 'state_updated',
          payload: { revision, updated_by: updatedBy, client_id: CLIENT_ID, at: Date.now() }
        });
      }
    } catch (e) {}
  }

  function buildPayloadForPush(remoteBaseRow, nextRev, user, nowIso) {
    const restricted = isRestrictedUser();
    const base = remoteBaseRow || lastRemoteRow;

    if (restricted && base) {
      // PCP2 so altera MPS (bateladas/PMP mesclados) e a semana ativa; nunca sobrescreve dados/importacoes/engenharia/MP
      const mergedMps = mergeMpsState(MPS, base.mps);
      const mergedOps = structuredClone(base.ops && typeof base.ops === 'object' ? base.ops : OPS);
      if (OPS?.week) mergedOps.week = OPS.week;
      return {
        mps: mergedMps,
        ops: mergedOps,
        updated_by: user,
        client_id: CLIENT_ID,
        revision: nextRev,
        updated_at: nowIso
      };
    }

    // Admin: se houve alteracao remota no meio tempo, mescla MPS e protege bateladas editadas pelo PCP2
    const finalMps = remoteBaseRow ? mergeMpsState(MPS, remoteBaseRow.mps) : MPS;
    const finalDados = remoteBaseRow ? mergeDadosIfAdmin(D, remoteBaseRow.dados) : D;
    const finalOps = remoteBaseRow
      ? Object.assign({}, remoteBaseRow.ops || {}, OPS || {})
      : OPS;

    return {
      dados: finalDados,
      importacoes: H,
      mps: finalMps,
      batch_refs: BATCH_REFS,
      mp: MP,
      ops: finalOps,
      pack_custom: readJsonStorage('pcp_ctec_pack_custom_v99'),
      mp_policy: readJsonStorage('pcp_ctec_mp_policy_v90'),
      versao: 'V106',
      updated_by: user,
      client_id: CLIENT_ID,
      revision: nextRev,
      updated_at: nowIso
    };
  }

  async function pushToCloudNow(reasonLabel) {
    if (isAutomatedTestEnv() || !getAccessToken() || !initialPullDone || isApplyingRemote) return;
    if (isPushing) {
      pendingPush = true;
      return;
    }
    isPushing = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }

    try {
      setCloudStatus('syncing', 'Salvando na nuvem...');
      const user = reasonLabel || getUserName();
      const MAX_CAS_TRIES = 4;
      let remoteConflictRow = null;
      let savedRow = null;

      for (let attempt = 1; attempt <= MAX_CAS_TRIES; attempt++) {
        const expectedRev = Number(localRevision || 0);
        const nextRev = expectedRev + 1;
        const nowIso = new Date().toISOString();
        const bodyObj = buildPayloadForPush(remoteConflictRow, nextRev, user, nowIso);

        // Concorrencia Otimista Atomica (CAS): so grava se a revisao na nuvem ainda for exatamente expectedRev!
        const updated = await restFetch(`pcp_cloud_state?id=eq.${STATE_ROW_ID}&revision=eq.${expectedRev}`, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          body: JSON.stringify(bodyObj)
        });

        if (Array.isArray(updated) && updated.length > 0) {
          savedRow = updated[0];
          // Se houve merge com alteracoes do colega, atualizar a tela local com o resultado consolidado
          if (remoteConflictRow) {
            isApplyingRemote = true;
            try {
              MPS = structuredClone(savedRow.mps || bodyObj.mps);
              if (!isRestrictedUser() && Array.isArray(savedRow.dados)) D = sanitizeData(structuredClone(savedRow.dados));
              origSave();
              try { render(); } catch (e) {}
              try { renderBatches(); } catch (e) {}
              try { renderWeekly(); } catch (e) {}
            } finally {
              isApplyingRemote = false;
            }
          }
          break;
        }

        // Conflito detectado (outro usuario salvou uma revisao mais nova!): buscar e mesclar sem perder nada
        setCloudStatus('syncing', 'Mesclando alterações simultâneas...');
        const latestRows = await restFetch(`pcp_cloud_state?id=eq.${STATE_ROW_ID}&select=*`);
        if (!Array.isArray(latestRows) || !latestRows.length) {
          if (!isRestrictedUser()) {
            const ins = await restFetch(`pcp_cloud_state`, {
              method: 'POST',
              headers: { 'Prefer': 'return=representation' },
              body: JSON.stringify(Object.assign({ id: STATE_ROW_ID }, bodyObj))
            });
            savedRow = Array.isArray(ins) ? ins[0] : bodyObj;
          }
          break;
        }
        remoteConflictRow = latestRows[0];
        localRevision = Number(remoteConflictRow.revision || expectedRev);
        lastRemoteRow = structuredClone(remoteConflictRow);
      }

      if (!savedRow) {
        throw new Error('Muitas edições simultâneas. Nova tentativa automática em instantes...');
      }

      lastRemoteRow = structuredClone(savedRow);
      localRevision = Number(savedRow.revision || (localRevision + 1));
      localStorage.setItem(REV_KEY, String(localRevision));
      rebuildSyncedBatchSnapshot(MPS.batches);
      localDirtyBatchIds.clear();
      localDeletedBatches = {};
      localDirtyAreas = { dados: false, importacoes: false, mpsPlans: false, mp: false, ops: false };
      retryAttempts = 0;

      const when = formatShortTime(savedRow.updated_at || new Date().toISOString());
      setCloudStatus('online', `Salvo na nuvem ✓ • Rev #${localRevision} (${user} às ${when})`);
      broadcastUpdate(localRevision, user);
    } catch (err) {
      console.error('Erro ao salvar na nuvem:', err);
      retryAttempts++;
      const delay = Math.min(12000, 2500 * retryAttempts);
      setCloudStatus('error', `Falha ao salvar • Tentando novamente em ${Math.round(delay / 1000)}s...`);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (getAccessToken() && initialPullDone) pushToCloudNow();
      }, delay);
    } finally {
      isPushing = false;
      if (pendingPush) {
        pendingPush = false;
        scheduleCloudPush();
      }
    }
  }

  function scheduleCloudPush() {
    if (isAutomatedTestEnv() || !getAccessToken() || !initialPullDone || isApplyingRemote) return;
    if (pushTimer) clearTimeout(pushTimer);
    setCloudStatus('syncing', 'Salvando alteração na nuvem...');
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pushToCloudNow();
    }, 250);
  }

  // Interceptar save() global para rastrear alteracoes de bateladas e sincronizar automaticamente
  const origSave = window.save || save;
  const wrappedSave = function () {
    const res = origSave.apply(this, arguments);
    if (!isApplyingRemote && initialPullDone && getAccessToken()) {
      try { trackLocalBatchMutations(); } catch (e) { console.error('trackLocalBatchMutations', e); }
      scheduleCloudPush();
    }
    return res;
  };
  window.save = wrappedSave;
  save = wrappedSave;

  function teardownRealtimeAndPolling() {
    if (pollingInterval) { clearInterval(pollingInterval); pollingInterval = null; }
    try {
      if (sbClient && realtimeChannel) sbClient.removeChannel(realtimeChannel);
      if (sbClient && broadcastChannel) sbClient.removeChannel(broadcastChannel);
    } catch (e) {}
    realtimeChannel = null;
    broadcastChannel = null;
  }

  function setupRealtimeAndPolling() {
    teardownRealtimeAndPolling();
    try {
      const client = ensureSupabaseClient();
      if (getAccessToken() && client.realtime && typeof client.realtime.setAuth === 'function') {
        client.realtime.setAuth(getAccessToken());
      }

      // 1) Canal Broadcast ultraleve (~80 bytes) para notificacao instantanea (<250ms) entre TIAGO e PCP2
      broadcastChannel = client
        .channel('pcp_ctec_broadcast', { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'state_updated' }, ({ payload }) => {
          if (!payload || payload.client_id === CLIENT_ID) return;
          if (Number(payload.revision || 0) <= localRevision) return;
          if (isPushing || pushTimer) {
            // Ha edicao local pendente: o CAS merge cuidara disso no push
            return;
          }
          if (isDialogEditing()) {
            deferredRemotePull = true;
            setCloudStatus('remote', `Atualização de ${payload.updated_by || 'colega'} pronta (feche a janela para aplicar)`);
            return;
          }
          pullFromCloud(true);
        })
        .subscribe();

      // 2) Canal Postgres Changes como segunda camada em tempo real
      realtimeChannel = client
        .channel('pcp_cloud_state_sync')
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'pcp_cloud_state', filter: `id=eq.${STATE_ROW_ID}` },
          (payload) => {
            const newRow = payload?.new;
            if (!newRow || newRow.client_id === CLIENT_ID) return;
            if (Number(newRow.revision || 0) <= localRevision) return;
            if (isPushing || pushTimer) return;
            if (isDialogEditing()) {
              deferredRemotePull = true;
              setCloudStatus('remote', `Nova atualização de ${newRow.updated_by || 'colega'} (feche a janela)`);
              return;
            }
            if (Array.isArray(newRow.dados)) {
              applyRemoteRow(newRow, 'realtime', false);
            } else {
              pullFromCloud(true);
            }
          }
        )
        .subscribe();
    } catch (e) {
      console.warn('Realtime indisponível, usando polling rápido de 4s:', e);
    }

    // 3) Polling ultraleve a cada 4 segundos (garante sincronia rapida mesmo em redes com bloqueio de WebSocket)
    pollingInterval = setInterval(async () => {
      if (!getAccessToken() || !initialPullDone || document.hidden || isPushing || isApplyingRemote || pushTimer) return;
      if (deferredRemotePull && !isDialogEditing()) {
        await pullFromCloud(true);
        return;
      }
      try {
        const meta = await restFetch(`pcp_cloud_state?id=eq.${STATE_ROW_ID}&select=revision,client_id,updated_by`);
        if (Array.isArray(meta) && meta[0]) {
          const remoteRev = Number(meta[0].revision || 0);
          if (remoteRev > localRevision && meta[0].client_id !== CLIENT_ID) {
            if (isDialogEditing()) {
              deferredRemotePull = true;
              setCloudStatus('remote', `Atualização de ${meta[0].updated_by || 'colega'} aguardando você fechar a janela`);
            } else {
              await pullFromCloud(true);
            }
          }
        }
      } catch (e) {}
    }, 4000);
  }

  // Se fechar um modal enquanto havia atualizacao remota esperando, aplicar imediatamente
  function watchDialogCloses() {
    if (window.__pcpDialogCloseWatched) return;
    window.__pcpDialogCloseWatched = true;
    document.querySelectorAll('dialog').forEach(dlg => {
      dlg.addEventListener('close', () => {
        if (deferredRemotePull && !isDialogEditing() && !isPushing && !pushTimer) {
          setTimeout(() => pullFromCloud(true), 120);
        }
      });
    });
  }

  // Protecao contra fechar aba/navegador enquanto ainda estiver enviando dados para a nuvem
  window.addEventListener('beforeunload', (e) => {
    if (getAccessToken() && (pushTimer || isPushing || retryTimer)) {
      if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = null;
        try { pushToCloudNow(); } catch (err) {}
      }
      e.preventDefault();
      e.returnValue = 'Ainda há alterações sendo salvas na nuvem. Aguarde 2 segundos antes de sair.';
      return e.returnValue;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && getAccessToken() && initialPullDone && !isPushing && !pushTimer) {
      pullFromCloud(false);
    }
  });

  function showLoginOverlay(errMsg = '') {
    const ov = document.getElementById('authOverlay');
    const uInp = document.getElementById('authUserInput');
    const pInp = document.getElementById('authPassInput');
    const errBox = document.getElementById('authErrorBox');
    document.body.classList.add('auth-locked');
    if (ov) ov.classList.remove('auth-hidden');
    if (pInp) pInp.value = '';
    if (errBox) {
      if (errMsg) {
        errBox.textContent = errMsg;
        errBox.style.display = 'block';
      } else {
        errBox.textContent = '';
        errBox.style.display = 'none';
      }
    }
    setTimeout(() => { if (uInp) uInp.focus(); }, 60);
  }

  function hideLoginOverlay() {
    const ov = document.getElementById('authOverlay');
    document.body.classList.remove('auth-locked');
    if (ov) ov.classList.add('auth-hidden');
  }

  async function handleLogout() {
    if (pushTimer || isPushing) {
      setCloudStatus('syncing', 'Finalizando salvamento antes de sair...');
      if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
      try { await pushToCloudNow(); } catch (e) {}
    }
    teardownRealtimeAndPolling();
    try {
      if (sbClient) await sbClient.auth.signOut();
    } catch (e) {}
    authSession = null;
    authProfile = null;
    initialPullDone = false;
    localRevision = 0;
    lastRemoteRow = null;
    syncedBatchMap.clear();
    localDirtyBatchIds.clear();
    localDeletedBatches = {};
    const uInp = document.getElementById('authUserInput');
    if (uInp) uInp.value = '';
    showLoginOverlay('');
  }

  function wireLoginForm() {
    applyBrandLogoToLogin();
    const form = document.getElementById('authLoginForm');
    const passInput = document.getElementById('authPassInput');
    const toggleBtn = document.getElementById('authPassToggle');
    const submitBtn = document.getElementById('authSubmitBtn');
    const errBox = document.getElementById('authErrorBox');

    if (toggleBtn && passInput && !toggleBtn.__wired) {
      toggleBtn.__wired = true;
      toggleBtn.onclick = () => {
        const isPwd = passInput.type === 'password';
        passInput.type = isPwd ? 'text' : 'password';
        toggleBtn.textContent = isPwd ? 'Ocultar' : 'Mostrar';
      };
    }

    if (form && !form.__wired) {
      form.__wired = true;
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
        const rawUser = document.getElementById('authUserInput')?.value || '';
        const password = String(passInput?.value || '');
        const email = normalizeLoginEmail(rawUser);

        if (!email || !password) {
          if (errBox) { errBox.textContent = 'Preencha o usuário e a senha para entrar.'; errBox.style.display = 'block'; }
          return;
        }

        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Autenticando...'; }

        try {
          const client = ensureSupabaseClient();
          const { data, error } = await client.auth.signInWithPassword({ email, password });
          if (error || !data?.session || !data?.user) {
            throw new Error('Usuário ou senha inválidos. Verifique e tente novamente.');
          }

          authSession = data.session;
          authProfile = parseProfileFromUser(data.user);
          if (passInput) passInput.value = '';

          ensureCloudBar();
          applyRolePermissions();
          hideLoginOverlay();
          watchDialogCloses();

          await pullFromCloud(true);
          setupRealtimeAndPolling();
        } catch (err) {
          if (errBox) {
            const msg = String(err?.message || '');
            errBox.textContent = /invalid login credentials/i.test(msg)
              ? 'Usuário ou senha inválidos. Verifique e tente novamente.'
              : (msg || 'Não foi possível entrar. Verifique sua conexão com a internet.');
            errBox.style.display = 'block';
          }
          if (passInput) { passInput.value = ''; passInput.focus(); }
        } finally {
          if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Entrar no PCP Visual'; }
        }
      };
    }
  }

  function initAuthAndSync() {
    applyBrandLogoToLogin();
    wireLoginForm();
    wirePasswordDialog();
    if (isAutomatedTestEnv()) {
      hideLoginOverlay();
      return;
    }
    // Exigir login sempre que abrir ou atualizar a pagina
    showLoginOverlay('');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAuthAndSync);
  } else {
    initAuthAndSync();
  }

  window.pcpCloudSync = {
    pull: () => pullFromCloud(true),
    push: () => pushToCloudNow(),
    logout: handleLogout,
    getUser: () => authProfile ? structuredClone(authProfile) : null
  };
})();
