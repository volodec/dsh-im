# Самовозбуждающийся цикл автоответов Agent Mail — запись о дефекте

**Почта**: `c3h3dsh@agent.qq.com` (Tencent Agent Mail, `alias_bdXIgBSOZN7BTjnyeLDCB8x85nlgp4qT`)
**Время обнаружения**: 2026-09-17T16:5x Z
**Статус**: цикл остановился сам (застрял на 7 письмах), первопричина не устранена

## 1. Проявление

На автоответ к одному и тому же тестовому письму (Message-ID `<tencent_EDC3D4864B69E72E35D30456231EE094C306@qq.com>`,
тема «Тест связки почты Agent», получено 2026-09-17T16:10:48Z) появились непрерывные самовозбуждающиеся ответы.

Проверка папки Sent (UTC):

| # | Время | Примечание |
|---|------|------|
| 1 | 16:31:30 | Обычный ответ, чистое содержимое |
| 2 | 16:31:45 | **В тело письма утекла служебная речь о внутреннем процессе** (см. §4) |
| 3 | 16:32:52 | Тело `Тест ответа канала: связка работает нормально.` |
| 4 | 16:37:02 | Новое во время наблюдения |
| 5 | 16:48:38 | Новое во время наблюдения |
| 6 | 16:51:14 | Новое во время наблюдения |
| 7 | 16:52:07 | Новое во время наблюдения, затем прекратилось |

За примерно 20 минут количество выросло с 3 до 7 писем. На этой машине **нет** процесса dsh-im, в `~/.dsh/logs/` нет соответствующих логов,
значит отправитель работает на другой машине / в другой сессии.

## 2. Первопричина

Канал email проекта `c3h3-dsh-im` **сопоставляет каждый отдельный Message-ID с отдельной сессией**
(`rememberThreadId()` / `conversationForThreadId()` в `src/channels/email/state-store.mjs`).

В `bots/email_9b295ef4019bfd69361b3151/state.json` видно:

```
direct:<tencent_5046EC86310160D5E2CD4D513D246C00960A@qq.com> -> session-ee620158-...
direct:<tencent_EDC3D4864B69E72E35D30456231EE094C306@qq.com> -> session-40b727a2-...
direct:<tencent_82915D2CA67EAC313CFC29F587C18DBA5207@qq.com> -> session-ba766e40-...
```

Собственный ответ возвращается как **новое письмо** во входящие INBOX, его Message-ID не покрыт `seenMessageIds`,
поэтому он воспринимается как новое входящее сообщение от пользователя → создаётся новая сессия → снова автоответ → снова возврат.

Сейчас `seenMessageIds` содержит только 2 входящих ID:

```json
["<tencent_5046EC86310160D5E2CD4D513D246C00960A@qq.com>",
 "<tencent_EDC3D4864B69E72E35D30456231EE094C306@qq.com>"]
```

**Ключевой пробел: `rfc_message_id` исходящего ответа никогда не записывается в `seenMessageIds`.**

## 3. Направление исправления

1. **Подавление эха на исходящих**: после успешного ответа записать его собственный `rfc_message_id` в `seenMessageIds`.
2. **Определение по цепочке ссылок**: если `in_reply_to` / `references` входящего письма указывают на ответ, отправленный этой машиной, немедленно отбрасывать.
3. **Идемпотентность в рамках одного thread**: для одного исходного письма фиксировать «уже дан автоответ», запрещая второй автоответ.
4. **Распознавание по признаку**: тело ответа содержит префикс `(OpenAI/<model>) Ответ:`, что может служить одним из признаков эха.

## 4. Сопутствующий дефект: утечка служебной речи о внутреннем процессе во внешнее письмо

Письмо №2 (16:31:45, `msg_ZVvS1pi73KY_kJ-W-iG9ZRwt`) отправило получателю дословную служебную речь о внутреннем процессе Agent:

```
I'll check what email capability exists in this environment before replying.
This workspace has an agent-mail channel. Let me read its protocol and runtime to reply correctly.
The `c3h3-dsh-im` project has an agent-mail channel. Let me find the stored credentials and the send path.
I have the transport. Now let me find the stored credentials for this mailbox.
Credentials live in a token-config store. Let me locate that store and the mailbox config.
I have the mailbox credentials and protocol. Let me verify the account identity before replying.
```

То есть «пошаговое размышление / речь о процессе» было доставлено как тело письма.

**Правило: тело ответа должно содержать только финальный ответ для пользователя**, оно не должно включать рассуждения о вызовах инструментов, имена учётных данных
(например `DSH_EMAIL_PASSWORD_...`), локальные пути, внутреннюю информацию о сессиях/проектах.

## 5. Памятка по интерфейсу отправки (проверено, работает)

- Ответ: `POST https://api.agent.qq.com/v1/aliases/{alias_id}/messages/{message_id}/reply`
  тело `{body, body_format, reply_all}`
- Новая отправка: `POST .../messages/send`, тело `{to:[{email}], subject, body, body_format}`
- Обязательно `Authorization: Bearer <token>` и UA
  `agently-cli/1.0.15 (windows/amd64; agent/workbuddy)` (неверный UA отклоняется как `unsupported client`)
- Токен хранится в `~/.dsh/.credentials.yaml` в
  `DSH_EMAIL_PASSWORD_9B295EF4019BFD69361B3151`, значение в JSON: `{address, accessToken, refreshToken}`
- scopes: `alias:read mail:delete mail:read mail:send`
- Ограничение скорости: **10 req/min, 200 req/hour, daily_send_quota 50**, при превышении возвращается `429 Too Many Requests`
  (при отладке ограничение легко срабатывает, соблюдайте backoff)

## 6. Итог работы за этот раз (2026-09-17T16:54Z)

- Исходному тестовому письму `msg_ZeEFYmcJjp5YkqzTSjOnqwPOH8DcXtJtrPWHrWP2xqb0gg` отправлен **один чистый ответ**:
  - Интерфейс: `POST /v1/aliases/{aid}/messages/{id}/reply`
  - При первом вызове вернулось `428 CONFIRMATION_REQUIRED`, после повторной отправки с `confirmation_token` — **200 `{queued:true}`**
  - Попало в Sent: `msg_EoC_RKfrl3OAD95DxPE9aZBYSyF-8fYY_yPj_Jqm9jpnfw` @ 16:54:19Z
  - Тело содержало только вывод и адреса почт обеих сторон, **без** какой-либо речи о процессе/имён учётных данных
- **Примечание**: `CONFIRMATION_REQUIRED` — это штатное двухшаговое подтверждение отправки, а не ошибка;
  реализация отправки должна автоматически повторять с токеном (`#sendWithConfirmation` в `agent-mail.mjs` это уже обрабатывает).

### Пока не исправлено
Первопричина самовозбуждающегося цикла (§2/§3) — **код не изменён**, только зафиксировано. Если эта почта продолжит получать автоответы,
это будет повторять возврат эха и расходовать `daily_send_quota 50`. Рекомендуется в первую очередь реализовать «подавление эха по исходящему Message-ID».

---

# Корректировка (2026-09-18): цикл исправлен, текущий сбой — истечение срока OAuth

> Выводы §2/§3 этого документа **устарели**. Актуальная проверка исправляет их следующим образом.

## A. Исправление эхо-цикла реализовано

Коммит `8f93edc` «fix(email): de-duplicate on the message id, not only the cursor»
превратил **множество просмотренных** (ключ — RFC Message-ID, `state.hasSeen` / `markSeen`) в настоящего защитника
доставки, больше не зависящего от курсора. Строка около 449 в `email-runtime.mjs` пропускает письма с уже известным Message-ID.
Проверка: в `state.json` теперь 16 записей `seenMessageIds`.

**Вывод: самовозбуждающийся цикл больше не является текущим блокирующим фактором.**

## B. Текущий реальный сбой: и access token, и refresh token истекли

Прямая проверка (2026-09-18):

| Запрос | Результат |
|------|------|
| `GET https://api.agent.qq.com/v1/me` (с сохранённым accessToken) | **HTTP 401** `{"error":{"code":"AUTHENTICATION_REQUIRED","message":"Invalid or expired access token"}}` |
| `POST https://auth.agent.qq.com/oauth/token` (`grant_type=refresh_token`) | **HTTP 401** `{"err_code":-21653,"error":"invalid_grant","error_description":"refresh token is invalid or expired, please re-authenticate"}` |

Оба токена недействительны одновременно, поэтому транспортный слой **не может восстановиться сам**: `#request()` при 401
один раз обновляет и повторяет, но само обновление отклоняется, и каждый вызов завершается fail-closed.

## C. `Execution failed: MultipleInvalid` — это следствие, а не первопричина

`MultipleInvalid` — это ошибка валидации **нескольких полей** в стиле cerberus, выбрасываемая серверным стеком Agent Mail / QQ.
В дереве исходников `c3h3-dsh-im` она **полностью отсутствует** (проверено grep по `src/`, `plugin-src/`, `test/`, ноль совпадений).
Это конверт, который сервер возвращает при отклонении ответа Agent, и он представляется агенту как текст сбоя данного хода.

## D. Правильное действие: повторная авторизация через QR device flow

Процесс уже реализован, менять код не нужно:

- `startAgentMailDeviceFlow()` → `POST https://auth.agent.qq.com/oauth/device?func=1`
  возвращает `poll_url` / `browser_url` / `input_code` / `expires_in`
- `pollAgentMailDeviceFlow({ pollUrl })` опрашивает до `status === 'authorized'`
- Записанный токен возвращается в `DSH_EMAIL_PASSWORD_9B295EF4019BFD69361B3151`

**Пользователь обязан отсканировать QR через WeChat**, полностью без участия человека это не сделать.

Примечание: `poll.mjs` зависит от `/tmp/agent-mail-pending.json`, а песочница очищает `/tmp` между вызовами инструментов,
поэтому этот процесс должен выполняться **непрерывно в один шаг**: запуск device flow → запись pending-файла → показ QR-кода → опрос.

## E. Смежная неисправленная проблема (бывший §4, всё ещё актуальна)

«Утечка служебной речи о внутреннем процессе во внешнее письмо» — это **отдельная** проблема качества. Правило не меняется: тело ответа **должно содержать только**
финальный ответ для пользователя — без рассуждений о вызовах инструментов, имён учётных данных (например `DSH_EMAIL_PASSWORD_...`),
локальных путей, внутренних идентификаторов сессий/проектов.