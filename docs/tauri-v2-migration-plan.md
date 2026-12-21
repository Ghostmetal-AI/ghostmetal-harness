# План миграции GhostMetal Harness с Electron 44.9.1 на Tauri v2

Документ фиксирует архитектурный диагноз текущего носителя `ghostmetal-harness` (`dsh` `0.2.2-rc.5` + Electron `44.9.1`), полный аудит всех 22 каталогов плагинов в `plugins/` и пошаговый план перехода в три фазы с минимальным риском для сохранности чатов, биллинг-безопасности и 15 SHA-256-закреплённых пакетов runtime-оверлеев (20 файлов в `guardRuntimePaths`).

---

## 1. Диагноз: Electron 44.9.1 vs Qt 6 vs Tauri v2

### 1.1 Фактические проблемы текущего Electron-носителя

По данным `packaging/README.md`, `upstream.lock.json`, `packaging/narb-source.json`, `packaging/desktop-carrier-patches.json` и `packaging/office-asar-compat.json`, текущая обвязка Electron `44.9.1` порождает высокий операционный и сборочный налог:

1. **Пересборка NARB под V8 ABI и prefix-map (`packaging/narb-source.json`, `scripts/desktop/narb-path-map.mjs`):**
   - Нативный модуль `@deepseek-ai/dsh-node-addon-require-builtin` (`v0.1.9`) приходится пересобирать под точный отпечаток Electron `44.9.1` (`node: "24.22.0"`, `v8: "15.2.124.43-electron.0"`), с отдельным набором тулчейнов (`packaging/narb-toolchain`), изоляцией флагов `-ffile-prefix-map=/usr/src/ghostmetal-narb` и строгой верификацией `narb-preview-reuse.json`.
   - При любом минорном обновлении Electron (например, закрытии очередного Chromium CVE, как `GHSA-jr5w-w6x2-84p9` в `44.7.0`) вся цепочка NARB-квалификации инвалидируется.

2. **Сбой Windows low-integrity `0x80000003` (`packaging/README.md`, `scripts/desktop/stage-electron.mjs`):**
   - На Windows 11 26H2 при запуске из checkout с low integrity label Electron `44.9.1` падает ещё до старта JavaScript в `sandbox::policy::Sandbox::Initialize` (`CreateAlternateDesktop` -> `SBOX_ERROR_CANNOT_CREATE_WINSTATION` (12) после `CreateWindowStationW` -> `ERROR_ACCESS_DENIED` (5)).
   - Из-за этого сборочный драйвер вынужден пересоздавать все файлы бинарного дистрибутива Electron в свежем временном каталоге с побайтовой проверкой SHA-256 и запретом на hardlinks/symlinks.

3. **Патч `app.asar` и `lstatSync` (`packaging/office-asar-compat.json`):**
   - Виртуальная ФС Electron `app.asar` подавляет ошибки отсутствующей записи и повреждённого архива до `null` при `throwIfNoEntry: false`.
   - Это потребовало отдельных SHA-256-патчей для `@deepseek-ai/libreoffice-kit@0.2.3` (`lib/index.js`, `lib/cli.js`) и `@deepseek-ai/dsh-office-kit@0.2.2-rc.5` (`lib/index.js`), чтобы отличать реальный `ENOENT` от повреждения архива или ошибок прав доступа, а также специального `office-asar-smoke.mjs` гейта.

4. **Распаковка внешних ресурсов и `MAX_PATH` (`plugins/ghostmetal-workbench/runtime-paths.mjs`, `plugins/ghostmetal-account/secure-store.mjs`, `scripts/desktop/patch-source.mjs`):**
   - Внешние процессы (Python workers, `dpapi.ps1`, `windows-ocr.ps1`, `native-render.ps1`, LibreOffice `soffice`) не способны читать виртуальный `app.asar`. Приходится поддерживать `externalResourcePath()` с трансляцией `app.asar` -> `app.asar.unpacked`, чистить `.pyc` через `sanitize-bytecode.mjs` и укорачивать `TEMP` (`GM_DESKTOP_TEMP` / `RUNNER_TEMP`), чтобы пути к LibreOffice не вышли за Windows `MAX_PATH` (260 символов).

5. **Носитель-специфичные патчи `node-pty@1.2.0-beta.15` (`packaging/desktop-carrier-patches.json`):**
   - Требуется поддерживать SHA-256-закреплённый манифест `packaging/desktop-carrier-patches.json` и скрипт `scripts/desktop/carrier-patches.mjs`, который извлекает апстримный патч `patches/node-pty@1.2.0-beta.15.patch` из архива исходников `deepseek-harness` (`upstreamCommit: 9c2670d3bce5275e0d1610272958121af87787bb`, поле `sourcePatch`) и применяет замены `lib/windowsPtyAgent.js` (корректный disposal ConPTY worker после тихого выхода процесса) и `lib/unixTerminal.js` (резолв packaged Unix `spawn-helper` вне `app.asar`). В локальном дереве `ghostmetal-harness/patches/` этот патч-файл не хранится.

6. **Тяжёлый бинарный след и дублирование процессов:**
   - В каждом инсталляторе едет полная копия Chromium (~180-220 MB в составе приложения) и отдельный экземпляр V8/Blink/GPU-процессов.

### 1.2 Сравнение кандидатов: Electron 44.9.1 vs Qt 6 vs Tauri v2

| Критерий | Electron 44.9.1 (текущий) | Qt 6 (QML / QtWebEngine) | Tauri v2 |
|---|---|---|---|
| Переиспользование React `18.3.1` UI и Obsidian Matte (`ghostmetal-brand`) | 100% (текущая база) | QML: 0% (полный перепис). `QtWebEngine`: ~85%, но снова тяжёлый Chromium | 85-90% (WebView рендерит тот же React UI и CSS-токены) |
| Повторное использование 15 runtime-оверлеев (`patches/runtime-overlay.json`) | 100% | Требует либо Node-прослойку под `QtWebEngine`, либо перепис всей логики `dsh` на C++ | 100% на Фазе 1 через Node sidecar (`dsh`) |
| Размер инсталлятора (оболочка без/с sidecar) | ~180-220 MB (плюс Python/Node слои) | ~90-180 MB (с `QtWebEngine`) | ~15-30 MB оболочка (с Node/Python sidecar суммарно меньше на размер Chromium) |
| Native PTY и OS Vault | `node-pty` (с патчами) + `@napi-rs/keyring` + `dpapi.ps1` + NARB | Написать на C++/Qt или внешние биндинги | Нативные крейты Rust `portable-pty` и `keyring` без V8 ABI и PowerShell-костылей |
| Виртуальная ФС (`app.asar`) | Да (источник багов `lstatSync` и `unpacked`) | Qt Resource System / обычные файлы | Нет `app.asar` - обычные файлы ресурсов в `resources/` |
| Лицензия оболочки | MIT (с проприетарными/разнородными компонентами Chromium) | LGPLv3 (динамическая линковка / обязательства по замене библиотек) или коммерческая | MIT / Apache-2.0 (полностью совместима с MIT `ghostmetal-harness`) |
| Скорость миграции | - | Высокие трудозатраты (месяцы при переписе на QML) | Оптимально: Фаза 0 (1-2 дня) + Фаза 1 (1-2 недели) |

**Вывод:** Qt 6 нерационален для быстрого переезда - вариант без WebEngine требует полного переписания React UI и клиентской части 12 плагинов с `client.js`, а вариант с `QtWebEngine` возвращает тот же Chromium и добавляет ограничения LGPLv3. **Tauri v2** снимает все специфические проблемы Electron (NARB, low-integrity `0x80000003`, `app.asar`, `node-pty` хаки), сохраняет 85-90% UI-слоя и все 15 SHA-256 пакетов runtime-оверлеев (20 файлов) через sidecar-мост.

---

## 2. Полный аудит всех 22 каталогов плагинов в `plugins/`

В каталоге `plugins/` находится ровно **22 директории плагинов**. Согласно `scripts/runtime/gm-defaults.mjs` (`GM_PLUGINS` и `gmEntries()`), 21 из них активны в профиле `web`, а `ghostmetal-semantic-process` помечен `disabled: true` (поскольку `ghostmetal-workbench` уже содержит собственный семантический движок).

| # | Каталог в `plugins/` | Пакет / точка входа | Роль в системе | Тип компонентов | Перенос в Tauri v2 (Фаза 1 -> Фаза 2) |
|---|---|---|---|---|---|
| 1 | `ghostmetal-account` | `@ghostmetal/harness-account` (`index.js`, `client.js`) | Браузерный вход (`ghostmetal.io/link`), `gm1_...` ключ, `TypertRemoteService` `gmAccount` | UI (`client.js`) + Cordis RPC + OS Vault (`@napi-rs/keyring`, `dpapi.ps1`) | **Гибрид:** UI остаётся в WebView; RPC остаётся в Node sidecar (Фаза 1); OS vault на Windows/macOS/Linux переводится на Rust `keyring` команду с миграцией legacy `ghostmetal.dpapi` |
| 2 | `ghostmetal-assurance` | `@ghostmetal/assurance-core` (`index.js`, `client.js`) | Трейсы (`trace.mjs`), ledger (`lib/team-ledger.mjs`), уроки (`lib/lessons.mjs`), shell guards (`native-guards.mjs`), Terraphim-поиск | UI (`client.js`) + Cordis + Python (`third_party/terraphim/adapter.py`) + hooks | **Node sidecar + WebView:** логика и guards остаются в Node sidecar; Python `adapter.py` запускается напрямую из unpacked `resources/` (без `app.asar.unpacked`) |
| 3 | `ghostmetal-batch-guidance` | `ghostmetal-batch-guidance` (`index.mjs`, без `package.json`) | Подсказка на `agent/pre-step` для батчинга shell-проверок и чтения отчётов | Pure Cordis/Node hook (`index.mjs`) | **Node sidecar:** остаётся без изменений в Cordis-хосте |
| 4 | `ghostmetal-brand` | `dsh-plugin-ghostmetal-brand` (`index.js`, `client.js`, `waves-worker.js`, `fonts/*.woff2`) | Тема Obsidian Matte / Bone Matte, шрифты Archivo / Inter / IBM Plex Mono, `PlateWaves`, роутинг `/gm-brand/fonts` | UI (`client.js`, Web Worker) + `webServer` HTTP-роуты | **WebView + static assets:** шрифты и CSS встраиваются напрямую в frontend-бандл Tauri (`tauri.conf.json` / Vite/esbuild) или отдаются через sidecar; Web Worker `waves-worker.js` работает штатно в WebView |
| 5 | `ghostmetal-cache-affinity` | `ghostmetal-cache-affinity-v4` (`index.v4.mjs`, без `package.json`) | Стабильные заголовки `x-session-affinity`, `prompt_cache_key`, lossless-оптимизация изображений (`lossless.mjs`), `wire.mjs` | Pure Cordis/Node (`AsyncLocalStorage`, `fetch` wrapper) | **Node sidecar (Фаза 1) -> Rust HTTP layer (Фаза 2):** на Фазе 1 сохраняется в Node; на Фазе 2 переносится в Rust HTTP-клиент с сохранением контракта заголовков и `cache-lineage.json` |
| 6 | `ghostmetal-connectors` | `@ghostmetal/harness-connectors` (`index.mjs`, `client.js`) | Удалённые HTTPS и локальные stdio MCP-серверы, ревью команд, хранение секретов коннекторов | UI (`client.js`) + Typert RPC + OS Vault (`secureStore`) + stdio spawn | **Node sidecar + Rust vault:** UI в WebView; stdio MCP lifecycle в Node sidecar (или через `tauri-plugin-shell` на Фазе 2); секреты коннекторов переносятся в Rust `keyring` |
| 7 | `ghostmetal-image-replay` | `@ghostmetal/image-replay` (`index.mjs`) | Восстановление исторических событий `image/offload` без запуска нового offload | Pure Cordis/Node (`inject: ['sessions']`) | **Node sidecar:** остаётся в Node рядом с `@deepseek-ai/dsh-session` (сохраняет lossless replay) |
| 8 | `ghostmetal-images` | `@ghostmetal/harness-images` (`index.js`, `client.js`) | Генерация, редактирование, квотирование, `recover_image`, выбор модели в composer tray (`locale/*.json`) | UI (`client.js`) + Cordis tools + HTTP API (`image-api.js`) | **WebView + Node sidecar:** UI и локали в WebView; инструменты и `image-api.js` (с запретом авто-повтора при `outcome_unknown`) остаются в Node sidecar |
| 9 | `ghostmetal-latency-telemetry` | `ghostmetal-latency-telemetry-v2` (`index.v2.mjs`, без `package.json`) | Локальная диагностика задержек через `node:diagnostics_channel` (`undici:*`) в `latency.json` | Pure Cordis/Node (`diagnostics_channel`) | **Node sidecar (Фаза 1) -> Rust tracing (Фаза 2):** на Фазе 1 работает в Node с `undici`; на Фазе 2 заменяется метриками `reqwest`/`tokio` |
| 10 | `ghostmetal-laya` | `@ghostmetal/harness-laya` (`index.js`, `client.js`, `worker.py`, `pins.json`) | Опциональный локальный advisory-роутер (скачивание по `pins.json`, lifecycle Python-воркера) | UI (`client.js`) + Cordis + Python (`worker.py`) | **WebView + Node sidecar + Python:** UI в WebView; оркестрация и загрузка остаются в Node sidecar; `worker.py` запускается из обычной папки ресурсов без `app.asar` |
| 11 | `ghostmetal-memory` | `@ghostmetal/harness-memory` (`index.js`, `store.mjs`, `extractor.mjs`) | Кросс-сессионная память проекта (`memory.sqlite`, `node:sqlite`, секрет-фильтры, `codex-sync/`) | Pure Cordis/Node (`node:sqlite`, `dsh-llm`) | **Node sidecar (Фаза 1) -> Rust `rusqlite` + FTS5 (Фаза 2):** на Фазе 1 без изменений в Node 24; на Фазе 2 переносится в Rust с сохранением `APPLICATION_ID` (`1196240205`) и схемы БД |
| 12 | `ghostmetal-model-catalog` | `@ghostmetal/model-catalog` (`index.mjs`, `client.js`) | Синхронизация каталога моделей с `/v1/models`, кэширование, Typert RPC | UI (`client.js`) + Typert RPC + HTTP client | **WebView + Node sidecar:** UI в WebView; синхронизация и кэш в Node sidecar (без привязки к Electron) |
| 13 | `ghostmetal-network-route` | `@ghostmetal/harness-network-route` (`index.v2.mjs`, `client.js`, `socks5.mjs`) | Системный/пользовательский прокси (HTTP/HTTPS/SOCKS5), чтение Windows proxy settings, `undici` dispatcher | UI (`client.js`) + Cordis + `undici` + OS proxy query | **WebView + Node sidecar (Фаза 1) -> Rust proxy/reqwest (Фаза 2):** UI в WebView; на Фазе 1 `undici` ProxyAgent/SOCKS5 остаётся в Node |
| 14 | `ghostmetal-next-prompt` | `@ghostmetal/harness-next-prompt` (`index.js`, `client.js`, `projection.mjs`) | Предложение черновика следующего сообщения (вставка без авто-отправки) | UI (`client.js`) + Typert RPC + Cordis projection | **WebView + Node sidecar:** UI-виджет в WebView; генерация подсказки через `qwen-3.8-next` в Node sidecar |
| 15 | `ghostmetal-quality` | `@ghostmetal/quality-control` (`index.js`, `office_text.py`, `native-render.ps1`, `presentation-gate.mjs`) | Проверка артефактов, контракты выходов, `/quality-status`, сканирование презентаций/документов | Pure Cordis/Node + Python (`office_text.py`) + PowerShell (`native-render.ps1`) | **Node sidecar + внешние воркеры:** остаётся в Node sidecar; вызов `office_text.py` и `native-render.ps1` упрощается за счёт отсутствия `app.asar` |
| 16 | `ghostmetal-request-policy` | `ghostmetal-request-policy` (`index.mjs`, без `package.json`) | Детекция read-only ограничений из человеческого текста и подмена `sandboxPolicy.resolve` | Pure Cordis/Node (`AsyncLocalStorage`) | **Node sidecar:** остаётся без изменений в Node sidecar |
| 17 | `ghostmetal-russian-language` | `@ghostmetal/harness-russian-language` (`lib/index.js`, `lib/client.js`, `locale/en.json`, `locale/ru.json`) | Полные EN/RU словари, переключение и сохранение языка интерфейса | Pure Web UI (`dsh.client.inject: ['@deepseek-ai/dsh-client-locale']`), пустой `apply()` на хосте | **WebView:** переносится 1-в-1 в клиентский бандл Tauri WebView |
| 18 | `ghostmetal-semantic-process` | `ghostmetal-semantic-process` (`index.mjs`, без `package.json`) | Дублирующий семантический загрузчик (в `gmEntries()` отключён `disabled: true`, замещён `ghostmetal-workbench`) | Pure Cordis/Node (disabled) | **Упразднить / оставить отключённым:** в целевой конфигурации Tauri не монтируется |
| 19 | `ghostmetal-specialists` | `@ghostmetal/specialists` (`index.mjs`, `roles.mjs`) | 33 SHA-256-проверенные роли (`specialist_roles`, `spawn_specialist`) поверх native Team/subagent | Pure Cordis/Node (`ToolExecutionPipeline`) | **Node sidecar:** остаётся без изменений в Node sidecar |
| 20 | `ghostmetal-startup-ready` | `ghostmetal-startup-ready` (`index.mjs`, без `package.json`) | Барьер `ctx.tools.resolve` (`guardAssembly`) до готовности MCP/tools (`maxWaitMs: 15000`) | Pure Cordis/Node (проверяет `cfg.desktopOnly !== false && !process.versions.electron`) | **Node sidecar (требуется правка/конфиг):** в `gmEntries()` уже передаётся `desktopOnly: false`; дополнительно заменить проверку `process.versions.electron` на явный флаг `GM_DESKTOP_RUNTIME=tauri` |
| 21 | `ghostmetal-workbench` | `@ghostmetal/harness-workbench` (`index.js`, `client.js`, `documents/*`, `library/*`, `research/*`, `web/*`) | Поиск по проекту, `document_worker.py`, `pdf_backend.py`, `windows-ocr.ps1`, `reader_worker.py`, `library/index.mjs` (SQLite), веб-ридер | UI (`client.js`) + Typert RPC + Node SQLite + 7 Python scripts + `.ps1` | **WebView + Node sidecar -> частичный Rust (Фаза 2):** на Фазе 1 UI в WebView, Node RPC + Python workers (`runtime/gm-python-workers`) без `externalResourcePath` ASAR-хаков; обязательна адаптация `nodeExecutable()`/`pythonCandidates()` в `runtime-paths.mjs`; на Фазе 2 индексация и поиск файлов переносятся в Rust |
| 22 | `ghostmetal-workspace-context` | `@ghostmetal/harness-workspace-context` (`index.mjs`, `client.js`, `store.mjs`) | Библиотека переиспользуемых системных промптов и привязка к проектам (`projects.json`) | UI (`client.js`) + Typert RPC + JSON store | **WebView + Node sidecar:** UI в WebView; RPC и `WorkspaceContextStore` остаются в Node sidecar |

---

## 3. План работ в 3 фазах

### Фаза 0 (1-2 дня): Устранение лагов длинных чатов без смены оболочки

Оптимизации этой фазы применяются к клиентскому слою (`@deepseek-ai/dsh-client-ui-conversation`, `@deepseek-ai/dsh-client-ui-chat`, `ghostmetal-brand`) и дают немедленный прирост FPS в текущем Electron, а затем полностью переходят в Tauri WebView.

1. **Виртуализация ленты сообщений:**
   - В `@deepseek-ai/dsh-client-ui-conversation` (`ConversationGroupStore` и компонент ленты) заменить сплошной рендер всех исторических групп на оконную виртуализацию (например, `@tanstack/react-virtual` с динамическим измерением через `ResizeObserver` и кэшем высот по `group.key` / `node.seq`).
   - В окне DOM держать только видимые группы + overscan (8-12 групп сверху/снизу), сохраняя scroll anchoring при подгрузке старых сообщений и авто-следование за нижней границей во время активного стриминга.

2. **Батчинг стриминговых чанков через `requestAnimationFrame`:**
   - В `@deepseek-ai/dsh-client-ui-chat` входящие события `assistant/live-chunk` и `text-delta` сейчас способны триггерить перерисовку React на каждый сетевой чанк.
   - Ввести буфер накопления дельт на уровне активного `${turn}:${step}` и сбрасывать их в state не чаще 1 раза за кадр (~16 ms) через `requestAnimationFrame`, с немедленным flush при `assistant/message` / `assistant/attempt` / отмене.

3. **Мемоизация тяжёлых блоков Markdown / KaTeX / Mermaid / `highlight.js`:**
   - Зафиксированные (settled) блоки в завершённых сообщениях обернуть в `React.memo` со стабильным сравнением по `(seq, blockIndex, contentHash)` - пересчёт подсветки синтаксиса, формул KaTeX и SVG-рендер Mermaid не должен запускаться повторно при добавлении нового чанка в хвост активного сообщения.
   - Для Mermaid и крупных code blocks вне активного вьюпорта добавить ленивую инициализацию через `IntersectionObserver`.
   - Сохранить строгую санитизацию HTML/SVG в `dsh-client-ui-sidebar-documentpreview` через встроенный `DOMPurify 3.4.17`.
   - В `ghostmetal-brand/client.js` убедиться, что `waves-worker.js` не блокирует main thread и ставится на паузу при `document.hidden === true`.

4. **Контрольные замеры Phase 0 (до и после):**
   - Тестовый профиль: реальная или синтетическая сессия на 200+ ходов (текст, таблицы Markdown, формулы KaTeX, блоки кода, минимум 10 вложений).
   - Снимать через DevTools Performance / `performance.now()`:
     - FPS при быстром скролле вверх-вниз по 200 ходам;
     - Frame time p95 и число React commits/sec во время активного SSE-стриминга ответа на 200-м ходе;
     - JS Heap (`performance.memory.usedJSHeapSize`) и количество DOM-узлов в документе.

---

### Фаза 1 (1-2 недели): Замена Electron на Tauri v2 (Sidecar Bridge)

Цель Фазы 1 - убрать Electron, NARB, `app.asar` и `node-pty`, сохранив в неприкосновенности `dsh` ядро, все 21 активных плагинов и все 15 SHA-256 пакетов оверлеев (20 файлов) из `patches/runtime-overlay.json`.

#### 1.1 Целевая структура `src-tauri/`

```text
ghostmetal-harness/
  src-tauri/
    Cargo.toml
    build.rs
    tauri.conf.json
    capabilities/
      default.json
    icons/
    src/
      main.rs
      lib.rs          # Сборка Tauri Builder, регистрация plugins & invoke handlers
      sidecar.rs      # Запуск/healthcheck/graceful shutdown Node dsh sidecar, ephemeral token
      pty.rs          # Нативный PTY-менеджер на portable-pty (замена node-pty)
      vault.rs        # OS-нативный keyring + read-once миграция legacy ghostmetal.dpapi
      proxy.rs        # Системные настройки прокси (Windows WinINet / macOS / Linux env)
      updater.rs      # Безопасная обработка отсутствующего update feed (паритет с update-source.mjs)
```

Ключевые зависимости `src-tauri/Cargo.toml`:
- `tauri = "2"` (с `tray-icon` при необходимости для Linux/Windows/macOS)
- `tauri-plugin-shell = "2"` (управление Node sidecar и открытие внешних ссылок browser login на `ghostmetal.io/link`)
- `tauri-plugin-single-instance = "2"` (передача фокуса и deep-link в уже запущенный экземпляр)
- `tauri-plugin-updater = "2"` (активен только при наличии подписанного фида; при пустом конфиге ведёт себя как `mandatory-status.mjs` + `update-source.mjs`)
- `keyring = "3"` (Windows Credential Store, macOS Keychain, Linux Secret Service `org.freedesktop.secrets`)
- `portable-pty = "0.8"` (нативный ConPTY / POSIX PTY без Node ABI)
- `tokio = { version = "1", features = ["full"] }`, `serde`, `serde_json`, `zeroize`

В `capabilities/default.json` разрешаются только локальные команды (`pty_*`, `vault_*`, `sidecar_info`) и доступ к окну `main`, без открытого shell-доступа из WebView.

#### 1.2 Архитектура моста: Tauri WebView <-> Ephemeral Loopback Bridge <-> Node/`dsh` Sidecar

```text
+-------------------------------------------------------------------+
| Tauri v2 Process (Rust)                                           |
|  - WebView2 (Win) / WKWebView (macOS) / WebKitGTK (Linux)         |
|  - Native IPC commands:                                           |
|      vault_get/set/delete (keyring + zeroize)                     |
|      pty_spawn/write/resize/kill (portable-pty -> Tauri Channel)  |
|      sidecar_bootstrap() -> { baseUrl, wsUrl, bearerToken }       |
+---------------------+----------------------------+----------------+
                      | Loopback HTTP/WS           | stdin/stdout
                      | 127.0.0.1:<ephemeral>      | control + token
                      | Authorization: Bearer <tok>|
+---------------------v----------------------------v----------------+
| Node 24 Sidecar (`dsh` + `gmEntries()` + 15 SHA-256 overlays)     |
|  - @deepseek-ai/dsh-web-app / webserver (host: 127.0.0.1, port: 0)|
|  - TypertRemoteService (gmAccount, gmWorkbench, gmModelCatalog,   |
|    gmConnectors, gmNextPrompt, gmWorkspaceContext)                |
|  - External Python workers (resources/runtime/gm-python-workers)  |
+-------------------------------------------------------------------+
```

Механика работы моста и сохранение оверлеев:
1. **Запуск sidecar:** Rust генерирует 256-битный случайный одноразовый `GM_SIDECAR_TOKEN` (CSPRNG) и запускает бинарный/портативный Node `24.21.0` (`node` из `resources/runtime/node`) со скриптом входа `dsh` и переменными `DSH_HOME`, `GM_DESKTOP_RUNTIME=tauri`, `GM_SIDECAR_PORT=0`. Токен передаётся через pipe/env без аргументов командной строки (чтобы не светился в `ps`/Task Manager).
2. **Ephemeral port и авторизация:** `webserver` поднимается на `127.0.0.1:0` (случайный свободный порт ОС), печатает JSON handshake `{ "port": <N>, "pid": <PID> }` в stdout и проверяет заголовок `Authorization: Bearer <GM_SIDECAR_TOKEN>` (и/или одноразовую `HttpOnly` cookie на loopback) на всех HTTP и WebSocket-соединениях, сохраняя модель `principalOf(ctx.invocation)` (owner-only доступ для `ghostmetal-account`, `ghostmetal-workbench`, `ghostmetal-model-catalog`, `ghostmetal-connectors`, `ghostmetal-workspace-context`).
3. **Загрузка UI в WebView:** WebView запрашивает через `invoke('sidecar_bootstrap')` адрес `http://127.0.0.1:<N>` и токен (либо грузит локальный bundle из `frontendDist`, который открывает Typert WS-соединение к `ws://127.0.0.1:<N>` с bearer-токеном). Предпочтительно: статический UI-shell отдаётся через встроенный Tauri protocol (`tauri://localhost` / `http://tauri.localhost`) с CSP, разрешающим `connect-src http://127.0.0.1:* ws://127.0.0.1:*`, а `/gm-brand/fonts/*` читаются локально без лишних кругов.
4. **Полная сохранность 15 SHA-256 пакетов оверлеев / 20 файлов (`patches/runtime-overlay.json`):**
   - Так как серверная часть `dsh` продолжает исполняться тем же Node 24 процессом поверх `runtime/node_modules`, `scripts/runtime/stage.mjs` и `patches/runtime-overlay.json` остаются без малейших изменений:
     - **Поздняя 80% compaction (`PUBLIC_COMPACTION` в `gm-defaults.mjs`):** `thresholdRatio: 0.8`, `headroomTokens: 0` (65,536 только для `glm-5.3-long`), `tool-result-pruner` и `image-offload` отключены.
     - **Запрет авто-ретраев при неизвестном исходе биллинга и защита транспорта:** оверлеи `@deepseek-ai/dsh-llm-retry@0.2.2-rc.5` (`lib/index.js`), `@earendil-works/pi-ai@1.3.0` (`dist/api/openai-completions.js`, `dist/utils/error-body.js`), `@deepseek-ai/dsh-llm-pi-ai@0.2.2-rc.5` (`lib/index.js`), `@deepseek-ai/dsh-llm@0.2.2-rc.5` (`lib/index.js`), `openai@7.19.0` (`client.js`, `client.mjs`).
     - **Lossless image replay и сохранность истории:** `ghostmetal-image-replay`, `@deepseek-ai/dsh-tool-fs@0.2.2-rc.5` (`lib/index.js`), `@deepseek-ai/dsh-agent-loop@0.2.2-rc.5` (`lib/index.js`), `@deepseek-ai/dsh-api-session-controller@0.2.2-rc.5` (`lib/index.js`, `lib/client.js`).
     - **Рендеринг и санитизация:** `@deepseek-ai/dsh-client-ui-chat@0.2.2-rc.5` (recovery `assistant/attempt` и `quality-status`), `@deepseek-ai/dsh-client-ui-conversation@0.2.2-rc.5`, `@deepseek-ai/dsh-client-ui-layout@0.2.2-rc.5`, `@deepseek-ai/dsh-client-ui-sidebar-documentpreview@0.2.2-rc.5` (`DOMPurify 3.4.17`), `@deepseek-ai/dsh-token-meter@0.2.2-rc.5`, `@deepseek-ai/dsh-tools@0.2.2-rc.5`, `@deepseek-ai/dsh-pwsh-local@0.2.2-rc.5`.
5. **Правки в `plugins/` для работы без `process.versions.electron`:**
   - `plugins/ghostmetal-startup-ready/index.mjs`: сейчас строка 15 проверяет `if(cfg.desktopOnly!==false&&!process.versions.electron)return;`. В `gmEntries()` уже задано `desktopOnly: false`, но дополнительно нужно поддерживать `Boolean(process.versions.electron || process.env.GM_DESKTOP_RUNTIME === 'tauri')`.
   - `plugins/ghostmetal-workbench/runtime-paths.mjs`: в `nodeExecutable()` и `pythonCandidates()` при `GM_DESKTOP_RUNTIME=tauri` разрешать пути от `process.env.GM_RESOURCES_DIR` (каталог `resources/` Tauri-приложения), так как `process.resourcesPath` специфичен для Electron.

#### 1.3 Замена Electron-костылей на нативные механизмы Tauri v2

1. **Замена `packaging/desktop-carrier-patches.json` (`node-pty@1.2.0-beta.15`):**
   - `node-pty` исключается из runtime-зависимостей Desktop-носителя.
   - Интерактивный терминал переносится в `src-tauri/src/pty.rs` поверх `portable-pty`: каждый PTY-сеанс привязывается к `session_id`, вывод стримится в WebView через `tauri::ipc::Channel<PtyChunk>`, а при закрытии окна или завершении дочернего процесса Rust гарантированно освобождает ConPTY/TTY дескрипторы без подвисающих worker-процессов.
   - Для tool-вызовов агента (`bash`/`pwsh` в `dsh-pwsh-local` и `dsh-tools`) сохраняется не-PTY `child_process.spawn` в Node sidecar, что полностью совместимо с `ghostmetal-assurance/native-guards.mjs`.

2. **Замена `packaging/office-asar-compat.json` (отказ от `app.asar`):**
   - В Tauri нет `app.asar`: файлы `@deepseek-ai/libreoffice-kit`, `@deepseek-ai/dsh-office-kit`, `runtime/gm-python-workers`, `dpapi.ps1`, `office_text.py`, `windows-ocr.ps1` и `skills/` лежат в обычном каталоге `resources/` как регулярные файлы.
   - Патч `strict lstatSync` из `office-asar-compat.json` больше не требуется для обхода Electron ASAR, так как стандартный `fs.lstatSync` в Node 24 никогда не возвращает `null` вместо `ENOENT`/`EACCES`.
   - Тем не менее, проверка `sanitize-bytecode.mjs` (удаление `.pyc` и запрет `PYTHONDONTWRITEBYTECODE=1`) сохраняется в пайплайне сборки Tauri-ресурсов.

3. **Замена `packaging/narb-source.json` (NARB больше не нужен):**
   - Нативный модуль NARB создавался исключительно для загрузки встроенных модулей внутри модифицированного Electron V8. В Tauri Node sidecar является обычным процессом Node `24.21.0` без кастомного V8 ABI.
   - `@napi-rs/keyring` в `ghostmetal-account` и `dpapi.ps1` в `secure-store.mjs` на Фазе 1 заменяются на команды `vault_get` / `vault_set` / `vault_delete` в `src-tauri/src/vault.rs` (крейт `keyring`).
   - **Обратная совместимость с установленным профилем:** если при первом запуске в Rust vault записи нет, но в `DSH_HOME/credentials/ghostmetal.dpapi` (Windows) лежит старый DPAPI-файл, `vault.rs` однократно расшифровывает его через Win32 `CryptUnprotectData` (без вызова `powershell.exe`!), переносит ключ в OS vault (`io.ghostmetal.desktop`) и сохраняет маркер миграции, не удаляя исходный файл на случай отката.

#### 1.4 Кроссплатформенные нюансы и сборка инсталляторов

- **Windows (`win-x64` -> `.exe` NSIS):**
  - Используется встроенный в Windows 10/11 **WebView2** (Evergreen Bootstrapper/Runtime в Tauri `bundle.windows.webviewInstallMode`).
  - Нет low-integrity crash `0x80000003`: WebView2 запускается системным рантаймом вне checkout-меток.
  - Кастомный NSIS-шаблон (`nsis` hooks в `tauri.conf.json`) должен строго воспроизводить контракт `packaging/installer-retention.json`: удаление только бинарников и записей реестра приложения при сохранении `DSH_HOME` (чаты, вложения, `memory.sqlite`, настройки и ключи) и без экспонирования флага удаления пользовательских данных.
- **macOS (`mac-arm64`, `mac-x64` -> `.dmg`):**
  - Используется системный **WKWebView**. Проверить отсутствие зависимости от Electron-only API (например, `process.resourcesPath`, нестандартных `file://` URL при просмотре вложений - отдавать вложения через `127.0.0.1:<port>` или Tauri `asset:` protocol со строгим scope).
  - Сохранить требования `Code Signing` и `notarization` (`xcrun notarytool`) для `public-release` (`packaging/qualification.mjs`), а также ad-hoc подпись для Alpha preview.
- **Linux (`linux-x64` -> `.AppImage` и `.deb`):**
  - Используется **WebKitGTK 4.1** (`libwebkit2gtk-4.1-0`).
  - На части GPU/Wayland-драйверов (NVIDIA/GBM) WebKitGTK даёт артефакты композитинга; в `src/main.rs` до инициализации GTK предусмотреть безопасный opt-out/fallback `WEBKIT_DISABLE_DMABUF_RENDERER=1` при сбое или переменной окружения, сохраняя `DISPLAY`/`XAUTHORITY`/`DBUS_SESSION_BUS_ADDRESS` для Secret Service (`org.freedesktop.secrets`).
  - В `tauri.conf.json` задать `bundle.linux.deb.packageName` (исправляя историческую граблю `linux.packageName`, описанную в `packaging/README.md`).

---

### Фаза 2 (поэтапная, 2-4 недели): Разгрузка Node sidecar в Rust

После стабилизации Tauri-оболочки на Фазе 1 узкие места из Node постепенно переносятся в Rust, снижая RAM и ускоряя холодный старт:

1. **`ghostmetal-memory` -> Rust (`rusqlite` + `fts5`):**
   - Перенос `plugins/ghostmetal-memory/store.mjs` в `src-tauri/src/memory.rs` с сохранением `PRAGMA application_id = 1196240205`, фильтра `SECRET_PATTERNS`, нормализации путей `normalizeProject()` и обратной совместимости схемы `memory.sqlite`.
   - Поиск по памяти перестаёт будить LLM-экстрактор или сериализовать запросы через Node IPC.

2. **Часть `ghostmetal-workbench` (`library/` + локальный поиск) -> Rust (`ignore` / `tantivy`):**
   - Индексация файлов рабочего пространства и быстрый поиск (`workspace_search`) переходят на многопоточный Rust-сканер, уважая `.gitignore` и `SKIP_DIRS` (`.git`, `node_modules`, `.venv`, `__pycache__`, `.next`, `dist`, `build`, `.cache`, `.build`).
   - Python-воркеры (`document_worker.py`, `pdf_backend.py`, `reader_worker.py`) остаются в изолированном `runtime/gm-python-workers` до появления эквивалентных чистых альтернатив.

3. **Прямой HTTP/SSE стриминг и state-машина ретраев -> Rust (`reqwest` + `tokio`):**
   - Транспорт к `https://api.ghostmetal.io/v1/chat/completions`, учет метрик (замена `ghostmetal-latency-telemetry`), управление прокси (`ghostmetal-network-route`) и заголовки `x-session-affinity` / `prompt_cache_key` (`ghostmetal-cache-affinity`) переносятся в Rust.
   - **Обязательное условие:** перенос допустим только при 100% воспроизведении контракта `patches/runtime-overlay.json`: строгий запрет авто-повтора при неизвестном исходе биллинга (`outcome_unknown`), сохранение `body`/`reasoning_effort` без скрытого завышения и побайтовое прохождение синтетических loopback-регрессий (`tests/runtime/transport-recovery.test.mjs`).

---

## 4. Матрица рисков, стратегия отката и критерии приёмки

### 4.1 Матрица рисков и план отката

| Риск | Вероятность | Влияние | Митигация | План отката |
|---|---|---|---|---|
| Различия CSS/рендеринга между Blink (Electron) и WKWebView / WebKitGTK | Средняя | Среднее | Запуск `theme-render-smoke.mjs`, `image-picker-smoke.mjs`, `next-prompt-render-smoke.mjs` через WebDriver (`tauri-driver` / Playwright WKWebView/WebKit) на всех 3 ОС; отказ от нестандартных свойств без fallback (например, `@supports (corner-shape: superellipse(1.5))` в `ghostmetal-brand`) | Возврат на ветку Electron-сборки (`scripts/desktop/build.mjs`), UI не привязан к Tauri-only API |
| Поломка `ghostmetal-startup-ready` или `runtime-paths.mjs` из-за отсутствия `process.versions.electron` | Высокая | Высокое | Явная переменная `GM_DESKTOP_RUNTIME=tauri` + аудит всех 16 точек в `plugins/`, где встречается `electron` (`runtime-paths.mjs`, `secure-store.mjs`, `laya/core.mjs`, `quality/resources.mjs`, `startup-ready/index.mjs`) | Флаг `desktopOnly: false` уже поддерживается в `gmEntries()` |
| Зависание или «сиротский» Node sidecar при аварийном падении Tauri | Средняя | Высокое | Parent-death monitoring в Node (heartbeat + чтение `stdin` pipe до EOF -> мгновенный `process.exit`) + Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) | Kill по PID при старте `tauri-plugin-single-instance` и очистка stale lock-файла |
| Потеря доступа к сохранённому `gm1_...` ключу при переходе с `dpapi.ps1` / `@napi-rs/keyring` | Низкая | Критическое | Использовать ту же пару `(service: "io.ghostmetal.desktop", account: sha256(resolvedKeyPath))` в Rust `keyring` + read-only миграцию legacy `ghostmetal.dpapi` без удаления исходника | Откат на Electron-билд продолжает видеть и `@napi-rs/keyring`, и `ghostmetal.dpapi` |
| Блокировка WebKitGTK / DMA-BUF на части Linux GPU | Средняя | Среднее | Тест-прогон на Xvfb и реальном Wayland/X11; авто-fallback на `WEBKIT_DISABLE_DMABUF_RENDERER=1` при краше рендерера | Документированный запуск с `--disable-dmabuf` или возврат к AppImage на Electron |
| Расхождение в поведении `compaction` / `image-replay` при смене носителя | Низкая | Критическое | На Фазе 1 Node sidecar использует ровно тот же `runtime/` с `patches/runtime-overlay.json` и `PUBLIC_COMPACTION`; прогон `--replay` на 3,667+ событиях | Немедленный стоп релиза по гейту `long-chat-restart-preservation` и возврат к прошлому инсталлятору |

**Стратегия отката:**
Пользовательские данные (`DSH_HOME`: `sessions/`, `attachments/`, `memory/memory.sqlite`, `storages/`, `credentials/`) полностью отделены от бинарника приложения. Откат выполняется установкой предыдущего Electron-инсталлятора (`GhostMetal-Alpha-*`) поверх Tauri-версии (при этом оба инсталлятора сохраняют `DSH_HOME` и `owned.json` контракт из `scripts/runtime/distribution.mjs`, не затирая историю и вложения).

### 4.2 Целевые метрики приёмки (Baseline vs Target)

| Метрика | Electron 44.9.1 (ориентир) | Цель после Фазы 0 | Цель после Фазы 1 (Tauri v2) | Цель после Фазы 2 |
|---|---|---|---|---|
| Холодный старт до интерактивного окна (Windows x64) | ~2.5-4.0 s | Без ухудшения | <= 1.5 s | <= 0.9 s |
| Idle RAM (главное окно, 1 открытый чат) | ~420-650 MB | <= 500 MB | <= 220 MB (WebView + Node sidecar) | <= 130 MB |
| Размер инсталлятора (оболочка + runtime без опциональных моделей) | ~200+ MB | Без изменений | ~65-95 MB (экономия ~120-150 MB за счёт Chromium; чистая Tauri-оболочка ~15-30 MB) | ~35-55 MB |
| Скролл и стриминг на чате 200+ ходов | Лаги / падение < 20 FPS | >= 55 FPS, frame time p95 <= 16.7 ms | >= 55 FPS, JS heap <= 180 MB | >= 58 FPS |
| Передача 3,667 исторических событий и вложений при рестарте и апдейте | 100% по `--replay` | 100% | 100% (`newCompactions: 0`) | 100% |

### 4.3 Адаптация Qualification Gates (`packaging/qualification.mjs`)

Существующий верификатор `packaging/qualification.mjs` остаётся источником истины для релизных квитанций (`receipt`). Для приёмки Tauri v2 сохраняются все 12 обязательных проверок `requiredChecks` (плюс `distribution-signature` и `macos-notarization` для `public-release`):

1. `component-tests`: прохождение `npm run check:ci` + `cargo test` для `src-tauri/`.
2. `dependency-audit`: `npm run audit:source` + `scripts/runtime/audit.mjs` + `cargo audit` без критических уязвимостей.
3. `package-integrity`: проверка SHA-256 инсталляторов (`.exe`, `.dmg`, `.AppImage`, `.deb`), отсутствие `.pyc` в ресурсах, валидация всех 15 пакетов (20 файлов) из `patches/runtime-overlay.json` внутри собранного Tauri-пакета (без `narb-source.json` и `office-asar-compat.json`, которые помечаются как `retired_in_tauri_v2` в метаданных сборки).
4. `fresh-profile-launch`: запуск в изолированном `DSH_HOME` с проверкой `ephemeral loopback` токена, 401/403 при запросе без Bearer-токена, отсутствия автоустановленных Laya/Terraphim и пустых MCP.
5. `credential-store` и `gm-key-login`: реальная запись/чтение/удаление `gm1_...` через Rust `keyring` (DPAPI / Keychain / Secret Service) + тест миграции существующего `ghostmetal.dpapi` без вызова `powershell.exe`.
6. `coding-task`, `image-generation`, `image-editing`: сквозной прогон в реальном Tauri-окне (включая PTY через `portable-pty`, инструмент `document_extract`/`office-kit` и `ghostmetal-images`).
7. `cancel-and-retry`: отмена стриминга и проверка, что неизвестный транспортный сбой (`outcome_unknown`) не вызывает повторный платный запрос.
8. `long-chat-restart-preservation`: воспроизведение длинного чата с историческими вложениями и 44+ `image/offload` решениями через Tauri UI до и после перезапуска с проверкой `historyPreserved: true`, `attachmentsPreserved: true`, `newCompactions: 0`, `earlyCompactionEnabled: false`.
9. `update-rollback-preservation`: проверка обновления Electron -> Tauri v2 и отката Tauri v2 -> Electron с полным сохранением `sessions/`, `attachments/`, `memory.sqlite` и учётных данных.
