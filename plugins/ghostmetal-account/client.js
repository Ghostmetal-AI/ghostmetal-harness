window.__ModuleLoader__.load({ id: '@ghostmetal/harness-account', factory: require => {
  const React = require('react'), h = React.createElement;
  let createPortal = null;
  try { createPortal = require('react-dom')?.createPortal || null; } catch {}

  const COPY = {
    en: {
      accountTitle: 'GhostMetal Account',
      settingsTitle: 'Settings',
      closeAccount: 'Close account',
      btnSignedIn: 'GhostMetal · Account',
      btnSignedOut: 'GhostMetal · Sign in',
      subSignedIn: 'Connected to GhostMetal',
      subSignedOut: 'Sign in with your GhostMetal account in the browser, or use an API key as backup.',
      browserBtn: 'Sign in with browser',
      browserStarting: 'Opening browser…',
      browserWaiting: 'Approve sign-in in your browser',
      browserCodeLabel: 'Confirm this code on ghostmetal.io/link',
      browserOpenLink: 'Open link',
      browserCopyLink: 'Copy link',
      browserCopied: 'Copied',
      browserCancel: 'Cancel',
      browserDenied: 'Sign-in was declined on ghostmetal.io.',
      browserExpired: 'Sign-in code expired. Start again.',
      backupDivider: 'Or sign in with API key',
      replaceKeyLabel: 'Replace API key',
      apiKeyLabel: 'GM API key',
      keyHint: 'Verified against api.ghostmetal.io and stored in your OS encrypted vault.',
      signInKey: 'Sign in with key',
      saveKey: 'Save key',
      checking: 'Checking…',
      signOut: 'Sign out',
      refreshBalance: 'Refresh',
      staleNotice: 'Showing cached account data. Live refresh failed.',
      accessLabel: 'API access',
      accessYes: 'Active',
      accessNo: 'Restricted',
      reasonLabel: 'Reason',
      noData: '-',
      balanceSection: 'Available balance',
      creditsUnit: 'credits',
      available: 'Available',
      total: 'Total',
      reserved: 'Reserved',
      frozen: 'Frozen',
      usageSection: 'Usage',
      requests: 'Requests',
      tokensIn: 'Input',
      tokensOut: 'Output',
      tokensCached: 'Cached',
      subSection: 'Plan & access',
      subStatus: 'Plan',
      subNone: 'Pay-as-you-go',
      subPlan: 'Tier',
      subExpires: 'Renews',
      apiData: 'Synced',
      notUpdated: 'Not synced',
      signOutFoot: 'Signing out disconnects the API. Local chats and attachments stay on this device.',
      tempUnavailable: 'Account data temporarily unavailable.',
      errors: {
        INVALID_KEY: 'Key rejected. Check your GM API key.',
        NETWORK_ERROR: 'Could not reach GhostMetal. Try again later.',
        SERVICE_UNAVAILABLE: 'GhostMetal service is temporarily unavailable.',
        BAD_RESPONSE: 'API returned an unexpected response format.',
        STORE_UNAVAILABLE: 'Could not access the OS credential vault. Enter the key again.',
        BUSY: 'Wait for the current response to finish before changing credentials.',
        OWNER_REQUIRED: 'Only the application owner can manage account credentials.',
        RATE_LIMITED: 'Too many sign-in attempts. Wait a few minutes and try again.',
      },
    },
    ru: {
      accountTitle: 'Аккаунт GhostMetal',
      settingsTitle: 'Настройки',
      closeAccount: 'Закрыть аккаунт',
      btnSignedIn: 'GhostMetal · Аккаунт',
      btnSignedOut: 'GhostMetal · Войти',
      subSignedIn: 'Подключено к GhostMetal',
      subSignedOut: 'Войдите через браузер на ghostmetal.io или используйте API-ключ как запасной вариант.',
      browserBtn: 'Войти через браузер',
      browserStarting: 'Открытие браузера…',
      browserWaiting: 'Подтвердите вход в браузере',
      browserCodeLabel: 'Сверьте этот код на ghostmetal.io/link',
      browserOpenLink: 'Открыть ссылку',
      browserCopyLink: 'Скопировать ссылку',
      browserCopied: 'Скопировано',
      browserCancel: 'Отмена',
      browserDenied: 'Вход отклонён на ghostmetal.io.',
      browserExpired: 'Срок действия кода истёк. Начните вход заново.',
      backupDivider: 'Или войти по API-ключу',
      replaceKeyLabel: 'Заменить API-ключ',
      apiKeyLabel: 'GM API-ключ',
      keyHint: 'Ключ проверяется через api.ghostmetal.io и сохраняется в защищённом хранилище системы.',
      signInKey: 'Войти по ключу',
      saveKey: 'Сохранить ключ',
      checking: 'Проверка…',
      signOut: 'Выйти',
      refreshBalance: 'Обновить',
      staleNotice: 'Показаны сохранённые данные. Сейчас обновить их не удалось.',
      accessLabel: 'Доступ к API',
      accessYes: 'Активен',
      accessNo: 'Ограничен',
      reasonLabel: 'Причина',
      noData: '-',
      balanceSection: 'Доступный баланс',
      creditsUnit: 'кредиты',
      available: 'Доступно',
      total: 'Всего',
      reserved: 'Резерв',
      frozen: 'Заморожено',
      usageSection: 'Использование',
      requests: 'Запросы',
      tokensIn: 'Вход',
      tokensOut: 'Выход',
      tokensCached: 'Кэш',
      subSection: 'План и доступ',
      subStatus: 'План',
      subNone: 'По факту',
      subPlan: 'Тариф',
      subExpires: 'До',
      apiData: 'Обновлено',
      notUpdated: 'Не обновлено',
      signOutFoot: 'Выход отключает API. Локальные чаты и вложения сохраняются.',
      tempUnavailable: 'Данные временно недоступны.',
      errors: {
        INVALID_KEY: 'Ключ не принят. Проверьте GM API-ключ.',
        NETWORK_ERROR: 'Не удалось связаться с GhostMetal. Повторите позже.',
        SERVICE_UNAVAILABLE: 'Сервис GhostMetal временно недоступен.',
        BAD_RESPONSE: 'API вернул неожиданный формат данных.',
        STORE_UNAVAILABLE: 'Не удалось открыть защищённое хранилище системы. Введите ключ снова.',
        BUSY: 'Дождитесь завершения текущего ответа перед сменой ключа.',
        OWNER_REQUIRED: 'Управлять аккаунтом может только владелец приложения.',
        RATE_LIMITED: 'Слишком много попыток входа. Подождите пару минут.',
      },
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

  const WORDMARK_PATH = 'M498 12Q290 12 187 -76Q83 -165 83 -343Q83 -459 135 -538Q187 -618 284 -658Q381 -698 515 -698Q608 -698 682 -684Q755 -669 806 -639Q858 -608 885 -561Q912 -514 912 -449H826Q826 -503 800 -537Q775 -571 731 -590Q687 -608 632 -615Q577 -623 518 -623Q449 -623 387 -609Q325 -595 277 -564Q228 -533 201 -481Q174 -430 174 -357V-333Q174 -234 215 -175Q257 -116 329 -90Q402 -64 496 -64Q619 -64 691 -90Q763 -116 794 -163Q826 -211 826 -274V-290H501V-364H913V0H849L838 -106Q803 -62 749 -36Q695 -10 630 1Q566 12 498 12ZM1141 0V-686H1229V-390H1763V-686H1851V0H1763V-312H1229V0ZM2489 12Q2357 12 2260 -28Q2163 -69 2111 -148Q2059 -227 2059 -343Q2059 -460 2111 -539Q2163 -617 2260 -658Q2357 -698 2489 -698Q2623 -698 2720 -658Q2816 -617 2868 -539Q2920 -460 2920 -343Q2920 -227 2868 -148Q2816 -69 2720 -28Q2623 12 2489 12ZM2490 -64Q2562 -64 2623 -79Q2685 -94 2731 -126Q2777 -158 2803 -210Q2829 -261 2829 -333V-355Q2829 -426 2803 -477Q2777 -528 2731 -560Q2685 -592 2623 -607Q2562 -623 2490 -623Q2418 -623 2356 -607Q2295 -592 2248 -560Q2201 -528 2176 -477Q2150 -426 2150 -355V-333Q2150 -261 2176 -210Q2201 -158 2248 -126Q2295 -94 2357 -79Q2418 -64 2490 -64ZM3445 12Q3374 12 3309 4Q3244 -5 3194 -27Q3143 -49 3114 -90Q3085 -131 3085 -195Q3085 -201 3085 -206Q3085 -211 3086 -213H3174Q3173 -208 3173 -201Q3172 -194 3172 -183Q3172 -144 3205 -117Q3237 -90 3298 -77Q3359 -63 3443 -63Q3483 -63 3521 -67Q3559 -71 3592 -79Q3625 -88 3649 -102Q3674 -116 3688 -137Q3703 -157 3703 -184Q3703 -221 3678 -244Q3653 -267 3610 -281Q3568 -295 3514 -304Q3461 -313 3405 -322Q3349 -330 3296 -343Q3243 -356 3200 -376Q3158 -397 3133 -430Q3108 -464 3108 -515Q3108 -553 3126 -586Q3144 -619 3184 -644Q3224 -670 3288 -684Q3353 -698 3445 -698Q3539 -698 3601 -682Q3663 -666 3699 -639Q3735 -612 3750 -579Q3764 -547 3764 -515V-495H3677V-516Q3677 -544 3652 -568Q3626 -593 3576 -608Q3526 -623 3453 -623Q3369 -623 3313 -611Q3256 -599 3227 -575Q3199 -552 3199 -518Q3199 -486 3224 -465Q3248 -445 3291 -432Q3334 -420 3387 -411Q3440 -402 3496 -393Q3552 -384 3605 -371Q3658 -358 3701 -337Q3744 -315 3769 -281Q3793 -246 3793 -196Q3793 -119 3749 -73Q3705 -27 3627 -7Q3548 12 3445 12ZM4214 0V-608H3901V-686H4615V-608H4302V0ZM4748 0V-687H5017L5158 -356Q5166 -339 5176 -311Q5187 -283 5199 -252Q5210 -221 5219 -197H5226Q5234 -219 5245 -248Q5256 -277 5267 -306Q5278 -335 5286 -355L5428 -687H5690V0H5518V-394Q5518 -413 5518 -436Q5519 -459 5520 -481Q5521 -503 5521 -520H5513Q5508 -503 5500 -480Q5491 -457 5483 -434Q5475 -411 5468 -394L5298 0H5134L4964 -394Q4954 -417 4945 -440Q4936 -464 4930 -485Q4923 -506 4918 -520H4910Q4911 -507 4911 -486Q4912 -465 4912 -441Q4913 -417 4913 -394V0ZM5886 0V-687H6590V-551H6059V-416H6528V-282H6059V-137H6598V0ZM6999 0V-541H6696V-687H7473V-541H7171V0ZM7532 0 7873 -687H8067L8408 0H8220L8160 -124H7769L7709 0ZM7832 -257H8097L8024 -414Q8020 -424 8011 -444Q8002 -464 7994 -485Q7985 -506 7978 -523Q7971 -540 7969 -544H7961Q7953 -524 7942 -499Q7931 -474 7922 -451Q7912 -427 7905 -413ZM8533 0V-687H8706V-146H9144V0Z';

  const plateIcon = (size = 14) => h('svg', { viewBox: '0 0 40 40', width: size, height: size, 'aria-hidden': true, style: { display: 'block', flexShrink: 0 } },
    h('path', { fillRule: 'evenodd', d: 'M0 0H40V40H0Z M12 10H21V30H12Z', fill: 'currentColor' }));
  const wordmarkSvg = (width = 146, height = 12) => h('svg', { viewBox: '0 -714 9183 740', width, height, role: 'img', 'aria-label': 'GHOSTMETAL', style: { display: 'block', flexShrink: 0, color: 'var(--dsw-alias-label-primary)' } },
    h('path', { d: WORDMARK_PATH, fill: 'currentColor' }));
  const gearIcon = () => h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block' } },
    h('circle', { cx: 12, cy: 12, r: 3 }),
    h('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }));
  const closeIcon = () => h('svg', { viewBox: '0 0 24 24', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true, style: { display: 'block' } },
    h('path', { d: 'M18 6 6 18M6 6l12 12' }));
  const externalIcon = () => h('svg', { viewBox: '0 0 24 24', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block', flexShrink: 0 } },
    h('path', { d: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }));
  const refreshIcon = () => h('svg', { viewBox: '0 0 24 24', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block', flexShrink: 0 } },
    h('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36L21 8' }),
    h('path', { d: 'M21 3v5h-5' }));

  // Subtle static 30-deg isometric hairline grid SVG for the recessed modal header (zero animation loop)
  const headerGridBg = () => h('svg', {
    'aria-hidden': true,
    viewBox: '0 0 360 120',
    preserveAspectRatio: 'xMaxYMid slice',
    style: {
      position: 'absolute',
      inset: '0 0 0 28%',
      width: '72%',
      height: '100%',
      pointerEvents: 'none',
      opacity: 0.42,
      WebkitMaskImage: 'linear-gradient(to right, transparent 0%, #000 58%)',
      maskImage: 'linear-gradient(to right, transparent 0%, #000 58%)',
      color: 'var(--dsw-alias-border-l3)',
    },
  },
    h('defs', null,
      h('pattern', { id: 'gm-acct-iso', width: 37.412, height: 21.6, patternUnits: 'userSpaceOnUse' },
        h('path', { d: 'M0 10.8 18.706 0 37.412 10.8 18.706 21.6Z', fill: 'none', stroke: 'currentColor', strokeWidth: 0.8 }))),
    h('rect', { width: '360', height: '120', fill: 'url(#gm-acct-iso)' }),
    h('path', { d: 'M224.472 32.4 243.178 21.6 261.884 32.4 243.178 43.2Z', fill: 'none', stroke: 'var(--dsw-alias-brand-primary)', strokeWidth: 1, opacity: 0.75 }),
    h('path', { d: 'M280.59 64.8 299.296 54 318.002 64.8 299.296 75.6Z', fill: 'none', stroke: 'var(--dsw-alias-brand-primary)', strokeWidth: 1, opacity: 0.5 }));

  async function openExternalUrl(url) {
    if (typeof url !== 'string' || !url) return;
    const tauri = typeof window !== 'undefined' ? window.__TAURI__ : null;
    try {
      if (typeof tauri?.shell?.open === 'function') {
        await tauri.shell.open(url);
        return;
      }
      if (typeof tauri?.core?.invoke === 'function') {
        await tauri.core.invoke('plugin:shell|open', { path: url });
        return;
      }
    } catch {}
    try {
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch {}
  }

  return { inject: ['slots', 'connection'], apply(ctx) {
    async function call(method, args) {
      const result = await ctx.connection.rpc.call('/api', 'gmAccount/' + method, { args: args === undefined ? {} : { args } });
      if (!result.ok) {
        const codes = Object.keys(COPY.en.errors);
        const code = codes.find(k => result.error?.message?.includes(k));
        throw new Error(code ?? 'NETWORK_ERROR');
      }
      return result.value;
    }

    function AccountButton({ wide, openSettings }) {
      const lang = useLang();
      const t = COPY[lang];
      const numLocale = lang === 'ru' ? 'ru-RU' : 'en-US';
      const fmt = value => value === null || value === undefined ? t.noData : new Intl.NumberFormat(numLocale, { maximumFractionDigits: 4 }).format(value);
      const fmtCompact = value => {
        if (value === null || value === undefined) return t.noData;
        const n = Number(value);
        if (!Number.isFinite(n)) return t.noData;
        if (Math.abs(n) >= 1_000_000) return new Intl.NumberFormat(numLocale, { maximumFractionDigits: 1 }).format(n / 1_000_000) + 'M';
        if (Math.abs(n) >= 10_000) return new Intl.NumberFormat(numLocale, { maximumFractionDigits: 1 }).format(n / 1_000) + 'K';
        return new Intl.NumberFormat(numLocale, { maximumFractionDigits: 2 }).format(n);
      };

      const [state, setState] = React.useState(null);
      const [open, setOpen] = React.useState(false);
      const [inertBlocked, setInertBlocked] = React.useState(false);
      const [key, setKey] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [errorCode, setErrorCode] = React.useState('');
      const [errorDetail, setErrorDetail] = React.useState('');
      const [browserFlow, setBrowserFlow] = React.useState(null);
      const [copied, setCopied] = React.useState(false);

      const revision = React.useRef(0);
      const initial = React.useRef(false);
      const triggerRef = React.useRef(null);

      const refresh = React.useCallback(async () => {
        const at = revision.current;
        try {
          const next = await call('refresh');
          if (at === revision.current) {
            setState(next);
            if (!next.error) { setErrorCode(''); setErrorDetail(''); }
          }
        } catch {
          if (at === revision.current) setErrorCode('NETWORK_ERROR');
        }
      }, []);

      React.useEffect(() => {
        let alive = true;
        call('status').then(next => { if (!alive) return; setState(next); return refresh(); })
          .catch(() => { if (alive) setErrorCode('NETWORK_ERROR'); });
        return () => { alive = false; };
      }, [refresh]);

      // Track whenever an upstream onboarding dialog marks #root inert so Account modal
      // never overlaps or deadlocks on top of WelcomeNotice, regardless of load order.
      React.useEffect(() => {
        const doc = typeof document !== 'undefined' ? document : typeof window !== 'undefined' ? window.document : null;
        if (!doc) return;
        const isBlocked = () => Boolean(triggerRef.current?.closest?.('[inert]') || doc.getElementById?.('root')?.inert);
        const sync = () => setInertBlocked(isBlocked());
        sync();
        const Obs = typeof MutationObserver === 'function' ? MutationObserver : typeof window !== 'undefined' ? window.MutationObserver : null;
        if (typeof Obs !== 'function') return;
        const rootEl = doc.getElementById?.('root') || doc.body;
        if (!rootEl) return;
        const observer = new Obs(sync);
        observer.observe(rootEl, { attributes: true, attributeFilter: ['inert'] });
        return () => observer.disconnect();
      }, []);

      React.useEffect(() => {
        if (!state || state.hasKey || initial.current || inertBlocked) return;
        initial.current = true;
        setOpen(true);
      }, [state, inertBlocked]);

      React.useEffect(() => {
        if (!open) return;
        refresh();
        const timer = setInterval(refresh, 30000);
        return () => clearInterval(timer);
      }, [open, refresh]);

      const closeModal = React.useCallback(() => {
        if (busy) return;
        setOpen(false);
        setKey('');
        if (browserFlow) {
          setBrowserFlow(null);
          call('cancelBrowserLogin').catch(() => {});
        }
      }, [busy, browserFlow]);

      React.useEffect(() => {
        if (!open) return;
        const onKey = e => { if (e.key === 'Escape') closeModal(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [open, closeModal]);

      // Poll device-link endpoint while browser sign-in is active
      React.useEffect(() => {
        if (!open || !browserFlow || browserFlow.status !== 'pending') return;
        let alive = true;
        const delayMs = Math.max(3, browserFlow.interval || 5) * 1000;
        const timer = setTimeout(async () => {
          try {
            const res = await call('pollBrowserLogin', { sessionId: browserFlow.sessionId });
            if (!alive) return;
            if (res.status === 'pending') {
              setBrowserFlow(prev => prev && prev.sessionId === browserFlow.sessionId
                ? { ...prev, interval: res.interval || prev.interval, tick: (prev.tick || 0) + 1 }
                : prev);
            } else if (res.status === 'approved') {
              setBrowserFlow(null);
              setErrorCode('');
              setErrorDetail('');
              if (res.account) setState(res.account);
              else refresh();
            } else if (res.status === 'denied') {
              setBrowserFlow(null);
              setErrorDetail(res.detail || t.browserDenied);
            } else if (res.status === 'expired' || res.status === 'invalid') {
              setBrowserFlow(null);
              setErrorDetail(res.detail || t.browserExpired);
            } else {
              setBrowserFlow(null);
            }
          } catch (e) {
            if (!alive) return;
            setErrorCode(e.message || 'NETWORK_ERROR');
            setBrowserFlow(prev => prev ? { ...prev, interval: Math.min((prev.interval || 5) + 3, 20), tick: (prev.tick || 0) + 1 } : null);
          }
        }, delayMs);
        return () => { alive = false; clearTimeout(timer); };
      }, [open, browserFlow, refresh, t.browserDenied, t.browserExpired]);

      async function perform(method) {
        setBusy(true); setErrorCode(''); setErrorDetail(''); revision.current++;
        try {
          const next = await call(method, method === 'login' ? { key } : undefined);
          setState(next);
          setKey('');
          setBrowserFlow(null);
        } catch (e) {
          setErrorCode(e.message || 'NETWORK_ERROR');
        } finally {
          setBusy(false);
        }
      }

      async function startBrowserSignIn() {
        setBusy(true); setErrorCode(''); setErrorDetail(''); setCopied(false);
        try {
          const flow = await call('startBrowserLogin');
          setBrowserFlow({ ...flow, tick: 0 });
          void openExternalUrl(flow.verificationUrl);
        } catch (e) {
          setErrorCode(e.message || 'NETWORK_ERROR');
        } finally {
          setBusy(false);
        }
      }

      async function cancelBrowserSignIn() {
        setBrowserFlow(null);
        try { await call('cancelBrowserLogin'); } catch {}
      }

      async function copyVerifyLink() {
        if (!browserFlow?.verificationUrl) return;
        try {
          await navigator.clipboard?.writeText(browserFlow.verificationUrl);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {}
      }

      const account = state?.account, b = account?.balance, u = account?.usage, sub = account?.subscription;
      const errMessage = errorDetail || (errorCode ? (t.errors[errorCode] ?? t.errors.NETWORK_ERROR) : (state?.error ? (t.errors[state.error] ?? t.tempUnavailable) : ''));

      const btn = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '7px 12px', minHeight: 34, borderRadius: 'var(--dsw-radius-sm, 6px)', border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-button-elevated-fill)', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', font: '500 13px/20px var(--dsw-font-family)', boxSizing: 'border-box' };
      const primaryBtn = { ...btn, padding: '9px 16px', background: 'var(--dsw-alias-button-primary-fill)', color: 'var(--dsw-alias-label-primary-foreground)', borderColor: 'transparent', fontWeight: 600 };
      const closeBtn = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, padding: 0, borderRadius: 'var(--dsw-radius-sm, 6px)', border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', flexShrink: 0, boxSizing: 'border-box' };

      const availNum = Number(b?.available ?? 0);
      const totalNum = Number(b?.credits ?? 0);
      const availPct = totalNum > 0 ? Math.max(0, Math.min(100, Math.round((availNum / totalNum) * 100))) : (availNum > 0 ? 100 : 0);

      const statTile = (label, value) => h('div', { key: label, style: { padding: '10px 12px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', minWidth: 0 } },
        h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, label),
        h('div', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 16, fontWeight: 500, lineHeight: 1.2, letterSpacing: '-0.02em', color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis' } }, value));

      const miniRow = (label, value, tone) => h('div', { key: label, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '6px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)', fontSize: 12 } },
        h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, label),
        h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontWeight: 500, color: tone || 'var(--dsw-alias-label-primary)', textAlign: 'right', overflowWrap: 'anywhere' } }, value));

      const modalOverlay = open && !inertBlocked && h('div', { style: { position: 'fixed', inset: 0, zIndex: 99999, background: 'var(--dsw-alias-bg-mask-1)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }, onClick: e => { if (e.target === e.currentTarget) closeModal(); } },
          h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t.accountTitle, 'data-gm-account-modal': 'true', style: { background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-lg, 10px)', padding: 0, width: account ? 580 : 480, boxSizing: 'border-box', maxWidth: '100%', maxHeight: '88vh', overflowY: 'auto', overflowX: 'hidden', boxShadow: 'none', font: '14px/1.5 var(--dsw-font-family)' } },
            // Recessed ServiceHeader band: official PlateMark + GHOSTMETAL wordmark on one line, sign-in message below, close button upper-right
            h('header', { style: { position: 'relative', overflow: 'hidden', padding: '18px 16px 18px 24px', background: 'var(--dsw-alias-bg-module-platform)', borderBottom: '1px solid var(--dsw-alias-border-l2)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14 } },
              h('div', { 'aria-hidden': true, style: { position: 'absolute', left: 24, top: 0, width: 44, height: 2, background: 'var(--dsw-alias-brand-primary)', pointerEvents: 'none' } }),
              headerGridBg(),
              h('div', { style: { position: 'relative', zIndex: 1, minWidth: 0, paddingTop: 2 } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, color: 'var(--dsw-alias-label-primary)' } },
                  plateIcon(22),
                  wordmarkSvg(146, 12)),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 13, lineHeight: 1.45, color: 'var(--dsw-alias-label-secondary)' } },
                  state?.hasKey && h('span', { 'aria-hidden': true, style: { width: 6, height: 6, borderRadius: '50%', background: 'var(--dsw-alias-state-success-primary)', flexShrink: 0 } }),
                  h('span', null, state?.hasKey ? t.subSignedIn : t.subSignedOut))),
              h('button', { type: 'button', 'aria-label': t.closeAccount, disabled: busy, onClick: closeModal, style: { ...closeBtn, position: 'relative', zIndex: 1 } }, closeIcon())),

            // Modal body (stays modal.lastElementChild with label-secondary base color for theme smoke parity; all primary text sets explicit label-primary)
            h('div', { style: { padding: '20px 24px 22px', color: 'var(--dsw-alias-label-secondary)' } },
              errMessage && h('p', { role: 'alert', style: { background: 'var(--dsw-alias-interactive-bg-hover-danger)', color: 'var(--dsw-alias-state-error-primary)', border: '1px solid var(--dsw-alias-state-error-primary)', padding: '10px 12px', borderRadius: 'var(--dsw-radius-sm, 6px)', margin: '0 0 14px', fontSize: 13 } }, errMessage),
              state?.stale && h('p', { style: { color: 'var(--dsw-alias-state-warn-label)', fontSize: 12, margin: '0 0 12px' } }, t.staleNotice),

              // Primary browser sign-in flow (RFC 8628 Device Link)
              !state?.hasKey && h('div', { 'data-gm-browser-login': 'true', style: { marginBottom: 18 } },
                !browserFlow
                  ? h('button', { type: 'button', 'data-gm-primary': 'true', disabled: busy, onClick: startBrowserSignIn, style: { ...primaryBtn, width: '100%', minHeight: 40 } },
                      externalIcon(),
                      busy ? t.browserStarting : t.browserBtn)
                  : h('div', { style: { padding: 16, borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l3)' } },
                      h('div', { style: { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-primary)' } }, t.browserWaiting),
                      h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginTop: 4 } }, t.browserCodeLabel),
                      h('div', { style: { margin: '12px 0', padding: '12px 14px', borderRadius: 'var(--dsw-radius-sm, 6px)', border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-2)', fontFamily: 'var(--ds-font-family-code)', fontSize: 22, fontWeight: 500, letterSpacing: '0.14em', textAlign: 'center', color: 'var(--dsw-alias-label-primary)' } }, browserFlow.userCode),
                      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                        h('a', {
                          href: browserFlow.verificationUrl,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                          onClick: (e) => {
                            if (typeof window !== 'undefined' && window.__TAURI__) {
                              e.preventDefault();
                              void openExternalUrl(browserFlow.verificationUrl);
                            }
                          },
                          style: { ...primaryBtn, textDecoration: 'none', flex: 1 },
                        }, externalIcon(), t.browserOpenLink),
                        h('button', { type: 'button', onClick: copyVerifyLink, style: btn }, copied ? t.browserCopied : t.browserCopyLink),
                        h('button', { type: 'button', onClick: cancelBrowserSignIn, style: btn }, t.browserCancel)))),

              // Signed-in Variant C Account Dashboard
              account && h(React.Fragment, null,
                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginBottom: 14, alignItems: 'stretch' } },
                  // Left: Balance hero card with 44px #29ADEF top focal notch
                  h('div', { style: { position: 'relative', padding: '14px 16px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' } },
                    h('div', { 'aria-hidden': true, style: { position: 'absolute', left: 16, top: -1, width: 44, height: 2, background: 'var(--dsw-alias-brand-primary)', pointerEvents: 'none' } }),
                    h('div', null,
                      h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 } }, t.balanceSection),
                      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' } },
                        h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 26, fontWeight: 500, lineHeight: 1.1, letterSpacing: '-0.025em', color: 'var(--dsw-alias-label-primary)' } }, fmt(b?.available)),
                        h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } }, b?.unit === 'credits' ? t.creditsUnit : (b?.unit || '')))),
                    h('div', { style: { marginTop: 12 } },
                      h('div', { style: { height: 3, borderRadius: 2, background: 'var(--dsw-alias-border-l2)', overflow: 'hidden', marginBottom: 8 } },
                        h('div', { style: { height: '100%', width: availPct + '%', background: 'var(--dsw-alias-brand-primary)' } })),
                      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', fontFamily: 'var(--ds-font-family-code)' } },
                        h('span', null, t.total + ' ' + fmt(b?.credits)),
                        h('span', null, t.reserved + ' ' + fmt(b?.reserved))))),

                  // Right: Plan & Access card aligned to same top baseline
                  h('div', { style: { padding: '14px 16px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-layer-1)', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' } },
                    h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 } }, t.subSection),
                    h('div', null,
                      miniRow(t.accessLabel, account.access?.canStartRequest === true ? t.accessYes : account.access?.canStartRequest === false ? t.accessNo : t.noData, account.access?.canStartRequest === true ? 'var(--dsw-alias-state-success-primary)' : account.access?.canStartRequest === false ? 'var(--dsw-alias-state-warn-label)' : undefined),
                      miniRow(t.subStatus, sub?.plan ? sub.plan : (sub?.state === 'none' ? t.subNone : sub?.state ?? t.noData)),
                      sub?.expiresAt ? miniRow(t.subExpires, new Date(sub.expiresAt * 1000).toLocaleDateString(numLocale)) : null,
                      account.access?.reason ? miniRow(t.reasonLabel, account.access.reason, 'var(--dsw-alias-state-warn-label)') : null,
                      b?.frozen ? miniRow(t.frozen, fmt(b.frozen)) : null))),

                // Usage telemetry strip (4 mono KPI tiles)
                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: 8, marginBottom: 14 } },
                  statTile(t.requests, fmtCompact(u?.requests)),
                  statTile(t.tokensIn, fmtCompact(u?.tokensIn)),
                  statTile(t.tokensOut, fmtCompact(u?.tokensOut)),
                  statTile(t.tokensCached, fmtCompact(u?.tokensCached))),

                // Identity & Sync bar
                h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', borderRadius: 'var(--dsw-radius-sm, 6px)', border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-module-platform)', flexWrap: 'wrap' } },
                  h('div', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', minWidth: 0, overflowWrap: 'anywhere' } },
                    h('span', { style: { color: 'var(--dsw-alias-label-primary)' } }, account.accountId),
                    ' · ',
                    t.apiData + ' ' + (state.checkedAt ? new Date(state.checkedAt).toLocaleTimeString(numLocale, { hour: '2-digit', minute: '2-digit' }) : t.notUpdated)),
                  h('button', { type: 'button', disabled: busy, style: { ...btn, minHeight: 28, padding: '4px 10px', fontSize: 12 }, onClick: refresh }, refreshIcon(), t.refreshBalance))),

              // Backup manual API key form (always accessible)
              h('form', { onSubmit: e => { e.preventDefault(); if (!busy && key.trim()) perform('login'); }, style: { borderTop: '1px solid var(--dsw-alias-border-l2)', marginTop: state?.hasKey ? 16 : 0, paddingTop: 16 } },
                h('label', { htmlFor: 'gm-api-key', style: { display: 'block', marginBottom: 6, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, state?.hasKey ? t.replaceKeyLabel : t.backupDivider + ' (' + t.apiKeyLabel + ')'),
                h('input', { id: 'gm-api-key', name: 'gm-api-key', type: 'password', autoComplete: 'off', spellCheck: false, placeholder: 'gm1_…', value: key, disabled: busy, onChange: e => setKey(e.target.value), style: { width: '100%', boxSizing: 'border-box', padding: '10px 12px', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l4)', color: 'var(--dsw-alias-label-primary)', borderRadius: 'var(--dsw-radius-sm, 6px)', fontFamily: 'var(--ds-font-family-code)', fontSize: 14, lineHeight: '20px' } }),
                h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, margin: '8px 0 12px' } }, t.keyHint),
                h('div', { style: { display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' } },
                  h('button', { type: 'submit', 'data-gm-primary': 'true', disabled: busy || !key.trim(), style: { ...primaryBtn, padding: '8px 14px', opacity: busy || !key.trim() ? .5 : 1 } }, busy ? t.checking : state?.hasKey ? t.saveKey : t.signInKey),
                  state?.hasKey && h('button', { type: 'button', disabled: busy, style: btn, onClick: () => perform('logout') }, t.signOut))))));
      const modalNode = modalOverlay && typeof createPortal === 'function' && typeof document !== 'undefined' && document.body
        ? createPortal(modalOverlay, document.body)
        : modalOverlay;
      return h(React.Fragment, null,
        h('div', {
          ref: triggerRef,
          'data-gm-account-footer': 'true',
          style: wide
            ? { display: 'flex', gap: 6, width: '100%', padding: '0 4px 6px', boxSizing: 'border-box' }
            : { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: 'auto', padding: '0 0 8px', boxSizing: 'border-box' },
        },
          h('button', {
            type: 'button',
            'data-gm-sidebar-btn': 'true',
            title: t.accountTitle,
            'aria-label': t.accountTitle,
            onClick: () => setOpen(true),
            style: wide
              ? { ...btn, flex: 1, minWidth: 0, justifyContent: 'flex-start' }
              : { ...btn, flex: 'none', width: 36, height: 36, minHeight: 36, padding: 0, justifyContent: 'center' },
          },
            plateIcon(13),
            wide ? h('span', { className: 'gm-sidebar-btn-label', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, state?.hasKey ? t.btnSignedIn : t.btnSignedOut) : null),
          h('button', {
            type: 'button',
            'data-gm-sidebar-btn': 'true',
            title: t.settingsTitle,
            'aria-label': t.settingsTitle,
            onClick: () => openSettings?.(),
            style: wide
              ? { ...btn, padding: '7px 9px' }
              : { ...btn, flex: 'none', width: 36, height: 36, minHeight: 36, padding: 0, justifyContent: 'center' },
          }, gearIcon())),
        modalNode);
    }

    ctx.slots.inject('settings.launcher', () => ctx.slots.register({ name: 'settings.launcher', priority: -10, locale: 'settings.account', inject: () => ({}) }, AccountButton));
  } };
} });
