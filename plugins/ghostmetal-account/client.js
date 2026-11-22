window.__ModuleLoader__.load({ id: '@ghostmetal/harness-account', factory: require => {
  const React = require('react'), h = React.createElement;
  const errors = { INVALID_KEY: 'Ключ не принят. Проверьте GM API-ключ.', NETWORK_ERROR: 'Не удалось связаться с GhostMetal. Повторите позже.', SERVICE_UNAVAILABLE: 'Сервис GhostMetal временно недоступен.', BAD_RESPONSE: 'API вернул неожиданный формат данных.', STORE_UNAVAILABLE: 'Не удалось открыть защищённое хранилище системы. Введите ключ снова.', BUSY: 'Дождитесь завершения текущего ответа перед сменой ключа.', OWNER_REQUIRED: 'Управлять аккаунтом может только владелец приложения.' };
  const n = value => value === null || value === undefined ? 'Нет данных' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(value);
  return { inject: ['slots','connection'], apply(ctx) {
    async function call(method, args) {
      const result = await ctx.connection.rpc.call('/api', 'gmAccount/' + method, { args: args === undefined ? {} : { args } });
      if (!result.ok) { const code = Object.keys(errors).find(k => result.error?.message?.includes(k)); throw new Error(code ?? 'NETWORK_ERROR'); }
      return result.value;
    }
    function AccountButton({ wide, openSettings }) {
      const [state, setState] = React.useState(null), [open, setOpen] = React.useState(false), [key, setKey] = React.useState('');
      const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), revision = React.useRef(0), initial = React.useRef(false);
      const refresh = React.useCallback(async () => { const at = revision.current; try { const next = await call('refresh'); if (at === revision.current) { setState(next); if (!next.error) setError(''); } } catch { if (at === revision.current) setError(errors.NETWORK_ERROR); } }, []);
      React.useEffect(() => { let alive = true; call('status').then(next => { if (!alive) return; setState(next); if (!next.hasKey && !initial.current) { setOpen(true); initial.current = true; } return refresh(); }).catch(() => { if (alive) setError(errors.NETWORK_ERROR); }); return () => { alive = false; }; }, [refresh]);
      React.useEffect(() => { if (!open) return; refresh(); const timer = setInterval(refresh, 30000); return () => clearInterval(timer); }, [open, refresh]);
      React.useEffect(() => { if (!open) return; const onKey = e => { if (e.key === 'Escape' && !busy) { setOpen(false); setKey(''); } }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, [open, busy]);
      async function perform(method) { setBusy(true); setError(''); revision.current++; try { const next = await call(method, method === 'login' ? { key } : undefined); setState(next); setKey(''); } catch (e) { setError(errors[e.message] ?? errors.NETWORK_ERROR); } finally { setBusy(false); } }
      const account = state?.account, b = account?.balance, u = account?.usage, sub = account?.subscription;
      const btn = { padding: '7px 11px', borderRadius: 'var(--dsw-radius-sm)', border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-button-elevated-fill)', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', font: 'inherit', lineHeight: '20px', boxSizing: 'border-box' };
      const row = (label, value) => h('div', { key: label, style: { display: 'flex', justifyContent: 'space-between', gap: 20, padding: '6px 0' } }, h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, label), h('strong', { style: { textAlign: 'right', overflowWrap: 'anywhere' } }, value));
      const section = (label, rows) => h('section', { style: { borderTop: '1px solid var(--dsw-alias-border-l2)', paddingTop: 12, marginTop: 16 } }, h('h3', { style: { margin: '0 0 7px', fontSize: 16 } }, label), rows);
      return h(React.Fragment, null,
        h('div', { style: { display: 'flex', gap: 8, width: '100%', padding: 6, boxSizing: 'border-box' } },
          h('button', { type: 'button', title: 'Аккаунт GhostMetal', onClick: () => setOpen(true), style: { ...btn, flex: 1, minWidth: 0 } }, wide ? 'GhostMetal · ' + (state?.hasKey ? 'Аккаунт' : 'Войти') : 'GM'),
          h('button', { type: 'button', title: 'Настройки', 'aria-label': 'Настройки', onClick: () => openSettings?.(), style: btn }, '⚙')),
        open && h('div', { style: { position: 'fixed', inset: 0, zIndex: 99999, background: 'var(--dsw-alias-bg-mask-1)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }, onClick: e => { if (e.target === e.currentTarget && !busy) { setOpen(false); setKey(''); } } },
          h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Аккаунт GhostMetal', style: { background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-lg)', padding: 24, width: 540, boxSizing: 'border-box', maxWidth: '100%', maxHeight: '88vh', overflowY: 'auto', boxShadow: 'var(--dsw-elevation-prominent)', font: '14px/1.5 var(--dsw-font-family)' } },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, h('h2', { style: { fontSize: 22, margin: 0 } }, 'GhostMetal'), h('button', { type: 'button', 'aria-label': 'Закрыть аккаунт', disabled: busy, onClick: () => { setOpen(false); setKey(''); }, style: btn }, '×')),
            h('p', { style: { color: 'var(--dsw-alias-label-secondary)', margin: '6px 0 16px' } }, state?.hasKey ? 'Подключение по GM API-ключу' : 'Войдите с API-ключом GhostMetal'),
            (error || state?.error) && h('p', { role: 'alert', style: { background: 'var(--dsw-alias-interactive-bg-hover-danger)', color: 'var(--dsw-alias-state-error-primary)', padding: 10, borderRadius: 8 } }, error || errors[state.error] || 'Данные временно недоступны.'),
            state?.stale && h('p', { style: { color: 'var(--dsw-alias-state-warn-label)' } }, 'Показаны последние полученные данные. Сейчас обновить их не удалось.'),
            account && h(React.Fragment, null,
              row('Доступ к запросам', account.access.canStartRequest === true ? 'Разрешён' : account.access.canStartRequest === false ? 'Ограничен' : 'Нет данных'),
              account.access.reason && row('Причина', account.access.reason),
              section('Баланс' + (b.unit === 'credits' ? ' · кредиты' : b.unit ? ' · ' + b.unit : ''), [row('Доступно', n(b.available)), row('Всего', n(b.credits)), row('Зарезервировано', n(b.reserved)), row('Заморожено', n(b.frozen))]),
              section('Использование аккаунта', [row('Запросы', n(u.requests)), row('Входные токены', n(u.tokensIn)), row('Выходные токены', n(u.tokensOut)), row('Кэшированные токены', n(u.tokensCached))]),
              section('Подписка', [row('Статус', sub.state === 'none' ? 'Нет активной подписки' : sub.state ?? 'Нет данных'), sub.plan && row('План', sub.plan), sub.expiresAt && row('До', new Date(sub.expiresAt * 1000).toLocaleString('ru-RU'))]),
              h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, overflowWrap: 'anywhere' } }, account.accountId, h('br'), 'Данные API · ', state.checkedAt ? new Date(state.checkedAt).toLocaleString('ru-RU') : 'Не обновлены'),
              h('button', { type: 'button', disabled: busy, style: btn, onClick: refresh }, 'Обновить баланс')),
            h('form', { onSubmit: e => { e.preventDefault(); if (!busy && key.trim()) perform('login'); }, style: { borderTop: '1px solid var(--dsw-alias-border-l2)', marginTop: 18, paddingTop: 16 } },
              h('label', { htmlFor: 'gm-api-key', style: { display: 'block', marginBottom: 6 } }, state?.hasKey ? 'Заменить API-ключ' : 'GM API-ключ'),
              h('input', { id: 'gm-api-key', name: 'gm-api-key', type: 'password', autoComplete: 'off', spellCheck: false, placeholder: 'gm1_…', value: key, disabled: busy, onChange: e => setKey(e.target.value), style: { width: '100%', boxSizing: 'border-box', padding: 11, background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l4)', color: 'var(--dsw-alias-label-primary)', borderRadius: 8, font: 'inherit' } }),
              h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, margin: '7px 0 12px' } }, 'Ключ проверяется через API GhostMetal и сохраняется в защищённом хранилище системы.'),
              h('div', { style: { display: 'flex', gap: 8, justifyContent: 'space-between' } }, h('button', { type: 'submit', disabled: busy || !key.trim(), style: { ...btn, background: 'var(--dsw-alias-button-primary-fill)', color: 'var(--dsw-alias-label-primary-foreground)', opacity: busy || !key.trim() ? .5 : 1 } }, busy ? 'Проверка…' : state?.hasKey ? 'Сохранить ключ' : 'Войти'),
                state?.hasKey && h('button', { type: 'button', disabled: busy, style: btn, onClick: () => perform('logout') }, 'Выйти'))),
            h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, marginBottom: 0 } }, 'Выход отключает API. Локальные чаты и вложения сохраняются.'))));
    }
    ctx.slots.inject('settings.launcher', () => ctx.slots.register({ name: 'settings.launcher', priority: -10, locale: 'settings.account', inject: () => ({}) }, AccountButton));
  } };
} });
