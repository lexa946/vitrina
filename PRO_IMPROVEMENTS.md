# Улучшения PRO

Ветка `codex/pro-user-experience`. Исходная версия `74b9245`. Изменений схемы БД и новых зависимостей нет.

## После окончания подписки

- [x] Удаление закрытого проекта только владельцем, с подтверждением и проверкой ревизии.
- [x] Сохранение общего исходника после фоновой очистки. Отказ в чтении закрытого проекта и удалении чужого.
- [x] Карточка «Только PRO», меню, объяснение при открытии и обновление списка после удаления.
- [x] Предупреждение в настройках срочной подписки, название бесплатного проекта или пояснение о создании нового.
- [x] Обновлены тарифы, помощь, оферта и соглашение.

## Лимит проектов

- [x] Сервер возвращает признак достижения лимита независимо от сортировки, поиска и размера страницы.
- [x] Карточка лимита бесплатного тарифа ведёт на тарифы. После удаления она уступает место созданию проекта.
- [x] При 10 проектах PRO сохраняются два ряда по пять карточек на широком экране. Создание и копирование сверх лимита отклоняются.
- [x] Если остались только проекты на платных шаблонах, после окончания PRO можно создать бесплатный проект. Повторное подключение восстанавливает доступ.
- [x] Перенос при заполненном облаке останавливается с объяснением, черновик остаётся в браузере.

## Продолжение после оплаты

- [x] Выбор проверяется по реестру и хранится в sessionStorage до двух часов. После входа он привязан к аккаунту.
- [x] Вход гостя, отмена, повторная попытка, ожидание подтверждения, обновление страницы и переход к форме с выбранным шаблоном.
- [x] Смена аккаунта, недействительный шаблон и очистка выбора. До подтверждения PRO сервером проект не создаётся.
- [x] Смена шаблона в открытом черновике с сохранением исходника.

## Внутренняя аналитика

- [x] Сервер принимает события project_limit, pricing_limit, pricing_locked, pricing_catalog, pricing_template, pricing_direct, checkout_start и pro_project без полей пользовательского контента.
- [x] Успешные покупки считаются по существующим подтверждённым платежам. Повторное открытие страницы не создаёт событие оплаты. Браузер не может подтвердить платёж через аналитику.

## Проверки

- [x] TypeScript клиента и сервера, 12 шаблонов, четыре шрифта, production-сборка.
- [x] 113 клиентских и 10 серверных модульных тестов, 9 интеграционных тестов. Использованы изолированные PostgreSQL и S3, ответы ЮKassa имитировались.
- [x] Пять экранов на 320×800, 390×844, 768×1024, 1280×720, 1440×900 и 1920×1080. Проверены ширина документа, длинные имена и открытие диалога клавиатурой. Playwright сохраняет снимки при заданной переменной PRO_SCREENSHOTS.
- [x] Все 82 гостевых браузерных теста с учётом повторного запуска экспорта и отдельного запуска диагностической пробы отрисовки.
- [ ] Кабинет — 45 из 47 прошли, одна проверка упала, одна пропущена. На исходной версии и в этой ветке страница загрузки при 1920×1080 имеет высоту 1168 пикселей. Страница вне объёма итерации. Проверка альтернативного адреса требует отдельного стенда с двумя адресами.

## Изменённые файлы

- [PRO_IMPROVEMENTS.md](PRO_IMPROVEMENTS.md)
- [server/src/openapi.ts](server/src/openapi.ts)
- [server/src/probe-config.ts](server/src/probe-config.ts)
- [server/src/project-routes.ts](server/src/project-routes.ts)
- [server/src/projects.ts](server/src/projects.ts)
- [server/test/integration/admin.test.ts](server/test/integration/admin.test.ts)
- [server/test/integration/cabinet.test.ts](server/test/integration/cabinet.test.ts)
- [src/analytics-events.ts](src/analytics-events.ts)
- [src/cabinet/api.ts](src/cabinet/api.ts)
- [src/cabinet/billing.tsx](src/cabinet/billing.tsx)
- [src/cabinet/pro-intent.ts](src/cabinet/pro-intent.ts)
- [src/cabinet/projects.tsx](src/cabinet/projects.tsx)
- [src/cabinet/style.css](src/cabinet/style.css)
- [src/cabinet/ui.tsx](src/cabinet/ui.tsx)
- [src/main.tsx](src/main.tsx)
- [src/screens/agreement.tsx](src/screens/agreement.tsx)
- [src/screens/help-data.ts](src/screens/help-data.ts)
- [src/screens/offer.tsx](src/screens/offer.tsx)
- [src/screens/pricing.tsx](src/screens/pricing.tsx)
- [src/screens/template-detail.tsx](src/screens/template-detail.tsx)
- [src/workspace-effects.ts](src/workspace-effects.ts)
- [tests/cabinet/cabinet.spec.ts](tests/cabinet/cabinet.spec.ts)
- [tests/cabinet/pro-ux.spec.ts](tests/cabinet/pro-ux.spec.ts)
- [tests/cabinet/visual.spec.ts](tests/cabinet/visual.spec.ts)
- [tests/pro-intent.test.ts](tests/pro-intent.test.ts)
