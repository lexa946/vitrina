# Размещение Витрины

## Локальный запуск через Docker Compose

```sh
docker compose up --build -d --wait
```

Откройте <http://localhost:8080>. Compose собирает приложение и запускает Nginx на локальном интерфейсе. Чтобы выбрать другой порт, задайте переменную `VITRINA_PORT` перед запуском. Для остановки выполните `docker compose down`.

## Разработка через Docker Compose

```sh
docker compose up -d --wait dev
```

Откройте <http://localhost:5173>. Vite применяет правки в `src/`, `assets/`, `public/` и `index.html` при сохранении. Некоторые изменения обновляют страницу целиком. Чтобы выбрать другой порт, задайте `VITRINA_DEV_PORT` перед запуском.

После изменения `package.json` или `package-lock.json` выполните `docker compose up --build -d --wait dev`. Чтобы остановить сервер разработки, выполните `docker compose stop dev`.

## Размещение на статическом HTTPS-хосте

Выполните `npm ci` и `npm run build`. Опубликуйте содержимое `dist/` в корне выделенного статического HTTPS-хоста. Держите origin постоянным, чтобы сохранённые в браузере черновики открывались после обновления. Серверное приложение и внешние сервисы сборке не требуются.

Настройте заголовки для статического хоста. В `npm run preview` заголовки безопасности уже включены как пример локальной проверки.

| Ответ | Заголовок |
|---|---|
| HTML | `Cache-Control: no-cache` |
| Файлы с хешем в `/assets/` | `Cache-Control: public, max-age=31536000, immutable` |
| Все ответы | `X-Content-Type-Options: nosniff` и `Referrer-Policy: no-referrer` |

```http
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
```

Сначала выложите новые файлы с хешами, затем обновите HTML. Сохраните файлы предыдущих опубликованных версий для открытых вкладок и совместимых черновиков. Обслуживайте JS, CSS и WOFF2 с соответствующими MIME-типами. Проверяйте сборку на постоянном адресе с чистым профилем и с черновиком из предыдущей опубликованной версии.

JSON рабочего манифеста создаётся командой `node scripts/templates.mjs --write`. Проверка сборки связывает манифест со входным JSON, SHA-256 рисунков и файлов шрифтов и таблицами символов из самих WOFF2. При изменении утверждённых метрик или графики добавьте новую версию манифеста и сохраните доступ к предыдущей через реестр шаблонов. Сейчас реализована версия прототипа 1.
