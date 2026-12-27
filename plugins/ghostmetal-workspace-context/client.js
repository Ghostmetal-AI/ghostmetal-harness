window.__ModuleLoader__.load({
  id: '@ghostmetal/harness-workspace-context',
  factory: require => {
    const React = require('react');
    const h = React.createElement;
    const langSubs = new Set();
    let langWatching = false;
    const readLang = () => (typeof document !== 'undefined' && /^ru\b/i.test(document.documentElement?.lang || '') ? 'ru' : 'en');
    const subLang = fn => {
      if (!langWatching && typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
        langWatching = true;
        new MutationObserver(() => { for (const f of langSubs) f(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
      }
      langSubs.add(fn);
      return () => langSubs.delete(fn);
    };
    const useLang = () => (typeof React.useSyncExternalStore === 'function' ? React.useSyncExternalStore(subLang, readLang, readLang) : readLang());

    const COPY = {
      en: {
        navPrompts: 'System Prompts',
        promptsTitle: 'System Prompts',
        promptsIntro: 'Create reusable system prompts and choose a default. You can pick any saved prompt or write a custom one per project.',
        btnNewPrompt: 'Add prompt',
        promptNameLabel: 'Prompt name',
        promptNamePlaceholder: 'e.g. Strict Code Reviewer, Rust Architecture…',
        promptContentLabel: 'Prompt instructions',
        promptContentPlaceholder: 'Write instructions that will be applied to projects using this prompt…',
        promptDefaultCheck: 'Use as default for all projects',
        badgeDefault: 'Default',
        btnSetDefault: 'Set as default',
        btnClearDefault: 'Unset default',
        btnEdit: 'Edit',
        btnDelete: 'Delete',
        btnSave: 'Save',
        btnSaving: 'Saving…',
        btnCancel: 'Cancel',
        emptyPrompts: 'No saved system prompts yet. Create one to reuse across projects or set as default.',
        savedPromptNotice: 'Prompt saved.',
        errRpc: 'Workspace context operation failed.',
        errNameRequired: 'Enter a prompt name.',
        errContentRequired: 'Enter prompt instructions.',
        // Context menu & project modals
        menuEditProject: 'Edit project',
        editProjectTitle: 'Edit project',
        createProjectTitle: 'Create project',
        projectNamePlaceholder: 'Project name (optional — defaults to folder name)',
        systemPromptLabel: 'System prompt',
        optDefaultNone: 'Default (none)',
        optDefaultNamed: name => `Default (${name})`,
        optNone: 'No prompt',
        optCustom: 'Custom prompt for this project…',
        customPromptPlaceholder: 'Instructions applied only to this project (architecture notes, style rules, comparison goals)…',
        btnCopyAsCustom: 'Copy as custom',
        sourceFoldersLabel: 'Source folders',
        badgePrimary: 'Primary',
        btnMakePrimary: 'Make primary',
        btnRemoveFolder: 'Remove folder',
        btnAddFolder: 'Add folder',
        addFolderLocalHint: 'Add a folder on this computer',
        btnAddShort: 'Add',
        manualPathToggle: 'Or enter path manually',
        manualPathPlaceholder: 'Absolute folder path',
        btnAddManual: 'Add path',
        btnRemoveProject: 'Remove local project',
        confirmRemoveProject: 'Remove project?',
        btnConfirmRemove: 'Confirm remove',
        btnCreateProject: 'Create project',
        btnCreating: 'Creating…',
        errNeedFolder: 'Add at least one folder to create a project.',
        errPathRequired: 'Enter an absolute folder path.',
        errPickerUnavailable: 'Folder picker is unavailable in this environment. Enter the path manually.',
        errCreateTimeout: 'Creating the project is taking too long. Check if the folder is accessible, or cancel and try again.',
        foldersHint: 'The primary folder is writable. Additional folders are attached as read-only reference folders for comparison.',
        navPreviewImport: 'Import from Electron / Preview',
        importTitle: 'Import chats from Electron & Preview',
        importIntro: 'Copy chats and attachments from older GhostMetal Electron or Preview profiles into GhostMetal. Source folders are never modified or deleted, and existing chats are never overwritten.',
        importSourceLabel: 'Legacy harness folder (optional)',
        importSourcePlaceholder: 'Auto-detect Electron & Preview harness folders…',
        importBtnPick: 'Choose folder',
        importBtnScan: 'Scan',
        importBtnRun: 'Import chats',
        importBtnRunning: 'Importing…',
        importNotFound: 'No GhostMetal Electron or Preview profile was detected automatically. You can pick or enter a harness folder path above.',
        importSummary: s => `Chats found: ${s.topLevelSessions} (+ ${s.subagentSessions} subagent logs) · New to import: ${s.pendingSessions} · Already imported: ${s.alreadyImported} · Attachments to copy: ${s.pendingAttachments}`,
        importNothingNew: 'All chats and attachments from the detected profile(s) are already imported.',
        importDone: r => `Imported ${r.importedSessions} session file(s), ${r.importedAttachments} attachment(s), attached ${r.attachedSessions} chat(s) to workspaces.`,
        importSourcesLabel: 'Detected profiles',
        importWorkspacesLabel: 'Projects in detected profile(s)',
      },
      ru: {
        navPrompts: 'Системные промты',
        promptsTitle: 'Системные промты',
        promptsIntro: 'Создавайте переиспользуемые системные промты и выбирайте промт по умолчанию. Для каждого проекта можно выбрать шаблон из списка или написать свой.',
        btnNewPrompt: 'Добавить промт',
        promptNameLabel: 'Название промта',
        promptNamePlaceholder: 'Например: Строгий код-ревьюер, Архитектура Rust…',
        promptContentLabel: 'Текст промта',
        promptContentPlaceholder: 'Инструкции, которые будут применяться к проектам с этим промтом…',
        promptDefaultCheck: 'Использовать по умолчанию для всех проектов',
        badgeDefault: 'По умолчанию',
        btnSetDefault: 'Сделать по умолчанию',
        btnClearDefault: 'Снять по умолчанию',
        btnEdit: 'Изменить',
        btnDelete: 'Удалить',
        btnSave: 'Сохранить',
        btnSaving: 'Сохранение…',
        btnCancel: 'Отмена',
        emptyPrompts: 'Сохранённых системных промтов пока нет. Создайте первый, чтобы переиспользовать его в проектах или задать по умолчанию.',
        savedPromptNotice: 'Промт сохранён.',
        errRpc: 'Не удалось выполнить операцию настроек проекта.',
        errNameRequired: 'Введите название промта.',
        errContentRequired: 'Введите текст промта.',
        // Context menu & project modals
        menuEditProject: 'Редактировать проект',
        editProjectTitle: 'Редактировать проект',
        createProjectTitle: 'Создать проект',
        projectNamePlaceholder: 'Название проекта (необязательно — по имени папки)',
        systemPromptLabel: 'Системный промт',
        optDefaultNone: 'По умолчанию (пусто)',
        optDefaultNamed: name => `По умолчанию (${name})`,
        optNone: 'Без промта',
        optCustom: 'Свой промт для этого проекта…',
        customPromptPlaceholder: 'Инструкции только для этого проекта (архитектура, правила стиля, цели сравнения)…',
        btnCopyAsCustom: 'Скопировать как свой',
        sourceFoldersLabel: 'Исходные папки',
        badgePrimary: 'Основная',
        btnMakePrimary: 'Сделать основной',
        btnRemoveFolder: 'Убрать папку',
        btnAddFolder: 'Добавить папку',
        addFolderLocalHint: 'Добавить папку на этом компьютере',
        btnAddShort: 'Добавить',
        manualPathToggle: 'Или указать путь вручную',
        manualPathPlaceholder: 'Абсолютный путь к папке',
        btnAddManual: 'Добавить',
        btnRemoveProject: 'Удалить локальный проект',
        confirmRemoveProject: 'Убрать проект из списка?',
        btnConfirmRemove: 'Да, убрать',
        btnCreateProject: 'Создать проект',
        btnCreating: 'Создание…',
        errNeedFolder: 'Добавьте хотя бы одну папку, чтобы создать проект.',
        errPathRequired: 'Укажите абсолютный путь к папке.',
        errPickerUnavailable: 'Системный выбор папок недоступен. Укажите путь вручную.',
        errCreateTimeout: 'Создание проекта занимает слишком много времени. Проверьте доступность папки или закройте окно и попробуйте снова.',
        foldersHint: 'Основная папка доступна для записи. Остальные папки подключаются в режиме только для чтения для сравнения.',
        navPreviewImport: 'Импорт из Electron и Preview',
        importTitle: 'Импорт диалогов из Electron и Preview',
        importIntro: 'Копирует старые диалоги и вложения из профилей GhostMetal (Electron и Preview) в текущий GhostMetal. Исходные папки не изменяются и не удаляются, существующие диалоги не перезаписываются.',
        importSourceLabel: 'Папка harness (необязательно)',
        importSourcePlaceholder: 'Автоопределение профилей Electron и Preview…',
        importBtnPick: 'Выбрать папку',
        importBtnScan: 'Проверить',
        importBtnRun: 'Импортировать диалоги',
        importBtnRunning: 'Импорт…',
        importNotFound: 'Профили GhostMetal (Electron или Preview) автоматически не найдены. Вы можете выбрать или указать путь к папке harness выше.',
        importSummary: s => `Найдено диалогов: ${s.topLevelSessions} (+ ${s.subagentSessions} логов субагентов) · К импорту: ${s.pendingSessions} · Уже есть: ${s.alreadyImported} · Вложений к копированию: ${s.pendingAttachments}`,
        importNothingNew: 'Все диалоги и вложения из найденных профилей уже импортированы.',
        importDone: r => `Импортировано файлов сессий: ${r.importedSessions}, вложений: ${r.importedAttachments}, добавлено в проекты: ${r.attachedSessions}.`,
        importSourcesLabel: 'Найденные профили',
        importWorkspacesLabel: 'Проекты в найденных профилях',
      },
    };

    const btnBase = {
      font: '500 13px/20px var(--dsw-font-family)',
      minHeight: 36,
      padding: '7px 12px',
      color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-button-elevated-fill)',
      border: '1px solid var(--dsw-alias-border-l3)',
      borderRadius: 'var(--dsw-radius-sm, 8px)',
      cursor: 'pointer',
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    };
    const btnPrimary = {
      ...btnBase,
      background: 'var(--dsw-alias-label-primary, #18181b)',
      color: 'var(--dsw-alias-bg-layer-2, #ffffff)',
      borderColor: 'transparent',
      padding: '7px 16px',
    };
    const btnGhost = {
      ...btnBase,
      background: 'transparent',
      borderColor: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
    };
    const btnDangerSoft = {
      ...btnBase,
      background: 'var(--dsw-alias-interactive-bg-hover-danger, rgba(220, 38, 38, 0.1))',
      borderColor: 'transparent',
      color: 'var(--dsw-alias-state-error-primary, #dc2626)',
    };
    const inputBase = {
      font: '400 13px/20px var(--dsw-font-family)',
      minHeight: 36,
      width: '100%',
      boxSizing: 'border-box',
      padding: '7px 11px',
      color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l4)',
      borderRadius: 'var(--dsw-radius-sm, 8px)',
      outline: 'none',
    };
    const alertStyle = {
      padding: '9px 12px',
      borderRadius: 'var(--dsw-radius-sm, 8px)',
      border: '1px solid var(--dsw-alias-state-error-primary)',
      background: 'var(--dsw-alias-interactive-bg-hover-danger)',
      color: 'var(--dsw-alias-state-error-primary)',
      fontSize: 13,
      margin: 0,
    };

    const folderBasename = p => {
      const clean = String(p || '').replace(/[\\/]+$/, '');
      if (!clean) return '';
      const parts = clean.split(/[\\/]/);
      return parts[parts.length - 1] || clean;
    };
    const normPath = p => String(p || '').trim().replace(/[\\/]+$/, '').toLowerCase();

    const FolderIcon = ({ size = 16 }) => h('svg', {
      viewBox: '0 0 16 16',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.4,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      style: { display: 'block', flexShrink: 0, color: 'var(--dsw-alias-label-secondary)' },
    }, h('path', { d: 'M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.3 1.5h5.3A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z' }));

    const FolderPlusIcon = ({ size = 15 }) => h('svg', {
      viewBox: '0 0 16 16',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.4,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      style: { display: 'block', flexShrink: 0 },
    },
      h('path', { d: 'M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.3 1.5h5.3A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z' }),
      h('path', { d: 'M8 7v3.5M6.25 8.75h3.5' }));

    const CloseIcon = ({ size = 14 }) => h('svg', {
      viewBox: '0 0 16 16',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      'aria-hidden': true,
      style: { display: 'block', flexShrink: 0 },
    }, h('path', { d: 'M4 4l8 8M12 4l-8 8' }));

    const EditGearIcon = ({ size = 15 }) => h('svg', {
      viewBox: '0 0 16 16',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.4,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      style: { display: 'block', flexShrink: 0 },
    },
      h('circle', { cx: 8, cy: 8, r: 2.3 }),
      h('path', { d: 'M8 2v1.4M8 12.6V14M2 8h1.4M12.6 8H14M3.75 3.75l1 1M11.25 11.25l1 1M12.25 3.75l-1 1M4.75 11.25l-1 1' }));

    function AutoGrowTextarea({ value, onChange, placeholder, disabled, minHeight = 96, maxHeight = 280, ariaLabel }) {
      const ref = React.useRef(null);
      React.useEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.style.height = 'auto';
        const next = Math.max(minHeight, Math.min(maxHeight, el.scrollHeight + 2));
        el.style.height = `${next}px`;
      }, [value, minHeight, maxHeight]);
      return h('textarea', {
        ref,
        value,
        disabled,
        placeholder,
        'aria-label': ariaLabel,
        onChange: e => onChange(e.target.value),
        style: {
          ...inputBase,
          minHeight,
          maxHeight,
          resize: 'vertical',
          overflowY: 'auto',
          lineHeight: '20px',
          whiteSpace: 'pre-wrap',
        },
      });
    }

    function PromptSelector({ t, prompts, defaultPromptId, promptMode, promptId, customPrompt, onChangeMode, onChangeCustom, disabled }) {
      const defaultPrompt = prompts.find(p => p.id === defaultPromptId) || null;
      const selectedPreset = promptMode === 'preset' ? prompts.find(p => p.id === promptId) || null : null;
      const selectValue = promptMode === 'preset' && selectedPreset
        ? `preset:${selectedPreset.id}`
        : (promptMode === 'none' || promptMode === 'custom' ? promptMode : 'default');
      const previewSource = promptMode === 'preset'
        ? selectedPreset
        : (promptMode === 'default' ? defaultPrompt : null);

      function handleSelect(val) {
        if (val === 'default') onChangeMode('default', '');
        else if (val === 'none') onChangeMode('none', '');
        else if (val === 'custom') onChangeMode('custom', '');
        else if (val.startsWith('preset:')) onChangeMode('preset', val.slice(7));
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h('label', { style: { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' } }, t.systemPromptLabel),
        h('select', {
          value: selectValue,
          disabled,
          onChange: e => handleSelect(e.target.value),
          style: { ...inputBase, cursor: 'pointer' },
        },
          h('option', { value: 'default' }, defaultPrompt ? t.optDefaultNamed(defaultPrompt.name) : t.optDefaultNone),
          h('option', { value: 'none' }, t.optNone),
          ...prompts.map(p => h('option', { key: p.id, value: `preset:${p.id}` }, p.name)),
          h('option', { value: 'custom' }, t.optCustom),
        ),
        previewSource && h('div', {
          style: {
            padding: '8px 10px',
            borderRadius: 'var(--dsw-radius-sm, 8px)',
            border: '1px solid var(--dsw-alias-border-l2)',
            background: 'var(--dsw-alias-bg-layer-1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          },
        },
          h('p', {
            style: {
              margin: 0,
              fontSize: 12,
              lineHeight: '17px',
              color: 'var(--dsw-alias-label-secondary)',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              whiteSpace: 'pre-wrap',
            },
          }, previewSource.content),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
            h('button', {
              type: 'button',
              disabled,
              onClick: () => {
                onChangeCustom(previewSource.content);
                onChangeMode('custom', '');
              },
              style: { ...btnGhost, minHeight: 26, padding: '2px 8px', fontSize: 12 },
            }, t.btnCopyAsCustom),
          ),
        ),
        promptMode === 'custom' && h(AutoGrowTextarea, {
          value: customPrompt,
          onChange: onChangeCustom,
          placeholder: t.customPromptPlaceholder,
          disabled,
          ariaLabel: t.systemPromptLabel,
        }),
      );
    }

    function SourceFoldersEditor({
      t,
      folders,
      primaryIndex,
      onSelectPrimary,
      onRemoveAt,
      onAddPath,
      onPickDirectory,
      canRemovePrimary,
      disabled,
      emptyCard,
    }) {
      const [manualOpen, setManualOpen] = React.useState(false);
      const [manualPath, setManualPath] = React.useState('');
      const [localError, setLocalError] = React.useState('');

      async function handlePick() {
        setLocalError('');
        try {
          const picked = await onPickDirectory();
          if (picked) onAddPath(picked);
        } catch (err) {
          setManualOpen(true);
          setLocalError(err?.message || t.errPickerUnavailable);
        }
      }

      function handleManualAdd() {
        const trimmed = manualPath.trim();
        if (!trimmed) {
          setLocalError(t.errPathRequired);
          return;
        }
        setLocalError('');
        onAddPath(trimmed);
        setManualPath('');
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('span', { style: { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' } }, t.sourceFoldersLabel),
          folders.length > 0 && h('button', {
            type: 'button',
            disabled,
            onClick: handlePick,
            style: { ...btnBase, minHeight: 28, padding: '3px 10px', fontSize: 12 },
          }, h(FolderPlusIcon, { size: 14 }), t.btnAddFolder),
        ),
        folders.length === 0 && emptyCard
          ? h('div', {
              style: {
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 'var(--dsw-radius-md, 12px)',
                padding: '22px 16px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
                background: 'var(--dsw-alias-bg-layer-1)',
              },
            },
              h('span', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.addFolderLocalHint),
              h('button', {
                type: 'button',
                disabled,
                onClick: handlePick,
                style: { ...btnBase, borderRadius: 999, padding: '6px 14px' },
              }, h(FolderPlusIcon, { size: 15 }), t.btnAddShort),
            )
          : h('div', {
              style: {
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 'var(--dsw-radius-md, 12px)',
                background: 'var(--dsw-alias-bg-layer-1)',
                maxHeight: 240,
                overflowY: 'auto',
              },
            },
              ...folders.map((folder, index) => {
                const isPrimary = index === primaryIndex;
                const canRemove = canRemovePrimary ? true : !isPrimary;
                return h('div', {
                  key: `${folder.path}:${index}`,
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderBottom: index < folders.length - 1 ? '1px solid var(--dsw-alias-border-l2)' : 'none',
                  },
                },
                  h(FolderIcon, { size: 16 }),
                  h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 } },
                    h('span', {
                      style: { fontSize: 13.5, fontWeight: 500, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                      title: folder.path,
                    }, folder.alias || folderBasename(folder.path)),
                    h('span', {
                      style: { fontSize: 11.5, fontFamily: 'var(--ds-font-family-code)', color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                      title: folder.path,
                    }, folder.path),
                  ),
                  isPrimary
                    ? h('span', {
                        style: {
                          fontSize: 12,
                          fontWeight: 500,
                          padding: '3px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--dsw-alias-border-l3)',
                          background: 'var(--dsw-alias-bg-layer-2)',
                          color: 'var(--dsw-alias-label-primary)',
                          flexShrink: 0,
                        },
                      }, t.badgePrimary)
                    : h('button', {
                        type: 'button',
                        disabled,
                        onClick: () => onSelectPrimary(index),
                        style: { ...btnGhost, minHeight: 26, padding: '2px 8px', fontSize: 12, flexShrink: 0 },
                      }, t.btnMakePrimary),
                  canRemove && h('button', {
                    type: 'button',
                    disabled,
                    'aria-label': t.btnRemoveFolder,
                    title: t.btnRemoveFolder,
                    onClick: () => onRemoveAt(index),
                    style: { ...btnGhost, minHeight: 26, width: 26, padding: 0, flexShrink: 0 },
                  }, h(CloseIcon, { size: 13 })),
                );
              }),
            ),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('span', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' } }, t.foldersHint),
          h('button', {
            type: 'button',
            disabled,
            onClick: () => setManualOpen(v => !v),
            style: { ...btnGhost, minHeight: 24, padding: '0 6px', fontSize: 11.5, flexShrink: 0 },
          }, t.manualPathToggle),
        ),
        manualOpen && h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('input', {
            style: { ...inputBase, flex: 1, fontFamily: 'var(--ds-font-family-code)', fontSize: 12 },
            value: manualPath,
            disabled,
            placeholder: t.manualPathPlaceholder,
            onChange: e => setManualPath(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); handleManualAdd(); } },
          }),
          h('button', { type: 'button', disabled, onClick: handleManualAdd, style: btnBase }, t.btnAddManual),
        ),
        localError && h('p', { role: 'alert', style: alertStyle }, localError),
      );
    }

    function ModalBackdrop({ open, onClose, title, children, footer }) {
      React.useEffect(() => {
        if (!open || typeof window === 'undefined') return undefined;
        const onKey = e => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [open, onClose]);
      if (!open) return null;
      return h('div', {
        role: 'dialog',
        'aria-modal': true,
        'aria-label': title,
        onMouseDown: e => { if (e.target === e.currentTarget) onClose(); },
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 1200,
          background: 'rgba(0, 0, 0, 0.42)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          boxSizing: 'border-box',
        },
      },
        h('div', {
          style: {
            width: 'min(540px, 100%)',
            maxHeight: 'min(86vh, 720px)',
            display: 'flex',
            flexDirection: 'column',
            borderRadius: 'var(--dsw-radius-panel, 16px)',
            background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
            border: '1px solid var(--dsw-alias-border-l3)',
            color: 'var(--dsw-alias-label-primary)',
            boxShadow: '0 20px 48px rgba(0, 0, 0, 0.24)',
            overflow: 'hidden',
            font: '14px/1.5 var(--dsw-font-family)',
          },
        },
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px 10px',
              gap: 12,
            },
          },
            h('h2', { style: { margin: 0, fontSize: 18, lineHeight: '24px', fontWeight: 600 } }, title),
            h('button', {
              type: 'button',
              onClick: onClose,
              'aria-label': 'Close',
              style: { ...btnGhost, minHeight: 28, width: 28, padding: 0 },
            }, h(CloseIcon, { size: 15 })),
          ),
          h('div', {
            style: {
              padding: '6px 20px 16px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            },
          }, children),
          footer && h('div', {
            style: {
              padding: '12px 20px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              borderTop: '1px solid var(--dsw-alias-border-l2)',
            },
          }, footer),
        ),
      );
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        let workspacesService = null;
        let uiWorkspaceService = null;
        const editTargetSubs = new Set();
        let editTarget = null;
        const setEditTarget = next => {
          editTarget = next;
          for (const fn of editTargetSubs) fn();
        };
        const useEditTarget = () => React.useSyncExternalStore(
          fn => { editTargetSubs.add(fn); return () => editTargetSubs.delete(fn); },
          () => editTarget,
          () => editTarget,
        );

        async function call(method, payload) {
          const wire = payload === undefined ? {} : { args: payload };
          const reply = await ctx.connection.rpc.call('/api', `gmWorkspaceContext/${method}`, { args: wire });
          if (!reply.ok) throw Error(reply.error?.message || COPY[readLang()].errRpc);
          return reply.value;
        }

        async function pickDirectory() {
          const desktop = globalThis.__DSH_DIRECTORY_PICKER__;
          if (desktop && typeof desktop.pick === 'function') {
            const res = await desktop.pick();
            if (!res || res.canceled || res.cancelled) return null;
            return typeof res === 'string' ? res : (res.path || res.directory || null);
          }
          if (uiWorkspaceService && typeof uiWorkspaceService.pickDirectory === 'function') {
            const res = await uiWorkspaceService.pickDirectory();
            if (!res || res.canceled || res.cancelled) return null;
            return typeof res === 'string' ? res : (res.path || res.directory || null);
          }
          throw new Error(COPY[readLang()].errPickerUnavailable);
        }

        // 1. Settings -> System Prompts section
        function SystemPromptsSection() {
          const t = COPY[useLang()];
          const [prompts, setPrompts] = React.useState([]);
          const [defaultPromptId, setDefaultPromptId] = React.useState(null);
          const [editingId, setEditingId] = React.useState(null); // null = closed, 'new' = new, or prompt id
          const [draftName, setDraftName] = React.useState('');
          const [draftContent, setDraftContent] = React.useState('');
          const [draftDefault, setDraftDefault] = React.useState(false);
          const [busy, setBusy] = React.useState(false);
          const [error, setError] = React.useState('');
          const [notice, setNotice] = React.useState('');

          const load = React.useCallback(async () => {
            try {
              const res = await call('listPrompts');
              setPrompts(Array.isArray(res.prompts) ? res.prompts : []);
              setDefaultPromptId(res.defaultPromptId || null);
            } catch (err) {
              setError(err.message);
            }
          }, []);

          React.useEffect(() => { void load(); }, [load]);

          function openNew() {
            setEditingId('new');
            setDraftName('');
            setDraftContent('');
            setDraftDefault(prompts.length === 0);
            setError('');
            setNotice('');
          }

          function openEdit(item) {
            setEditingId(item.id);
            setDraftName(item.name);
            setDraftContent(item.content);
            setDraftDefault(defaultPromptId === item.id);
            setError('');
            setNotice('');
          }

          async function saveDraft() {
            if (!draftName.trim()) { setError(t.errNameRequired); return; }
            if (!draftContent.trim()) { setError(t.errContentRequired); return; }
            setBusy(true);
            setError('');
            setNotice('');
            try {
              const res = await call('savePrompt', {
                ...(editingId && editingId !== 'new' ? { id: editingId } : {}),
                name: draftName.trim(),
                content: draftContent,
                setAsDefault: draftDefault,
              });
              setPrompts(res.prompts || []);
              setDefaultPromptId(res.defaultPromptId || null);
              setEditingId(null);
              setNotice(t.savedPromptNotice);
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }

          async function removePrompt(id) {
            setBusy(true);
            setError('');
            setNotice('');
            try {
              const res = await call('deletePrompt', { id });
              setPrompts(res.prompts || []);
              setDefaultPromptId(res.defaultPromptId || null);
              if (editingId === id) setEditingId(null);
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }

          async function toggleDefault(id) {
            setBusy(true);
            setError('');
            setNotice('');
            try {
              const nextId = defaultPromptId === id ? null : id;
              const res = await call('setDefaultPrompt', { id: nextId });
              setPrompts(res.prompts || []);
              setDefaultPromptId(res.defaultPromptId || null);
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }

          return h('section', {
            'data-gm-system-prompts': true,
            style: { display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 0', maxWidth: 580, color: 'var(--dsw-alias-label-primary)', font: '14px/1.5 var(--dsw-font-family)' },
          },
            h('strong', { style: { fontWeight: 500, fontSize: 15 } }, t.promptsTitle),
            h('p', { style: { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t.promptsIntro),
            prompts.length > 0 && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
              ...prompts.map(item => {
                const isDef = defaultPromptId === item.id;
                return h('div', {
                  key: item.id,
                  style: {
                    padding: '12px 14px',
                    borderRadius: 'var(--dsw-radius-md, 12px)',
                    border: '1px solid var(--dsw-alias-border-l2)',
                    background: 'var(--dsw-alias-bg-layer-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  },
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
                      h('strong', { style: { fontSize: 14, fontWeight: 500 } }, item.name),
                      isDef && h('span', {
                        style: {
                          fontSize: 11,
                          fontWeight: 500,
                          padding: '2px 7px',
                          borderRadius: 6,
                          background: 'var(--dsw-alias-bg-layer-2)',
                          border: '1px solid var(--dsw-alias-border-l3)',
                          color: 'var(--dsw-alias-label-primary)',
                        },
                      }, t.badgeDefault),
                    ),
                    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                      h('button', { type: 'button', disabled: busy, onClick: () => toggleDefault(item.id), style: { ...btnBase, minHeight: 28, padding: '2px 9px', fontSize: 12 } }, isDef ? t.btnClearDefault : t.btnSetDefault),
                      h('button', { type: 'button', disabled: busy, onClick: () => openEdit(item), style: { ...btnBase, minHeight: 28, padding: '2px 9px', fontSize: 12 } }, t.btnEdit),
                      h('button', { type: 'button', disabled: busy, onClick: () => removePrompt(item.id), style: { ...btnGhost, minHeight: 28, padding: '2px 8px', fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, t.btnDelete),
                    ),
                  ),
                  h('p', {
                    style: {
                      margin: 0,
                      fontSize: 12.5,
                      lineHeight: '18px',
                      color: 'var(--dsw-alias-label-secondary)',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      whiteSpace: 'pre-wrap',
                    },
                  }, item.content),
                );
              }),
            ),
            h('div', null,
              h('button', {
                type: 'button',
                disabled: busy,
                onClick: () => { if (editingId !== null) setEditingId(null); else openNew(); },
                style: btnBase,
              }, editingId !== null ? t.btnCancel : t.btnNewPrompt),
            ),
            editingId !== null && h('div', {
              style: {
                padding: 14,
                borderRadius: 'var(--dsw-radius-md, 12px)',
                border: '1px solid var(--dsw-alias-border-l3)',
                background: 'var(--dsw-alias-bg-layer-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              },
            },
              h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.promptNameLabel,
                h('input', { style: inputBase, value: draftName, disabled: busy, placeholder: t.promptNamePlaceholder, onChange: e => setDraftName(e.target.value) }),
              ),
              h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.promptContentLabel,
                h(AutoGrowTextarea, { value: draftContent, onChange: setDraftContent, placeholder: t.promptContentPlaceholder, disabled: busy, minHeight: 110, maxHeight: 320, ariaLabel: t.promptContentLabel }),
              ),
              h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' } },
                h('input', { type: 'checkbox', checked: draftDefault, disabled: busy, onChange: e => setDraftDefault(e.target.checked) }),
                t.promptDefaultCheck,
              ),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 4 } },
                h('button', { type: 'button', disabled: busy, onClick: saveDraft, style: btnBase }, busy ? t.btnSaving : t.btnSave),
              ),
            ),
            notice && h('p', { role: 'status', style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-state-success-primary, var(--dsw-alias-label-secondary))' } }, notice),
            error && h('p', { role: 'alert', style: alertStyle }, error),
          );
        }

        // 2. Edit Project Modal (shell.overlay)
        function EditProjectModal() {
          const target = useEditTarget();
          const t = COPY[useLang()];
          const [projectName, setProjectName] = React.useState('');
          const [prompts, setPrompts] = React.useState([]);
          const [defaultPromptId, setDefaultPromptId] = React.useState(null);
          const [promptMode, setPromptMode] = React.useState('default');
          const [promptId, setPromptId] = React.useState('');
          const [customPrompt, setCustomPrompt] = React.useState('');
          const [refFolders, setRefFolders] = React.useState([]);
          const [activeWriteAlias, setActiveWriteAlias] = React.useState('');
          const [busy, setBusy] = React.useState(false);
          const [confirmDelete, setConfirmDelete] = React.useState(false);
          const [error, setError] = React.useState('');

          React.useEffect(() => {
            if (!target) return;
            setProjectName(target.displayTitle || folderBasename(target.path));
            setConfirmDelete(false);
            setError('');
            let alive = true;
            setBusy(true);
            call('status', { workspace: target.path }).then(res => {
              if (!alive) return;
              setPrompts(Array.isArray(res.prompts) ? res.prompts : []);
              setDefaultPromptId(res.defaultPromptId || null);
              const cur = res.current || {};
              setPromptMode(cur.promptMode || 'default');
              setPromptId(cur.promptId || '');
              setCustomPrompt(cur.customPrompt || '');
              setRefFolders(Array.isArray(cur.referenceFolders) ? cur.referenceFolders : []);
              setActiveWriteAlias(cur.activeWriteAlias || '');
            }).catch(err => {
              if (alive) setError(err.message);
            }).finally(() => {
              if (alive) setBusy(false);
            });
            return () => { alive = false; };
          }, [target]);

          if (!target) return null;

          // Build unified folder list: index 0 is the workspace root, 1..N are referenceFolders.
          const allFolders = [
            { alias: folderBasename(target.path) || 'primary', path: target.path, isRoot: true },
            ...refFolders.map(f => ({ alias: f.alias, path: f.path, isRoot: false })),
          ];
          const activeRefIdx = activeWriteAlias
            ? refFolders.findIndex(f => f.alias.toLowerCase() === activeWriteAlias.toLowerCase())
            : -1;
          const primaryIndex = activeRefIdx >= 0 ? activeRefIdx + 1 : 0;

          function handleSelectPrimary(idx) {
            if (idx === 0) setActiveWriteAlias('');
            else if (refFolders[idx - 1]) setActiveWriteAlias(refFolders[idx - 1].alias);
          }

          function handleRemoveAt(idx) {
            if (idx === 0) return; // Workspace root cannot be removed from its own project
            const removed = refFolders[idx - 1];
            setRefFolders(list => list.filter((_, i) => i !== idx - 1));
            if (removed && activeWriteAlias && removed.alias.toLowerCase() === activeWriteAlias.toLowerCase()) {
              setActiveWriteAlias('');
            }
          }

          function handleAddPath(p) {
            const np = normPath(p);
            if (!np || np === normPath(target.path)) return;
            if (refFolders.some(f => normPath(f.path) === np)) return;
            const alias = folderBasename(p) || 'ref';
            setRefFolders(list => [...list, { alias, path: p }]);
          }

          async function handleSave() {
            const primaryFolder = allFolders[primaryIndex] || allFolders[0];
            const fallbackName = folderBasename(primaryFolder?.path || target.path);
            const effectiveName = projectName.trim() || fallbackName;
            if (!effectiveName) {
              setError(t.errNeedFolder);
              return;
            }
            setBusy(true);
            setError('');
            try {
              await call('configure', {
                workspace: target.path,
                promptMode,
                promptId: promptMode === 'preset' ? promptId : '',
                customPrompt: promptMode === 'custom' ? customPrompt : '',
                referenceFolders: refFolders,
                activeWriteAlias,
              });
              if (effectiveName !== target.displayTitle && workspacesService && typeof workspacesService.rename === 'function') {
                await workspacesService.rename(target.workspaceId, effectiveName);
              }
              setEditTarget(null);
            } catch (err) {
              setError(err?.message || t.errRpc);
            } finally {
              setBusy(false);
            }
          }

          async function handleDeleteProject() {
            if (!workspacesService || typeof workspacesService.delete !== 'function') return;
            setBusy(true);
            setError('');
            try {
              await workspacesService.delete(target.workspaceId);
              setEditTarget(null);
            } catch (err) {
              setError(err?.message || t.errRpc);
            } finally {
              setBusy(false);
            }
          }

          return h(ModalBackdrop, {
            open: true,
            onClose: () => { if (!busy) setEditTarget(null); },
            title: t.editProjectTitle,
            footer: h(React.Fragment, null,
              workspacesService && typeof workspacesService.delete === 'function'
                ? (!confirmDelete
                    ? h('button', { type: 'button', disabled: busy, onClick: () => setConfirmDelete(true), style: btnDangerSoft }, t.btnRemoveProject)
                    : h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                        h('span', { style: { fontSize: 12.5, color: 'var(--dsw-alias-state-error-primary)' } }, t.confirmRemoveProject),
                        h('button', { type: 'button', disabled: busy, onClick: handleDeleteProject, style: btnDangerSoft }, t.btnConfirmRemove),
                      ))
                : h('span'),
              h('div', { style: { display: 'flex', gap: 8 } },
                h('button', { type: 'button', disabled: busy, onClick: () => setEditTarget(null), style: btnGhost }, t.btnCancel),
                h('button', { type: 'button', disabled: busy, onClick: handleSave, style: btnPrimary }, busy ? t.btnSaving : t.btnSave),
              ),
            ),
          },
            h('div', {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '0 11px',
                borderRadius: 'var(--dsw-radius-sm, 10px)',
                border: '1.5px solid var(--dsw-alias-border-l4)',
                background: 'var(--dsw-alias-bg-layer-1)',
              },
            },
              h(FolderIcon, { size: 16 }),
              h('input', {
                value: projectName,
                disabled: busy,
                placeholder: folderBasename((allFolders[primaryIndex] || allFolders[0])?.path || target.path) || t.projectNamePlaceholder,
                onChange: e => setProjectName(e.target.value),
                style: {
                  ...inputBase,
                  border: 'none',
                  background: 'transparent',
                  padding: '8px 0',
                  fontSize: 14,
                },
              }),
            ),
            h(PromptSelector, {
              t,
              prompts,
              defaultPromptId,
              promptMode,
              promptId,
              customPrompt,
              disabled: busy,
              onChangeMode: (mode, id) => { setPromptMode(mode); setPromptId(id); },
              onChangeCustom: setCustomPrompt,
            }),
            h(SourceFoldersEditor, {
              t,
              folders: allFolders,
              primaryIndex,
              onSelectPrimary: handleSelectPrimary,
              onRemoveAt: handleRemoveAt,
              onAddPath: handleAddPath,
              onPickDirectory: pickDirectory,
              canRemovePrimary: false,
              disabled: busy,
              emptyCard: false,
            }),
            error && h('p', { role: 'alert', style: alertStyle }, error),
          );
        }

        // 3. Create Project Modal (intercepts directoryFlow slots with priority: -10)
        const CREATE_TIMEOUT_MS = 20000;
        function CreateProjectDirectoryFlow({ open, busy: ownerBusy, onPicked, onCancel }) {
          const t = COPY[useLang()];
          const [projectName, setProjectName] = React.useState('');
          const [nameTouched, setNameTouched] = React.useState(false);
          const [prompts, setPrompts] = React.useState([]);
          const [defaultPromptId, setDefaultPromptId] = React.useState(null);
          const [promptMode, setPromptMode] = React.useState('default');
          const [promptId, setPromptId] = React.useState('');
          const [customPrompt, setCustomPrompt] = React.useState('');
          const [folders, setFolders] = React.useState([]);
          const [primaryIndex, setPrimaryIndex] = React.useState(0);
          const [submitting, setSubmitting] = React.useState(false);
          const [timedOut, setTimedOut] = React.useState(false);
          const [error, setError] = React.useState('');
          const submitTimerRef = React.useRef(null);
          const attemptRef = React.useRef(0);
          const clearSubmitTimer = React.useCallback(() => {
            if (submitTimerRef.current !== null) {
              clearTimeout(submitTimerRef.current);
              submitTimerRef.current = null;
            }
          }, []);

          React.useEffect(() => {
            attemptRef.current += 1;
            clearSubmitTimer();
            setTimedOut(false);
            if (!open) return () => { clearSubmitTimer(); };
            setProjectName('');
            setNameTouched(false);
            setPromptMode('default');
            setPromptId('');
            setCustomPrompt('');
            setFolders([]);
            setPrimaryIndex(0);
            setSubmitting(false);
            setError('');
            let alive = true;
            call('listPrompts').then(res => {
              if (!alive) return;
              setPrompts(Array.isArray(res.prompts) ? res.prompts : []);
              setDefaultPromptId(res.defaultPromptId || null);
            }).catch(() => {});
            return () => { alive = false; clearSubmitTimer(); };
          }, [open, clearSubmitTimer]);

          if (!open) return null;

          const busy = submitting || (!!ownerBusy && !timedOut);

          function handleCancel() {
            attemptRef.current += 1;
            clearSubmitTimer();
            setSubmitting(false);
            setTimedOut(false);
            onCancel();
          }

          function handleAddPath(p) {
            const np = normPath(p);
            if (!np || folders.some(f => normPath(f.path) === np)) return;
            const alias = folderBasename(p) || 'folder';
            setFolders(list => [...list, { alias, path: p }]);
            setError('');
          }

          function handleRemoveAt(idx) {
            const next = folders.filter((_, i) => i !== idx);
            setFolders(next);
            if (primaryIndex >= next.length) setPrimaryIndex(Math.max(0, next.length - 1));
            else if (idx < primaryIndex) setPrimaryIndex(primaryIndex - 1);
          }

          async function handleCreate() {
            if (folders.length === 0) {
              setError(t.errNeedFolder);
              return;
            }
            const primary = folders[primaryIndex] || folders[0];
            const fallbackName = folderBasename(primary.path);
            const effectiveName = projectName.trim() || fallbackName;
            if (!effectiveName) {
              setError(t.errNeedFolder);
              return;
            }
            const refs = folders.filter((_, i) => i !== primaryIndex).map(f => ({ alias: f.alias, path: f.path }));
            const attempt = ++attemptRef.current;
            clearSubmitTimer();
            setSubmitting(true);
            setTimedOut(false);
            setError('');
            submitTimerRef.current = setTimeout(() => {
              submitTimerRef.current = null;
              if (attempt !== attemptRef.current) return;
              setSubmitting(false);
              setTimedOut(true);
              setError(COPY[readLang()].errCreateTimeout);
            }, CREATE_TIMEOUT_MS);
            try {
              const needsConfig = promptMode !== 'default' || refs.length > 0;
              if (needsConfig) {
                await call('configure', {
                  workspace: primary.path,
                  promptMode,
                  promptId: promptMode === 'preset' ? promptId : '',
                  customPrompt: promptMode === 'custom' ? customPrompt : '',
                  referenceFolders: refs,
                  activeWriteAlias: '',
                });
              }
              if (attempt !== attemptRef.current) return;
              if (effectiveName !== fallbackName && workspacesService?.list && typeof workspacesService.rename === 'function') {
                const targetNorm = normPath(primary.path);
                let renamed = false;
                const tryRename = () => {
                  if (renamed) return true;
                  const items = workspacesService.list.getSnapshot?.()?.items || [];
                  const match = items.find(w => normPath(w.path) === targetNorm);
                  if (match && match.title !== effectiveName) {
                    renamed = true;
                    void workspacesService.rename(match.workspaceId, effectiveName).catch(() => {});
                    return true;
                  }
                  return false;
                };
                const unsub = typeof workspacesService.list.subscribe === 'function'
                  ? workspacesService.list.subscribe(() => { if (tryRename()) unsub(); })
                  : () => {};
                setTimeout(() => { tryRename(); unsub(); }, 3000);
              }
              onPicked(primary.path);
            } catch (err) {
              clearSubmitTimer();
              if (attempt !== attemptRef.current) return;
              setError(err?.message || t.errRpc);
              setSubmitting(false);
            }
          }

          return h(ModalBackdrop, {
            open: true,
            onClose: () => { if (!busy) handleCancel(); },
            title: t.createProjectTitle,
            footer: h(React.Fragment, null,
              h('span'),
              h('div', { style: { display: 'flex', gap: 8 } },
                h('button', { type: 'button', disabled: busy, onClick: handleCancel, style: btnGhost }, t.btnCancel),
                h('button', { type: 'button', disabled: busy || folders.length === 0, onClick: handleCreate, style: btnPrimary }, busy ? t.btnCreating : t.btnCreateProject),
              ),
            ),
          },
            h('div', {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '0 11px',
                borderRadius: 'var(--dsw-radius-sm, 10px)',
                border: '1.5px solid var(--dsw-alias-border-l4)',
                background: 'var(--dsw-alias-bg-layer-1)',
              },
            },
              h(FolderIcon, { size: 16 }),
              h('input', {
                value: projectName,
                disabled: busy,
                placeholder: (folders[primaryIndex] || folders[0]) ? folderBasename((folders[primaryIndex] || folders[0]).path) : t.projectNamePlaceholder,
                onChange: e => { setProjectName(e.target.value); setNameTouched(true); },
                style: {
                  ...inputBase,
                  border: 'none',
                  background: 'transparent',
                  padding: '8px 0',
                  fontSize: 14,
                },
              }),
            ),
            h(PromptSelector, {
              t,
              prompts,
              defaultPromptId,
              promptMode,
              promptId,
              customPrompt,
              disabled: busy,
              onChangeMode: (mode, id) => { setPromptMode(mode); setPromptId(id); },
              onChangeCustom: setCustomPrompt,
            }),
            h(SourceFoldersEditor, {
              t,
              folders,
              primaryIndex,
              onSelectPrimary: setPrimaryIndex,
              onRemoveAt: handleRemoveAt,
              onAddPath: handleAddPath,
              onPickDirectory: pickDirectory,
              canRemovePrimary: true,
              disabled: busy,
              emptyCard: true,
            }),
            error && h('p', { role: 'alert', style: alertStyle }, error),
          );
        }

        function PreviewImportSection() {
          const t = COPY[useLang()];
          const [sourcePath, setSourcePath] = React.useState('');
          const [scan, setScan] = React.useState(null);
          const [busy, setBusy] = React.useState(false);
          const [result, setResult] = React.useState(null);
          const [error, setError] = React.useState('');

          const runScan = React.useCallback(async customPath => {
            setBusy(true);
            setError('');
            try {
              const trimmed = customPath && customPath.trim() ? customPath.trim() : '';
              const data = trimmed
                ? await call('previewImportStatus', { sourceHome: trimmed })
                : await call('legacyImportStatus', {});
              setScan(data);
            } catch (err) {
              setError(err?.message || t.errRpc);
            } finally {
              setBusy(false);
            }
          }, [t.errRpc]);

          React.useEffect(() => { runScan(''); }, []);

          const handlePick = async () => {
            try {
              const picked = await pickDirectory();
              if (picked) {
                setSourcePath(picked);
                setResult(null);
                await runScan(picked);
              }
            } catch (err) {
              setError(err?.message || t.errPickerUnavailable);
            }
          };

          const handleImport = async () => {
            setBusy(true);
            setError('');
            setResult(null);
            try {
              const trimmed = sourcePath.trim();
              const res = trimmed
                ? await call('importPreviewSessions', { sourceHome: trimmed })
                : await call('importLegacySessions', {});
              setResult(res);
              await runScan(sourcePath);
            } catch (err) {
              setError(err?.message || t.errRpc);
            } finally {
              setBusy(false);
            }
          };

          const hasPending = Boolean(scan?.detected && (scan.pendingSessions > 0 || scan.pendingAttachments > 0));

          return h('section', {
            'data-gm-preview-import': true,
            style: { font: '14px/1.5 var(--dsw-font-family)', padding: '8px 0 24px', maxWidth: 640, color: 'var(--dsw-alias-label-primary)' },
          },
            h('h2', { style: { margin: '0 0 6px', fontSize: 18, fontWeight: 600 } }, t.importTitle),
            h('p', { style: { margin: '0 0 16px', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.importIntro),
            h('div', { style: { marginBottom: 12 } },
              h('label', { style: { display: 'block', fontSize: 13, color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 } }, t.importSourceLabel),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                h('input', {
                  type: 'text',
                  'data-gm-preview-source-input': true,
                  value: sourcePath,
                  placeholder: t.importSourcePlaceholder,
                  disabled: busy,
                  onChange: e => setSourcePath(e.target.value),
                  style: { ...inputBase, flex: '1 1 260px', fontFamily: 'var(--ds-font-family-code)', fontSize: 12 },
                }),
                h('button', { type: 'button', style: btnBase, disabled: busy, onClick: handlePick }, t.importBtnPick),
                h('button', { type: 'button', style: btnBase, disabled: busy, onClick: () => runScan(sourcePath) }, t.importBtnScan),
              ),
            ),
            scan && !scan.detected && h('p', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)', margin: '12px 0' } }, t.importNotFound),
            scan && scan.detected && h('div', {
              style: {
                padding: '12px 14px',
                borderRadius: 'var(--dsw-radius-md, 10px)',
                border: '1px solid var(--dsw-alias-border-l3)',
                background: 'var(--dsw-alias-bg-layer-1)',
                margin: '12px 0',
              },
            },
              h('p', { 'data-gm-preview-summary': true, style: { margin: '0 0 8px', fontSize: 13 } }, t.importSummary(scan)),
              scan.sources?.length > 0 && h('div', { style: { marginTop: 8 } },
                h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t.importSourcesLabel),
                h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } },
                  ...scan.sources.map(src => h('li', { key: src.sourceHome }, `${src.kind}: ${src.sourceHome} — ${src.topLevelSessions} / +${src.pendingSessions}`)),
                ),
              ),
              scan.workspaces?.length > 0 && h('div', { style: { marginTop: 8 } },
                h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t.importWorkspacesLabel),
                h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } },
                  ...scan.workspaces.map(ws => h('li', { key: ws.path }, `${ws.title} (${ws.path}) — ${ws.total} / +${ws.pending}`)),
                ),
              ),
              !hasPending && h('p', { style: { margin: '10px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, t.importNothingNew),
              h('div', { style: { marginTop: 12 } },
                h('button', {
                  type: 'button',
                  'data-gm-preview-import-run': true,
                  disabled: busy || !hasPending,
                  onClick: handleImport,
                  style: {
                    ...btnBase,
                    background: 'var(--dsw-alias-button-primary-fill)',
                    color: 'var(--dsw-alias-button-primary-label, #fff)',
                    borderColor: 'transparent',
                    opacity: busy || !hasPending ? 0.55 : 1,
                    cursor: busy || !hasPending ? 'default' : 'pointer',
                  },
                }, busy ? t.importBtnRunning : t.importBtnRun),
              ),
            ),
            result && h('p', { role: 'status', style: { fontSize: 13, color: 'var(--dsw-alias-label-primary)', margin: '10px 0 0' } }, t.importDone(result)),
            error && h('p', { role: 'alert', style: alertStyle }, error),
          );
        }

        // Register System Prompts section in Settings sidebar
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'gm-prompts',
          order: 25,
          label: () => COPY[readLang()].navPrompts,
        }, SystemPromptsSection));

        // Register Import from Preview section in Settings sidebar
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'gm-preview-import',
          order: 45,
          label: () => COPY[readLang()].navPreviewImport,
        }, PreviewImportSection));

        // Mount Edit Project modal in shell.overlay
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'gm-edit-project-modal',
        }, EditProjectModal));

        // Intercept directoryFlow holes to open Create Project modal
        for (const slotName of [
          'sidebar.workspaces.directoryFlow',
          'conversation.hero.workspace.directoryFlow',
          'workspace.picker.directoryFlow',
        ]) {
          ctx.slots.inject(slotName, () => ctx.slots.register({
            name: slotName,
            priority: -10,
          }, CreateProjectDirectoryFlow));
        }

        // Optionally bind workspaces / uiWorkspace / contextMenus when present in full client
        if (typeof ctx.inject === 'function') {
          ctx.inject(['workspaces'], scope => { workspacesService = scope.workspaces; });
          ctx.inject(['uiWorkspace'], scope => { uiWorkspaceService = scope.uiWorkspace; });
          ctx.inject(['contextMenus'], scope => {
            ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
              name: 'contextMenu.icon',
              key: 'gm.workspace.edit',
            }, EditGearIcon));
            const off = scope.contextMenus.register({
              id: 'workspace.edit-project',
              target: 'workspace',
              order: 90,
              resolve: target => [{
                id: 'edit-project',
                label: COPY[readLang()].menuEditProject,
                icon: { key: 'gm.workspace.edit' },
                run: () => { setEditTarget(target); },
              }],
            });
            scope.effect?.(() => off, 'ghostmetal-workspace-context: edit project menu');
          });
        }
      },
    };
  },
});
