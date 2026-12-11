/**
 * Modulo de Autenticacao (Supabase Auth), Controle de Perfil (Admin / PCP2 / Qualidade)
 * e Sincronizacao em Nuvem Multi-Usuario (3+ acessos simultaneos) com Merge 3-Vias por Campo,
 * CAS Atomico com Jitter, Broadcast Coalescido e Renderizacao Somente da Aba Ativa.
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
  let authProfile = null; // { id, email, role, displayName, allowedTabs }

  // Estado de sincronizacao e controle de conflitos
  let isApplyingRemote = false;
  let isPushing = false;
  let isPulling = false;
  let isPollingTick = false;
  let pendingPush = false;
  let queuedPull = false;
  let queuedPullForce = false;
  let pullCoalesceTimer = null;
  let pushTimer = null;
  let retryTimer = null;
  let retryAttempts = 0;
  let initialPullDone = false;
  let deferredRemotePull = false;
  let localRevision = 0;
  let lastRemoteRow = null;

  // Abas off-screen pendentes de re-renderizacao (evita travamento em atualizacoes remotas)
  let dirtyTabs = new Set();

  // Rastreador de alteracoes locais desde a ultima revisao sincronizada (para merge 3-vias sem sobrescrita)
  let syncedBatchMap = new Map();    // id -> JSON string
  let syncedBatchObjMap = new Map(); // id -> objeto clone da ultima revisao sincronizada
  let syncedMpsPlansJson = '';       // snapshot de items/plans/masterPlans
  let syncedWorkdaysJson = '';       // snapshot de OPS.weekWorkdays
  let syncedQaFamiliesJson = '';     // snapshot de OPS.qaFamilyOverrides
  let syncedLogisticsJson = '';      // snapshot de OPS.logistics
  let syncedImportSig = '';          // assinatura de importacoes CIGAM (H)
  let localDirtyBatchTs = new Map(); // id -> timestamp ms da ultima edicao local
  let localDeletedBatches = {};      // id -> timestamp ms da exclusao local
  let localDirtyAreas = {
    dados: false,
    importacoes: false,
    mpsPlans: false,
    weekWorkdays: false,
    qaFamilies: false,
    logistics: false,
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

  function getRoleMeta(role) {
    const r = String(role || '').toLowerCase();
    if (r === 'admin') return { short: 'Admin', long: 'Administrador', cls: 'admin' };
    if (r === 'qualidade') return { short: 'Qualidade', long: 'Qualidade', cls: 'qual' };
    if (r === 'logistica') return { short: 'Logística', long: 'Logística', cls: 'log' };
    return { short: 'Operação', long: 'Operação', cls: 'oper' };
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
        try {
          if (sbClient?.realtime && typeof sbClient.realtime.setAuth === 'function') {
            sbClient.realtime.setAuth(session.access_token);
          }
        } catch (e) {}
      }
    });
    return sbClient;
  }

  function normalizeLoginEmail(raw) {
    const clean = String(raw || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!clean) return '';
    if (clean.includes('@')) return clean;
    return clean.replace(/\s+/g, '') + '@' + INTERNAL_DOMAIN;
  }

  function parseProfileFromUser(user) {
    const appMeta = user?.app_metadata || {};
    const role = String(appMeta.role || 'pcp2').toLowerCase();
    const displayName = String(appMeta.display_name || (user?.email || '').split('@')[0] || 'PCP').toUpperCase();
    const defaultTabs = role === 'admin'
      ? ['*']
      : role === 'qualidade'
        ? ['dashboard', 'semanal', 'qualidade']
        : role === 'logistica'
          ? ['dashboard', 'logistica', 'importacoes']
          : ['dashboard', 'mps', 'semanal'];
    const allowedTabs = Array.isArray(appMeta.allowed_tabs) ? appMeta.allowed_tabs : defaultTabs;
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

  function renderPanelById(tabId) {
    try {
      if (tabId === 'dashboard' || tabId === 'estoque') {
        if (typeof render === 'function') render();
      } else if (tabId === 'pendencias') {
        if (typeof renderPendencias === 'function') renderPendencias();
        else if (typeof render === 'function') render();
      } else if (tabId === 'importacoes') {
        if (typeof rh === 'function') rh();
      } else if (tabId === 'mps') {
        if (typeof renderMPS === 'function') renderMPS();
        if (typeof renderBatches === 'function') renderBatches();
      } else if (tabId === 'semanal') {
        if (typeof renderWeekly === 'function') renderWeekly();
      } else if (tabId === 'logistica') {
        if (typeof renderLogistics === 'function') renderLogistics();
      } else if (tabId === 'qualidade') {
        if (typeof renderQuality === 'function') renderQuality();
      } else if (tabId === 'bombonas') {
        if (typeof renderBombonas === 'function') renderBombonas();
      } else if (tabId === 'producao') {
        if (typeof renderProduction === 'function') renderProduction();
      } else if (tabId === 'analise_sku') {
        if (typeof renderSkuAnalytics === 'function') renderSkuAnalytics();
      } else if (tabId === 'engenharia') {
        if (typeof renderEngineering === 'function') renderEngineering();
      } else if (tabId === 'materiais') {
        if (typeof renderMaterials === 'function') renderMaterials();
      } else if (tabId === 'mrp') {
        if (typeof renderMRP === 'function') renderMRP();
      } else if (typeof render === 'function') {
        render();
      }
    } catch (e) {
      console.error('renderPanelById', tabId, e);
    }
  }

  function renderActiveTabOnly() {
    const activeId = document.querySelector('.panel.active')?.id || 'dashboard';
    const allTabs = ['dashboard', 'estoque', 'pendencias', 'importacoes', 'mps', 'semanal', 'logistica', 'qualidade', 'bombonas', 'producao', 'analise_sku', 'engenharia', 'materiais', 'parametros_mp', 'mrp'];
    allTabs.forEach(t => {
      if (t !== activeId) dirtyTabs.add(t);
    });
    dirtyTabs.delete(activeId);
    renderPanelById(activeId);
  }

  // Guarda de navegacao: impede usuario restrito (PCP2 / QUALIDADE) de acessar qualquer aba nao liberada
  // e atualiza sob demanda abas que receberam atualizacao remota enquanto estavam em segundo plano
  function installNavigationGuard() {
    if (window.__pcpAuthNavGuardInstalled) return;
    window.__pcpAuthNavGuardInstalled = true;
    const prevPanel = window.panel || panel;
    if (typeof prevPanel === 'function') {
      const guardedPanel = function (id) {
        let targetId = id;
        if (authProfile && !isTabAllowed(targetId)) {
          targetId = (authProfile.allowedTabs && authProfile.allowedTabs[0]) || 'dashboard';
        }
        const res = prevPanel.call(this, targetId);
        if (dirtyTabs.has(targetId)) {
          dirtyTabs.delete(targetId);
          // panel() ja chama o render da maioria das abas; garantir dashboard/estoque/bateladas atualizados
          if (targetId === 'dashboard' || targetId === 'estoque') {
            try { if (typeof render === 'function') render(); } catch (e) {}
          } else if (targetId === 'mps') {
            try { if (typeof renderBatches === 'function') renderBatches(); } catch (e) {}
          }
        }
        return res;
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

    // Ocultar acoes administrativas (Backup / Restaurar / Importar CIGAM) para perfis restritos
    const topBackup = document.getElementById('topBackup');
    if (topBackup) topBackup.style.display = restricted ? 'none' : '';
    const topRestore = document.getElementById('topRestore');
    if (topRestore && topRestore.closest('label')) {
      topRestore.closest('label').style.display = restricted ? 'none' : '';
    }
    const goImp = document.getElementById('goImp');
    if (goImp) goImp.style.display = isTabAllowed('importacoes') ? '' : 'none';

    // Se a aba ativa atual nao e permitida, redirecionar para a primeira aba liberada
    const activePanel = document.querySelector('.panel.active');
    if (activePanel && !isTabAllowed(activePanel.id)) {
      const fallback = (authProfile?.allowedTabs && authProfile.allowedTabs[0]) || 'dashboard';
      if (typeof panel === 'function') panel(fallback);
    }

    document.body.classList.toggle('role-restricted', restricted);
    document.body.classList.toggle('role-pcp2', authProfile?.role === 'pcp2');
    document.body.classList.toggle('role-qualidade', authProfile?.role === 'qualidade');
    document.body.classList.toggle('role-logistica', authProfile?.role === 'logistica');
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
    const roleMeta = getRoleMeta(authProfile?.role);
    const userDisplay = authProfile ? authProfile.displayName : 'Desconectado';

    bar.innerHTML = `
      <span id="cloudSyncDot" class="cloud-dot"></span>
      <span id="cloudSyncText" class="cloud-text">Conectando nuvem...</span>
      <span class="cloud-sep">|</span>
      <span class="cloud-user-chip ${roleMeta.cls}" title="Usuário autenticado (${escHtml(authProfile?.email || '')})">
        <b>${escHtml(userDisplay)}</b><small>${roleMeta.short}</small>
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
    const roleMeta = getRoleMeta(authProfile.role);
    const badge = document.getElementById('pwdUserBadge');
    if (badge) badge.textContent = `${authProfile.displayName} (${roleMeta.long})`;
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

  function snapshotMpsPlans(mpsObj) {
    return JSON.stringify({
      items: mpsObj?.items || {},
      plans: mpsObj?.plans || {},
      masterPlans: mpsObj?.masterPlans || {}
    });
  }

  function snapshotWeekWorkdays(opsObj) {
    return JSON.stringify(opsObj?.weekWorkdays || {});
  }

  function snapshotQaFamilies(opsObj) {
    return JSON.stringify(opsObj?.qaFamilyOverrides || {});
  }

  function snapshotLogistics(opsObj) {
    return JSON.stringify(opsObj?.logistics || {});
  }

  function snapshotImportSig(impArr) {
    const arr = Array.isArray(impArr) ? impArr : [];
    const last = arr[arr.length - 1];
    return `${arr.length}|${last?.file || ''}|${last?.data || ''}`;
  }

  // Merge inteligente de Logistica para 4+ usuarios simultaneos (TIAGO, PCP2, QUALIDADE, LOGISTICA)
  function mergeLogisticsState(localLog, remoteLog, localImportedPdf) {
    const loc = localLog && typeof localLog === 'object' ? structuredClone(localLog) : null;
    const rem = remoteLog && typeof remoteLog === 'object' ? structuredClone(remoteLog) : null;
    if (!loc) return rem || { sourceFile: '', updatedAt: '', clients: [], materials: {}, schedules: {}, invoiced: [] };
    if (!rem) return loc;

    // Se este usuario nao mexeu na Logistica, adotar a versao remota integralmente
    if (!localDirtyAreas.logistics && !localImportedPdf) {
      return rem;
    }

    // Se este usuario importou um PDF novo agora, prevalecem os clientes/materiais da nova leitura
    // Caso contrario, se o remoto tiver um PDF mais novo, preservamos clientes/materiais do remoto e mesclamos os agendamentos!
    const useLocalBase = Boolean(localImportedPdf || (loc.updatedAt && loc.updatedAt === rem.updatedAt) || !rem.clients?.length);
    const out = useLocalBase ? structuredClone(loc) : structuredClone(rem);

    // Mesclar schedules cliente a cliente pelo timestamp mais recente (updatedAt)
    const activeSet = new Set((out.clients || []).map(c => c.key));
    const locSched = loc.schedules && typeof loc.schedules === 'object' ? loc.schedules : {};
    const remSched = rem.schedules && typeof rem.schedules === 'object' ? rem.schedules : {};
    const mergedSched = {};
    const allKeys = new Set([...Object.keys(remSched), ...Object.keys(locSched)]);
    allKeys.forEach(k => {
      // Se um novo PDF foi importado localmente e o cliente saiu (foi faturado), nao ressuscitar schedule apagado
      if (localImportedPdf && !activeSet.has(k) && !locSched[k]) return;
      const ls = locSched[k];
      const rs = remSched[k];
      if (ls && !rs) mergedSched[k] = structuredClone(ls);
      else if (rs && !ls) mergedSched[k] = structuredClone(rs);
      else if (ls && rs) {
        const lTs = Number(ls.updatedAt || 0);
        const rTs = Number(rs.updatedAt || 0);
        mergedSched[k] = structuredClone(lTs >= rTs ? ls : rs);
      }
    });
    out.schedules = mergedSched;

    // Mesclar historico de faturados (invoiced) preservando registros unicos mais recentes
    const locInv = Array.isArray(loc.invoiced) ? loc.invoiced : [];
    const remInv = Array.isArray(rem.invoiced) ? rem.invoiced : [];
    if (useLocalBase && !localImportedPdf && locInv.length < remInv.length) {
      // Usuario removeu manualmente um item do historico local
      out.invoiced = locInv.slice(0, 500);
    } else {
      const byId = new Map();
      [...locInv, ...remInv].forEach(rec => {
        if (!rec) return;
        const id = rec.id || `${rec.clientKey}|${(rec.pedidos || []).join(',')}|${rec.invoicedAt || ''}`;
        if (!byId.has(id)) byId.set(id, rec);
      });
      out.invoiced = [...byId.values()]
        .sort((a, b) => (Number(b.invoicedTs || 0) - Number(a.invoicedTs || 0)))
        .slice(0, 500);
    }

    return out;
  }

  // Snapshot das bateladas sincronizadas para detectar EXATAMENTE quais bateladas e campos este usuario alterou/excluiu
  function rebuildSyncedSnapshots(mpsObj, opsObj, impArr) {
    const batches = Array.isArray(mpsObj?.batches) ? mpsObj.batches : [];
    syncedBatchMap = new Map();
    syncedBatchObjMap = new Map();
    batches.forEach(b => {
      if (!b || !b.id) return;
      const id = String(b.id);
      syncedBatchMap.set(id, JSON.stringify(b));
      syncedBatchObjMap.set(id, structuredClone(b));
    });
    syncedMpsPlansJson = snapshotMpsPlans(mpsObj);
    syncedWorkdaysJson = snapshotWeekWorkdays(opsObj);
    syncedQaFamiliesJson = snapshotQaFamilies(opsObj);
    syncedLogisticsJson = snapshotLogistics(opsObj);
    syncedImportSig = snapshotImportSig(impArr !== undefined ? impArr : (typeof H !== 'undefined' ? H : []));
  }

  function trackLocalMutations() {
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
        localDirtyBatchTs.set(id, now);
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

    if (snapshotMpsPlans(MPS) !== syncedMpsPlansJson) {
      localDirtyAreas.mpsPlans = true;
    }
    if (snapshotWeekWorkdays(OPS) !== syncedWorkdaysJson) {
      localDirtyAreas.weekWorkdays = true;
    }
    if (snapshotQaFamilies(OPS) !== syncedQaFamiliesJson) {
      localDirtyAreas.qaFamilies = true;
    }
    if (snapshotLogistics(OPS) !== syncedLogisticsJson) {
      localDirtyAreas.logistics = true;
    }
    if (isTabAllowed('importacoes') && snapshotImportSig(H) !== syncedImportSig) {
      localDirtyAreas.importacoes = true;
      localDirtyAreas.dados = true;
    }

    if (!isRestrictedUser()) {
      localDirtyAreas.dados = true;
      localDirtyAreas.importacoes = true;
      localDirtyAreas.mp = true;
      localDirtyAreas.ops = true;
    }
  }

  function hasPendingRestrictedChanges() {
    return (
      localDirtyBatchTs.size > 0 ||
      Object.keys(localDeletedBatches).length > 0 ||
      localDirtyAreas.mpsPlans ||
      localDirtyAreas.weekWorkdays ||
      localDirtyAreas.qaFamilies ||
      localDirtyAreas.logistics ||
      (isTabAllowed('importacoes') && (localDirtyAreas.importacoes || localDirtyAreas.dados))
    );
  }

  function isPlainObject(v) {
    return Boolean(v && typeof v === 'object' && !Array.isArray(v));
  }

  // Merge 3-vias por campo: se Usuario A mudou a Etapa e Usuario B mudou o Lote na mesma batelada, AMBOS sobrevivem!
  function mergeObject3Way(baseObj, localObj, remoteObj, lTs, rTs, depth = 0) {
    const base = isPlainObject(baseObj) ? baseObj : {};
    const loc = isPlainObject(localObj) ? localObj : {};
    const rem = isPlainObject(remoteObj) ? remoteObj : {};
    const keys = new Set([...Object.keys(base), ...Object.keys(loc), ...Object.keys(rem)]);
    const out = {};

    keys.forEach(k => {
      if (depth === 0 && (k === 'updatedAt' || k === 'updatedBy')) {
        out[k] = lTs >= rTs ? loc[k] : rem[k];
        return;
      }
      const bVal = base[k];
      const lVal = loc[k];
      const rVal = rem[k];
      const bStr = JSON.stringify(bVal);
      const lStr = JSON.stringify(lVal);
      const rStr = JSON.stringify(rVal);

      if (lStr === rStr) {
        if (lVal !== undefined) out[k] = structuredClone(lVal);
      } else if (lStr !== bStr && rStr === bStr) {
        // Apenas este usuario alterou este campo
        if (lVal !== undefined) out[k] = structuredClone(lVal);
      } else if (rStr !== bStr && lStr === bStr) {
        // Apenas outro colega alterou este campo
        if (rVal !== undefined) out[k] = structuredClone(rVal);
      } else {
        // Ambos alteraram o mesmo campo
        if (depth < 2 && isPlainObject(lVal) && isPlainObject(rVal)) {
          out[k] = mergeObject3Way(bVal, lVal, rVal, lTs, rTs, depth + 1);
        } else {
          const winner = lTs >= rTs ? lVal : rVal;
          if (winner !== undefined) out[k] = structuredClone(winner);
        }
      }
    });

    out.updatedAt = Math.max(Number(lTs) || 0, Number(rTs) || 0) || Date.now();
    out.updatedBy = lTs >= rTs ? (loc.updatedBy || rem.updatedBy || getUserName()) : (rem.updatedBy || loc.updatedBy || 'Nuvem');
    return out;
  }

  // Merge inteligente de bateladas + planos + catalogo para impedir sobrescrita entre 3+ usuarios simultaneos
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

    // 2) Mesclar bateladas individualmente pelo ID + 3-vias por campo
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
      const base = syncedBatchObjMap.get(id) || null;
      const delTs = Number(mergedDeleted[id] || 0);
      const rTs = Number(rb?.updatedAt || rb?.createdAt || 0);
      const lTs = Number(lb?.updatedAt || lb?.createdAt || 0);

      // Se foi excluida depois da ultima edicao, respeitar exclusao
      if (delTs > 0 && delTs >= Math.max(rTs, lTs)) return;

      if (rb && !lb) {
        // Batelada criada/atualizada por outro colega -> preservar!
        mergedBatches.push(rb);
      } else if (lb && !rb) {
        // Batelada criada localmente -> preservar!
        mergedBatches.push(lb);
      } else if (rb && lb) {
        const isDirtyLocal = localDirtyBatchTs.has(id);
        if (!isDirtyLocal) {
          // Este usuario NAO mexeu nesta batelada -> adotar versao remota do colega!
          mergedBatches.push(rb);
        } else if (base) {
          // Este usuario mexeu E temos o snapshot base -> merge 3-vias campo a campo!
          mergedBatches.push(mergeObject3Way(base, lb, rb, lTs, rTs, 0));
        } else {
          // Fallback sem base: vence o timestamp mais recente
          mergedBatches.push(lTs >= rTs ? lb : rb);
        }
      }
    });

    // 3) Mesclar planos mensais e itens do PMP somente se este usuario realmente alterou planos
    const mergeNestedObj = (rem, loc) => {
      const out = structuredClone(rem && typeof rem === 'object' ? rem : {});
      if (localDirtyAreas.mpsPlans && loc && typeof loc === 'object') {
        Object.entries(loc).forEach(([k, v]) => {
          if (isPlainObject(v) && isPlainObject(out[k])) {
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
      const previousLocalWeek = initialPullDone ? ($('weekSelect')?.value || OPS?.week || '') : '';
      lastRemoteRow = structuredClone(row);

      const hasLocalBatchOrPlanWork = preserveLocalDirty && (
        localDirtyBatchTs.size > 0 ||
        Object.keys(localDeletedBatches).length > 0 ||
        localDirtyAreas.mpsPlans
      );

      if (hasLocalBatchOrPlanWork) {
        MPS = mergeMpsState(MPS, row.mps);
      } else {
        MPS = row.mps && typeof row.mps === 'object' ? structuredClone(row.mps) : { items: {}, batches: [] };
      }

      D = sanitizeData(structuredClone(row.dados));
      H = Array.isArray(row.importacoes) ? structuredClone(row.importacoes) : [];
      BATCH_REFS = row.batch_refs && typeof row.batch_refs === 'object' ? structuredClone(row.batch_refs) : BATCH_REFS;
      MP = row.mp && typeof row.mp === 'object' ? structuredClone(row.mp) : MP;

      const remoteOps = row.ops && typeof row.ops === 'object' ? structuredClone(row.ops) : {};
      const localWorkdays = localDirtyAreas.weekWorkdays && OPS?.weekWorkdays ? structuredClone(OPS.weekWorkdays) : null;
      const localQaFamilies = localDirtyAreas.qaFamilies && OPS?.qaFamilyOverrides ? structuredClone(OPS.qaFamilyOverrides) : null;
      const localLogistics = preserveLocalDirty && localDirtyAreas.logistics && OPS?.logistics ? structuredClone(OPS.logistics) : null;
      OPS = remoteOps;
      if (localWorkdays) {
        OPS.weekWorkdays = Object.assign({}, OPS.weekWorkdays || {}, localWorkdays);
      }
      if (localQaFamilies) {
        OPS.qaFamilyOverrides = Object.assign({}, OPS.qaFamilyOverrides || {}, localQaFamilies);
      }
      if (localLogistics) {
        OPS.logistics = mergeLogisticsState(localLogistics, OPS.logistics, localDirtyAreas.importacoes);
      }
      // Manter a semana visualizada localmente por cada usuario para a tela nao pular quando outro colega trocar de semana
      if (previousLocalWeek) {
        OPS.week = previousLocalWeek;
      }

      if (!OPS.density) OPS.density = {};
      if (!OPS.packStock) OPS.packStock = {};
      if (!OPS.areaOverrides) OPS.areaOverrides = {};
      if (!OPS.stockOverrides) OPS.stockOverrides = {};
      if (!OPS.v63AreaOverrides) OPS.v63AreaOverrides = {};
      if (!OPS.v63StockOverrides) OPS.v63StockOverrides = {};
      if (!OPS.formulaLinks) OPS.formulaLinks = {};
      if (!OPS.formulaOverrides) OPS.formulaOverrides = {};
      if (!OPS.weekWorkdays) OPS.weekWorkdays = {};
      if (!OPS.qaFamilyOverrides) OPS.qaFamilyOverrides = {};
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
        OPS?.relatorio3011Tarde2SyncV116 &&
        OPS?.phytomaisCadastroV127 &&
        OPS?.neutrolBolCadastroV129 &&
        OPS?.mastergreenCadastroV130 &&
        OPS?.bolControlCleanTank5LV136 &&
        OPS?.cepalControlNeutrolV139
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
        OPS?.relatorio3011Tarde2SyncV116 ||
        OPS?.phytomaisCadastroV127 ||
        OPS?.neutrolBolCadastroV129 ||
        OPS?.mastergreenCadastroV130 ||
        OPS?.bolControlCleanTank5LV136 ||
        OPS?.cepalControlNeutrolV139
      );

      origSave();

      localRevision = Number(row.revision || 1);
      localStorage.setItem(REV_KEY, String(localRevision));

      if (!preserveLocalDirty) {
        rebuildSyncedSnapshots(MPS, OPS, H);
        localDirtyBatchTs.clear();
        localDeletedBatches = {};
        localDirtyAreas = { dados: false, importacoes: false, mpsPlans: false, weekWorkdays: false, qaFamilies: false, logistics: false, mp: false, ops: false };
      }

      // Atualizar seletores leves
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

      // Renderizar APENAS a aba ativa para manter fluidez instantanea mesmo com 3+ usuarios conectados
      renderActiveTabOnly();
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

  // Coalesce multiplas notificacoes (broadcast + postgres_changes + polling) em um unico pull leve
  function requestCoalescedPull(force = true, delayMs = 150) {
    if (force) queuedPullForce = true;
    if (pullCoalesceTimer) clearTimeout(pullCoalesceTimer);
    pullCoalesceTimer = setTimeout(() => {
      pullCoalesceTimer = null;
      const shouldForce = queuedPullForce;
      queuedPullForce = false;
      pullFromCloud(shouldForce);
    }, delayMs);
  }

  async function pullFromCloud(force = false) {
    if (isAutomatedTestEnv() || !getAccessToken()) return;
    if (!force && isDialogEditing()) {
      deferredRemotePull = true;
      return;
    }
    if (isPulling) {
      queuedPull = true;
      if (force) queuedPullForce = true;
      return;
    }
    isPulling = true;
    try {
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
        const hasPendingLocal = Boolean(
          pushTimer || pendingPush || isPushing ||
          localDirtyBatchTs.size > 0 || Object.keys(localDeletedBatches).length > 0
        );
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
    } finally {
      isPulling = false;
      if (queuedPull) {
        const nextForce = queuedPullForce;
        queuedPull = false;
        queuedPullForce = false;
        setTimeout(() => pullFromCloud(nextForce), 120);
      }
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
      // Usuarios restritos (PCP2 / QUALIDADE / LOGISTICA) so enviam o que realmente alteraram
      // (MPS mesclado 3-vias, weekWorkdays, qaFamilyOverrides, OPS.logistics e, se tiver acesso a Importacoes CIGAM, dados/importacoes)
      const mergedMps = mergeMpsState(MPS, base.mps);
      const mergedOps = structuredClone(base.ops && typeof base.ops === 'object' ? base.ops : {});
      if (localDirtyAreas.weekWorkdays && OPS?.weekWorkdays) {
        mergedOps.weekWorkdays = Object.assign({}, mergedOps.weekWorkdays || {}, OPS.weekWorkdays);
      }
      if (localDirtyAreas.qaFamilies && OPS?.qaFamilyOverrides) {
        mergedOps.qaFamilyOverrides = Object.assign({}, mergedOps.qaFamilyOverrides || {}, OPS.qaFamilyOverrides);
      }
      if (localDirtyAreas.logistics && OPS?.logistics) {
        mergedOps.logistics = mergeLogisticsState(OPS.logistics, base.ops?.logistics, localDirtyAreas.importacoes);
      }
      const payload = {
        mps: mergedMps,
        ops: mergedOps,
        updated_by: user,
        client_id: CLIENT_ID,
        revision: nextRev,
        updated_at: nowIso
      };
      if (isTabAllowed('importacoes') && (localDirtyAreas.importacoes || localDirtyAreas.dados)) {
        payload.dados = mergeDadosIfAdmin(D, base.dados);
        payload.importacoes = H;
      }
      return payload;
    }

    // Admin: se houve alteracao remota no meio tempo, mescla MPS 3-vias e Logistica protegendo alteracoes de PCP2, QUALIDADE e LOGISTICA
    const finalMps = remoteBaseRow ? mergeMpsState(MPS, remoteBaseRow.mps) : MPS;
    const finalDados = remoteBaseRow ? mergeDadosIfAdmin(D, remoteBaseRow.dados) : D;
    const finalOps = remoteBaseRow
      ? Object.assign({}, remoteBaseRow.ops || {}, OPS || {}, {
          weekWorkdays: Object.assign({}, remoteBaseRow.ops?.weekWorkdays || {}, OPS?.weekWorkdays || {}),
          qaFamilyOverrides: Object.assign({}, remoteBaseRow.ops?.qaFamilyOverrides || {}, OPS?.qaFamilyOverrides || {}),
          logistics: mergeLogisticsState(OPS?.logistics, remoteBaseRow.ops?.logistics, localDirtyAreas.importacoes)
        })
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

  function waitMs(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function pushToCloudNow(reasonLabel) {
    if (isAutomatedTestEnv() || !getAccessToken() || !initialPullDone || isApplyingRemote) return;
    if (isRestrictedUser() && !hasPendingRestrictedChanges()) {
      // Mudanca apenas de visualizacao local (ex.: trocar semana no filtro) nao gera gravacao desnecessaria
      const who = lastRemoteRow?.updated_by || getUserName();
      const when = formatShortTime(lastRemoteRow?.updated_at);
      setCloudStatus('online', `Nuvem On • Rev #${localRevision} (${who}${when ? ' às ' + when : ''})`);
      return;
    }
    if (isPushing) {
      pendingPush = true;
      return;
    }
    isPushing = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }

    // Fotografar exatamente quais alteracoes entraram neste envio (protege edicoes feitas durante o upload)
    const pushedBatchTs = new Map(localDirtyBatchTs);
    const pushedDeleted = Object.assign({}, localDeletedBatches);
    const pushedMpsPlansJson = snapshotMpsPlans(MPS);
    const pushedWorkdaysJson = snapshotWeekWorkdays(OPS);
    const pushedQaFamiliesJson = snapshotQaFamilies(OPS);
    const pushedLogisticsJson = snapshotLogistics(OPS);
    const pushedImportSig = snapshotImportSig(H);

    try {
      setCloudStatus('syncing', 'Salvando na nuvem...');
      const user = reasonLabel || getUserName();
      const MAX_CAS_TRIES = 7;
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
          // Se houve merge com alteracoes de outro colega, atualizar a tela ativa com o resultado consolidado
          if (remoteConflictRow) {
            isApplyingRemote = true;
            try {
              MPS = structuredClone(savedRow.mps || bodyObj.mps);
              if (savedRow.ops?.logistics) {
                OPS.logistics = structuredClone(savedRow.ops.logistics);
              }
              if ((!isRestrictedUser() || isTabAllowed('importacoes')) && Array.isArray(savedRow.dados)) {
                D = sanitizeData(structuredClone(savedRow.dados));
              }
              if ((!isRestrictedUser() || isTabAllowed('importacoes')) && Array.isArray(savedRow.importacoes)) {
                H = structuredClone(savedRow.importacoes);
              }
              origSave();
              renderActiveTabOnly();
            } finally {
              isApplyingRemote = false;
            }
          }
          break;
        }

        // Conflito detectado (outro dos 3 usuarios salvou uma revisao mais nova!): buscar e mesclar 3-vias sem perder nada
        setCloudStatus('syncing', `Mesclando alterações simultâneas (${attempt}/${MAX_CAS_TRIES})...`);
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

        // Pequeno jitter aleatorio (80-280ms) para evitar colisao repetida entre 3 acessos simultaneos
        await waitMs(80 + Math.floor(Math.random() * 200));
      }

      if (!savedRow) {
        throw new Error('Muitas edições simultâneas. Nova tentativa automática em instantes...');
      }

      lastRemoteRow = structuredClone(savedRow);
      localRevision = Number(savedRow.revision || (localRevision + 1));
      localStorage.setItem(REV_KEY, String(localRevision));
      rebuildSyncedSnapshots(savedRow.mps || MPS, savedRow.ops || OPS, savedRow.importacoes || H);

      // Limpar APENAS o que foi efetivamente salvo neste envio (se o usuario editou algo durante o upload, permanece marcado!)
      pushedBatchTs.forEach((ts, id) => {
        if (localDirtyBatchTs.get(id) === ts) {
          localDirtyBatchTs.delete(id);
        }
      });
      Object.entries(pushedDeleted).forEach(([id, ts]) => {
        if (localDeletedBatches[id] === ts) {
          delete localDeletedBatches[id];
        }
      });
      if (snapshotMpsPlans(MPS) === pushedMpsPlansJson) localDirtyAreas.mpsPlans = false;
      if (snapshotWeekWorkdays(OPS) === pushedWorkdaysJson) localDirtyAreas.weekWorkdays = false;
      if (snapshotQaFamilies(OPS) === pushedQaFamiliesJson) localDirtyAreas.qaFamilies = false;
      if (snapshotLogistics(OPS) === pushedLogisticsJson) localDirtyAreas.logistics = false;
      if (snapshotImportSig(H) === pushedImportSig) {
        localDirtyAreas.importacoes = false;
        localDirtyAreas.dados = false;
      }
      if (!isRestrictedUser()) {
        localDirtyAreas.mp = false;
        localDirtyAreas.ops = false;
      }

      // Se novas edicoes ocorreram enquanto este upload estava em andamento, agendar novo envio imediatamente
      if (localDirtyBatchTs.size > 0 || Object.keys(localDeletedBatches).length > 0 || localDirtyAreas.logistics || localDirtyAreas.importacoes) {
        pendingPush = true;
      }

      retryAttempts = 0;

      const when = formatShortTime(savedRow.updated_at || new Date().toISOString());
      setCloudStatus('online', `Salvo na nuvem ✓ • Rev #${localRevision} (${user} às ${when})`);
      broadcastUpdate(localRevision, user);
    } catch (err) {
      console.error('Erro ao salvar na nuvem:', err);
      retryAttempts++;
      const delay = Math.min(12000, 2000 * retryAttempts);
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
    if (isRestrictedUser() && !hasPendingRestrictedChanges()) return;
    if (pushTimer) clearTimeout(pushTimer);
    setCloudStatus('syncing', 'Salvando alteração na nuvem...');
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pushToCloudNow();
    }, 280);
  }

  // Interceptar save() global para rastrear alteracoes de bateladas e sincronizar automaticamente
  const origSave = window.save || save;
  const wrappedSave = function () {
    const res = origSave.apply(this, arguments);
    if (!isApplyingRemote && initialPullDone && getAccessToken()) {
      try { trackLocalMutations(); } catch (e) { console.error('trackLocalMutations', e); }
      scheduleCloudPush();
    }
    return res;
  };
  window.save = wrappedSave;
  save = wrappedSave;

  function teardownRealtimeAndPolling() {
    if (pollingInterval) { clearInterval(pollingInterval); pollingInterval = null; }
    if (pullCoalesceTimer) { clearTimeout(pullCoalesceTimer); pullCoalesceTimer = null; }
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

      // 1) Canal Broadcast ultraleve (~80 bytes) para notificacao instantanea entre TIAGO, PCP2 e QUALIDADE
      broadcastChannel = client
        .channel('pcp_ctec_broadcast', { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'state_updated' }, ({ payload }) => {
          if (!payload || payload.client_id === CLIENT_ID) return;
          if (Number(payload.revision || 0) <= localRevision) return;
          if (isPushing || pushTimer) {
            // Ha edicao local pendente: o CAS merge 3-vias cuidara disso no push
            return;
          }
          if (isDialogEditing()) {
            deferredRemotePull = true;
            setCloudStatus('remote', `Atualização de ${payload.updated_by || 'colega'} pronta (feche a janela para aplicar)`);
            return;
          }
          requestCoalescedPull(true, 150);
        })
        .subscribe();

      // 2) Canal Postgres Changes como segunda camada em tempo real (coalescido para nunca duplicar render)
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
            requestCoalescedPull(true, 180);
          }
        )
        .subscribe();
    } catch (e) {
      console.warn('Realtime indisponível, usando polling rápido de 4s:', e);
    }

    // 3) Polling ultraleve a cada 4 segundos (garante sincronia rapida mesmo com bloqueio de WebSocket)
    pollingInterval = setInterval(async () => {
      if (isPollingTick || isPulling || !getAccessToken() || !initialPullDone || document.hidden || isPushing || isApplyingRemote || pushTimer) return;
      isPollingTick = true;
      try {
        if (deferredRemotePull && !isDialogEditing()) {
          await pullFromCloud(true);
          return;
        }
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
      } catch (e) {
      } finally {
        isPollingTick = false;
      }
    }, 4000);
  }

  // Se fechar um modal enquanto havia atualizacao remota esperando, aplicar imediatamente
  function watchDialogCloses() {
    if (window.__pcpDialogCloseWatched) return;
    window.__pcpDialogCloseWatched = true;
    document.querySelectorAll('dialog').forEach(dlg => {
      dlg.addEventListener('close', () => {
        if (deferredRemotePull && !isDialogEditing() && !isPushing && !pushTimer) {
          setTimeout(() => requestCoalescedPull(true, 100), 80);
        }
      });
    });
  }

  // Protecao contra fechar aba/navegador enquanto ainda estiver enviando dados para a nuvem
  window.addEventListener('beforeunload', (e) => {
    if (getAccessToken() && (pushTimer || isPushing || retryTimer || localDirtyBatchTs.size > 0 || localDirtyAreas.logistics || localDirtyAreas.importacoes)) {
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

  // Se a internet cair e voltar, retomar sincronizacao automaticamente sem perder nada
  window.addEventListener('online', () => {
    if (!getAccessToken() || !initialPullDone) return;
    if (retryTimer || localDirtyBatchTs.size > 0 || Object.keys(localDeletedBatches).length > 0 || localDirtyAreas.logistics || localDirtyAreas.importacoes) {
      pushToCloudNow();
    } else if (!isPushing && !pushTimer) {
      requestCoalescedPull(false, 200);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && getAccessToken() && initialPullDone && !isPushing && !pushTimer) {
      requestCoalescedPull(false, 150);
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
    if (pushTimer || isPushing || localDirtyBatchTs.size > 0 || localDirtyAreas.logistics || localDirtyAreas.importacoes) {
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
    dirtyTabs.clear();
    syncedBatchMap.clear();
    syncedBatchObjMap.clear();
    localDirtyBatchTs.clear();
    localDeletedBatches = {};
    localDirtyAreas = { dados: false, importacoes: false, mpsPlans: false, weekWorkdays: false, qaFamilies: false, logistics: false, mp: false, ops: false };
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
