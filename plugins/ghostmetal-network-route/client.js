window.__ModuleLoader__.load({ id: '@ghostmetal/harness-network-route', factory: require => {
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
      title: 'Network & Proxy',
      desc: 'Controls outbound traffic for GhostMetal API, web reader and search. Never silently falls back to direct when a proxy is configured.',
      checking: 'Proxy: loading settings…',
      modeLabel: 'Connection mode',
      modeSystem: 'Use system proxy (default)',
      modeDirect: 'Direct connection',
      modeCustom: 'Custom proxy (HTTP / HTTPS / SOCKS5)',
      protocolLabel: 'Protocol',
      hostLabel: 'Host',
      hostPlaceholder: '127.0.0.1 or proxy.example.com',
      portLabel: 'Port',
      portPlaceholder: '8080',
      userLabel: 'Username (optional)',
      passLabel: 'Password (optional)',
      passSavedPlaceholder: 'Saved (leave blank to keep)',
      bypassLabel: 'Bypass / NO_PROXY (optional)',
      bypassPlaceholder: 'localhost, 127.0.0.1, *.internal',
      btnSave: 'Save proxy settings',
      btnClearPass: 'Clear saved password',
      saved: 'Proxy settings saved.',
      activePrefix: 'Active route: ',
      modes: {
        windows_proxy: 'System proxy',
        explicit_environment: 'Environment proxy',
        user_custom: 'Custom proxy',
        user_direct: 'Direct',
        direct: 'Direct (no system proxy)',
        pac_not_supported: 'PAC unsupported (direct)',
        invalid_windows_proxy: 'Invalid system proxy',
        invalid_user_proxy: 'Invalid custom proxy',
      },
      errors: {
        INVALID_PROXY_HOST: 'Enter a valid proxy host (hostname or IP without scheme or path).',
        INVALID_PROXY_PORT: 'Enter a valid proxy port between 1 and 65535.',
        INVALID_PROXY_PROTOCOL: 'Select HTTP, HTTPS, SOCKS5 or SOCKS5h.',
        INVALID_PROXY_MODE: 'Select a valid connection mode.',
        OWNER_REQUIRED: 'Only the application owner can change proxy settings.',
        GENERIC: 'Failed to update proxy settings.',
      },
    },
    ru: {
      title: 'Сеть и прокси',
      desc: 'Управляет исходящим трафиком GhostMetal API, веб-ридера и поиска. При включённом прокси не откатывается тихо на прямое соединение.',
      checking: 'Прокси: загрузка настроек…',
      modeLabel: 'Режим подключения',
      modeSystem: 'Использовать системный (по умолчанию)',
      modeDirect: 'Напрямую',
      modeCustom: 'Свой прокси (HTTP / HTTPS / SOCKS5)',
      protocolLabel: 'Протокол',
      hostLabel: 'Хост',
      hostPlaceholder: '127.0.0.1 или proxy.example.com',
      portLabel: 'Порт',
      portPlaceholder: '8080',
      userLabel: 'Логин (необязательно)',
      passLabel: 'Пароль (необязательно)',
      passSavedPlaceholder: 'Сохранён (оставьте пустым, чтобы не менять)',
      bypassLabel: 'Исключения / NO_PROXY (необязательно)',
      bypassPlaceholder: 'localhost, 127.0.0.1, *.internal',
      btnSave: 'Сохранить настройки прокси',
      btnClearPass: 'Очистить сохранённый пароль',
      saved: 'Настройки прокси сохранены.',
      activePrefix: 'Активный маршрут: ',
      modes: {
        windows_proxy: 'Системный прокси',
        explicit_environment: 'Прокси из окружения',
        user_custom: 'Свой прокси',
        user_direct: 'Напрямую',
        direct: 'Напрямую (системный прокси не задан)',
        pac_not_supported: 'PAC не поддерживается (напрямую)',
        invalid_windows_proxy: 'Некорректный системный прокси',
        invalid_user_proxy: 'Некорректный свой прокси',
      },
      errors: {
        INVALID_PROXY_HOST: 'Укажите корректный хост прокси (домен или IP без протокола и пути).',
        INVALID_PROXY_PORT: 'Укажите корректный порт от 1 до 65535.',
        INVALID_PROXY_PROTOCOL: 'Выберите HTTP, HTTPS, SOCKS5 или SOCKS5h.',
        INVALID_PROXY_MODE: 'Выберите корректный режим подключения.',
        OWNER_REQUIRED: 'Изменять настройки прокси может только владелец приложения.',
        GENERIC: 'Не удалось сохранить настройки прокси.',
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
        const reply = await ctx.connection.rpc.call('/api', 'gmNetworkSettings/' + method, { args: args === undefined ? {} : { args } });
        if (!reply.ok) {
          const t = COPY[readLang()].errors;
          const code = Object.keys(t).find(k => reply.error?.message?.includes(k));
          throw Error(t[code] || t.GENERIC);
        }
        return reply.value;
      }

      function ProxySettings() {
        const t = COPY[useLang()];
        const [state, setState] = React.useState(null);
        const [mode, setMode] = React.useState('system');
        const [protocol, setProtocol] = React.useState('http');
        const [host, setHost] = React.useState('');
        const [port, setPort] = React.useState('');
        const [username, setUsername] = React.useState('');
        const [password, setPassword] = React.useState('');
        const [bypass, setBypass] = React.useState('');
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState('');
        const [notice, setNotice] = React.useState('');

        React.useEffect(() => {
          let alive = true;
          call('status').then(val => {
            if (!alive) return;
            setState(val);
            if (val?.settings) {
              setMode(val.settings.mode || 'system');
              setProtocol(val.settings.protocol || 'http');
              setHost(val.settings.host || '');
              setPort(val.settings.port || '');
              setUsername(val.settings.username || '');
              setBypass(val.settings.bypass || '');
            }
          }).catch(e => { if (alive) setError(e.message); });
          return () => { alive = false; };
        }, []);

        async function save(extra = {}) {
          setBusy(true); setError(''); setNotice('');
          try {
            const next = await call('configure', { mode, protocol, host, port, username, password, bypass, ...extra });
            setState(next);
            setPassword('');
            setNotice(t.saved);
          } catch (e) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }

        if (!state) return h('div', null, error || t.checking);
        const activeEndpoint = state.httpsProxy || state.httpProxy;
        const statusLine = t.activePrefix + (t.modes[state.mode] || state.mode) + (activeEndpoint ? ' (' + activeEndpoint + ')' : '');

        return h('section', { 'data-gm-network-settings': true, style: panel },
          h('strong', { style: { fontWeight: 500, fontSize: 15 } }, t.title),
          h('p', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '4px 0 6px' } }, statusLine),
          h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13, margin: '0 0 12px' } }, t.desc),
          h('label', { style: { display: 'block', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
            t.modeLabel,
            h('select', { style: { ...field, cursor: 'pointer' }, value: mode, disabled: busy, onChange: e => setMode(e.target.value) },
              h('option', { value: 'system' }, t.modeSystem),
              h('option', { value: 'direct' }, t.modeDirect),
              h('option', { value: 'custom' }, t.modeCustom),
            ),
          ),
          mode === 'custom' && h('div', { style: { marginTop: 12, display: 'grid', gap: 10 } },
            h('div', { style: { display: 'grid', gridTemplateColumns: '150px 1fr 110px', gap: 8 } },
              h('label', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.protocolLabel,
                h('select', { style: { ...field, cursor: 'pointer' }, value: protocol, disabled: busy, onChange: e => setProtocol(e.target.value) },
                  h('option', { value: 'http' }, 'HTTP'),
                  h('option', { value: 'https' }, 'HTTPS'),
                  h('option', { value: 'socks5' }, 'SOCKS5'),
                  h('option', { value: 'socks5h' }, 'SOCKS5h'),
                ),
              ),
              h('label', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.hostLabel,
                h('input', { style: field, value: host, disabled: busy, placeholder: t.hostPlaceholder, onChange: e => setHost(e.target.value) }),
              ),
              h('label', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.portLabel,
                h('input', { style: field, value: port, disabled: busy, placeholder: t.portPlaceholder, onChange: e => setPort(e.target.value) }),
              ),
            ),
            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
              h('label', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.userLabel,
                h('input', { style: field, value: username, disabled: busy, autoComplete: 'off', onChange: e => setUsername(e.target.value) }),
              ),
              h('label', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
                t.passLabel,
                h('input', { style: field, type: 'password', value: password, disabled: busy, autoComplete: 'new-password', placeholder: state.settings?.hasPassword ? t.passSavedPlaceholder : '', onChange: e => setPassword(e.target.value) }),
              ),
            ),
            h('label', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
              t.bypassLabel,
              h('input', { style: field, value: bypass, disabled: busy, placeholder: t.bypassPlaceholder, onChange: e => setBypass(e.target.value) }),
            ),
          ),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 } },
            h('button', { style: control, disabled: busy, onClick: () => save() }, t.btnSave),
            mode === 'custom' && state.settings?.hasPassword && h('button', { style: control, disabled: busy, onClick: () => save({ clearPassword: true }) }, t.btnClearPass),
          ),
          notice && h('p', { role: 'status', style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)', marginTop: 8 } }, notice),
          error && h('p', { role: 'alert', style: alert }, error),
        );
      }

      ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'gm-network-route', order: 40, label: () => (readLang() === 'ru' ? 'Сеть и прокси' : 'Network & Proxy') }, ProxySettings));
    },
  };
}});
