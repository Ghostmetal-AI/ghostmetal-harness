window.__ModuleLoader__.load({
  id: '@ghostmetal/harness-workbench',
  factory: require => {
    const React = require('react'), h = React.createElement;
    let createPortal = null;
    try { createPortal = require('react-dom')?.createPortal || null; } catch {}

    const COPY = {
      en: {
        launcherTitle: 'Memory, documents, and checks',
        launcherLabel: 'Working memory',
        modalTitle: 'Working memory',
        subtitle: 'documents, sources, and workspace index',
        close: 'Close',
        tabs: [
          ['status', 'Status'],
          ['search', 'Documents'],
          ['memory', 'Memory'],
          ['evidence', 'Sources'],
          ['web', 'Web'],
          ['check', 'Audit'],
        ],
        running: 'Working…',
        errDefault: 'Operation failed.',
        errNoWorkspace: 'Select a chat in a project workspace first, then open Working memory.',
        errNoResearch: 'No project configured. Set projectPath in workbench.json inside your GhostMetal profile and reopen Sources.',
        ariaCheck: 'Document path',
        ariaWeb: 'Website URL',
        ariaSearch: 'Search query',
        phCheck: 'Full path to PDF, DOCX, or PPTX',
        phWeb: 'https://example.org/...',
        phSearch: 'Search indexed project documents…',
        btnCheck: 'Audit',
        btnWeb: 'Read',
        btnSearch: 'Search',
        indexRequired: 'Index has not been built yet. Open Status and run Rebuild index.',
        indexStale: 'Changed or deleted files are excluded until you run Rebuild index under Status.',
        webHint: 'Fast local extraction via Scrapling. Pages requiring a browser automatically fall back to Camoufox.',
        evidenceUnconfigured: 'Scientific source verification is scoped to a project. Set projectPath in workbench.json and restart.',
        webFailed: 'Page unavailable: ',
        webPartial: 'Page partially extracted: ',
        checkHint: 'Audit saves a report and preview without modifying the source document. Track progress under Status.',
        kpiDocs: 'Documents',
        kpiMemory: 'Memory records',
        kpiSemantic: 'Semantic chunks',
        kpiJobs: 'Background jobs',
        phaseReady: 'Ready',
        phasePrefix: 'Status: ',
        workHeading: 'Workspace index',
        railHeading: 'Background activity',
        rowWatcher: 'File watcher',
        watcherOn: 'Active',
        watcherOff: 'Manual refresh',
        watcherRunning: 'Indexing now',
        rowKeyword: 'Keyword index',
        keywordReady: 'Available',
        keywordMissing: 'Not built',
        rowSemantic: 'Semantic search',
        semanticReady: 'Local model ready',
        semanticLoading: 'Loading local model',
        semanticOff: 'Not loaded',
        rowResearch: 'Research sources',
        researchOn: 'Configured',
        researchOff: 'Not configured',
        failuresPrefix: 'Needs attention: ',
        failuresSuffix: ' files skipped (others remain searchable).',
        rebuildIndex: 'Rebuild index',
        rawIndexDetails: 'Folders and index diagnostics',
        recentTurns: 'Recent chat turns',
        noJobsYet: 'No background jobs yet. Index builds, document audits, and web reads appear here.',
        emptySearch: 'Enter a query above to search indexed workspace documents.',
        emptyMemory: 'No saved project memory records yet.',
        emptyEvidence: 'No verified source records found for this query.',
        emptyWeb: 'Enter a URL above to extract clean readable text.',
        emptyCheck: 'Enter a local PDF, DOCX, or PPTX path above to run an audit.',
        jobWebFailed: 'read failed',
        jobStates: { running: 'running', completed: 'completed', failed: 'failed', interrupted: 'interrupted' },
        auditStarted: 'Audit started. Track results in the Status tab.',
        sourceFallback: 'Source',
        versionPrefix: 'Version: ',
        cached: 'cached',
        secUnit: 's',
        provenanceSummary: 'Provenance',
        statusSummary: 'Status: ',
        unverified: 'unverified',
        editBtn: 'Edit',
        forgetBtn: 'Forget',
        confirmForget: 'Delete this record from memory?',
        editLabel: 'Edit memory record',
        saveBtn: 'Save',
        cancelBtn: 'Cancel',
      },
      ru: {
        launcherTitle: 'Память, документы и проверки',
        launcherLabel: 'Рабочая память',
        modalTitle: 'Рабочая память',
        subtitle: 'документы, источники и индекс проекта',
        close: 'Закрыть',
        tabs: [
          ['status', 'Состояние'],
          ['search', 'Документы'],
          ['memory', 'Память'],
          ['evidence', 'Источники'],
          ['web', 'Сайты'],
          ['check', 'Проверить'],
        ],
        running: 'Выполняется…',
        errDefault: 'Не удалось выполнить операцию.',
        errNoWorkspace: 'Выберите чат в рабочей папке проекта, затем откройте рабочую память.',
        errNoResearch: 'Проект не выбран. Укажите папку проекта (projectPath) в файле workbench.json профиля GhostMetal, затем откройте «Источники» снова.',
        ariaCheck: 'Путь к документу',
        ariaWeb: 'Адрес сайта',
        ariaSearch: 'Поисковый запрос',
        phCheck: 'Полный путь к PDF, DOCX или PPTX',
        phWeb: 'https://example.org/...',
        phSearch: 'Поиск по документам выбранного проекта…',
        btnCheck: 'Проверить',
        btnWeb: 'Прочитать',
        btnSearch: 'Найти',
        indexRequired: 'Индекс ещё не создан. Откройте «Состояние» и нажмите «Обновить индекс».',
        indexStale: 'Изменённые или удалённые документы исключены. Обновите индекс во вкладке «Состояние».',
        webHint: 'Быстрое чтение через Scrapling. Если страница требует браузера, GM подключит Camoufox.',
        evidenceUnconfigured: 'Проверка научных источников привязана к проекту. Укажите папку проекта (projectPath) в workbench.json и перезапустите приложение.',
        webFailed: 'Страница недоступна: ',
        webPartial: 'Страница прочитана не полностью: ',
        checkHint: 'Проверка сохраняет отчёт и превью, не изменяя исходный документ. За ходом следите во вкладке «Состояние».',
        kpiDocs: 'Документов',
        kpiMemory: 'Записей памяти',
        kpiSemantic: 'Фрагментов',
        kpiJobs: 'Фоновых задач',
        phaseReady: 'Готово',
        phasePrefix: 'Состояние: ',
        workHeading: 'Индекс рабочей области',
        railHeading: 'Фоновая активность',
        rowWatcher: 'Наблюдение за файлами',
        watcherOn: 'Включено',
        watcherOff: 'Ручное обновление',
        watcherRunning: 'Идёт индексация',
        rowKeyword: 'Поиск по словам',
        keywordReady: 'Доступен',
        keywordMissing: 'Не создан',
        rowSemantic: 'Смысловой поиск',
        semanticReady: 'Локальная модель готова',
        semanticLoading: 'Загрузка модели',
        semanticOff: 'Не загружен',
        rowResearch: 'Научные источники',
        researchOn: 'Настроены',
        researchOff: 'Не настроены',
        failuresPrefix: 'Требуют внимания: ',
        failuresSuffix: ' файлов пропущено (остальные доступны в поиске).',
        rebuildIndex: 'Обновить индекс',
        rawIndexDetails: 'Папки и подробности индекса',
        recentTurns: 'Последние ходы чатов',
        noJobsYet: 'Фоновых задач пока нет. Здесь появятся обновления индекса, проверки документов и чтения страниц.',
        emptySearch: 'Введите запрос выше для поиска по проиндексированным документам проекта.',
        emptyMemory: 'Сохранённых записей памяти пока нет.',
        emptyEvidence: 'Проверенных источников по этому запросу не найдено.',
        emptyWeb: 'Введите адрес сайта выше для извлечения текста.',
        emptyCheck: 'Укажите путь к локальному PDF, DOCX или PPTX для запуска проверки.',
        jobWebFailed: 'ошибка чтения',
        jobStates: { running: 'в работе', completed: 'завершено', failed: 'ошибка', interrupted: 'прервано' },
        auditStarted: 'Проверка запущена. Результат появится во вкладке «Состояние».',
        sourceFallback: 'Источник',
        versionPrefix: 'Версия: ',
        cached: 'из кеша',
        secUnit: 'с',
        provenanceSummary: 'Откуда известно',
        statusSummary: 'Статус: ',
        unverified: 'не проверено',
        editBtn: 'Исправить',
        forgetBtn: 'Забыть',
        confirmForget: 'Удалить эту запись из памяти?',
        editLabel: 'Исправить запись',
        saveBtn: 'Сохранить',
        cancelBtn: 'Отмена',
      },
    };

    function readLang() {
      const doc = typeof document !== 'undefined' ? document : typeof window !== 'undefined' ? window.document : null;
      const raw = (doc?.documentElement?.lang || '').toLowerCase();
      return raw.startsWith('ru') ? 'ru' : 'en';
    }

    function useLang() {
      const [lang, setLang] = React.useState(readLang);
      React.useEffect(() => {
        const doc = typeof document !== 'undefined' ? document : typeof window !== 'undefined' ? window.document : null;
        const Obs = typeof MutationObserver === 'function' ? MutationObserver : typeof window !== 'undefined' ? window.MutationObserver : null;
        if (!doc?.documentElement || typeof Obs !== 'function') return;
        const sync = () => setLang(readLang());
        sync();
        const obs = new Obs(sync);
        obs.observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
        return () => obs.disconnect();
      }, []);
      return lang;
    }

    const layersIcon = () => h('svg', { viewBox: '0 0 24 24', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block', flexShrink: 0 } },
      h('path', { d: 'm12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z' }),
      h('path', { d: 'm22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65' }),
      h('path', { d: 'm22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65' }));

    function hash2(x, y) {
      let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }

    function smoothstep(e0, e1, x) {
      const v = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
      return v * v * (3 - 2 * v);
    }

    // Static 30-deg isometric PlateWaves horizon (ServiceHeader parity, zero animation loop)
    function StaticHeaderWaves() {
      const canvasRef = React.useRef(null);
      React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || typeof window === 'undefined' || typeof canvas.getContext !== 'function') return;
        let g = null;
        try { g = canvas.getContext('2d', { alpha: false }); } catch { return; }
        if (!g) return;

        const readPal = () => {
          const doc = typeof document !== 'undefined' ? document : window.document;
          const dark = Boolean(doc?.body?.hasAttribute('data-ds-dark-theme'));
          if (dark) {
            return { well: '#0B0B0A', strip: '#0E0E0D', carbon: '#111111', graphite: '#151515', control: '#191919', steel: '#262626', line: '#3A3A3A', sigEdge: '#1D5976', sig: '#29ADEF' };
          }
          return { well: '#E4E1D9', strip: '#EFEDE7', carbon: '#F7F6F2', graphite: '#EBE9E2', control: '#E0DDD5', steel: '#D5D1C7', line: '#B9B5AB', sigEdge: '#7AC8EF', sig: '#29ADEF' };
        };

        const render = () => {
          const r = canvas.getBoundingClientRect();
          const w = Math.max(120, r.width || 640);
          const ht = Math.max(96, r.height || 120);
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(ht * dpr);
          const pal = readPal();

          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.fillStyle = pal.strip;
          g.fillRect(0, 0, w, ht);

          const K = 0.8660254;
          const step = 21.6;
          const maxLift = 9.5;
          const cx = w * 0.56, cy = ht * 0.54;
          const span = Math.ceil(Math.max(w / (step * K), ht / step) * 0.72) + 6;
          const dx = step * K * 0.5;
          const dy = step * 0.25;
          const t = 2.4;

          g.lineWidth = 1;
          g.strokeStyle = pal.control;
          g.beginPath();
          for (let n = -span; n <= span; n++) {
            const i0 = n - 0.5, jA = -span - 0.5, jB = span + 0.5;
            g.moveTo(cx + (i0 - jA) * step * K, cy + (i0 + jA) * step * 0.5);
            g.lineTo(cx + (i0 - jB) * step * K, cy + (i0 + jB) * step * 0.5);
            const j0 = n - 0.5, iA = -span - 0.5, iB = span + 0.5;
            g.moveTo(cx + (iA - j0) * step * K, cy + (iA + j0) * step * 0.5);
            g.lineTo(cx + (iB - j0) * step * K, cy + (iB + j0) * step * 0.5);
          }
          g.stroke();

          for (let sum = -span * 2; sum <= span * 2; sum++) {
            const iMin = Math.max(-span, sum - span);
            const iMax = Math.min(span, sum + span);
            for (let i = iMin; i <= iMax; i++) {
              const j = sum - i;
              const bx = cx + (i - j) * step * K;
              const by = cy + (i + j) * step * 0.5;
              if (bx < -step * 2 || bx > w + step * 2 || by < -step * 2 || by > ht + step * 2) continue;

              let ux = (bx - w * 0.52) * 0.0052;
              let uy = (by - ht * 0.5) * 0.0064;
              ux += 0.36 * Math.sin(uy * 1.12 - t * 0.44);
              uy += 0.32 * Math.cos(ux * 1.04 + t * 0.38);
              const w1 = Math.sin(-ux * 0.94 - uy * 0.62 - t * 0.85) * 0.5 + 0.5;
              const w2 = Math.sin(ux * 0.76 - uy * 0.96 - t * 0.62 + 1.9) * 0.5 + 0.5;
              const w3 = Math.cos(ux * 0.5 + uy * 0.83 + t * 0.48 + 3.4) * 0.5 + 0.5;
              const raw = smoothstep(0.44, 0.88, w1 * 0.44 + w2 * 0.34 + w3 * 0.22);
              const grit = (hash2(i, j) - 0.5) * 0.22 * 0.48;
              const edge = Math.max(0, 1 - Math.pow(Math.abs(by - ht * 0.5) / (ht * 0.56), 3.2));
              const v = Math.max(0, Math.min(1, raw + grit)) * edge;
              const lift = v > 0.2 ? ((v - 0.2) / 0.8) * maxLift : 0;
              if (lift < 0.5) continue;

              const ty = by - lift;
              const pick = hash2(i + 19, j - 37);
              const isSig = v >= 0.90 && pick > 0.78;
              const isSigEdge = !isSig && v >= 0.84 && pick > 0.68;

              g.fillStyle = pal.well;
              g.strokeStyle = isSig || isSigEdge ? pal.sigEdge : pal.steel;
              g.beginPath();
              g.moveTo(bx - dx * 2, ty);
              g.lineTo(bx, ty + dy * 2);
              g.lineTo(bx, by + dy * 2);
              g.lineTo(bx - dx * 2, by);
              g.closePath();
              g.fill();
              g.stroke();

              g.fillStyle = pal.strip;
              g.beginPath();
              g.moveTo(bx, ty + dy * 2);
              g.lineTo(bx + dx * 2, ty);
              g.lineTo(bx + dx * 2, by);
              g.lineTo(bx, by + dy * 2);
              g.closePath();
              g.fill();
              g.stroke();

              g.fillStyle = v > 0.54 ? pal.graphite : pal.carbon;
              g.strokeStyle = isSig ? pal.sig : isSigEdge ? pal.sigEdge : v > 0.5 ? pal.line : pal.steel;
              g.beginPath();
              g.moveTo(bx, ty - dy * 2);
              g.lineTo(bx + dx * 2, ty);
              g.lineTo(bx, ty + dy * 2);
              g.lineTo(bx - dx * 2, ty);
              g.closePath();
              g.fill();
              g.stroke();
            }
          }
        };

        render();
        let roTimer = 0;
        const RO = typeof ResizeObserver === 'function' ? ResizeObserver : window.ResizeObserver;
        const ro = typeof RO === 'function' ? new RO(() => {
          if (roTimer) clearTimeout(roTimer);
          roTimer = setTimeout(() => { roTimer = 0; render(); }, 160);
        }) : null;
        if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
        const doc = typeof document !== 'undefined' ? document : window.document;
        const MO = typeof MutationObserver === 'function' ? MutationObserver : window.MutationObserver;
        const mo = typeof MO === 'function' && doc?.body ? new MO(render) : null;
        if (mo && doc?.body) mo.observe(doc.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
        return () => { if (roTimer) clearTimeout(roTimer); ro?.disconnect(); mo?.disconnect(); };
      }, []);

      return h('div', {
        'aria-hidden': true,
        'data-gm-static-waves': 'true',
        style: {
          position: 'absolute',
          inset: '0 0 0 22%',
          zIndex: 0,
          pointerEvents: 'none',
          WebkitMaskImage: 'linear-gradient(to right, transparent 0%, #000 46%)',
          maskImage: 'linear-gradient(to right, transparent 0%, #000 46%)',
        },
      }, h('canvas', { ref: canvasRef, style: { display: 'block', width: '100%', height: '100%' } }));
    }

    const styles = {
      input: { width: '100%', minWidth: 0, font: '400 14px/20px var(--dsw-font-family)', color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-sm, 6px)', padding: '8px 12px', boxSizing: 'border-box' },
      button: { font: '500 13px/20px var(--dsw-font-family)', color: 'inherit', background: 'var(--dsw-alias-button-elevated-fill)', border: '1px solid var(--dsw-alias-border-l3)', padding: '7px 12px', borderRadius: 'var(--dsw-radius-sm, 6px)', cursor: 'pointer', boxSizing: 'border-box', whiteSpace: 'nowrap' },
      card: { padding: 16, marginTop: 12, border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', overflowWrap: 'anywhere' },
      mono: { fontFamily: 'var(--ds-font-family-code)', fontSize: 12 },
    };

    return { inject: ['slots', 'connection', 'uiSession'], apply(ctx) {
      async function call(method, args, t) {
        const result = await ctx.connection.rpc.call('/api', 'gmWorkbench/' + method, { args: method === 'status' || args === undefined ? {} : { args } });
        if (!result.ok) {
          const message = result.error?.message ?? t.errDefault;
          throw new Error(
            message.includes('WORKSPACE_NOT_SELECTED') ? t.errNoWorkspace :
            message.includes('RESEARCH_WORKSPACE_NOT_CONFIGURED') ? t.errNoResearch :
            message);
        }
        return result.value;
      }

      function WorkspacePanel({ sessionId, close }) {
        const lang = useLang();
        const t = COPY[lang];
        const [tab, setTab] = React.useState('status');
        const [tabData, setTabData] = React.useState({});
        const [meta, setMeta] = React.useState(null);
        const [error, setError] = React.useState('');
        const [query, setQuery] = React.useState('');
        const [busy, setBusy] = React.useState(false);
        const [edit, setEdit] = React.useState(null);
        const alive = React.useRef(true), serial = React.useRef(0), busyRef = React.useRef(false), tabRef = React.useRef('status');
        const tRef = React.useRef(t);
        tRef.current = t;
        tabRef.current = tab;

        React.useEffect(() => { alive.current = true; return () => { alive.current = false; serial.current++; }; }, []);
        React.useEffect(() => {
          const doc = typeof document !== 'undefined' ? document : typeof window !== 'undefined' ? window.document : null;
          if (!doc) return;
          const onKey = e => { if (e.key === 'Escape') close(); };
          doc.addEventListener('keydown', onKey);
          return () => doc.removeEventListener('keydown', onKey);
        }, [close]);

        const run = async (method, args = {}, target = true, targetTab = tabRef.current) => {
          const revision = ++serial.current;
          const current = () => alive.current && serial.current === revision;
          setError(''); setBusy(true); busyRef.current = true;
          try {
            const scoped = method.startsWith('workspace');
            if (scoped && !sessionId) throw Error(tRef.current.errNoWorkspace);
            const value = await call(method, scoped ? { ...args, sessionId } : args, tRef.current);
            if (!current()) return;
            if (method === 'workspaceStatus' && value) setMeta({ projectLabel: value.projectLabel, phase: value.phase });
            if (target && targetTab) setTabData(prev => ({ ...prev, [targetTab]: value }));
            return value;
          } catch (e) { if (current()) setError(e.message); }
          finally { if (current()) { setBusy(false); busyRef.current = false; } }
        };

        const changeTab = key => {
          if (key === tab) return;
          serial.current++;
          busyRef.current = false;
          setBusy(false);
          setTab(key);
          setError('');
          setEdit(null);
          setQuery('');
        };

        React.useEffect(() => {
          if (tab === 'status') run('workspaceStatus', {}, true, 'status');
          else if (tab === 'memory' || tab === 'evidence') run(tab === 'memory' ? 'memories' : 'evidence', {}, true, tab);
        }, [tab]);

        React.useEffect(() => {
          if (tab !== 'status' || !sessionId) return;
          const timer = setInterval(() => { if (!busyRef.current) run('workspaceStatus', {}, true, 'status'); }, 10000);
          return () => clearInterval(timer);
        }, [tab, sessionId]);

        const data = tabData[tab] ?? null;
        const hasLoadedTab = Object.prototype.hasOwnProperty.call(tabData, tab);
        const btn = (text, onClick, extra = {}) => h('button', { type: 'button', style: styles.button, onClick, disabled: busy, ...extra }, text);
        const rows = Array.isArray(data) ? data : data?.records ?? data?.results ?? data?.hits ?? data?.entries ?? (tab === 'web' && data?.text ? [data] : []);

        const kpi = (label, value, sub) => h('div', { key: label, style: { padding: '14px 16px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', minWidth: 0 } },
          h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 } }, label),
          h('div', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 22, fontWeight: 500, lineHeight: 1.15, letterSpacing: '-0.02em', color: 'var(--dsw-alias-label-primary)' } }, value),
          sub ? h('div', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', marginTop: 4 } }, sub) : null);

        const kvRow = (label, value, tone) => h('div', { key: label, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, padding: '10px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)' } },
          h('span', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, label),
          h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 12, fontWeight: 500, color: tone || 'var(--dsw-alias-label-primary)', textAlign: 'right' } }, value));

        const card = (item, i) => h('article', { key: item.id ?? i, style: styles.card },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' } },
            h('strong', { style: { fontWeight: 500, fontSize: 15 } }, item.title ?? item.path ?? item.claim ?? item.key ?? item.id ?? t.sourceFallback)),
          item.url && h('p', { style: { margin: '6px 0' } }, h('a', { href: item.url, target: '_blank', rel: 'noreferrer', style: { color: 'var(--dsw-alias-link)', fontFamily: 'var(--ds-font-family-code)', fontSize: 12 } }, item.url)),
          h('p', { style: { whiteSpace: 'pre-wrap', margin: '8px 0', fontSize: 14, lineHeight: 1.55 } }, item.text ?? item.snippet ?? item.quotation ?? item.summary ?? ''),
          h('small', { style: { color: 'var(--dsw-alias-label-secondary)', fontFamily: 'var(--ds-font-family-code)', fontSize: 12 } }, [item.locator && JSON.stringify(item.locator), item.hash && t.versionPrefix + item.hash.slice(0, 12), item.updatedAt, item.method, item.cached && t.cached, item.elapsedMs !== undefined && (item.elapsedMs / 1000).toFixed(1) + ' ' + t.secUnit].filter(Boolean).join(' · ')),
          item.source && h('details', { style: { marginTop: 10 } }, h('summary', { style: { cursor: 'pointer', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.provenanceSummary), h('pre', { style: { ...styles.mono, whiteSpace: 'pre-wrap', margin: '8px 0 0' } }, JSON.stringify(item.source, null, 2))),
          tab === 'evidence' && h('details', { style: { marginTop: 10 } }, h('summary', { style: { cursor: 'pointer', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.statusSummary + (item.label ?? t.unverified)), h('p', null, item.reason ?? ''), h('pre', { style: { ...styles.mono, whiteSpace: 'pre-wrap' } }, JSON.stringify({ sources: item.sources, channels: item.channels, artifact: item.artifact, locator: item.artifactLocator, scope: item.scopeLimit }, null, 2))),
          tab === 'memory' && h('div', { style: { display: 'flex', gap: 8, marginTop: 12 } },
            btn(t.editBtn, () => setEdit({ id: item.id, text: item.text })),
            btn(t.forgetBtn, async () => { if (window.confirm(t.confirmForget) && await run('forgetMemory', { id: item.id }, false)) run('memories', {}); })));

        const embedded = data?.library?.embeddedChunks ?? 0;
        const totalChunks = data?.library?.chunks ?? 0;
        const semPct = totalChunks > 0 ? Math.min(100, Math.round((embedded / totalChunks) * 100)) : 0;

        const modalEl = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t.modalTitle, 'data-gm-workbench-modal': 'true', style: { position: 'fixed', inset: 0, background: 'var(--dsw-alias-bg-mask-1)', zIndex: 10000, display: 'grid', placeItems: 'center', padding: 24 }, onClick: e => { if (e.target === e.currentTarget) close(); } },
            h('section', { style: { background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-lg, 10px)', width: 'min(1040px, calc(100vw - 48px))', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', height: 'min(820px, 88vh)', display: 'flex', flexDirection: 'column', boxShadow: 'none', overflow: 'hidden', font: '14px/1.5 var(--dsw-font-family)' } },
              // Recessed ServiceHeader strip with static PlateWaves horizon (matching website inner pages)
              h('header', { style: { position: 'relative', overflow: 'hidden', padding: '24px 24px 22px', minHeight: 108, boxSizing: 'border-box', background: 'var(--dsw-alias-bg-module-platform)', borderBottom: '1px solid var(--dsw-alias-border-l2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 } },
                h(StaticHeaderWaves),
                h('div', { style: { position: 'relative', zIndex: 1, minWidth: 0 } },
                  h('h2', { style: { margin: 0, fontSize: 22, fontWeight: 500, letterSpacing: '-0.02em', lineHeight: 1.15 } }, t.modalTitle),
                  h('small', { style: { display: 'block', marginTop: 6, color: 'var(--dsw-alias-label-secondary)', fontSize: 13 } },
                    h('span', { style: { fontFamily: 'var(--ds-font-family-code)', color: 'var(--dsw-alias-label-primary)' } }, meta?.projectLabel ?? data?.projectLabel ?? 'GhostMetal'),
                    meta?.phase ? ' · ' + (meta.phase === 'ready' ? t.phaseReady : t.phasePrefix + meta.phase) : '',
                    ' · ' + t.subtitle)),
                btn(t.close, close, { disabled: false, style: { ...styles.button, position: 'relative', zIndex: 1 } })),

              // Hairline tab bar with non-shifting busy indicator
              h('nav', { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '12px 22px', flexWrap: 'wrap', borderBottom: '1px solid var(--dsw-alias-border-l2)' } },
                ...t.tabs.map(([key, label]) => btn(label, () => changeTab(key), {
                  disabled: false,
                  'aria-pressed': tab === key,
                  'data-gm-primary': tab === key ? 'true' : undefined,
                  style: {
                    ...styles.button,
                    borderColor: tab === key ? 'transparent' : 'var(--dsw-alias-border-l3)',
                    color: tab === key ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-primary)',
                    background: tab === key ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-button-elevated-fill)',
                  },
                })),
                h('span', {
                  role: 'status',
                  'aria-live': 'polite',
                  style: {
                    marginLeft: 'auto',
                    fontSize: 12,
                    color: 'var(--dsw-alias-label-secondary)',
                    opacity: busy ? 1 : 0,
                    pointerEvents: 'none',
                    whiteSpace: 'nowrap',
                    transition: 'opacity 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                  },
                }, t.running)),

              // Main body
              h('main', { style: { overflowY: 'auto', scrollbarGutter: 'stable', padding: '18px 22px 24px', flex: 1, minHeight: 0 } },
                ['search', 'memory', 'evidence', 'web', 'check'].includes(tab) && h('form', {
                  onSubmit: e => {
                    e.preventDefault();
                    if (tab === 'check') run('audit', { path: query, ...(sessionId ? { sessionId } : {}) }, true, 'check');
                    else if (tab === 'web') run('webRead', { url: query, mode: 'auto' }, true, 'web');
                    else run(tab === 'search' ? 'workspaceSearch' : tab === 'memory' ? 'memories' : 'evidence', { query }, true, tab);
                  },
                  style: { display: 'flex', gap: 8, marginBottom: 14 },
                },
                  h('input', { style: styles.input, 'aria-label': tab === 'check' ? t.ariaCheck : tab === 'web' ? t.ariaWeb : t.ariaSearch, value: query, onChange: e => setQuery(e.target.value), placeholder: tab === 'check' ? t.phCheck : tab === 'web' ? t.phWeb : t.phSearch }),
                  btn(tab === 'check' ? t.btnCheck : tab === 'web' ? t.btnWeb : t.btnSearch, undefined, { type: 'submit', 'data-gm-primary': 'true', style: { ...styles.button, background: 'var(--dsw-alias-button-primary-fill)', color: 'var(--dsw-alias-label-primary-foreground)', borderColor: 'transparent', padding: '8px 16px' } })),

                h('div', { key: tab, className: 'gm-workbench-tab-pane' },
                  error && h('p', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)', background: 'var(--dsw-alias-interactive-bg-hover-danger)', border: '1px solid var(--dsw-alias-state-error-primary)', borderRadius: 'var(--dsw-radius-sm, 6px)', padding: '10px 12px', margin: '0 0 14px', fontSize: 13 } }, error),

                  tab === 'search' && ['index_required', 'index_stale'].includes(data?.status) && h('p', { role: 'status', style: { color: 'var(--dsw-alias-state-warn-label)', fontSize: 13 } }, data.status === 'index_required' ? t.indexRequired : t.indexStale),
                  tab === 'web' && h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13, margin: '0 0 10px' } }, t.webHint),
                  tab === 'evidence' && data?.configured === false && h('p', { role: 'status', style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13 } }, t.evidenceUnconfigured),
                  tab === 'web' && data?.status && data.status !== 'ok' && h('p', { role: 'alert', style: { color: 'var(--dsw-alias-state-warn-label)', fontSize: 13 } }, (data.status === 'failed' ? t.webFailed : t.webPartial) + (data.error?.message ?? data.warnings?.join(' ') ?? data.status)),
                  tab === 'check' && h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13, margin: '0 0 10px' } }, t.checkHint),

                  // Variant C Status dashboard
                  tab === 'status' && data && h(React.Fragment, null,
                    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 18 } },
                      kpi(t.kpiDocs, String(data.library?.documents ?? 0)),
                      kpi(t.kpiMemory, String(data.memory?.records ?? 0)),
                      kpi(t.kpiSemantic, totalChunks > 0 ? embedded + '/' + totalChunks : '0', totalChunks > 0 ? semPct + '%' : undefined),
                      kpi(t.kpiJobs, String((data.jobs ?? []).length))),

                    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, alignItems: 'start' } },
                      // Left: Variant C open workspace column with 44px #29ADEF focal notch
                      h('div', { style: { position: 'relative', borderTop: '1px solid var(--dsw-alias-border-l3)', paddingTop: 14, minWidth: 0 } },
                        h('div', { 'aria-hidden': true, style: { position: 'absolute', left: 0, top: -1, width: 44, height: 2, background: 'var(--dsw-alias-brand-primary)', pointerEvents: 'none' } }),
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 10 } },
                          h('h3', { style: { margin: 0, fontSize: 15, fontWeight: 500 } }, t.workHeading),
                          btn(t.rebuildIndex, async () => { if (await run('workspaceIndex', {}, false, 'status')) run('workspaceStatus', {}, true, 'status'); })),
                        kvRow(t.rowWatcher, data.library?.running ? t.watcherRunning : data.library?.watching === true ? t.watcherOn : t.watcherOff, data.library?.running ? 'var(--dsw-alias-brand-primary)' : data.library?.watching === true ? 'var(--dsw-alias-state-success-primary)' : undefined),
                        kvRow(t.rowKeyword, data.library?.lastRefresh ? t.keywordReady : t.keywordMissing, data.library?.lastRefresh ? 'var(--dsw-alias-state-success-primary)' : undefined),
                        kvRow(t.rowSemantic, data.library?.semantic?.mode === 'ready' ? t.semanticReady : data.library?.semantic?.mode === 'loading' ? t.semanticLoading : t.semanticOff, data.library?.semantic?.mode === 'ready' ? 'var(--dsw-alias-state-success-primary)' : undefined),
                        totalChunks > 0 && h('div', { style: { padding: '8px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)' } },
                          h('div', { style: { height: 4, borderRadius: 2, background: 'var(--dsw-alias-border-l2)', overflow: 'hidden' } },
                            h('div', { style: { height: '100%', width: semPct + '%', background: 'var(--dsw-alias-brand-primary)' } }))),
                        kvRow(t.rowResearch, data.research?.configured ? t.researchOn : t.researchOff, data.research?.configured ? 'var(--dsw-alias-state-success-primary)' : undefined),
                        !!data.library?.failures?.length && h('p', { style: { color: 'var(--dsw-alias-state-warn-label)', fontSize: 13, margin: '10px 0 0' } }, t.failuresPrefix + data.library.failures.length + t.failuresSuffix),
                        h('details', { style: { marginTop: 12 } },
                          h('summary', { style: { cursor: 'pointer', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.rawIndexDetails),
                          h('pre', { style: { ...styles.mono, whiteSpace: 'pre-wrap', margin: '8px 0 0', padding: 12, borderRadius: 'var(--dsw-radius-sm, 6px)', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l2)' } }, JSON.stringify(data.library, null, 2)))),

                      // Right: Variant C utility rail card
                      h('div', { style: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', overflow: 'hidden', minWidth: 0 } },
                        h('div', { style: { padding: '12px 16px', background: 'var(--dsw-alias-bg-module-platform)', borderBottom: '1px solid var(--dsw-alias-border-l2)', fontSize: 13, fontWeight: 500 } }, t.railHeading),
                        h('div', { style: { padding: 14 } },
                          !(data.jobs ?? []).length && !(data.recentTurns ?? []).length
                            ? h('p', { style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 } }, t.noJobsYet)
                            : h(React.Fragment, null,
                                ...(data.jobs ?? []).map(job => h('details', { key: job.id, style: { padding: '8px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)' } },
                                  h('summary', { style: { cursor: 'pointer', fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 8 } },
                                    h('span', null, job.label),
                                    h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 12, color: job.state === 'failed' ? 'var(--dsw-alias-state-error-primary)' : job.state === 'completed' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-brand-primary)' } }, job.kind === 'web' && job.result?.status === 'failed' ? t.jobWebFailed : (t.jobStates[job.state] ?? job.state))),
                                  h('pre', { style: { ...styles.mono, whiteSpace: 'pre-wrap', margin: '8px 0 0' } }, JSON.stringify(job.result ?? job.error ?? job, null, 2)))),
                                (data.recentTurns ?? []).length > 0 && h('details', { style: { paddingTop: 8 } },
                                  h('summary', { style: { cursor: 'pointer', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.recentTurns),
                                  h('pre', { style: { ...styles.mono, whiteSpace: 'pre-wrap', margin: '8px 0 0' } }, JSON.stringify(data.recentTurns, null, 2)))))))),

                  tab !== 'status' && rows.length > 0 && rows.map(card),
                  tab !== 'status' && !busy && !error && rows.length === 0 && !data?.id && (!['memory', 'evidence'].includes(tab) || hasLoadedTab) && h('div', { style: { padding: '24px 18px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-secondary)', fontSize: 13 } },
                    tab === 'search' ? t.emptySearch : tab === 'memory' ? t.emptyMemory : tab === 'evidence' ? t.emptyEvidence : tab === 'web' ? t.emptyWeb : t.emptyCheck),
                  tab !== 'status' && data?.id && h('p', { style: { fontSize: 13, color: 'var(--dsw-alias-state-success-primary)' } }, t.auditStarted),
                  edit && h('div', { style: styles.card },
                    h('label', { style: { display: 'block', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.editLabel,
                      h('textarea', { rows: 5, style: { ...styles.input, marginTop: 6 }, value: edit.text, onChange: e => setEdit({ ...edit, text: e.target.value }) })),
                    h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
                      btn(t.saveBtn, async () => { const r = await run('editMemory', edit, false, 'memory'); if (r) { setEdit(null); run('memories', {}, true, 'memory'); } }),
                      btn(t.cancelBtn, () => setEdit(null))))
                )
              )
            )
          );
        if (typeof createPortal === 'function' && typeof document !== 'undefined' && document.body) {
          return createPortal(modalEl, document.body);
        }
        return modalEl;
      }

      function Panel({ useSessions, wide = true }) {
        const lang = useLang();
        const t = COPY[lang];
        const sessionId = useSessions(state => {
          const selected = Object.values(state.byId).filter(session => (session.retainedBy.mainView ?? 0) > 0);
          return selected.length === 1 ? selected[0].id : undefined;
        });
        const [open, setOpen] = React.useState(false);
        const rail = wide === false;
        return h(React.Fragment, null,
          h('div', {
            'data-gm-workbench-trigger': 'true',
            style: {
              width: rail ? 'auto' : '100%',
              padding: rail ? '0 0 8px' : '0 4px 6px',
              boxSizing: 'border-box',
              display: 'flex',
              justifyContent: 'center',
            },
          },
            h('button', {
              type: 'button',
              'data-gm-sidebar-btn': 'true',
              'aria-label': t.launcherLabel,
              style: {
                ...styles.button,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: rail ? 'center' : 'flex-start',
                gap: rail ? 0 : 8,
                width: rail ? 36 : '100%',
                height: rail ? 36 : undefined,
                minHeight: rail ? 36 : 34,
                minWidth: 0,
                padding: rail ? 0 : styles.button.padding,
                textAlign: rail ? 'center' : 'left',
                background: 'transparent',
              },
              title: t.launcherTitle,
              onClick: () => setOpen(true),
            },
              layersIcon(),
              !rail ? h('span', {
                className: 'gm-sidebar-btn-label',
                style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
              }, t.launcherLabel) : null)),
          open && h(WorkspacePanel, { key: sessionId === undefined ? 'unselected' : 'session:' + sessionId, sessionId, close: () => setOpen(false) }));
      }
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'ghostmetal-workbench', order: 5 }, Panel));
    } };
  }
});
