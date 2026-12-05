window.__ModuleLoader__.load({ id: '@ghostmetal/harness-workspace-context', factory: require => {
  const React = require('react'), h = React.createElement, langSubs = new Set();
  let langWatching = false;
  const readLang = () => typeof document !== 'undefined' && /^ru\b/i.test(document.documentElement?.lang || '') ? 'ru' : 'en';
  const subLang = fn => {
    if (!langWatching && typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
      langWatching = true;
      new MutationObserver(() => { for (const f of langSubs) f(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    }
    langSubs.add(fn);
    return () => langSubs.delete(fn);
  };
  const useLang = () => typeof React.useSyncExternalStore === 'function' ? React.useSyncExternalStore(subLang, readLang, readLang) : readLang();

  const COPY = {
    en: {
      title: 'Project Prompt & Reference Folders',
      desc: 'Configure a custom system prompt per workspace and attach read-only reference folders (e.g., forks or sibling repos) for side-by-side comparison without granting write permissions.',
      checking: 'Workspace context: loading…',
      workspaceLabel: 'Workspace path',
      workspacePlaceholder: 'Absolute path to workspace',
      promptLabel: 'Custom project prompt',
      promptPlaceholder: 'Instructions applied only to this workspace (architecture notes, style rules, comparison goals)…',
      activeWriteLabel: 'Active writable folder (exactly one folder can be edited at a time)',
      activeWritePrimary: 'Primary workspace (default)',
      badgeWrite: 'WRITE',
      badgeReadOnly: 'READ-ONLY',
      refsTitle: 'Additional project folders',
      refsEmpty: 'No reference folders attached.',
      aliasPlaceholder: 'Alias (e.g. upstream-fork)',
      pathPlaceholder: 'Absolute folder path',
      btnAddFolder: 'Add folder',
      btnRemove: 'Remove',
      btnSave: 'Save project settings',
      saved: 'Project settings saved.',
      errors: {
        INVALID_WORKSPACE_PATH: 'Enter an absolute workspace path.',
        INVALID_REF_FOLDER_PATH: 'Reference folder path must be absolute.',
        REF_FOLDER_MISSING: 'Reference folder does not exist.',
        REF_FOLDER_NOT_DIRECTORY: 'Reference folder must be an existing non-symlink directory.',
        DISALLOWED_REF_FOLDER: 'Root, home, or credential directories cannot be attached.',
        TOO_MANY_REF_FOLDERS: 'Maximum 12 reference folders per workspace.',
        OWNER_REQUIRED: 'Only the application owner can edit workspace settings.',
        GENERIC: 'Failed to save workspace settings.',
      },
    },
    ru: {
      title: 'Промпт проекта и папки для сравнения',
      desc: 'Задайте свой кастомный промпт отдельно для каждого проекта и подключите дополнительные папки в режиме только чтения (например, форки или похожие проекты) без выдачи прав на запись.',
      checking: 'Контекст проекта: загрузка…',
      workspaceLabel: 'Путь к проекту (workspace)',
      workspacePlaceholder: 'Полный путь к папке проекта',
      promptLabel: 'Кастомный промпт проекта',
      promptPlaceholder: 'Инструкции только для этого проекта (правила архитектуры, стиль, контекст)…',
      activeWriteLabel: 'Активная папка для записи (изменять можно ровно одну папку)',
      activeWritePrimary: 'Основная папка проекта (по умолчанию)',
      badgeWrite: 'ЗАПИСЬ',
      badgeReadOnly: 'ТОЛЬКО ЧТЕНИЕ',
      refsTitle: 'Дополнительные папки проекта',
      refsEmpty: 'Дополнительные папки не подключены.',
      aliasPlaceholder: 'Имя (например, upstream-fork)',
      pathPlaceholder: 'Полный путь к папке',
      btnAddFolder: 'Добавить папку',
      btnRemove: 'Удалить',
      btnSave: 'Сохранить настройки проекта',
      saved: 'Настройки проекта сохранены.',
      errors: {
        INVALID_WORKSPACE_PATH: 'Укажите полный путь к проекту.',
        INVALID_REF_FOLDER_PATH: 'Путь к дополнительной папке должен быть полным.',
        REF_FOLDER_MISSING: 'Указанная папка не существует.',
        REF_FOLDER_NOT_DIRECTORY: 'Нужна существующая папка (не файл и не симлинк).',
        DISALLOWED_REF_FOLDER: 'Нельзя подключать корневую, домашнюю или служебную папку с секретами.',
        TOO_MANY_REF_FOLDERS: 'Максимум 12 дополнительных папок на проект.',
        OWNER_REQUIRED: 'Изменять настройки проекта может только владелец приложения.',
        GENERIC: 'Не удалось сохранить настройки проекта.',
      },
    },
  };

  const control = { font: '500 13px/20px var(--dsw-font-family)', minHeight: 36, maxWidth: '100%', boxSizing: 'border-box', padding: '7px 12px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-button-elevated-fill)', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', cursor: 'pointer' };
  const field = { ...control, font: '400 13px/20px var(--ds-font-family-code)', display: 'block', width: '100%', minWidth: 0, marginTop: 4, background: 'var(--dsw-alias-bg-layer-1)', borderColor: 'var(--dsw-alias-border-l4)', cursor: 'text' };
  const panel = { font: '14px/1.5 var(--dsw-font-family)', padding: '14px 0', width: '100%', maxWidth: 580, minWidth: 0, boxSizing: 'border-box', color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' };
  const alert = { padding: '10px 12px', borderRadius: 'var(--dsw-radius-sm, 6px)', border: '1px solid var(--dsw-alias-state-error-primary)', background: 'var(--dsw-alias-interactive-bg-hover-danger)', color: 'var(--dsw-alias-state-error-primary)', fontSize: 13, marginTop: 10 };

  return {
    inject: ['slots', 'connection'],
    apply(ctx) {
      async function call(method, args) {
        const reply = await ctx.connection.rpc.call('/api', 'gmWorkspaceContext/' + method, { args: args === undefined ? {} : { args } });
        if (!reply.ok) {
          const t = COPY[readLang()].errors;
          const code = Object.keys(t).find(k => reply.error?.message?.includes(k));
          throw Error(t[code] || t.GENERIC);
        }
        return reply.value;
      }

      function WorkspaceContextSettings() {
        const t = COPY[useLang()];
        const [loaded, setLoaded] = React.useState(false);
        const [workspace, setWorkspace] = React.useState('');
        const [customPrompt, setCustomPrompt] = React.useState('');
        const [folders, setFolders] = React.useState([]);
        const [activeWriteAlias, setActiveWriteAlias] = React.useState('');
        const [newAlias, setNewAlias] = React.useState('');
        const [newPath, setNewPath] = React.useState('');
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState('');
        const [notice, setNotice] = React.useState('');

        async function loadWorkspace(targetWs) {
          setBusy(true); setError('');
          try {
            const val = await call('status', targetWs ? { workspace: targetWs } : {});
            setWorkspace(val.current?.workspace || val.defaultWorkspace || targetWs || '');
            setCustomPrompt(val.current?.customPrompt || '');
            setFolders(val.current?.referenceFolders || []);
            setActiveWriteAlias(val.current?.activeWriteAlias || '');
            setLoaded(true);
          } catch (e) {
            setError(e.message);
            setLoaded(true);
          } finally {
            setBusy(false);
          }
        }

        React.useEffect(() => { loadWorkspace(''); }, []);

        function addFolder() {
          if (!newPath.trim()) return;
          setFolders(prev => [...prev, { alias: newAlias.trim() || newPath.trim().split(/[\\/]/).filter(Boolean).pop() || 'ref', path: newPath.trim() }]);
          setNewAlias('');
          setNewPath('');
        }

        async function save() {
          setBusy(true); setError(''); setNotice('');
          try {
            const val = await call('configure', { workspace, customPrompt, referenceFolders: folders, activeWriteAlias });
            setWorkspace(val.current.workspace);
            setCustomPrompt(val.current.customPrompt);
            setFolders(val.current.referenceFolders);
            setActiveWriteAlias(val.current.activeWriteAlias || '');
            setNotice(t.saved);
          } catch (e) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }

        if (!loaded) return h('div', null, error || t.checking);

        return h('section', { 'data-gm-workspace-context': true, style: panel },
          h('strong', { style: { fontWeight: 500, fontSize: 15 } }, t.title),
          h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13, margin: '4px 0 12px' } }, t.desc),
          h('label', { style: { display: 'block', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
            t.workspaceLabel,
            h('input', { style: field, value: workspace, disabled: busy, placeholder: t.workspacePlaceholder, onChange: e => setWorkspace(e.target.value), onBlur: () => { if (workspace.trim()) loadWorkspace(workspace.trim()); } }),
          ),
          h('label', { style: { display: 'block', marginTop: 12, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
            t.promptLabel,
            h('textarea', { style: { ...field, minHeight: 92, resize: 'vertical', fontFamily: 'var(--dsw-font-family)' }, value: customPrompt, disabled: busy, placeholder: t.promptPlaceholder, onChange: e => setCustomPrompt(e.target.value) }),
          ),
          h('label', { style: { display: 'block', marginTop: 12, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
            t.activeWriteLabel,
            h('select', { style: { ...field, cursor: 'pointer' }, value: activeWriteAlias, disabled: busy, onChange: e => setActiveWriteAlias(e.target.value) },
              h('option', { value: '' }, t.activeWritePrimary),
              folders.map((item, idx) => h('option', { key: item.alias + idx, value: item.alias }, `${item.alias} — ${item.path}`)),
            ),
          ),
          h('div', { style: { marginTop: 14 } },
            h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 } }, t.refsTitle),
            folders.length === 0
              ? h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', margin: '0 0 8px' } }, t.refsEmpty)
              : h('ul', { style: { listStyle: 'none', padding: 0, margin: '0 0 8px', display: 'grid', gap: 6 } },
                  folders.map((item, idx) => {
                    const isWrite = activeWriteAlias && item.alias.toLowerCase() === activeWriteAlias.toLowerCase();
                    return h('li', { key: item.path + idx, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)' } },
                      h('div', { style: { minWidth: 0, fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                        h('strong', { style: { fontWeight: 500 } }, item.alias),
                        h('span', { style: { fontSize: 10.5, fontWeight: 500, padding: '1px 6px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l3)', color: isWrite ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)' } }, isWrite ? t.badgeWrite : t.badgeReadOnly),
                        h('span', { style: { fontFamily: 'var(--ds-font-family-code)', color: 'var(--dsw-alias-label-secondary)' } }, item.path),
                      ),
                      h('button', { type: 'button', style: { ...control, minHeight: 28, padding: '2px 8px', fontSize: 12 }, disabled: busy, onClick: () => { if (isWrite) setActiveWriteAlias(''); setFolders(prev => prev.filter((_, i) => i !== idx)); } }, t.btnRemove),
                    );
                  })),
            h('div', { style: { display: 'grid', gridTemplateColumns: '150px 1fr auto', gap: 8, alignItems: 'end' } },
              h('input', { style: { ...field, marginTop: 0 }, value: newAlias, disabled: busy, placeholder: t.aliasPlaceholder, onChange: e => setNewAlias(e.target.value) }),
              h('input', { style: { ...field, marginTop: 0 }, value: newPath, disabled: busy, placeholder: t.pathPlaceholder, onChange: e => setNewPath(e.target.value) }),
              h('button', { type: 'button', style: control, disabled: busy || !newPath.trim(), onClick: addFolder }, t.btnAddFolder),
            ),
          ),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 14 } },
            h('button', { type: 'button', style: control, disabled: busy || !workspace.trim(), onClick: save }, t.btnSave),
          ),
          notice && h('p', { role: 'status', style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)', marginTop: 8 } }, notice),
          error && h('p', { role: 'alert', style: alert }, error),
        );
      }

      ctx.slots.inject('settings.general.item', () => ctx.slots.register({ name: 'settings.general.item', id: 'gm-workspace-context', order: 46 }, WorkspaceContextSettings));
    },
  };
}});
