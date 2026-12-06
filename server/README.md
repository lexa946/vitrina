# Кабинет «Мои проекты» · локальная проба

Кабинет открывается по <http://localhost:5180/>. Тестовый Fastify API слушает `127.0.0.1:5181`, Vite проксирует `/api/v1` на том же origin. База и S3 работают в отдельном Docker Compose с адресами на loopback. Учетные данные проекта Compose относятся к этому стенду.

## Запуск

Из корня репозитория установите зависимости и запустите хранилища. Требуются Node.js 22.12+ и Docker Compose.

```powershell
npm ci
npm ci --prefix server
docker compose -f server/compose.probe.yaml up -d --wait
```

В первом терминале запустите API. При старте он применяет миграции и проверяет доступность закрытых бакетов.

```powershell
$env:CABINET_TEST_AUTH = '1'
npm --prefix server run probe
```

Во втором терминале запустите интерфейс.

```powershell
$env:VITE_CABINET_TEST = '1'
npm run dev
```

Откройте <http://localhost:5180/>, нажмите «Войти», введите тестовый email и нажмите «Получить код». В этой же форме появится **ТЕСТОВЫЙ код**. Введите его в поле «Одноразовый код» и нажмите «Войти». Между выдачами на тот же адрес действует пауза 60 секунд.

Гостевой черновик для проверки переноса создайте в том же браузере по адресу `localhost:5180`. IndexedDB разделяется по origin, поэтому черновики с других схем, хостов или портов остаются по прежним адресам.

Останавливайте Vite и API через Ctrl+C. `docker compose -f server/compose.probe.yaml down` остановит контейнеры с сохранением тестовых томов.

## Проверки и контракт

```sh
npm run typecheck
npm test
npm run build
npm --prefix server run typecheck
npm --prefix server run openapi
npm --prefix server test
npm --prefix server run test:integration
npx playwright install chromium
npm run test:cabinet
npm run test:e2e
```

Интеграционные тесты создают отдельные временные схемы PostgreSQL и удаляют собственные тестовые объекты после прогона. Для обновления [OpenAPI](openapi.json) выполните `npm --prefix server run openapi -- --write`. Проверки CI включают схемы API, libvips, PostgreSQL, S3 и браузерные сценарии кабинета. Скриншоты интерфейса и результаты приведены в [протоколе](https://github.com/lexa946/vitrina/blob/bdb6863e81b024524444c670cdae76dc7073a7af/acceptance/cabinet-probe/README.md).

Для технической пробы сохранения установите `VITRINA_CABINET_MEASURE=1` и запустите `npm run test:cabinet -- -g "Замеры сохранения"`. Значение переменной задаёт число повторов на профиль. Тест генерирует валидные PNG ровно по 2 МиБ с уникальными хешами, задаёт параметры сети через Chromium и замеряет время до подтверждения интерфейсом. Для пилота задайте 30 повторов и зафиксируйте характеристики машины, origin, версии браузера, ошибки и пороги.
