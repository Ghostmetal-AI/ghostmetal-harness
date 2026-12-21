window.__ModuleLoader__.load({
  id: '@ghostmetal/harness-request-policy',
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
        badgeReadonly: 'Read-only',
        badgeConflict: 'Read-only · profile conflict',
        badgeClarify: 'Read-only · clarification needed',
        reasonManual: 'Reason: enabled manually',
        reasonAmbiguous: m => (m ? `Reason: mixed write and read-only wording (${m})` : 'Reason: mixed write and read-only wording'),
        reasonPhrase: (m, turn) => (m
          ? `Reason: "${m}"${turn ? ` (turn ${turn})` : ''}`
          : `Reason: active request restriction${turn ? ` (turn ${turn})` : ''}`),
        conflictDetail: tools => (tools ? `No permitted tools in this profile (${tools} blocked).` : 'No permitted tools in this profile.'),
        loopStopped: 'Repeated blocked calls were stopped.',
        btnAllowWrites: 'Allow writes',
        btnReenableReadonly: 'Enable read-only',
        btnBusy: 'Updating…',
        writesAllowed: 'Writes allowed for this chat.',
        dismissAria: 'Dismiss notice',
        errUnavailable: 'Could not update request policy.',
      },
      ru: {
        badgeReadonly: 'Только чтение',
        badgeConflict: 'Только чтение · конфликт профиля',
        badgeClarify: 'Только чтение · нужно уточнение',
        reasonManual: 'Причина: включено вручную',
        reasonAmbiguous: m => (m ? `Причина: в запросе смешаны запись и ограничение (${m})` : 'Причина: в запросе смешаны запись и ограничение'),
        reasonPhrase: (m, turn) => (m
          ? `Причина: «${m}»${turn ? ` (ход ${turn})` : ''}`
          : `Причина: активное ограничение запроса${turn ? ` (ход ${turn})` : ''}`),
        conflictDetail: tools => (tools ? `В текущем профиле нет разрешённых инструментов (заблокировано: ${tools}).` : 'В текущем профиле нет разрешённых инструментов.'),
        loopStopped: 'Повторные заблокированные вызовы остановлены.',
        btnAllowWrites: 'Разрешить запись',
        btnReenableReadonly: 'Вернуть только чтение',
        btnBusy: 'Обновление…',
        writesAllowed: 'Запись разрешена для этого диалога.',
        dismissAria: 'Скрыть уведомление',
        errUnavailable: 'Не удалось обновить режим ограничений.',
      },
    };

    function formatReason(status, t) {
      const parts = [];
      if (status.reasonCode === 'manual_readonly') {
        parts.push(t.reasonManual);
      } else if (status.reasonCode === 'ambiguous_mixed_intent') {
        parts.push(t.reasonAmbiguous(status.matched));
      } else {
        parts.push(t.reasonPhrase(status.matched, status.sourceTurn));
      }
      if (status.profileConflict) {
        const tools = Array.isArray(status.availableTools) && status.availableTools.length
          ? status.availableTools.join(', ')
          : (status.lastDeniedTool || '');
        parts.push(t.conflictDetail(tools));
      }
      if (status.loopStopped) {
        parts.push(t.loopStopped);
      }
      return parts.join(' ');
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        async function call(method, args) {
          const reply = await ctx.connection.rpc.call('/api', 'gmRequestPolicy/' + method, {
            args: args === undefined ? {} : { args },
          });
          if (!reply.ok) throw Error(reply.error?.message || COPY[readLang()].errUnavailable);
          return reply.value;
        }

        function PolicyBanner({ sessionId, useSession }) {
          const t = COPY[useLang()];
          const running = typeof useSession === 'function' ? useSession(s => Boolean(s?.running)) : false;
          const pending = typeof useSession === 'function' ? useSession(s => s?.pendingSubmissions?.length ?? 0) : 0;
          const [status, setStatus] = React.useState(null);
          const [busy, setBusy] = React.useState(false);
          const [error, setError] = React.useState('');
          const [clearedNotice, setClearedNotice] = React.useState(false);
          const serial = React.useRef(0);

          React.useEffect(() => {
            setStatus(null);
            setError('');
            setClearedNotice(false);
          }, [sessionId]);

          React.useEffect(() => {
            if (!sessionId) return;
            let alive = true;
            let timer = null;
            const load = async () => {
              const rev = ++serial.current;
              try {
                const value = await call('status', { sessionId });
                if (!alive || serial.current !== rev) return;
                setStatus(value);
                if (value?.readonly) setClearedNotice(false);
                setError('');
              } catch {
                // Keep quiet if host service is unavailable in older runtimes.
              }
            };
            load();
            if (running) {
              timer = setInterval(load, 1200);
            }
            return () => {
              alive = false;
              if (timer) clearInterval(timer);
            };
          }, [sessionId, running, pending]);

          const toggleMode = React.useCallback(async nextReadonly => {
            if (!sessionId || busy) return;
            const rev = ++serial.current;
            setBusy(true);
            setError('');
            try {
              const value = await call('setMode', { sessionId, readonly: nextReadonly });
              if (serial.current !== rev) return;
              setStatus(value);
              setClearedNotice(!nextReadonly);
            } catch (err) {
              if (serial.current === rev) setError(err?.message || t.errUnavailable);
            } finally {
              if (serial.current === rev) setBusy(false);
            }
          }, [sessionId, busy, t.errUnavailable]);

          if (!sessionId || !status) return null;

          const containerStyle = {
            boxSizing: 'border-box',
            width: 'calc(100% - 32px)',
            maxWidth: 'var(--dsh-composer-card-max-width, 760px)',
            margin: '0 auto 8px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            borderRadius: 'var(--dsw-radius-md, 10px)',
            padding: '8px 12px',
            fontSize: 13,
            lineHeight: 1.45,
            background: 'var(--dsw-alias-bg-base)',
          };
          const buttonStyle = {
            font: '500 12px/18px var(--dsw-font-family)',
            padding: '4px 10px',
            borderRadius: 'var(--dsw-radius-sm, 6px)',
            border: '1px solid var(--dsw-alias-border-l3)',
            background: 'var(--dsw-alias-button-elevated-fill)',
            color: 'var(--dsw-alias-label-primary)',
            cursor: busy ? 'default' : 'pointer',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          };

          if (status.readonly) {
            const isConflict = Boolean(status.profileConflict || status.loopStopped);
            const isClarify = status.mode === 'clarification';
            const badgeText = isConflict ? t.badgeConflict : (isClarify ? t.badgeClarify : t.badgeReadonly);
            const borderColor = isConflict
              ? 'var(--dsw-alias-state-error-primary)'
              : 'var(--dsw-alias-border-l3)';
            const badgeColor = isConflict
              ? 'var(--dsw-alias-state-error-primary)'
              : 'var(--dsw-alias-label-primary)';

            return h(
              'div',
              {
                role: 'status',
                'data-gm-request-policy': 'true',
                'data-mode': status.mode,
                'data-conflict': String(isConflict),
                style: {
                  ...containerStyle,
                  border: `1px solid ${borderColor}`,
                  color: 'var(--dsw-alias-label-secondary)',
                },
              },
              h(
                'div',
                { style: { flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' } },
                h('strong', { style: { fontWeight: 600, color: badgeColor, marginRight: 8 } }, badgeText),
                h('span', { 'data-gm-request-policy-reason': 'true' }, formatReason(status, t)),
                error ? h('div', { role: 'alert', style: { marginTop: 4, color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 } }, error) : null
              ),
              h(
                'button',
                {
                  type: 'button',
                  disabled: busy,
                  'data-gm-request-policy-action': 'allow-writes',
                  style: buttonStyle,
                  onClick: () => toggleMode(false),
                },
                busy ? t.btnBusy : t.btnAllowWrites
              )
            );
          }

          if (clearedNotice) {
            return h(
              'div',
              {
                role: 'status',
                'data-gm-request-policy': 'cleared',
                'data-mode': 'writable',
                style: {
                  ...containerStyle,
                  border: '1px solid var(--dsw-alias-border-l3)',
                  color: 'var(--dsw-alias-label-secondary)',
                },
              },
              h('span', { style: { flex: '1 1 200px', minWidth: 0 } }, t.writesAllowed),
              h(
                'button',
                {
                  type: 'button',
                  disabled: busy,
                  'data-gm-request-policy-action': 'enable-readonly',
                  style: buttonStyle,
                  onClick: () => toggleMode(true),
                },
                busy ? t.btnBusy : t.btnReenableReadonly
              ),
              h(
                'button',
                {
                  type: 'button',
                  'aria-label': t.dismissAria,
                  onClick: () => setClearedNotice(false),
                  style: {
                    font: 'inherit',
                    background: 'transparent',
                    border: 0,
                    padding: '2px 6px',
                    cursor: 'pointer',
                    color: 'var(--dsw-alias-label-tertiary)',
                    fontSize: 15,
                    lineHeight: 1,
                  },
                },
                '×'
              )
            );
          }

          return null;
        }

        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register({ name: 'conversation.input.dock', id: 'gm-request-policy', order: 20 }, PolicyBanner)
        );
      },
    };
  },
});
