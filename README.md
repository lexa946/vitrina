# СкринПак

Браузерный редактор серий скриншотов для RuStore. Поддерживает 12 шаблонов, гостевой черновик, кабинет проектов и экспорт PNG/JPG в ZIP.

## Локальный запуск

Требуется Node.js 22.12 или новее.

```sh
npm ci
npm run dev
```

Для предпросмотра production-сборки выполните `npm run build` и `npm run preview`. Общий локальный прогон типов, модульных тестов, сборки и браузерных сценариев — `npm run verify`. Интеграционные проверки кабинета с тестовыми PostgreSQL и S3 запускаются отдельно через `npm run verify:integration` после подготовки окружения по [инструкции сервера](server/README.md).

- [Шаблоны и композиция](TEMPLATES.md), [запуск API кабинета](server/README.md) и [макеты](design/README.md)

## Docker Compose

Один файл `compose.yaml` для запуска приложения и разработки. Скопируйте `.env.example` в `.env` при первой настройке, укажите внешний адрес и выполните `docker compose up -d --build --wait web`. Для локальной разработки с кабинетом используйте отдельное имя проекта и локальный origin: `VITRINA_ORIGIN=http://localhost:5173 docker compose -p vitrina-dev --profile dev up -d --build --wait dev`. Параметры API описаны в [инструкции сервера](server/README.md).

## Структура

- `src/editor/`, `src/templates/`, `src/rendering/` и `src/export/` — редактор, раскладки, рендер и экспорт.
- [Границы модулей проекта](ARCHITECTURE.md) — типы, команды, локальная и облачная сессии, форматы схем 1 и 2.
- [Отчёт о рефакторинге](REFACTORING_REPORT.md) — изменения, проверки и сравнение производительности с `main`.
- [Как устроены шаблоны](TEMPLATES.md) — общая база, способы композиции и совместимость данных.
- `src/cabinet/` и `src/screens/` — кабинет и экраны сценариев. `server/` содержит API.
- `assets/` и `public/` — ресурсы сборки. `tests/fixtures/` — тестовые данные.
