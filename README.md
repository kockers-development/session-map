<div align="center">
  <img src="assets/logo.svg" width="84" height="84" alt="Session Map" />
  <h1>Session Map</h1>
  <p>Плагин и интерактивный MCP App для Antigravity: в реальном времени визуализирует работу ИИ-агента на карте из 10 станций, показывает импульсы вызовов, маршрут переходов и заполнение контекстного окна.</p>

  <p>
    <img src="https://img.shields.io/badge/Antigravity-MCP%20App-3d8bff?style=flat-square" alt="Antigravity MCP App" />
    <img src="https://img.shields.io/badge/Node.js-20%2B-5fc98a?style=flat-square" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/license-MIT-a8a8af?style=flat-square" alt="MIT License" />
  </p>
</div>

---

Работает полностью локально, без внешних сетевых запросов, без `node_modules` в установленном плагине и без синхронных хуков — читает локальный `transcript.jsonl` с `O(1)`-кешированием.

## Что умеет

- **10 фиксированных станций по кругу** — `You`, `Files`, `Shell`, `Memory`, `Skills`, `Model`, `Agents`, `Browser`, `Network`, `Hooks`.
- **Анимированные импульсы и маршрут** — 3-точечные кометные импульсы к целевой станции, двойная волна при попадании и пунктирный маршрут по последним 6 посещённым станциям.
- **Кольцо заполнения контекста** — считает фактический объём (`input_tokens + cache_read_tokens`), меняет цвет по порогам (`<70%`, `70–89%`, `>=90%`) и поддерживает переключение шкалы (`Auto`, `200K`, `1M`).
- **Переключение между сессиями** — автоматическое отслеживание активной сессии (`Auto (Active)`) или выбор любой другой сессии на машине со статусом `LIVE` / `IDLE`.
- **Фильтрация ленты вызовов** — клик по станции на карте фильтрует `Recent Calls` по выбранной категории.
- **Приватность по умолчанию** — автоматически затирает токены, пароли и API-ключи, сокращает пути к файлам до 2 последних сегментов, оставляет только hostname у URL и глагол у команд терминала.

## Установка

### Antigravity CLI (рекомендуется)

```bash
agy plugin install https://github.com/kockers-development/session-map
```

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/kockers-development/session-map/main/scripts/install.ps1 | iex
```

### macOS и Linux

```sh
curl -fsSL https://raw.githubusercontent.com/kockers-development/session-map/main/scripts/install.sh | sh
```

После установки перезапусти Antigravity — плагин появится в боковой панели и в левом сайдбаре. Повторный запуск скрипта обновляет плагин до последней версии.

Требования: Antigravity (App, IDE или CLI) и Node.js 20+.

## Использование

После установки доступны три способа открыть карту в любом проекте:

1. **Боковая панель** — нажми **`+`** в боковой панели Antigravity → **Session Map**.
2. **Полный экран** — выбери **Session Map** в левом сайдбаре Antigravity.
3. **Из чата** — вызови `/session-map` или попроси агента открыть карту сессии (`open_session_map`) либо вернуть текстовую сводку (`get_session_summary`).

Подробная техническая документация, описание классификатора станций и контракта MCP-сервера — в [documentation.md](./documentation.md).

## Безопасность

Подробности — в [SECURITY.md](./SECURITY.md). Плагин читает только локальные файлы `transcript.jsonl` Antigravity, санитизирует секреты и пути до отправки в UI, не ходит в сеть и не собирает телеметрию.

## Разработка

```bash
npm install
npm run build
npm test
npm run install:plugin
```

Собранные бандлы `dist/server.mjs` и `dist/app.html` коммитятся в репозиторий, чтобы установка работала без `npm install`.

## Лицензия

[MIT](LICENSE)
