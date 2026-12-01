# Session Map — Документация плагина и MCP App для Antigravity

**Session Map** — это глобальный плагин и интерактивный MCP App (SEP-1865 / `@modelcontextprotocol/ext-apps`) для Google Antigravity, который в реальном времени визуализирует работу ИИ-агента во всех проектах на машине: вызовы инструментов по 10 станциям, анимированные импульсы, маршрут переходов, заполнение контекстного окна и санитизированную ленту последних вызовов.

Плагин работает **полностью локально**, не делает внешних сетевых запросов, не требует `node_modules` в установленной директории плагина и не нагружает цикл агента синхронными хуками (читает живой `transcript.jsonl` с кешированием `O(1)` по `mtimeMs` + `size`).

---

## 1. Возможности

- **Работает глобально во всех проектах**: устанавливается в `~/.gemini/config/plugins/session-map/`, автоматически появляется в разделе **Customizations** Antigravity и доступен из любой сессии.
- **10 фиксированных станций по кругу** (с «You» внизу на 6 часах и «Model» сверху на 12 часах):
  `You`, `Files`, `Shell`, `Memory`, `Skills`, `Model`, `Agents`, `Browser`, `Network`, `Hooks`.
- **Анимированные импульсы и бесконечный маршрут**:
  - При каждом новом событии от центрального хаба к целевой станции (или от `You` к хабу при сообщении пользователя) летит 3-точечный кометный импульс с кривой `emphasized-decelerate`.
  - При попадании станция реагирует упругим отскоком и двойной концентрической волной.
  - Между последними 6 посещёнными станциями тянется синхронно анимированная пунктирная дуга маршрута без сброса фазы на поллинге.
- **Кольцо заполнения контекста**:
  - Считает фактический объём контекста `input_tokens + cache_read_tokens` из последнего шага `PLANNER_RESPONSE`.
  - Автоматически меняет цвет по порогам заполнения и отображает светящийся наконечник дуги.
  - Переключатель шкалы: `Auto` (по модели), `200K`, `1M`.
- **Кастомный выбор сессий**:
  - Выпадающее меню со списком всех обнаруженных сессий (`Auto (Active)` + последние сессии с индикатором LIVE/IDLE, моделью, количеством вызовов и `%` контекста).
  - При открытом меню фоновый поллинг (650 мс) обновляет метаданные на месте, не закрывая список и не сбрасывая скролл.
- **Фильтрация ленты вызовов**: клик по любой станции на карте фильтрует панель `Recent Calls` (сброс через стеклянный чип фильтра).
- **Приватность по умолчанию**: все секреты, токены, пароли, полные пути и query-параметры URL очищаются до отображения в UI.
- **Интерфейс**: только английский язык (`EN`) и только живой режим (`Live`).

---

## 2. Как открыть и использовать

После установки плагина доступны три точки входа в любом проекте:

1. **Боковая панель (`aux_pane`)** — нажми **`+`** в боковой панели Antigravity → **Session Map**. Удобно держать открытым рядом с чатом во время работы агента.
2. **Полный экран (`global`)** — выбери **Session Map** в левом сайдбаре Antigravity (адаптивная 2-колоночная раскладка: карта `62fr` + лента `38fr` при ширине `>= 720px`).
3. **Из чата через скилл или инструмент** — введи `/session-map` или попроси агента открыть карту сессии (агент вызовет `open_session_map`).

### Управление в интерфейсе

| Элемент | Назначение |
| :--- | :--- |
| **Session Dropdown** (`Auto (Active)`) | Автоматически отслеживает самую свежую активную сессию либо фиксируется на любой выбранной сессии из списка. Поддерживает клавиатуру (`↑`, `↓`, `Home`, `End`, `Enter`, `Space`, `Esc`, `Tab`). |
| **Context Scale** (`Auto / 200K / 1M`) | Переключает базовый лимит окна контекста для расчёта процентов и дуги кольца. |
| **Клик по станции на карте** | Фильтрует `Recent Calls` по выбранной станции. Повторный клик или клик по чипу фильтра снимает фильтр. |

---

## 3. Станции и правила классификации

Классификатор реализован в `src/stations.ts`. Специальные пути и типы субагентов имеют приоритет **до** общего фоллбэка на `Files` или `Agents`.

| Станция | Угол | Цвет | Что попадает на станцию |
| :--- | :---: | :---: | :--- |
| **You** | `90°` (6 ч) | `#38bdf8` | Шаги `USER_INPUT`, инструменты `ask_question`, `request_user_input`. |
| **Files** | `126°` | `#34d399` | `read_file`, `write_file`, `edit_file`, `view_file*`, `replace_file_content`, `find_by_name`, `grep_search`, `list_dir`, `glob`, `ripgrep`. |
| **Shell** | `162°` | `#fb923c` | `run_command`, `manage_task`, `command_status`, `send_command_input`, `read_terminal`, `bash`, `exec`. |
| **Memory** | `198°` | `#c084fc` | Работа с `GEMINI.md`, `AGENTS.md`, `CLAUDE.md`, `.echo-memory`, `echo-memory`, путями `brain/`, а также вызовы MCP `codebase-memory-mcp`. |
| **Skills** | `234°` | `#f472b6` | Чтение/изменение `SKILL.md` и путей `/skills/`, а также `update_focus`, `update_steps`, `schedule`. |
| **Model** | `270°` (12 ч) | `#60a5fa` | Шаги `PLANNER_RESPONSE` (размышления/генерация ответа модели). |
| **Agents** | `306°` | `#a78bfa` | `invoke_subagent` (кроме `browser`), `define_subagent`, `manage_subagents`, `send_message`, `swarm`, `run_workflow`. |
| **Browser** | `342°` | `#2dd4bf` | `invoke_subagent` с `TypeName === "browser"`, `browser_*`, `open_browser_url`, `read_browser_page`, `click_browser_pixel`. |
| **Network** | `18°` | `#facc15` | `search_web`, `read_url_content`, `search_marketplace`, `call_mcp_tool`, `list_resources`, `read_resource`, `list_plugin_accounts`, `mcp_*`. |
| **Hooks** | `54°` | `#f87171` | Работа с `hooks.json`, шаги `SYSTEM_MESSAGE`, `CHECKPOINT` и события хуков/политик. |

> **Защита от петель**: внутренние вызовы поллинга `get_session_snapshot` самого плагина автоматически игнорируются, чтобы карта не создавала шумных событий.

---

## 4. Кольцо контекста и учёт токенов

Парсер (`src/transcript.ts`) сканирует директории транскриптов Antigravity:
- `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl`
- `~/.gemini/antigravity-cli/brain/...`
- `~/.gemini/antigravity-ide/brain/...`

### Расчёт метрик
- **Текущий контекст**: `input_tokens + cache_read_tokens` последнего шага `PLANNER_RESPONSE` с токенами.
- **Сводка внизу карты**: суммарные `Input`, `Cache`, `Output` и общее число вызовов (`Calls`).
- **Автоопределение лимита (`Auto`)**:
  - `gemini-*` → `1 000 000` (1M)
  - `claude-*` → `200 000` (200K)
  - прочие модели → `200 000` (200K)
- **Цветовые пороги кольца**:
  - `< 70%` — синий (`#4F94FF`)
  - `70% – 89%` — янтарный (`#FFBE3B`)
  - `>= 90%` — красный (`#FF5449`)
- **Статус `LIVE` / `IDLE`**: сессия считается `LIVE`, если файл обновлялся в последние 12 секунд, либо последний шаг не в финальном статусе (с верхним порогом актуальности 120 секунд, чтобы упавшие/заброшенные сессии не зависали в `LIVE`).

---

## 5. Приватность и санитизация данных

Модуль `src/sanitizer.ts` очищает все отображаемые поля перед отправкой на UI:

- **Секреты и токены**: затираются `Bearer ...`, многословные заголовки `Authorization: Token/Basic/ApiKey/Digest ...`, ключи `sk-*`, `ghp_*`, `gho_*`, `AIza*`, `xox[baprs]-*`, Basic Auth `user:pass@`, а также префиксные переменные и query-параметры (`GITHUB_TOKEN=...`, `DB_PASSWORD=...`, `OPENAI_API_KEY=...`, `?access_token=...`, `client_secret=...`).
- **Файловые пути**: нормализуются Windows (`\`) и Unix (`/`) пути, разворачиваются лишние JSON-кавычки, сохраняются **только последние 2 сегмента** (например, `ui/styles.css`). Абсолютные пути внутри свободного текста (`sanitizeText`) также сворачиваются.
- **URL**: извлекается **только hostname** (например, `habr.com`), без учётных данных, пути и query-параметров.
- **Команды терминала**: оставляется только безопасный глагол команды / подкоманды (например, `npm run build`, `git status`, `curl`, `node`), без аргументов с секретами.
- **Безопасность UI (XSS и CSP)**: DOM строится через `textContent` (без подстановки пользовательских данных в `innerHTML`), а `dist/app.html` полностью автономен и не загружает внешние скрипты, шрифты или стили.

---

## 6. Контракт MCP-сервера

Сервер (`src/server.ts`) работает поверх `StdioServerTransport` (`@modelcontextprotocol/sdk`), имя сервера в плагине — `session-map` (пространство имён в Antigravity: `session-map_session-map`).

### Ресурс UI
- **URI**: `ui://session-map/app.html`
- **MIME**: `text/html;profile=mcp-app`
- **`_meta`**: `{ "ui": { "prefersBorder": false } }`

### Инструменты (Tools)

| Инструмент | Видимость | Аргументы | Описание |
| :--- | :--- | :--- | :--- |
| `open_session_map` | `model` + `app` | `conversationId?: string` | Открывает интерактивный UI (`aux_pane` и `global` entrypoints) и возвращает стартовый снимок активной сессии. Работает с `{}`. |
| `get_session_snapshot` | `["app"]` *(скрыт от модели)* | `conversationId?: string`, `sinceSeq?: number`, `contextScale?: "auto" \| "200k" \| "1m"` | Вызывается из UI каждые 650 мс (с защитой `inFlight` и `pollGeneration` от гонок) для получения обновлений и свежих событий (`newEvents`). |
| `get_session_summary` | `model` + `app` | `conversationId?: string` | Возвращает компактную текстовую и структурированную сводку по вызовам станций и использованию контекста без открытия UI. |

---

## 7. Дизайн-система (Material You 3 × Apple Liquid Glass)

Интерфейс совмещает два слоя:
- **Фон, панели и карточки — чистый плоский Material You 3 (Dark Blue)**:
  - Тональные поверхности без градиентов: `#0F131A` → `#161B24` → `#1B212C` → `#242C3A` → `#2E3748`.
  - Сетка отступов кратна `4px` / `8px`, концентрические радиусы (`28px` панель − `16px` padding = `12px` карточка; `20px` меню − `8px` padding = `12px` пункт).
  - Карточки вызовов и пункты меню **не используют боковые `border-left`/`border-right`** — статус и категория передаются ведущими иконками и тональными поверхностями.
- **Интерактивные элементы — Apple Liquid Glass**:
  - Кнопки, сегментированный переключатель масштаба (`Auto / 200K / 1M`), триггер дропдауна, чип фильтра, счётчик и выпадающее окно сессий выполнены из чистого полупрозрачного стекла (`rgba(255, 255, 255, 0.065)` / `rgba(18, 24, 34, 0.56)`), с оптическим размытием `backdrop-filter: blur(20–28px) saturate(180–190%)`, чётким 1px Fresnel-ободком и плоской полупрозрачной синей активной капсулой (`rgba(59, 130, 246, 0.28)` + `#FFFFFF`).
  - Поддерживается `@media (prefers-reduced-motion: reduce)`.

---

## 8. Структура проекта и установленного плагина

### Репозиторий исходного кода
```text
session-map/
├── src/
│   ├── server.ts        # MCP-сервер (tools + ui:// resource)
│   ├── transcript.ts    # Поиск и кеширующий парсер transcript.jsonl
│   ├── stations.ts      # Классификатор 10 станций и извлечение целей
│   ├── sanitizer.ts     # Очистка секретов, путей, URL и команд
│   ├── demo.ts          # Генератор фикстур для модульных тестов
│   └── types.ts         # Общие типы, форматирование имён моделей и лимитов
├── ui/
│   ├── index.html       # HTML-шаблон и SVG-разметка карты
│   ├── styles.css       # Стили Material You 3 Dark Blue + Apple Liquid Glass
│   └── main.ts          # Клиент @modelcontextprotocol/ext-apps, дропдаун, анимации
├── assets/
│   └── logo.svg         # Квадратный SVG-логотип 128×128
├── skills/
│   └── session-map/
│       └── SKILL.md     # Глобальный скилл /session-map
├── scripts/
│   ├── build.mjs        # Сборка автономных dist/app.html и dist/server.mjs + vm.Script check
│   ├── install-plugin.mjs # Локальная установка бандла в ~/.gemini/config/plugins/session-map/
│   ├── install.ps1      # Установщик для Windows (PowerShell)
│   └── install.sh       # Установщик для macOS и Linux
├── tests/
│   ├── sanitizer.test.ts
│   ├── stations.test.ts
│   ├── transcript.test.ts
│   └── mcp-server.test.ts
├── dist/                # Собранные артефакты (app.html, server.mjs)
├── plugin.json          # Манифест плагина для Antigravity Customizations
├── mcp_config.json      # Конфиг запуска MCP-сервера через ${PLUGIN_ROOT}
├── README.md
├── LICENSE
├── SECURITY.md
├── package.json
├── tsconfig.json
└── documentation.md
```

### Установленный глобальный плагин
```text
~/.gemini/config/plugins/session-map/
├── plugin.json
├── mcp_config.json
├── README.md
├── LICENSE
├── SECURITY.md
├── assets/logo.svg
├── skills/session-map/SKILL.md
└── dist/
    ├── server.mjs       # Автономный ESM-бандл (без node_modules)
    └── app.html         # Единый HTML-файл со встроенными CSS и JS
```

---

## 9. Разработка, сборка, тесты и обновление плагина

### Требования
- **Node.js** `>= 20` и **npm**

### Основные команды
```bash
# Установка зависимостей (только для разработки и сборки)
npm install

# Проверка типов TypeScript + сборка UI и сервера
npm run build

# Запуск всех юнит- и интеграционных тестов (19 тестов в 4 наборах)
npm test

# Установка/обновление глобального плагина в ~/.gemini/config/plugins/session-map/
npm run install:plugin
```

### Переменные окружения (для отладки и тестов)
| Переменная | Назначение |
| :--- | :--- |
| `SESSION_MAP_APP_HTML` | Переопределяет путь к `app.html` — позволяет итерировать UI без перезапуска сервера (изменения подхватываются при переоткрытии панели). |
| `SESSION_MAP_BRAIN_DIRS` | Переопределяет список директорий `brain` (разделитель `path.delimiter`) для изоляции тестов или нестандартного расположения логов. |

### Перезапуск MCP-сервера после пересборки
Новые файлы `app.html` подхватываются сразу при переоткрытии вкладки **Session Map**. Если менялся сервер (`src/*.ts` → `dist/server.mjs`), перезапусти сервер в **MCP Servers** в настройках Antigravity или из терминала Antigravity:

```bash
curl -sf -H "Content-Type: application/json" \
  -H "x-codeium-csrf-token: ${ANTIGRAVITY_CSRF_TOKEN}" \
  -d '{"serverName": "session-map_session-map"}' \
  "http://${ANTIGRAVITY_LS_ADDRESS:-localhost:5387}/exa.language_server_pb.LanguageServerService/RefreshMcpServers"
```

---

## 10. Устранение неполадок

- **После обновления UI отображается старая версия**: закрой и заново открой вкладку **Session Map** в боковой панели или сайдбаре — Antigravity загружает `ui://session-map/app.html` заново при каждом открытии представления.
- **Плагин не отображается в Customizations**: убедись, что выполнена команда `npm run install:plugin` и в `~/.gemini/config/plugins/session-map/` присутствуют `plugin.json`, `mcp_config.json`, `dist/server.mjs` и `dist/app.html`.
- **Карта показывает `Waiting for active session…`**: убедись, что у Antigravity есть хотя бы одна сессия с файлом `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl` и процесс `node` доступен в системном `PATH`.
- **Удаление или отключение плагина**: переключи тумблер или удали плагин на странице **Customizations → Session Map** в Antigravity (либо удали каталог `~/.gemini/config/plugins/session-map/`).
