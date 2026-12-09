import assert from 'node:assert/strict';
import test from 'node:test';

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TestRenderer from 'react-test-renderer';

import {
  ACCESS_CHANNEL_DEFINITIONS,
  ACCESS_POLICY_ENDPOINT,
} from '../plugin-src/client/access-policy-settings.js';
import {
  BOT_SETTINGS_TABS,
  DELIVERY_CHANNEL_DEFINITIONS,
  DELIVERY_ENDPOINTS,
  DELIVERY_RPC_CHANNEL,
  DeliveryTargetSettingsPage,
  TELEGRAM_BOT_SETTINGS_TABS,
  botSettingsTabsForChannel,
} from '../plugin-src/client/delivery-settings.js';
import { en, setImTranslator } from '../plugin-src/client/i18n.js';
import { SlackAccountCard } from '../plugin-src/client/channels/slack/index.js';
import { TelegramAccountCard } from '../plugin-src/client/channels/telegram/index.js';
import { DiscordAccountCard } from '../plugin-src/client/channels/discord/index.js';
import { WhatsappAccountCard } from '../plugin-src/client/channels/whatsapp/index.js';
import { IMessageAccountCard } from '../plugin-src/client/channels/imessage/index.js';
import { IMSettingsTab } from '../plugin-src/client/index.js';
import { BotSettingsContext } from '../plugin-src/client/channel-card-meta.js';

const { act, create } = TestRenderer;

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node?.props?.children ?? '');
}

function button(root, label) {
  return root.findAllByType('button').find((entry) => textOf(entry) === label);
}

function accessHelpButtons(root) {
  return root.findAll((entry) => entry.type === 'button'
    && String(entry.props['aria-label'] ?? '').endsWith('查看访问权限说明'));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function mount(t, props) {
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(DeliveryTargetSettingsPage, {
      accessRpcCall: async () => ({ ok: true, value: { bots: [props.account] } }),
      ...props,
    }));
    await flush();
  });
  // These cases exercise delivery and its sibling tabs; General is the entry tab.
  await act(async () => {
    renderer.root.findByProps({ id: 'dim-bot-settings-delivery-tab' }).props.onClick();
    await flush();
  });
  t.after(async () => {
    await act(async () => {
      renderer.unmount();
      await flush();
    });
  });
  return renderer;
}

const connectedAccount = Object.freeze({
  botId: 'bot_main_01',
  botName: '通知机器人',
  connected: true,
  accessPolicy: Object.freeze({
    direct: Object.freeze({
      mode: 'open',
      open: Object.freeze({
        defaultCanExecuteCommands: true,
        commandPermissionOverrides: Object.freeze([]),
      }),
      allowlist: Object.freeze({ users: Object.freeze([]) }),
    }),
    group: Object.freeze({
      mode: 'open',
      open: Object.freeze({
        defaultCanExecuteCommands: false,
        commandPermissionOverrides: Object.freeze([]),
      }),
      allowlist: Object.freeze({ users: Object.freeze([]) }),
    }),
  }),
});

test('delivery settings define the supported IM and email channel routes', () => {
  assert.deepEqual(BOT_SETTINGS_TABS, [
    { id: 'general', label: '通用' },
    { id: 'delivery', label: '投递设置' },
    { id: 'ds-bot', label: '绑定 DS Bot' },
    { id: 'access', label: '访问设置' },
  ]);
  assert.deepEqual(TELEGRAM_BOT_SETTINGS_TABS, [
    { id: 'general', label: '通用' },
    { id: 'delivery', label: '投递设置' },
    { id: 'ds-bot', label: '绑定 DS Bot' },
    { id: 'access', label: '访问设置' },
    { id: 'groups', label: '机器人群聊行为' },
  ]);
  assert.equal(botSettingsTabsForChannel('slack'), BOT_SETTINGS_TABS);
  assert.equal(botSettingsTabsForChannel('discord'), BOT_SETTINGS_TABS);
  assert.equal(botSettingsTabsForChannel('telegram'), TELEGRAM_BOT_SETTINGS_TABS);
  assert.equal(DELIVERY_RPC_CHANNEL, '/dsh-im-delivery');
  assert.deepEqual(Object.keys(DELIVERY_CHANNEL_DEFINITIONS), [
    'slack', 'telegram', 'discord', 'whatsapp', 'imessage', 'email',
  ]);
  assert.deepEqual(
    DELIVERY_CHANNEL_DEFINITIONS.slack.fields.conversation.map((field) => field.key),
    ['channelId'],
  );
  assert.deepEqual(
    DELIVERY_CHANNEL_DEFINITIONS.slack.fields.thread.map((field) => field.key),
    ['channelId', 'threadTs'],
  );
  assert.deepEqual(
    DELIVERY_CHANNEL_DEFINITIONS.telegram.fields.topic.map((field) => field.key),
    ['chatId', 'messageThreadId'],
  );
  assert.equal('office' in DELIVERY_CHANNEL_DEFINITIONS, false);
  // 邮箱使用独立的发件人设置，不在共享访问策略表单中。
  assert.deepEqual(
    Object.keys(ACCESS_CHANNEL_DEFINITIONS),
    Object.keys(DELIVERY_CHANNEL_DEFINITIONS).filter((channel) => channel !== 'email'),
  );
  assert.equal(ACCESS_CHANNEL_DEFINITIONS.imessage.groupSupported, false);
});

test('robot card settings toggle expands in place and more settings preserves the bot scope', () => {
  const account = {
    botId: 'bot_card_01',
    connected: true,
    state: 'connected',
    bot: {
      name: '机器人',
      idMasked: 'id••01',
      username: 'robot',
      appIdMasked: 'app••01',
      accountIdMasked: 'account••01',
      clientIdMasked: 'client••01',
    },
    health: { lastCheckedAt: null, summary: '运行正常' },
    workspace: null,
  };
  const cards = [
    ['slack', SlackAccountCard, { account }],
    ['telegram', TelegramAccountCard, { account }],
    ['discord', DiscordAccountCard, { account }],
    ['whatsapp', WhatsappAccountCard, { account }],
    ['imessage', IMessageAccountCard, { account }],
  ];

  for (const [channel, Card, props] of cards) {
    const markup = renderToStaticMarkup(React.createElement(Card, props));
    assert.equal((markup.match(/aria-label="更多机器人设置"/g) ?? []).length, 1);
    assert.match(markup, /class="dim-botCardTools"/);
    assert.match(markup, new RegExp(`data-delivery-channel="${channel}"`));
    assert.match(markup, /aria-label="展开该账号的设置" aria-expanded="false"/);
    let renderer;
    const opened = [];
    act(() => { renderer = create(React.createElement(BotSettingsContext.Provider, {
      value: { openBotSettings: (value) => opened.push(value) },
    }, React.createElement(Card, props))); });
    try {
      const header = renderer.root.findByProps({ className: 'dim-collapsibleHead' });
      const tools = header.findByProps({ className: 'dim-botCardTools' });
      const toggle = tools.findByType('button');
      const healthBefore = textOf(tools.findByProps({ className: 'dim-botHealthGroup' }));
      assert.equal(textOf(toggle), '', `${channel}: the entry has no visible settings label`);
      assert.equal(header.findAllByProps({ 'aria-label': '更多机器人设置' }).length, 0);
      assert.equal(toggle.props['aria-controls'], renderer.root.findByProps({ className: 'dim-collapsibleBody' }).props.id);
      let stopped = false;
      act(() => toggle.props.onClick({ stopPropagation() { stopped = true; } }));
      assert.ok(stopped, `${channel}: the button must not also toggle the header`);
      assert.equal(toggle.props['aria-expanded'], 'true');
      assert.equal(opened.length, 0, `${channel}: expanding must not navigate away`);
      assert.equal(textOf(tools.findByProps({ className: 'dim-botHealthGroup' })), healthBefore);
      const toolbar = renderer.root.findByProps({ className: 'dim-accountSettingsHeader' });
      const more = toolbar.findByProps({ 'aria-label': '更多机器人设置' });
      assert.equal(textOf(more), '更多设置');
      act(() => more.props.onClick());
      assert.equal(opened.length, 1);
      assert.equal(opened[0].channel, channel);
      assert.equal(opened[0].botId, account.botId);
      assert.equal(renderer.root.findAllByProps({ 'aria-label': '语音交互开关' }).length, 0);
      act(() => toggle.props.onClick({ stopPropagation() {} }));
      assert.equal(toggle.props['aria-expanded'], 'false');
    } finally {
      act(() => renderer.unmount());
    }
  }
});

test('expanded card more settings opens a bot-scoped page and returns in place', async (t) => {
  const previousWindow = globalThis.window;
  globalThis.window = {
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout() { return 1; },
    clearTimeout() {},
    requestAnimationFrame(callback) { callback(); return 1; },
    cancelAnimationFrame() {},
  };
  const bot = {
    botId: 'tg_stable_bot',
    connected: true,
    configured: true,
    state: 'connected',
    bot: { name: 'Telegram 通知助手', accountIdMasked: 'tg••01' },
    health: { status: 'healthy', summary: 'Telegram 连接正常', lastCheckedAt: Date.now() },
    accessPolicy: connectedAccount.accessPolicy,
  };
  const deliveryCalls = [];
  const renderer = await (async () => {
    let mounted;
    await act(async () => {
      mounted = create(React.createElement(IMSettingsTab, {
        browserLocation: { href: 'http://localhost:9527/settings' },
        telegramRpcCall: async (endpoint) => {
          assert.equal(endpoint, 'connection.status');
          return { ok: true, value: { revision: 1, bots: [bot] } };
        },
        deliveryRpcCall: async (endpoint, payload) => {
          deliveryCalls.push({ endpoint, payload });
          return { ok: true, value: { targets: [] } };
        },
        updateRpcCall: async () => ({
          ok: true,
          value: { runningVersion: '4.0.1', canInstall: false },
        }),
      }));
      await flush();
    });
    return mounted;
  })();
  t.after(async () => {
    await act(async () => { renderer.unmount(); await flush(); });
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });

  await act(async () => {
    renderer.root.findByProps({ id: 'dim-tab-telegram' }).props.onClick();
    await flush();
  });
  const card = renderer.root.findByProps({ 'data-bot-id': 'tg_stable_bot' });
  act(() => card.findByProps({ 'aria-label': '展开该账号的设置' }).props.onClick({ stopPropagation() {} }));
  await act(async () => {
    card.findByProps({ 'aria-label': '更多机器人设置' }).props.onClick();
    await flush();
  });
  const page = renderer.root.findByProps({ className: 'dim-deliveryPage' });
  assert.match(page.props['aria-label'], /Telegram 通知助手/);
  assert.doesNotMatch(textOf(page), /调用标识/);
  assert.equal(
    page.findByProps({ className: 'dim-deliveryHeader' }).findAllByType('h2').length,
    0,
  );
  const settingsTabs = page.findAllByProps({ role: 'tab' });
  assert.deepEqual(settingsTabs.map(textOf), ['通用', '投递设置', '绑定 DS Bot', '访问设置', '机器人群聊行为']);
  const settingsTab = settingsTabs[0];
  const settingsPanel = page.findByProps({ role: 'tabpanel' });
  assert.equal(textOf(settingsTab), '通用');
  assert.equal(settingsTab.props['aria-selected'], true);
  assert.equal(settingsTab.props.tabIndex, 0);
  assert.equal(settingsTab.props['aria-controls'], settingsPanel.props.id);
  assert.equal(settingsPanel.props['aria-labelledby'], settingsTab.props.id);
  assert.ok(settingsPanel.findByProps({ className: 'dim-botGeneralSettings' }));
  assert.equal(settingsPanel.findByType('select').props.value, 'queue');
  assert.equal(settingsPanel.findByType('select').props.disabled, false);
  await act(async () => {
    button(page, '投递设置').props.onClick();
    await flush();
  });
  const deliveryPanel = page.findByProps({ role: 'tabpanel' });
  const identity = deliveryPanel.findByProps({ className: 'dim-deliveryIdentity' });
  assert.ok(identity);
  assert.ok(deliveryPanel.findByProps({ className: 'dim-deliveryTargets' }));
  assert.equal(page.findByProps({ className: 'dim-botSettingsTabsBar' }).findAllByType('a').length, 0);
  assert.equal(
    textOf(identity.findByType('h2')),
    'Telegram 通知助手',
  );
  const docsLink = identity.findByProps({ className: 'dim-deliveryDocsLink' });
  assert.equal(textOf(docsLink), '使用文档↗');
  assert.equal(
    docsLink.props.href,
    'https://github.com/xmanrui/dsh-im/blob/main/PROACTIVE_DELIVERY.md',
  );
  assert.equal(docsLink.props.target, '_blank');
  assert.equal(docsLink.props.rel, 'noopener noreferrer');
  assert.equal(page.findByType('code').props.children, 'tg_stable_bot');
  assert.deepEqual(deliveryCalls, [{
    endpoint: DELIVERY_ENDPOINTS.list,
    payload: { botId: 'tg_stable_bot' },
  }]);

  await act(async () => {
    button(page, '← 返回机器人列表').props.onClick();
    await flush();
  });
  assert.ok(renderer.root.findByProps({ 'data-bot-id': 'tg_stable_bot' }));
  assert.equal(renderer.root.findByProps({ id: 'dim-tab-telegram' }).props['aria-selected'], true);
});

test('access settings preserve independent mode drafts and save direct and group atomically', async (t) => {
  const calls = [];
  const renderer = await mount(t, {
    channel: 'whatsapp',
    account: connectedAccount,
    rpcCall: async (endpoint) => {
      assert.equal(endpoint, DELIVERY_ENDPOINTS.list);
      return { ok: true, value: { targets: [] } };
    },
    accessRpcCall: async (endpoint, payload) => {
      if (endpoint === 'connection.status') {
        return { ok: true, value: { bots: [connectedAccount] } };
      }
      calls.push({ endpoint, payload });
      return {
        ok: true,
        value: { bots: [{ botId: connectedAccount.botId, accessPolicy: payload.policy }] },
      };
    },
    onBack() {},
  });

  assert.equal(accessHelpButtons(renderer.root).length, 0);
  await act(async () => {
    button(renderer.root, '访问设置').props.onClick();
    await flush();
  });

  // The shared tab set; WhatsApp adds no channel-specific tabs.
  assert.equal(renderer.root.findAllByProps({ role: 'tab' }).length, 4);
  assert.equal(renderer.root.findAllByProps({ className: 'dim-accessScene' }).length, 2);
  assert.equal(renderer.root.findAllByProps({ className: 'dim-accessOwnerNotice' }).length, 0);
  assert.equal(accessHelpButtons(renderer.root).length, 2);
  for (const [scene, title] of [['direct', '私聊'], ['group', '群聊']]) {
    const sceneEditor = renderer.root.findByProps({ 'data-scene': scene });
    assert.equal(sceneEditor.props['aria-label'], title);
    const accessHelpButton = sceneEditor.findByProps({
      'aria-label': `${title} 查看访问权限说明`,
    });
    const accessHelpTooltip = sceneEditor.findByProps({
      className: 'dim-channelTooltip dim-accessHelpTooltip',
    });
    assert.equal(accessHelpTooltip.props.role, 'tooltip');
    assert.equal(accessHelpButton.props['aria-describedby'], accessHelpTooltip.props.id);
    assert.match(textOf(accessHelpTooltip), /已由接入流程确认的所有者可以访问并执行命令/);
    assert.match(textOf(accessHelpTooltip), /未识别到所有者身份时，按本页访问设置执行/);
  }
  assert.equal(accessHelpButtons(renderer.root.findByProps({ className: 'dim-accessActions' })).length, 0);
  assert.equal(accessHelpButtons(renderer.root.findByProps({ role: 'tablist' })).length, 0);
  assert.match(
    textOf(renderer.root.findByProps({ 'data-scene': 'direct' })),
    /命令权限例外/,
  );
  await act(async () => {
    const direct = renderer.root.findByProps({ 'data-scene': 'direct' });
    const addUser = direct.findByProps({ 'aria-label': '私聊 新增用户' });
    assert.equal(addUser.props.title, '新增用户');
    assert.match(addUser.props.className, /dim-accessAddUser/);
    assert.equal(textOf(addUser), '+');
    addUser.props.onClick();
    await flush();
  });
  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '私聊 WhatsApp 电话号码或 JID 1' }).props.onChange({
      target: { value: '  8613800000001  ' },
    });
    renderer.root.findByProps({ 'aria-label': '群聊 默认命令权限' }).props.onChange({
      target: { value: 'allow' },
    });
    await flush();
  });

  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '私聊 访问模式' }).props.onChange({
      target: { value: 'allowlist' },
    });
    await flush();
  });
  const directAllowlistHelp = renderer.root.findByProps({
    'aria-label': '私聊 查看白名单说明',
  });
  const directAllowlistTooltip = renderer.root.findByProps({
    className: 'dim-channelTooltip dim-accessEmptyAllowlistTooltip',
  });
  assert.equal(directAllowlistTooltip.props.role, 'tooltip');
  assert.equal(directAllowlistHelp.props['aria-describedby'], directAllowlistTooltip.props.id);
  assert.equal(
    textOf(directAllowlistTooltip),
    '当前没有白名单用户，保存后普通用户将无法使用机器人。',
  );
  assert.equal(renderer.root.findAllByProps({ className: 'dim-accessWarning' }).length, 0);
  assert.match(
    textOf(renderer.root.findByProps({ 'data-scene': 'direct' })),
    /白名单用户/,
  );
  assert.equal(
    renderer.root.findAllByProps({ 'aria-label': '私聊 默认命令权限' }).length,
    0,
  );

  await act(async () => {
    const direct = renderer.root.findByProps({ 'data-scene': 'direct' });
    direct.findByProps({ 'aria-label': '私聊 新增用户' }).props.onClick();
    await flush();
  });
  assert.equal(
    renderer.root.findAllByProps({ 'aria-label': '私聊 查看白名单说明' }).length,
    0,
  );
  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '群聊 访问模式' }).props.onChange({
      target: { value: 'allowlist' },
    });
    await flush();
  });
  assert.ok(renderer.root.findByProps({ 'aria-label': '群聊 查看白名单说明' }));
  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '群聊 访问模式' }).props.onChange({
      target: { value: 'open' },
    });
    await flush();
  });
  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '私聊 WhatsApp 电话号码或 JID 1' }).props.onChange({
      target: { value: '  8613800000002  ' },
    });
    await flush();
  });
  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '私聊 用户 1 命令权限' }).props.onChange({
      target: { value: 'allow' },
    });
    await flush();
  });

  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '私聊 访问模式' }).props.onChange({
      target: { value: 'open' },
    });
    await flush();
  });
  assert.equal(
    renderer.root.findByProps({ 'aria-label': '私聊 WhatsApp 电话号码或 JID 1' }).props.value,
    '  8613800000001  ',
  );
  assert.equal(
    renderer.root.findByProps({ 'aria-label': '私聊 用户 1 命令权限' }).props.value,
    'deny',
  );
  assert.equal(
    renderer.root.findByProps({ 'aria-label': '私聊 默认命令权限' }).props.value,
    'allow',
  );

  await act(async () => {
    renderer.root.findByProps({ 'aria-label': '私聊 访问模式' }).props.onChange({
      target: { value: 'allowlist' },
    });
    await flush();
  });
  assert.equal(
    renderer.root.findByProps({ 'aria-label': '私聊 WhatsApp 电话号码或 JID 1' }).props.value,
    '  8613800000002  ',
  );
  assert.equal(
    renderer.root.findByProps({ 'aria-label': '私聊 用户 1 命令权限' }).props.value,
    'allow',
  );

  await act(async () => {
    renderer.root.findByProps({ className: 'dim-accessPage' }).props.onSubmit({
      preventDefault() {},
    });
    await flush();
  });

  assert.deepEqual(calls, [{
    endpoint: ACCESS_POLICY_ENDPOINT,
    payload: {
      botId: connectedAccount.botId,
      policy: {
        direct: {
          mode: 'allowlist',
          open: {
            defaultCanExecuteCommands: true,
            commandPermissionOverrides: [{ id: '8613800000001', canExecuteCommands: false }],
          },
          allowlist: {
            users: [{ id: '8613800000002', canExecuteCommands: true }],
          },
        },
        group: {
          mode: 'open',
          open: {
            defaultCanExecuteCommands: true,
            commandPermissionOverrides: [],
          },
          allowlist: { users: [] },
        },
      },
    },
  }]);
  const feedback = renderer.root.findByProps({ className: 'dim-accessFeedback' });
  assert.match(textOf(feedback), /访问设置已保存/);
  assert.equal(feedback.props['data-tone'], 'success');
  assert.equal(feedback.props.role, 'status');

  await act(async () => {
    button(renderer.root, '投递设置').props.onClick();
    await flush();
  });
  assert.equal(accessHelpButtons(renderer.root).length, 0);
});

test('access settings keep a failed atomic save visible as an error', async (t) => {
  const renderer = await mount(t, {
    channel: 'whatsapp',
    account: connectedAccount,
    rpcCall: async () => ({ ok: true, value: { targets: [] } }),
    accessRpcCall: async () => ({
      ok: false,
      error: { code: 'access-policy-invalid', message: '这里需要填写用户的 ID，不能填写机器人自己的 ID。' },
    }),
    onBack() {},
  });

  await act(async () => {
    button(renderer.root, '访问设置').props.onClick();
    await flush();
  });
  await act(async () => {
    renderer.root.findByProps({ className: 'dim-accessPage' }).props.onSubmit({
      preventDefault() {},
    });
    await flush();
  });

  const feedback = renderer.root.findByProps({ className: 'dim-accessFeedback' });
  assert.equal(textOf(feedback), '这里需要填写用户的 ID，不能填写机器人自己的 ID。');
  assert.equal(feedback.props['data-tone'], 'error');
  assert.equal(feedback.props.role, 'alert');
});

test('iMessage keeps the shared access page but disables its unsupported group section', async (t) => {
  const renderer = await mount(t, {
    channel: 'imessage',
    account: { ...connectedAccount, botId: 'im_access_01' },
    rpcCall: async () => ({ ok: true, value: { targets: [] } }),
    accessRpcCall: async () => {
      throw new Error('save should not run in this rendering test');
    },
    onBack() {},
  });
  await act(async () => {
    button(renderer.root, '访问设置').props.onClick();
    await flush();
  });

  const group = renderer.root.findByProps({ 'data-scene': 'group' });
  assert.equal(group.props.disabled, true);
  assert.match(textOf(group), /当前渠道不支持群聊/);
  assert.equal(group.findAllByType('select').length, 0);
  assert.ok(renderer.root.findByProps({ 'data-scene': 'direct' }));
});

test('new target waits for saved targets before generating aliases or checking duplicates', async (t) => {
  const pending = deferred();
  const renderer = await mount(t, {
    channel: 'telegram',
    account: connectedAccount,
    rpcCall: async (endpoint) => {
      assert.equal(endpoint, DELIVERY_ENDPOINTS.list);
      return pending.promise;
    },
    onBack() {},
  });

  assert.equal(button(renderer.root, '新建目标').props.disabled, true);

  await act(async () => {
    pending.resolve({ ok: true, value: { targets: [] } });
    await flush();
  });

  assert.equal(button(renderer.root, '新建目标').props.disabled, false);
});

test('each saved target tests only its own botId and targetId and keeps row-local feedback', async (t) => {
  const pending = deferred();
  const calls = [];
  const targets = [
    { targetId: 'daily-report', name: '日报群', kind: 'chat', route: { chatId: '-1001234567890' } },
    { targetId: 'oncall', name: '值班同学', kind: 'topic', route: { chatId: '-1001234567890', messageThreadId: 42 } },
  ];
  const rpcCall = async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === DELIVERY_ENDPOINTS.list) return { ok: true, value: { targets } };
    if (endpoint === DELIVERY_ENDPOINTS.test) return pending.promise;
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });
  const first = renderer.root.findByProps({ 'data-target-id': 'daily-report' });
  const second = renderer.root.findByProps({ 'data-target-id': 'oncall' });

  await act(async () => {
    first.findByProps({ 'aria-label': '测试投递目标' }).props.onClick();
    await flush();
  });
  assert.ok(first.findAllByType('button').some((entry) => textOf(entry) === '测试中…'));
  assert.ok(second.findAllByType('button').some((entry) => textOf(entry) === '测试'));
  assert.deepEqual(calls.at(-1), {
    endpoint: DELIVERY_ENDPOINTS.test,
    payload: { botId: 'bot_main_01', targetId: 'daily-report' },
  });

  pending.resolve({ ok: true, value: { sent: true } });
  await act(async () => { await flush(); });
  assert.match(textOf(first), /测试消息已发送，请到目标会话确认。/);
  assert.doesNotMatch(textOf(second), /测试消息已发送/);

  await act(async () => {
    renderer.update(React.createElement(DeliveryTargetSettingsPage, {
      channel: 'telegram',
      account: { ...connectedAccount, connected: false },
      rpcCall,
      onBack() {},
    }));
    await flush();
  });
  for (const row of renderer.root.findAllByProps({ className: 'dim-targetRow' })) {
    assert.equal(row.findByProps({ 'aria-label': '测试投递目标' }).props.disabled, true);
  }
});

test('saved private targets toggle Session sync while unavailable targets stay disabled', async (t) => {
  const calls = [];
  let targets = [{
    targetId: 'alice',
    name: 'Alice',
    kind: 'chat',
    route: { chatId: '123456789' },
    sessionSync: { enabled: false, state: 'off' },
  }, {
    targetId: 'group',
    name: '项目群',
    kind: 'chat',
    route: { chatId: '-1009876543210' },
    sessionSync: { enabled: false, state: 'unavailable' },
  }];
  const rpcCall = async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === DELIVERY_ENDPOINTS.list) {
      return { ok: true, value: { targets: structuredClone(targets) } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.sessionSync) {
      targets = targets.map((target) => target.targetId === payload.targetId
        ? { ...target, sessionSync: { enabled: payload.enabled, state: payload.enabled ? 'active' : 'off' } }
        : target);
      return { ok: true, value: targets[0].sessionSync };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });
  let privateRow = renderer.root.findByProps({ 'data-target-id': 'alice' });
  const groupRow = renderer.root.findByProps({ 'data-target-id': 'group' });
  const privateToggle = privateRow.findByProps({ 'aria-label': '会话双向同步' });
  assert.equal(privateToggle.props.checked, false);
  assert.equal(privateToggle.props.disabled, false);
  assert.match(textOf(privateRow), /关闭时不发送 DSH 会话消息/);
  assert.equal(groupRow.findByProps({ 'aria-label': '会话双向同步' }).props.disabled, true);

  await act(async () => {
    privateToggle.props.onChange({ target: { checked: true } });
    await flush();
    await flush();
  });
  assert.deepEqual(calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.sessionSync), {
    endpoint: DELIVERY_ENDPOINTS.sessionSync,
    payload: { botId: 'bot_main_01', targetId: 'alice', enabled: true },
  });
  privateRow = renderer.root.findByProps({ 'data-target-id': 'alice' });
  assert.equal(privateRow.findByProps({ 'aria-label': '会话双向同步' }).props.checked, true);
  assert.match(textOf(privateRow), /自动跟随该私聊的当前会话/);

  await act(async () => { button(privateRow, '编辑').props.onClick(); });
  assert.match(textOf(renderer.root.findByType('form')), /修改接收位置会关闭会话双向同步/);
});

test('new target defaults to recent conversations and selection creates an editable unsaved draft', async (t) => {
  const calls = [];
  let targets = [
    { targetId: 'user-1', name: '值班同学', kind: 'chat', route: { chatId: '-100111222333' } },
  ];
  const suggestions = [
    { kind: 'chat', route: { chatId: '-100111222333' } },
    { kind: 'chat', route: { chatId: '-100444555666' } },
    { kind: 'topic', route: { chatId: '-100777888999', messageThreadId: 42 } },
  ];
  const rpcCall = async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === DELIVERY_ENDPOINTS.list) {
      return { ok: true, value: { targets: structuredClone(targets) } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return { ok: true, value: { suggestions: structuredClone(suggestions) } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.test) {
      return { ok: true, value: { sent: true } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.create) {
      targets = [...targets, structuredClone(payload.target)];
      return { ok: true, value: structuredClone(payload.target) };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });

  await act(async () => {
    button(renderer.root, '新建目标').props.onClick();
    await flush();
  });
  assert.deepEqual(calls.at(-1), {
    endpoint: DELIVERY_ENDPOINTS.listSuggestions,
    payload: { botId: 'bot_main_01' },
  });
  const picker = renderer.root.findByProps({ 'aria-label': '从已聊过的会话选择' });
  const nameButtons = picker.findAllByProps({ className: 'dim-targetSuggestionName' });
  assert.equal(nameButtons.length, 3);
  const existing = nameButtons.find((option) => textOf(option).includes('-1001…2333'));
  assert.equal(existing.props.disabled, true);
  assert.match(textOf(existing), /已添加/);
  assert.doesNotMatch(textOf(picker), /-100111222333|-100444555666|-100777888999/);

  await act(async () => {
    nameButtons.find((option) => textOf(option).includes('-1007')).props.onClick();
  });
  let form = renderer.root.findByType('form');
  const groupTargetId = form.findByProps({ name: 'targetId' }).props.value;
  assert.match(groupTargetId, /^tgt_[0-9a-f]{16}$/);
  assert.equal(form.findByProps({ name: 'targetId' }).props.readOnly, false);
  assert.equal(form.findByProps({ name: 'kind' }).props.value, 'topic');
  assert.equal(form.findByProps({ name: 'chatId' }).props.value, '-100777888999');
  assert.match(form.findByProps({ name: 'name' }).props.value, /^话题 · -1007/);
  assert.equal(calls.some((call) => call.endpoint === DELIVERY_ENDPOINTS.create), false);

  await act(async () => {
    form.findByProps({ name: 'chatId' }).props.onChange({ target: { value: '-100000000001' } });
  });
  form = renderer.root.findByType('form');
  assert.ok(button(form, '测试'));
  await act(async () => {
    button(form, '测试').props.onClick();
    await flush();
  });
  assert.deepEqual(calls.at(-1), {
    endpoint: DELIVERY_ENDPOINTS.test,
    payload: {
      botId: 'bot_main_01',
      target: { kind: 'topic', route: { chatId: '-100000000001', messageThreadId: 42 } },
    },
  });
  assert.equal(calls.some((call) => (
    call.endpoint === DELIVERY_ENDPOINTS.create || call.endpoint === DELIVERY_ENDPOINTS.update
  )), false);
  assert.match(textOf(renderer.root.findByType('form')), /测试消息已发送，请到目标会话确认。/);

  await act(async () => { button(renderer.root, '取消').props.onClick(); });
  const nextButtons = renderer.root
    .findByProps({ 'aria-label': '从已聊过的会话选择' })
    .findAllByProps({ className: 'dim-targetSuggestionName' });
  await act(async () => {
    nextButtons.find((option) => textOf(option).includes('-1004')).props.onClick();
  });
  form = renderer.root.findByType('form');
  const userTargetId = form.findByProps({ name: 'targetId' }).props.value;
  assert.match(userTargetId, /^tgt_[0-9a-f]{16}$/);
  assert.notEqual(userTargetId, groupTargetId);
  assert.match(form.findByProps({ name: 'name' }).props.value, /^聊天 · -1004/);
  assert.equal(form.findByProps({ name: 'kind' }).props.value, 'chat');
  assert.equal(form.findByProps({ name: 'chatId' }).props.value, '-100444555666');
  const fallbackName = form.findByProps({ name: 'name' }).props.value;

  await act(async () => {
    form.findByProps({ name: 'targetId' }).props.onChange({ target: { value: 'project-chat' } });
  });
  await act(async () => {
    await form.props.onSubmit({ preventDefault() {} });
    await flush();
  });
  assert.deepEqual(calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.create), {
    endpoint: DELIVERY_ENDPOINTS.create,
    payload: {
      botId: 'bot_main_01',
      target: {
        targetId: 'project-chat',
        name: fallbackName,
        kind: 'chat',
        route: { chatId: '-100444555666' },
      },
    },
  });
});

test('recent conversation picker explains the empty state and refreshes on demand', async (t) => {
  const calls = [];
  const rpcCall = async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === DELIVERY_ENDPOINTS.list) return { ok: true, value: { targets: [] } };
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return { ok: true, value: { suggestions: [] } };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });

  await act(async () => {
    button(renderer.root, '新建目标').props.onClick();
    await flush();
  });
  assert.match(
    textOf(renderer.root.findByProps({ className: 'dim-targetSuggestions' })),
    /先在对应平台与机器人聊一条消息，再刷新。/,
  );
  assert.ok(button(renderer.root, '手动填写（高级）'));
  await act(async () => {
    button(renderer.root, '刷新').props.onClick();
    await flush();
  });
  assert.equal(calls.filter((call) => call.endpoint === DELIVERY_ENDPOINTS.listSuggestions).length, 2);
});

test('email recipients can be entered, tested, and saved when conversation suggestions are empty', async (t) => {
  const calls = [];
  let targets = [];
  const botId = 'bot-email';
  const renderer = await mount(t, {
    channel: 'email',
    account: { ...connectedAccount, botId },
    rpcCall: async (endpoint, payload) => {
      calls.push({ endpoint, payload });
      if (endpoint === DELIVERY_ENDPOINTS.list) return { ok: true, value: { targets } };
      if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
        return { ok: true, value: { suggestions: [] } };
      }
      if (endpoint === DELIVERY_ENDPOINTS.test) return { ok: true, value: { sent: true } };
      if (endpoint === DELIVERY_ENDPOINTS.create) {
        targets = [payload.target];
        return { ok: true, value: payload.target };
      }
      throw new Error(`unexpected endpoint ${endpoint}`);
    },
    onBack() {},
  });
  await act(async () => {
    button(renderer.root, '新建目标').props.onClick();
    await flush();
  });
  await act(async () => {
    button(renderer.root, '手动填写（高级）').props.onClick();
    await flush();
  });
  const addressInput = renderer.root.findByProps({ name: 'address' });
  assert.equal(addressInput.props.inputMode, 'email');
  assert.equal(renderer.root.findByProps({ name: 'kind' }).props.value, 'user');
  await act(async () => {
    renderer.root.findByProps({ name: 'targetId' }).props.onChange({ target: { value: 'recipient' } });
    addressInput.props.onChange({ target: { value: ' user@example.com ' } });
    await flush();
  });
  await act(async () => {
    button(renderer.root, '测试').props.onClick();
    await flush();
  });
  assert.deepEqual(calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.test), {
    endpoint: DELIVERY_ENDPOINTS.test,
    payload: { botId, target: { kind: 'user', route: { address: 'user@example.com' } } },
  });
  await act(async () => {
    renderer.root.findByType('form').props.onSubmit({ preventDefault() {} });
    await flush();
  });
  assert.deepEqual(calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.create), {
    endpoint: DELIVERY_ENDPOINTS.create,
    payload: { botId, target: {
      targetId: 'recipient', kind: 'user', route: { address: 'user@example.com' },
    } },
  });
  assert.ok(renderer.root.findByProps({ 'data-target-id': 'recipient' }));
});

test('recent conversation names remain platform data in the English UI', async (t) => {
  setImTranslator((key) => en[key] ?? key);
  t.after(() => setImTranslator(null));
  const rpcCall = async (endpoint) => {
    if (endpoint === DELIVERY_ENDPOINTS.list) return { ok: true, value: { targets: [] } };
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return {
        ok: true,
        value: {
          suggestions: [{
            id: 'chat', name: '飞书项目群', kind: 'chat', route: { chatId: '-1001234567890' },
          }],
        },
      };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });

  await act(async () => {
    button(renderer.root, 'New target').props.onClick();
    await flush();
  });
  const picker = renderer.root.findByProps({ className: 'dim-targetSuggestions' });
  assert.match(textOf(picker), /飞书项目群/);
  assert.doesNotMatch(textOf(picker), /Feishu项目群/);
  assert.match(textOf(picker), /Choose from conversations/);
  const docsLink = renderer.root.findByProps({ className: 'dim-deliveryDocsLink' });
  assert.equal(textOf(docsLink), 'User guide↗');
  assert.equal(
    docsLink.props.href,
    'https://github.com/xmanrui/dsh-im/blob/main/PROACTIVE_DELIVERY.md',
  );
  assert.deepEqual(
    renderer.root.findAllByProps({ role: 'tab' }).map(textOf),
    ['General', 'Delivery settings', 'Bind DS Bot', 'Access settings', 'Bot in groups'],
  );
});

test('target create, edit, copy, and delete use the minimal RPC payloads', async (t) => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { async writeText(value) { copied.push(value); } } },
  });
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  });

  const calls = [];
  let targets = [];
  const rpcCall = async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === DELIVERY_ENDPOINTS.list) {
      return { ok: true, value: { targets: structuredClone(targets) } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return { ok: true, value: { suggestions: [] } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.test) {
      return { ok: true, value: { sent: true } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.create) {
      targets = [...targets, structuredClone(payload.target)];
      return { ok: true, value: structuredClone(payload.target) };
    }
    if (endpoint === DELIVERY_ENDPOINTS.update) {
      targets = targets.map((target) => target.targetId === payload.targetId
        ? { targetId: payload.targetId, ...structuredClone(payload.target) }
        : target);
      return { ok: true, value: targets[0] };
    }
    if (endpoint === DELIVERY_ENDPOINTS.delete) {
      targets = targets.filter((target) => target.targetId !== payload.targetId);
      return { ok: true, value: { deleted: true } };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });

  await act(async () => {
    button(renderer.root, '复制').props.onClick();
    await flush();
  });
  assert.equal(copied.at(-1), 'bot_main_01');

  await act(async () => {
    button(renderer.root, '新建目标').props.onClick();
    await flush();
  });
  assert.ok(renderer.root.findByProps({ 'aria-label': '从已聊过的会话选择' }));
  await act(async () => { button(renderer.root, '手动填写（高级）').props.onClick(); });
  let createForm = renderer.root.findByType('form');
  assert.ok(button(createForm, '测试'));
  assert.equal(button(createForm, '测试').props.disabled, true);
  assert.match(
    renderer.root.findByProps({ name: 'targetId' }).props.value,
    /^tgt_[0-9a-f]{16}$/,
  );
  await act(async () => {
    renderer.root.findByProps({ name: 'targetId' }).props.onChange({ target: { value: 'Ops:Topic@A' } });
    renderer.root.findByProps({ name: 'name' }).props.onChange({ target: { value: '告警话题' } });
    renderer.root.findByProps({ name: 'kind' }).props.onChange({ target: { value: 'topic' } });
  });
  await act(async () => {
    renderer.root.findByProps({ name: 'chatId' }).props.onChange({ target: { value: '-100123' } });
    renderer.root.findByProps({ name: 'messageThreadId' }).props.onChange({ target: { value: '42' } });
  });
  createForm = renderer.root.findByType('form');
  assert.equal(createForm.findByProps({ name: 'targetId' }).props.pattern, '[A-Za-z0-9._:@-]{1,128}');
  assert.equal(createForm.findByProps({ name: 'targetId' }).props.maxLength, 128);
  assert.equal(button(createForm, '测试').props.disabled, false);
  await act(async () => {
    button(createForm, '测试').props.onClick();
    await flush();
  });
  assert.deepEqual(calls.at(-1), {
    endpoint: DELIVERY_ENDPOINTS.test,
    payload: {
      botId: 'bot_main_01',
      target: {
        kind: 'topic',
        route: { chatId: '-100123', messageThreadId: 42 },
      },
    },
  });
  assert.equal(calls.some((call) => (
    call.endpoint === DELIVERY_ENDPOINTS.create || call.endpoint === DELIVERY_ENDPOINTS.update
  )), false);
  assert.match(textOf(renderer.root.findByType('form')), /测试消息已发送，请到目标会话确认。/);
  await act(async () => {
    await createForm.props.onSubmit({ preventDefault() {} });
    await flush();
  });
  assert.deepEqual(calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.create), {
    endpoint: DELIVERY_ENDPOINTS.create,
    payload: {
      botId: 'bot_main_01',
      target: {
        targetId: 'Ops:Topic@A',
        name: '告警话题',
        kind: 'topic',
        route: { chatId: '-100123', messageThreadId: 42 },
      },
    },
  });

  const row = () => renderer.root.findByProps({ 'data-target-id': 'Ops:Topic@A' });
  assert.match(textOf(row()), /告警话题/);
  assert.match(textOf(row()), /targetId: Ops:Topic@A/);
  assert.doesNotMatch(textOf(row()), /-100123/);
  const typeBadges = row().findByProps({ className: 'dim-targetTitle' }).findAllByType('span');
  assert.equal(typeBadges.length, 1);
  assert.equal(textOf(typeBadges[0]), '话题');
  await act(async () => {
    button(row(), '复制调用参数').props.onClick();
    await flush();
  });
  assert.equal(copied.at(-1), '{"botId":"bot_main_01","targetId":"Ops:Topic@A"}');

  await act(async () => { button(row(), '编辑').props.onClick(); });
  let editForm = renderer.root.findByType('form');
  assert.equal(editForm.findByProps({ name: 'targetId' }).props.readOnly, true);
  assert.ok(button(editForm, '测试'));
  await act(async () => {
    editForm.findByProps({ name: 'chatId' }).props.onChange({ target: { value: '-100999' } });
    editForm.findByProps({ name: 'messageThreadId' }).props.onChange({ target: { value: '77' } });
  });
  editForm = renderer.root.findByType('form');
  await act(async () => {
    button(editForm, '测试').props.onClick();
    await flush();
  });
  assert.deepEqual(calls.at(-1), {
    endpoint: DELIVERY_ENDPOINTS.test,
    payload: {
      botId: 'bot_main_01',
      target: {
        kind: 'topic',
        route: { chatId: '-100999', messageThreadId: 77 },
      },
    },
  });
  assert.equal(calls.filter((call) => call.endpoint === DELIVERY_ENDPOINTS.update).length, 0);
  assert.match(textOf(renderer.root.findByType('form')), /测试消息已发送，请到目标会话确认。/);
  await act(async () => {
    editForm.findByProps({ name: 'chatId' }).props.onChange({ target: { value: '-100123' } });
    editForm.findByProps({ name: 'messageThreadId' }).props.onChange({ target: { value: '42' } });
    editForm.findByProps({ name: 'name' }).props.onChange({ target: { value: '夜间告警' } });
  });
  editForm = renderer.root.findByType('form');
  await act(async () => {
    await editForm.props.onSubmit({ preventDefault() {} });
    await flush();
  });
  const updateCall = calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.update);
  assert.deepEqual(updateCall.payload, {
    botId: 'bot_main_01',
    targetId: 'Ops:Topic@A',
    target: {
      name: '夜间告警',
      kind: 'topic',
      route: { chatId: '-100123', messageThreadId: 42 },
    },
  });
  assert.equal('targetId' in updateCall.payload.target, false);

  await act(async () => { button(row(), '删除').props.onClick(); });
  assert.match(textOf(row().findByProps({ role: 'alertdialog' })), /unknown-target/);
  await act(async () => {
    button(row(), '确认删除').props.onClick();
    await flush();
  });
  assert.deepEqual(calls.find((call) => call.endpoint === DELIVERY_ENDPOINTS.delete), {
    endpoint: DELIVERY_ENDPOINTS.delete,
    payload: { botId: 'bot_main_01', targetId: 'Ops:Topic@A' },
  });
  assert.match(
    textOf(renderer.root.findByProps({ className: 'dim-deliveryState dim-deliveryEmpty' })),
    /尚未配置投递目标/,
  );
});

test('selected conversations are created as targets in one batch with speaker names', async (t) => {
  const calls = [];
  let targets = [];
  const suggestions = [
    { kind: 'chat', route: { chatId: '-100111222333' }, context: { speakerName: '发言人一', speakerId: '11111', lastSpokeAt: '2026-01-02T03:04:05.000Z' } },
    { kind: 'topic', route: { chatId: '-100444555666', messageThreadId: 7 }, context: { speakerName: '发言人二', speakerId: 'member-two', lastSpokeAt: '2026-01-02T03:04:05.000Z' } },
  ];
  const rpcCall = async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === DELIVERY_ENDPOINTS.list) {
      return { ok: true, value: { targets: structuredClone(targets) } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return { ok: true, value: { suggestions: structuredClone(suggestions) } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.create) {
      targets = [...targets, structuredClone(payload.target)];
      return { ok: true, value: structuredClone(payload.target) };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });

  await act(async () => {
    button(renderer.root, '新建目标').props.onClick();
    await flush();
  });
  const picker = renderer.root.findByProps({ 'aria-label': '从已聊过的会话选择' });
  assert.match(textOf(picker), /发言人一 · \d+ (分钟|小时|天) 前|发言人一 · \d{4}-\d{2}-\d{2}/);
  const boxes = picker.findAllByProps({ type: 'checkbox' });
  assert.equal(boxes.length, 2);
  await act(async () => {
    boxes[0].props.onChange();
    boxes[1].props.onChange();
    await flush();
  });
  const create = button(picker, '创建选中目标（2）');
  await act(async () => {
    create.props.onClick();
    await flush();
  });

  const created = calls.filter((call) => call.endpoint === DELIVERY_ENDPOINTS.create);
  assert.equal(created.length, 2);
  assert.deepEqual(created.map((call) => call.payload.target.name), ['发言人一', '发言人二']);
  assert.deepEqual(created.map((call) => call.payload.target.kind), ['chat', 'topic']);
  for (const call of created) assert.match(call.payload.target.targetId, /^tgt_[0-9a-f]{16}$/);
  assert.match(textOf(picker), /已创建 2 个目标。/);
  assert.equal(calls.at(-1).endpoint, DELIVERY_ENDPOINTS.list);
});

test('a suggestion with context prefills the speaker name instead of the masked route', async (t) => {
  const rpcCall = async (endpoint) => {
    if (endpoint === DELIVERY_ENDPOINTS.list) return { ok: true, value: { targets: [] } };
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return {
        ok: true,
        value: {
          suggestions: [{
            kind: 'chat',
            route: { chatId: '-1001234567890' },
            context: { speakerName: '张同事', speakerId: 'zhang', lastSpokeAt: '2026-01-02T03:04:05.000Z' },
          }],
        },
      };
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });

  await act(async () => {
    button(renderer.root, '新建目标').props.onClick();
    await flush();
  });
  const picker = renderer.root.findByProps({ 'aria-label': '从已聊过的会话选择' });
  assert.doesNotMatch(textOf(picker), /-1001234567890/);
  await act(async () => {
    picker.findAllByProps({ className: 'dim-targetSuggestionName' })[0].props.onClick();
  });
  const form = renderer.root.findByType('form');
  assert.equal(form.findByProps({ name: 'name' }).props.value, '张同事');
});

test('a lost batch create response reuses its target ID and reconciles without a duplicate', async (t) => {
  const stored = new Map();
  const requests = [];
  let visible = false;
  const suggestion = { kind: 'chat', route: { chatId: '-100999' } };
  const rpcCall = async (endpoint, payload) => {
    if (endpoint === DELIVERY_ENDPOINTS.list) {
      return { ok: true, value: { targets: visible ? [...stored.values()] : [] } };
    }
    if (endpoint === DELIVERY_ENDPOINTS.listSuggestions) {
      return { ok: true, value: { suggestions: [suggestion] } };
    }
    if (endpoint !== DELIVERY_ENDPOINTS.create) throw new Error(`unexpected endpoint ${endpoint}`);
    const { target } = payload;
    requests.push(target.targetId);
    if (stored.has(target.targetId)) {
      visible = true;
      return { ok: false, error: { code: 'target-conflict', message: 'Target already exists' } };
    }
    stored.set(target.targetId, structuredClone(target));
    throw new Error('write committed, response lost');
  };
  const renderer = await mount(t, {
    channel: 'telegram', account: connectedAccount, rpcCall, onBack() {},
  });
  await act(async () => { button(renderer.root, '新建目标').props.onClick(); await flush(); });
  const picker = renderer.root.findByProps({ 'aria-label': '从已聊过的会话选择' });
  await act(async () => { picker.findByProps({ type: 'checkbox' }).props.onChange(); await flush(); });
  const submit = () => button(picker, '创建选中目标（1）').props.onClick();
  await act(async () => { submit(); await flush(); });
  assert.equal(stored.size, 1);
  assert.match(textOf(picker), /response lost/);
  await act(async () => { submit(); await flush(); });
  assert.equal(requests.length, 2);
  assert.equal(requests[1], requests[0]);
  assert.equal(stored.size, 1);
  assert.match(textOf(picker), /已创建 1 个目标。/);
  assert.equal(picker.findByProps({ type: 'checkbox' }).props.disabled, true);
});
