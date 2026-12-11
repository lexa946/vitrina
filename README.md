# Витрина

Браузерный редактор серий скриншотов для RuStore. Поддерживает 11 шаблонов, гостевой черновик, кабинет проектов и экспорт PNG/JPG в ZIP.

## Локальный запуск

Требуется Node.js 22.12 или новее.

```sh
npm ci
npm run dev
```

Для предпросмотра production-сборки выполните `npm run build` и `npm run preview`. Клиент проверяется командами `npm run typecheck`, `npm test` и `npm run test:e2e`. Сервер проверяется в каталоге `server/` командами `npm run typecheck` и `npm test`.

- [Шаблоны и композиция](TEMPLATES.md), [запуск API кабинета](server/README.md) и [макеты](design/README.md)

## Docker Compose

Один файл `compose.yaml` для запуска приложения и разработки. Скопируйте `.env.example` в `.env` при первой настройке, укажите внешний адрес и выполните `docker compose up -d --build --wait web`. Для локальной разработки с кабинетом используйте отдельное имя проекта и локальный origin: `VITRINA_ORIGIN=http://localhost:5173 docker compose -p vitrina-dev --profile dev up -d --build --wait dev`. Параметры API описаны в [инструкции сервера](server/README.md).

## Структура

- `src/editor/`, `src/templates/`, `src/rendering/` и `src/export/` — редактор, раскладки, рендер и экспорт.
- [Как устроены шаблоны](TEMPLATES.md) — общая база, способы композиции и совместимость данных.
- `src/cabinet/` и `src/screens/` — кабинет и экраны сценариев. `server/` содержит API.
- `assets/` и `public/` — ресурсы сборки. `tests/fixtures/` — тестовые данные.
