window.__ModuleLoader__.load({
  id: '@ghostmetal/harness-workbench',
  factory: require => {
    const React = require('react'), h = React.createElement;
    const styles = { input: { width: '100%', minWidth: 0, font: 'inherit', lineHeight: '20px', color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-sm)', padding: '7px 11px', boxSizing: 'border-box' }, button: { font: 'inherit', lineHeight: '20px', color: 'inherit', background: 'var(--dsw-alias-button-elevated-fill)', border: '1px solid var(--dsw-alias-border-l3)', padding: '7px 11px', borderRadius: 'var(--dsw-radius-sm)', cursor: 'pointer', boxSizing: 'border-box' }, card: { padding: 16, marginTop: 12, border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-layer-1)', overflowWrap: 'anywhere' } };
    return { inject: ['slots', 'connection', 'uiSession'], apply(ctx) {
      async function call(method, args) {
        const result = await ctx.connection.rpc.call('/api', 'gmWorkbench/' + method, { args: method === 'status' || args === undefined ? {} : { args } });
        if (!result.ok) {
          const message = result.error?.message ?? 'Не удалось выполнить операцию';
          throw new Error(
            message.includes('WORKSPACE_NOT_SELECTED') ? 'Выберите чат в рабочей папке проекта, затем откройте рабочую память.' :
            message.includes('RESEARCH_WORKSPACE_NOT_CONFIGURED') ? 'Проект не выбран. Укажите папку проекта (projectPath) в файле workbench.json профиля GhostMetal, затем откройте «Источники» снова.' :
            message);
        }
        return result.value;
      }
      function WorkspacePanel({sessionId, close}) {
        const [tab, setTab] = React.useState('status'), [data, setData] = React.useState(null), [error, setError] = React.useState(''), [query, setQuery] = React.useState(''), [busy, setBusy] = React.useState(false), [edit, setEdit] = React.useState(null);
        const alive = React.useRef(true), serial = React.useRef(0), busyRef = React.useRef(false);
        React.useEffect(() => { alive.current = true; return () => { alive.current = false; serial.current++; }; }, []);
        const run = async (method, args = {}, target = true) => {
          const revision = ++serial.current;
          const current = () => alive.current && serial.current === revision;
          setError(''); setBusy(true); busyRef.current = true;
          try {
            const scoped = method.startsWith('workspace');
            if (scoped && !sessionId) throw Error('Выберите чат в рабочей папке проекта, затем откройте рабочую память.');
            const value = await call(method, scoped ? {...args, sessionId} : args);
            if (!current()) return;
            if (target) setData(value); return value;
          } catch (e) { if (current()) setError(e.message); }
          finally { if (current()) { setBusy(false); busyRef.current = false; } }
        };
        const changeTab = key => { serial.current++; busyRef.current = false; setBusy(false); setTab(key); setData(null); setError(''); setEdit(null); setQuery(''); };
        React.useEffect(() => {
          if (tab === 'status') run('workspaceStatus');
          else if (tab === 'memory' || tab === 'evidence') run(tab === 'memory' ? 'memories' : 'evidence');
        }, [tab]);
        React.useEffect(() => { if (tab !== 'status' || !sessionId) return; const timer = setInterval(() => { if (!busyRef.current) run('workspaceStatus'); }, 10000); return () => clearInterval(timer); }, [tab, sessionId]);
        const btn = (text, onClick, extra = {}) => h('button', { style: styles.button, onClick, disabled: busy, ...extra }, text);
        const rows = Array.isArray(data) ? data : data?.records ?? data?.results ?? data?.hits ?? data?.entries ?? (tab === 'web' && data?.text ? [data] : []);
        const card = (item, i) => h('article', { key: item.id ?? i, style: styles.card },
          h('strong', null, item.title ?? item.path ?? item.claim ?? item.key ?? item.id ?? 'Источник'),
          item.url && h('p', null, h('a', { href: item.url, target: '_blank', rel: 'noreferrer', style: { color: 'var(--dsw-alias-link)' } }, item.url)),
          h('p', { style: { whiteSpace: 'pre-wrap' } }, item.text ?? item.snippet ?? item.quotation ?? item.summary ?? ''),
          h('small', { style: { color: 'var(--dsw-alias-label-secondary)' } }, [item.locator && JSON.stringify(item.locator), item.hash && 'Версия: ' + item.hash.slice(0, 12), item.updatedAt, item.method, item.cached && 'из кеша', item.elapsedMs !== undefined && (item.elapsedMs / 1000).toFixed(1) + ' с'].filter(Boolean).join(' · ')),
          item.source && h('details', null, h('summary', null, 'Откуда известно'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(item.source, null, 2))),
          tab === 'evidence' && h('details', null, h('summary', null, 'Статус: ' + (item.label ?? 'не проверено')), h('p', null, item.reason ?? ''), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify({ sources: item.sources, channels: item.channels, artifact: item.artifact, locator: item.artifactLocator, scope: item.scopeLimit }, null, 2))),
          tab === 'memory' && h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } }, btn('Исправить', () => setEdit({ id: item.id, text: item.text })), btn('Забыть', async () => { if (window.confirm('Удалить эту запись из памяти?') && await run('forgetMemory', { id: item.id }, false)) run('memories', {}); })));
        return h(React.Fragment, null,
          h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Рабочая память', style: { position: 'fixed', inset: 0, background: 'var(--dsw-alias-bg-mask-1)', zIndex: 10000, display: 'grid', placeItems: 'center', padding: 24 }, onClick: e => { if (e.target === e.currentTarget) close(); } },
            h('section', { style: { background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-lg)', width: 'min(1040px, calc(100vw - 48px))', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', height: 'min(850px, 90vh)', display: 'flex', flexDirection: 'column', boxShadow: 'var(--dsw-elevation-prominent)' } },
              h('header', { style: { padding: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, h('div', null, h('h2', { style: { margin: 0 } }, 'Рабочая память'), h('small', null, (data?.projectLabel ?? 'GhostMetal') + ' · документы, источники и состояние')), btn('Закрыть', close, {disabled: false})),
              h('nav', { style: { display: 'flex', gap: 8, padding: '0 20px 14px', flexWrap: 'wrap' } }, ...[['status', 'Состояние'], ['search', 'Документы'], ['memory', 'Память'], ['evidence', 'Источники'], ['web', 'Сайты'], ['check', 'Проверить']].map(([key, label]) => btn(label, () => changeTab(key), {disabled: false, 'aria-pressed': tab === key, style: { ...styles.button, color: tab === key ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-primary)', background: tab === key ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-button-elevated-fill)' } }))),
              h('main', { style: { overflowY: 'auto', padding: '0 20px 24px', flex: 1 } },
                error && h('p', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)' } }, error),
                busy && h('p', { role: 'status' }, 'Выполняется…'),
                ['search', 'memory', 'evidence', 'web', 'check'].includes(tab) && h('form', { onSubmit: e => { e.preventDefault(); if (tab === 'check') run('audit', { path: query, ...(sessionId ? {sessionId} : {}) }); else if (tab === 'web') run('webRead', { url: query, mode: 'auto' }); else run(tab === 'search' ? 'workspaceSearch' : tab === 'memory' ? 'memories' : 'evidence', { query }); }, style: { display: 'flex', gap: 10 } }, h('input', { style: styles.input, 'aria-label': tab === 'check' ? 'Путь к документу' : tab === 'web' ? 'Адрес сайта' : 'Поисковый запрос', value: query, onChange: e => setQuery(e.target.value), placeholder: tab === 'check' ? 'Полный путь к PDF, DOCX или PPTX' : tab === 'web' ? 'https://example.org/...' : 'Поиск по документам выбранного проекта' }), btn(tab === 'check' ? 'Проверить' : tab === 'web' ? 'Прочитать' : 'Найти', undefined, { type: 'submit' })),
                tab === 'search' && ['index_required', 'index_stale'].includes(data?.status) && h('p', {role: 'status'}, data.status === 'index_required' ? 'Индекс ещё не создан. Откройте «Состояние» и нажмите «Обновить индекс».' : 'Изменённые или удалённые документы исключены из результатов. Обновите индекс во вкладке «Состояние».'),
                tab === 'web' && h('p', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Быстрое чтение через Scrapling. Если страница требует браузера, GM подключит Camoufox.'),
                tab === 'evidence' && data?.configured === false && h('p', { role: 'status', style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Проверка научных источников привязана к проекту. Укажите папку проекта (projectPath) в файле workbench.json профиля GhostMetal и перезапустите приложение — здесь появятся утверждения и их первоисточники.'),
                tab === 'web' && data?.status && data.status !== 'ok' && h('p', { role: 'alert', style: { color: 'var(--dsw-alias-state-warn-label)' } }, (data.status === 'failed' ? 'Страница недоступна: ' : 'Страница прочитана не полностью: ') + (data.error?.message ?? data.warnings?.join(' ') ?? data.status)),
                tab === 'check' && h('p', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Проверка сохраняет отчёт и превью. За ходом выполнения следите во вкладке «Состояние». Исходный документ не изменяется.'),
                tab === 'status' && data && h(React.Fragment, null,
                  h('div', { style: styles.card }, h('h3', null, data.phase === 'ready' ? 'Модули готовы' : 'Состояние: ' + data.phase),
                    h('p', null, 'Документов в проекте: ' + (data.library?.documents ?? 0) + ' · Записей памяти всего: ' + (data.memory?.records ?? 0)),
                    h('p', null, data.library?.running ? 'Идёт обновление индекса. Чат продолжает работать.' : data.library?.watching === true ? 'Наблюдение за изменениями файлов включено.' : 'Фоновое наблюдение выключено. Для новых документов и изменений обновите индекс вручную.'),
                    h('p', null, data.library?.lastRefresh ? 'Индекс доступен для поиска по словам.' : 'Индекс ещё не создан.'),
                    h('p', null, data.library?.semantic?.mode === 'ready' ? 'Смысловой поиск: локальная модель готова.' : data.library?.semantic?.mode === 'loading' ? 'Локальная модель смыслового поиска загружается.' : 'Локальная модель смыслового поиска не загружена.'),
                    h('p', null, 'Проиндексировано по смыслу: ' + (data.library?.embeddedChunks ?? 0) + ' из ' + (data.library?.chunks ?? 0) + ' фрагментов.'),
                    h('p', null, data.research?.configured ? 'Проверка научных источников настроена.' : 'Проверка научных источников не настроена: выберите папку проекта (projectPath) в workbench.json.'),
                    !!data.library?.failures?.length && h('p', { style: { color: 'var(--dsw-alias-state-warn-label)' } }, 'Требуют внимания: ' + data.library.failures.length + ' файлов. Остальные доступны в поиске.'),
                    btn('Обновить индекс', async () => { if (await run('workspaceIndex', {}, false)) run('workspaceStatus'); }),
                    h('details', null, h('summary', null, 'Папки и подробности индекса'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(data.library, null, 2)))),
                  ...(data.jobs ?? []).map(job => h('details', { style: styles.card, key: job.id }, h('summary', null, job.label + ' — ' + (job.kind === 'web' && job.result?.status === 'failed' ? 'ошибка чтения' : ({ running: 'в работе', completed: 'завершено', failed: 'ошибка', interrupted: 'прервано' }[job.state] ?? job.state))), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(job.result ?? job.error ?? job, null, 2)))),
                  (data.recentTurns ?? []).length > 0 && h('details', { style: styles.card }, h('summary', null, 'Последние ходы чатов'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(data.recentTurns, null, 2)))),
                tab !== 'status' && rows.map(card),
                tab !== 'status' && data?.id && h('p', null, 'Проверка запущена. Результат появится во вкладке «Состояние».'),
                edit && h('div', { style: styles.card }, h('label', null, 'Исправить запись', h('textarea', { rows: 5, style: styles.input, value: edit.text, onChange: e => setEdit({ ...edit, text: e.target.value }) })), h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } }, btn('Сохранить', async () => { const r = await run('editMemory', edit, false); if (r) { setEdit(null); run('memories', {}); } }), btn('Отмена', () => setEdit(null))))
              )
            )
          )
        );
      }
      function Panel({useSessions}) {
        // Native root slots receive useSessions; mainView retention is the
        // Controller's current-chat signal (not a guessed URL or browser cwd).
        const sessionId = useSessions(state => {
          const selected = Object.values(state.byId).filter(session => (session.retainedBy.mainView ?? 0) > 0);
          return selected.length === 1 ? selected[0].id : undefined;
        });
        const [open, setOpen] = React.useState(false);
        return h(React.Fragment, null,
          h('button', {style: {...styles.button, width: '100%', textAlign: 'left', background: 'transparent'}, title: 'Память, документы и проверки', onClick: () => setOpen(true)}, '◈ Рабочая память'),
          open && h(WorkspacePanel, {key: sessionId === undefined ? 'unselected' : 'session:' + sessionId, sessionId, close: () => setOpen(false)}));
      }
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'ghostmetal-workbench', order: 5 }, Panel));
    } };
  }
});
