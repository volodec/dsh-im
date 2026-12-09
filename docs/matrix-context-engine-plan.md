# План общего слоя семантики сессий Matrix/Feishu (v2, Store отложен)

Решения по объёму (два отклонения от v1):

1. **Объединяем семантику, не объединяем transport/presentation** — согласно самоопределению `CONTEXT.md` (семантическое сообщение L7 / маршрут диалога L23 / нативные действия канала L82 / эталонный канал L98 / эквивалентный перехват L114) Matrix подключается к общему слою семантики Conversation; проверенные Feishu семантики Topic/Reply/Root/Session **поднимаются и переиспользуются**, а не копируются.
2. **В этом раунде Store не делаем** — без SQLite/таблиц событий, без персистентного поиска. Персистентный слой событий (Event Store, действительное представление edit/redaction, семантический поиск, Warm-сводки) всё уходит в Deferred, щели в интерфейсах оставлены.

В качестве базовой линии взято текущее состояние кода `.pr-scratch/dsh-im`; все номера строк — фактические ссылки:

- Контракт концепций `CONTEXT.md` (L7/L23/L82/L98/L114)
- Эталонная реализация Feishu `src/channels/feishu/bridge.mjs`: ключ сессии 842-855 (`` `group:${chatId}:thread:${threadId}` ``), `topicRootFor` 847, `#rememberTopicRoot/#forgetTopicRoot` 895-909, `#registerTopicThreadId` 927-933, **якорь дедупликации первого сообщения** `#topicAnchors` 4919-4942, импорт `reply-reference` 20 (носитель `<dsh_im_reply_to>` в `src/channels/shared/semantic/reply-reference.mjs`)
- Спецификация поведения дедупликации первого сообщения `CHANGELOG.md` 4.24.1 (2026-09-22): «Первое сообщение топика после успешного использования в той же AI-сессии не инъектируется повторно; команды, отказные сообщения, а также сбои чтения или запроса не потребляют первое сообщение преждевременно; после `/new`, переключения сессии или пересоздания из-за недействительности оно прикладывается заново»
- Текущее состояние Matrix `src/channels/matrix/`: normalize 296-298 (ключ треда `$$`, корень развилки ответов), mention gate 287, склейка фона группового чата runtime 635-646/696-719, ring-хранилище `matrix-room-history.mjs` (cap 20/2000/50000, `append/consumePending/search`), `matrix-api.mjs` (префикс CS API v3 L9, **нет** одиночной выборки по id `getEvent`)
- Общий мост `src/channels/shared/text-harness-bridge.mjs` (key=319, askInWorkspaceSession 820-879) и `workspace-session.mjs` (120-127)
- Факты Harness (проверено в deepseek-harness): `inject()=send(msg,'next-step',false)` не будит; inject может пропустить batch, уже принятый pre-step (JSDoc в `runtime-types.ts`); три источника `user/message` различаются по `source`, content дословно (verbatim) (`session/types.ts:290-297`); framing принадлежит производителю, слою проекции запрещено добавлять обёртку (`session/surface.ts:129-136`)

## Основной принцип (итог)

```text
                          исходные события
                             │
          ┌──────────────────┴──────────────────┐
     адаптер Feishu                        адаптер Matrix
  (транспорт/нормализация/нативное отображение/E2EE)  (транспорт/нормализация/нативное отображение/olm)
          └──────────────────┬──────────────────┘
                             ▼
           семантическое сообщение (shared/conversation)
                             ▼
         маршрут диалога → привязка сессии (ключи без миграции)
         ┌───────────────────┼───────────────────┐
         ▼                   ▼                   ▼
   явный контекст      корневой контекст     Ambient-контекст
   reply/thread        root один раз         ring-хранилище burst/recent
         └───────────────────┼───────────────────┘
                             ▼
         сборщик контекста → stage + followup + pre-step одной пачкой
                             ▼
                          Harness Session
```

> **Что можно определить отношением → идём прямо по отношению; что отношением не определяется → только тогда идём в ring-хранилище (Ambient).**
> Явная половина переиспользует проверенную логику Feishu; Ambient-половина — настоящее новшество этого раунда, и она ложится на существующее JSON ring-хранилище, без новой БД.

## Дерево каталогов (по текущему состоянию репозитория: размещение внутри слоя shared, ESM `.mjs` + JSDoc typedef, не TS)

```text
src/channels/shared/conversation/
├── semantic-message.mjs      конструкция и проверка семантического сообщения (JSDoc typedef)
├── route.mjs                 маршрут диалога: encodeConversationRouteKey (единственная точка генерации, ключи совместимы с текущими)
├── trigger-policy.mjs        таблизация правил shouldTrigger(message, policy)
├── session-binding.mjs       канально-независимая обёртка над askInWorkspaceSession (ключ → семантика сессии без изменений)
├── reply-context.mjs         resolveReplyChain(route, startRef, deps{fetch,depth,loopguard})
├── root-context.mjs          RootContextRegistry (семантика одноразового потребления, спецификация Feishu 4.24.1 поднята наверх)
├── ambient/
│   ├─ provider.mjs           интерфейс AmbientProvider + параметры запроса
│   └─ room-history-provider.mjs  реализация v1: обёртка над MatrixRoomHistoryStore (burst/recent)
└── context-builder.mjs       упорядоченная сборка → массив элементов контекста (каждый с collector/score)
src/channels/matrix/           (упражняется до: транспорт + нормализация + нативное отображение + crypto + E2EE)
src/channels/feishu/           (миграция эквивалентного перехвата P5, по одному биту возможностей, с крюками отката)
```

## Модель данных (типы фиксируются через JSDoc typedef; .mjs без подключения TS)

```js
/**
 * @typedef {Object} SemanticMessage
 * @property id                 id события канала (matrix event_id / feishu message_id)
 * @property channel            'matrix' | 'feishu' | …
 * @property botId
 * @property chatId             matrix room_id / feishu chat_id
 * @property {string|undefined} threadId   matrix thread root event_id / feishu thread_id
 * @property sender             { id, name? }
 * @property timestamp
 * @property content            тело, видимое модели (соглашение verbatim, framing делает производитель)
 * @property {MessageRef|undefined} replyTo
 * @property trigger            { mentionedBot, repliedToBot, commandLike }
 */

/**
 * @typedef {Object} ConversationRoute
 * @property channel @property botId @property chatId
 * @property {string|undefined} threadId
 * @property {'dm'|'group'|'thread'} scope
 */
```

**Дисциплина ключей**: `encodeConversationRouteKey(route)` — единственная точка генерации значений ключа `state.sessions`. Значения ключей по каналам сохраняют текущую кодировку без миграции (matrix `group:room:<roomId>[<$$root>]`, `direct:dm:<user>`; feishu `group:<chatId>[:thread:<threadId>]`); сходится именно **путь генерации** (устраняются две ручные реализации normalize:296-298 и feishu bridge:842-855), golden-тест намертво фиксирует нулевой дрейф существующих значений ключей.

## Список битов возможностей (в соответствии с таблицей пользовательского плана, с доказательствами и принадлежностью)

| Возможности, уже есть у Feishu | Дуал в Matrix | Принадлежность | Доказательства |
|---|---|---|---|
| `chat_id` — сессия | `room_id` | общий слой | feishu 842-855 |
| `thread_id` Topic | thread root event | общий слой | feishu 845; matrix normalize 222-229 |
| Изоляция сессий Topic (context/batch/pending/reply) | Изоляция сессий Thread | общий слой | семейство ключей TextHarnessBridge 319 |
| Инъекция первого сообщения + одноразовая дедупликация | Инъекция root треда один раз | общий слой (подъём) | 4919-4942 + CHANGELOG 4.24.1 |
| Цитируемое сообщение `<dsh_im_reply_to>` | `m.in_reply_to` | общий слой (уже есть) | shared/semantic/reply-reference.mjs |
| Привязка сессии | То же | общий слой | workspace-session 120-127 |
| Context Enhancement | То же | общий слой | text-harness-bridge 787 |
| Карточки | Matrix HTML/edit | нативное отображение каждого канала | feishu-cards / matrix-rich-text |
| WS-постоянное соединение | `/sync` | транспорт каждого канала | feishu-runtime / matrix-runtime |
| OpenAPI | CS API | транспорт каждого канала | feishu-app / matrix-api |
| Создание Topic (сущность на стороне сервера) | thread relation (решение на стороне моста) | каждый канал | feishu 927-933 vs normalize 222-229 |
| Система прав | power levels/allowlist | каждый канал | group-message-permission-manager vs accessPolicies |
| — | E2EE (olm) | отдельно у Matrix | matrix-crypto* |

## Этапы

### P0 · Каркас общего слоя + маршрутизация/привязка (исправление «ответ открывает новую сессию»)

- Создать каркас `shared/conversation/`: semantic-message, route (схождение ключей + golden), trigger-policy, тонкая обёртка session-binding.
- Подключение Matrix: в normalize остаётся только распознавание; триггер/маршрут идут через общий слой. **Исправление развилки ответов** — событие с `m.in_reply_to` сначала проверяет `bot_event_bindings` (таблица создаётся в P4, здесь оставляется место) и сессию, которой принадлежит цель; развилкой становится только «входящее событие, тут же открывающее новый тред, являющееся root»; `threads.mode: inherit|isolate|auto` (по умолчанию inherit).
- Приёмка: воспроизведение двух сценариев со скриншотов (ответ/@ в основной ленте → продолжение исходной сессии); нулевой дрейф golden-ключей; `node --test test/channels/shared/conversation/*.test.mjs`.

### P1 · Таблизация правил Trigger (сначала сторона Matrix)

- Таблица правил `shouldTrigger`: DM/@Bot/ответ Bot/ответ внутри треда/`!cmd` → true; обычный групповой чат, ответ человеку, edit, reaction, redaction → false (только фиксируется факт). Разрозненные правила-фильтры из normalize 287/270 и runtime 624-646 мигрируют сюда.
- Сторона Feishu мигрирует позже, в P5, чтобы не затрагивать сразу много крупного.

### P2 · Одноразовое потребление Root-контекста (подъём семантики Feishu)

- `RootContextRegistry`: `observeRoot` → `anchor({routeKey, sessionId, rootId})` → `shouldInject`; правила потребления дословно соответствуют CHANGELOG 4.24.1 — отметка ставится только **после успешного turn**; команды, отказные сообщения, сбои чтения/запроса **не потребляют**; `/new`, переключение сессии, пересоздание из-за недействительности сбрасывают.
- Эталонная реализация извлекается непосредственно по образцу feishu `#topicAnchors` (4919-4942); персистентность через малую таблицу ключ-значение `rootAnchors` в `state.json` (состояние ключ-значений, не Store).
- Крючки Matrix: root-событие треда предоставляет `threadIdOf` (222-229); `resolveConversationRoot(route)` — канал подкидывает «кто root-сообщение этого треда/топика», всё остальное общее.
- Приёмка: тройная регрессия — первое сообщение инъектируется один раз; команды/отказы/сбои не потребляют; после /new повторная прикладка. Поведение стороны Feishu не должно регрессировать (охраняется её существующими тестами).

### P3 · Reply-контекст (способ добычи без Store)

- `resolveReplyChain(route, startRef, { fetch, depth=5, visited })`; fetch внедряется каналом:
  - Matrix: **в `matrix-api.mjs` добавляется `getEvent(roomId, eventId)`** (`GET /rooms/{id}/event/{id}`, переиспользуются префикс CS API L9 и тот же каркас retry/лимитов для 429) + внутрипроцессный LRU (≤256 записей, не персистентный);
  - Feishu: существующая одиночная выборка через OpenAPI.
- Результат свёртки единообразно идёт через рамку `<dsh_im_reply_to>` из `shared/semantic/reply-reference.mjs` (framing делает производитель, в соответствии с запретом surface).
- Границы без Store: если цель уже redact/отредактирована — берётся текущий текст; перезапуск через несколько часов восстанавливается через getEvent (потеря LRU приемлема).

### P4 · Минимальная реализация Ambient + сборка + pre-step одной пачкой + замкнутый цикл привязок

- Интерфейс `AmbientProvider` (`record/query({route, sameSender, sinceTs, withinMs, limit})`); реализация v1 оборачивает существующее ring-хранилище `MatrixRoomHistoryStore`: burst (тот же sender, gap < `burstGapMs`, по умолчанию 90s) + recent (`recentWindowMs` 3min ∪ `recentCount` 20). **Без создания БД, без семантического поиска.** Feishu v1 выключен (различия в поверхности прав), место в интерфейсе оставлено.
- `context-builder`: порядок сборки root → reply → thread → burst → recent; жёсткая фильтрация (сам бот, notice, уже потреблённые root, удаление эхо-строк собственного голоса в ring-хранилище — сохраняется семантика runtime 707-711); на выходе элементы `{collector, score, content}`.
- В порядке сборки отбрасывается устаревший текстовый блок «Фон комнаты» (runtime 642-644).
- Инъекция в Harness (по выводам v1): `stage(triggerKey, entries)` → **`followup` — единственное пробуждение** → принятие той же пачкой в `agent/pre-step`; каждый элемент — отдельный UserMessage, `source={kind:'plugin', plugin:'dsh-im/conversation:<collector>'}`; при отсутствии возможности pre-step — поштучная независимая пачка сообщений (без возрождения крупных текстовых блоков); плюс флаг отката на старый путь.
- Сторона ответов: после отправки пишется `bot_event_bindings` (таблица ключ-значение в `state.json`: matrix_event_id → {session, route, turn}); входящий ответ, попавший в привязку, идёт напрямую; при redact → помечается inactive.
- Приёмка: golden — «Qwen FP8 / что на обед / погода неплохая» берёт только цепочку ancestor; «burst из пяти сообщений про середину осени / национальный праздник → @bot скажи, что я хотел спросить» берёт всю группу; снапшот-утверждение: в первом запросе messages = N элементов `[matrix-context …]` + 1 вопрос, без текстового блока «Фон комнаты».

### P5 · Эквивалентный перехват Feishu (Parity Cutover, по CONTEXT.md L98/L114)

- После того как Matrix проверен как Reference Channel, биты возможностей Feishu по одному мигрируют в общий слой (триггер/root/reply/ambient), каждый с регрессионным тестом и flag-откатом; карточки/транспорт/права остаются на месте.

## Deferred (в этом раунде не делаем, щели оставлены)

| Пункт | Причина отложения | Щель в интерфейсе |
|---|---|---|
| Event Store (node:sqlite), полная загрузка в хранилище | Отношения можно брать одиночной выборкой API + ring-хранилища достаточно | `AmbientProvider`, точка внедрения reply `fetch`, сигнатура `getEvent` |
| Действительное представление edit/redaction | Правки редки, можно брать текущий текст | Имя `effective(eventId)` оставлено в расширении provider |
| Семантический поиск (embedding) | Не линия ценности первой версии | Слот collector `retrieval` пуст |
| Warm-скользящая сводка | Зависит от Store | Хвостовой слот context-builder |
| Feishu ambient | Поверхность прав не открыта | Место регистрации provider-канала |

**Издержки без Store — прямо и честно**: глубина Ambient-контекста ограничена cap ring-хранилища (20/2000/50000) и временем жизни процесса; после перезапуска LRU пуст и восстанавливается через getEvent; edit не свёрнут, redact не скрывает (цель берётся текущим текстом). Если позднее издержки выйдут за границы (разбор групповых чатов, поиск через дни станет требованием), по щелям после P5 добавляется Event Store — точки вызова при этом не меняются.

## Конфигурация (по умолчанию = текущее поведение, постепенное включение по флагам)

```text
trigger.policy            переопределение таблицы правил (по умолчанию как выше)
triggerOnReply            any|bot-only|never (matrix по умолчанию never: в групповом чате открытие только по @ или команде, ответ без @ лишь фиксируется как факт)
threads.mode              inherit|isolate|auto (matrix по умолчанию inherit)
rootContext.once.enabled  по умолчанию false, постепенное включение (поведенческие исправления можно включить раньше)
replyContext.enabled / maxDepth / lruSize
ambient.enabled / burstGapMs / recentWindowMs / recentCount / maxContextChars
preStepContext.enabled
```

## Тесты (node --test, в репозитории)

- `test/channels/shared/conversation/`: golden-ключи route (нулевой дрейф существующих ключей двух каналов), полный перебор таблицы правил trigger, тройка одноразового потребления root (успех/не потребляет/сброс), цепочка reply (внедрённый/mock fetch, loopguard, depth, redacted-цель), ambient burst/recent (ручная сборка fixture ring-хранилища), порядок сборки и жёсткая фильтрация builder.
- `test/channels/matrix/`: getEvent (retry/429/404), два сценария исправления развилки ответов, снапшот pre-step одной пачкой.
- Регрессионный набор стороны Feishu целиком охраняет существующие suites (в P5 каждый пункт миграции выполняется синхронно).

## Нарезка PR и человеко-дни (грубая оценка)

| PR | Содержимое | Человеко-дни |
|----|------|------|
| 1 | P0 (каркас + схождение route + golden-ключи + threads.mode, исправляющий развилку ответов) | 3 |
| 2 | P1+P2 (таблизация trigger + подъём одноразового потребления root) | 3 |
| 3 | P3 (getEvent + цепочка reply) | 1.5 |
| 4 | P4 (ambient минимум + builder + pre-step одной пачкой + замкнутый цикл привязок) | 3.5 |
| — | P5 миграция Feishu (отдельно) | позднее |

> Итог: **Проверенные Feishu семантики Topic/Reply/Root/Session поднимаются в общий слой, Matrix подключается к ним; единственное новое в этом раунде — Ambient Context (на существующем ring-хранилище); Store отложен, щели оставлены под интерфейсы, издержки не расползаются.**

## Статус реализации (доставка этого раунда P0–P4)

- Общий слой реализован в `src/channels/shared/conversation/` — семь модулей: `route.mjs` (единственная точка генерации ключей; шаблоны matrix dm/group/thread и feishu group-семейства намертво закреплены golden; feishu dm-ключ до P5 по-прежнему идёт через собственную точку генерации канала, codec на выход за границы сразу бросает ошибку), `semantic-message.mjs` (duck-type контракт + фабрика), `trigger-policy.mjs` (таблица правил: фильтр ответов с тремя состояниями `any|bot-only|never`), `root-context.mjs` (регистрация одноразового потребления; якоря персистентны через расширение-ключ `rootAnchors` в `ConversationStateStore`, при отсутствии расширенного состояния откат на внутрипроцессную таблицу), `reply-context.mjs` (обход цепочки + ограждения глубины/петель + LRU), `ambient-provider.mjs` (непрерывные сегменты burst + окно recent; решение о потреблении из того же источника, что и `pending`: пересечение с множеством `pending` как авторитетом непотрачённого), `context-builder.mjs` (выпуск блоками `<dsh_im_context>` по протоколу общей инъекции; элементы дедуплицируются по event и объединяются по ролям; `<>&` внутри значений экранируются для защиты от подделки).
- Подключение Matrix: правила-фильтры normalize переданы `evaluateTrigger`, ключи — route codec (`matrixConversationKeyFromTarget` унифицирован по источнику); `threadsMode` по умолчанию `inherit` (исправление «ответ открывает новую сессию» действует по умолчанию), `isolate` сохраняет старую развилку, `auto` маршрутизирует ответ в сессию, которой принадлежит цель ответа, по таблице привязок; в `matrix-api` добавлен `getEvent` (404/сетевой сбой сворачивается в null, без исключения), в runtime `#fetchContextEvent` добавлены E2EE-расшифровка и LRU на 256 записей; в room-history добавлен `markInjected`.
- Щели моста: в `TextHarnessBridge` добавлены необязательные `contextHooks` (`enabled/collect/render/onConsumed/onSessionCleared/onDelivered` — все необязательные). Сбор происходит после обработки команд, на триггерных сообщениях чистого текста (не изображения/файлы/batch); `onConsumed` фиксирует потребление в ring-хранилище и root-якорь только после успешного ask; `onDelivered` пишет `bot_event_bindings` по providerMessageIds квитанции (внутрипроцессный LRU на 5000 записей, персистентность отложена); `/new` сбрасывает root-якорь этой сессии. Таблица привязок и сброс `/new` подключаются уже при `triggerOnReply:'bot-only'` или `threadsMode:'auto'`, разомкнуты с тремя переключателями сбора. Сбор ответов и сбор root ограничены внутрипроцессной таблицей once-инъекций (внутри одной сессии уже инъектированные события повторно не инъектируются; `/new` очищает таблицу этого пути; после перезапуска в первом раунде появляется максимум одна недавняя запись); отношение отката `m.in_reply_to.is_falling_back` по спецификации считается объявлением членства в треде, не входит в цели ответов, обход цепочки и классификацию триггеров, и служит лишь доказательством «тред открыт ответом» для стратегии развилки `inherit`.
- Фактические имена ключей конфигурации (matrix-config-store с fail-closed sanitiser зарегистрирован; неизвестный/недопустимый — отклоняется целиком): `threadsMode`, `triggerOnReply`, `rootContextOnceEnabled`, `replyContextEnabled`, `ambientContextEnabled`, `contextMaxChars`, `replyMaxDepth`, `ambientBurstGapMs`, `ambientRecentWindowMs`, `ambientRecentCount`; `triggerOnReply` по умолчанию `never` (продуктовое значение по умолчанию, утверждённое пользователем: в списке сообщений группового чата/thread бот открывает рот только по @ или команде, ответ без @ лишь фиксируется как факт; `any` = старый облик 4.25, `bot-only` зависит от таблицы привязок и включается явным выбором), три переключателя контекстов по умолчанию все выключены = текущее поведение.
- **Несколько сообщений одной пачкой на pre-step (изначальный план P4) доставлены через существующий протокол общей инъекции; склейка в один prompt больше не считается конечным состоянием**: context-builder выпускает префикс блока `<dsh_im_context>` синтаксисом тегов протокола общей инъекции (в `INJECTED_CONTEXT_TAGS` из `context-enhancement.mjs` добавлены `contextOpen/contextClose`); слушатель `agent/pre-step` Host-а `installInjectedContext` (`plugin-src/host/injected-context.mjs`) через `rewriteInjectedContextMessages` разбирает каждый блок обратно в отдельные контекстные сообщения роли user с `source={kind:'plugin',plugin:'dsh-im',form:'notice',summary:'Контекст · <collector>'}`; тела реальных сообщений пользователей остаются как есть, сопоставление по идентичности сообщения не зависит от перемешивания inbox. Посторонний текст с JSON-телом не-протокольной формы по белому списку остаётся в пользовательском сообщении без изменений (та же модель доверия, что у блоков source/reply). Только когда у Host нет цикла Agent и pre-step не диспатчится, блок идёт инлайн сопровождением (тот же откат, что у блоков source/reply). Элементы разных ролей с одним event на стороне сборки дедуплицируются и объединяются в один блок (например, `thread-root+reply`).
- Тесты: добавлены `test/channels/shared/conversation-context.test.mjs` (10 кейсов) и `test/channels/matrix/matrix-context-engine.test.mjs` (7 сценариев, включая фильтр только по упоминанию по умолчанию, откат членства в треде и таблицу once-инъекций); в config-store добавлен 1 кейс round-trip/fail-closed (включая явный round-trip `any` и опускание `never` по умолчанию); в injected-context добавлено 2 кейса фрагментации блоков контекста (включая не-принятие чужого/исковерканного JSON-тела и откат без Host-тегов); триггерные кейсы matrix-normalize перепилены на явный `any` и дополнены юнитами отношения отката (членство не считается ответом, `inherit` всё равно берёт это доказательство, настоящий ответ сохраняется); matrix+shared полностью зелёные, кроме baseline-пункта словаря i18n. Из 3322 кейсов всего репозитория 10 падений при сверке с чистым HEAD worktree оказались полностью baseline-существующими/средовыми (карточки сессий Feishu 6, словарь i18n CRLF 1, тайминг прав image-input 1, дрожание update-service 1–2); в этих изменениях нулевой регрессии.
- Известные границы: элементы ambient сортируются сами по ts-порядку (входящий порядок ring-хранилища при пачках реплея может сбиваться); `bot_event_bindings` теряются при перезапуске и самовосстанавливаются последующими раундами; точный ambient-запрос на уровне треда ждёт оси thread у Store (в таблице Deferred).
