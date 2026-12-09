import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateInboundAccess } from '../src/channels/shared/inbound-access.mjs';

import {
  accessPolicyProvider,
  initialAccessPolicyFor,
  newBotAccessPolicyFor,
  privilegedSenderIdsFor,
} from '../plugin-src/host/channels/shared/access-policy-production.mjs';
import {
  SET_ACCESS_POLICY_ENDPOINT,
  validAccessPolicyPayload,
} from '../plugin-src/host/channels/shared/access-policy-rpc.mjs';
import { createSlackRpcHandler, SLACK_ENDPOINTS } from '../plugin-src/host/channels/slack/rpc.mjs';
import { createTelegramRpcHandler, TELEGRAM_ENDPOINTS } from '../plugin-src/host/channels/telegram/rpc.mjs';
import { createDiscordRpcHandler, DISCORD_ENDPOINTS } from '../plugin-src/host/channels/discord/rpc.mjs';
import { createWhatsappRpcHandler, WHATSAPP_ENDPOINTS } from '../plugin-src/host/channels/whatsapp/rpc.mjs';

const users = (values = []) => values.map((value) => (
  value && typeof value === 'object'
    ? value
    : { id: value, canExecuteCommands: true }
));
const scope = ({
  mode,
  defaultCanExecuteCommands,
  commandPermissionOverrides = [],
  allowlistUsers = [],
}) => ({
  mode,
  open: {
    defaultCanExecuteCommands,
    commandPermissionOverrides: users(commandPermissionOverrides),
  },
  allowlist: { users: users(allowlistUsers) },
});
const open = (allowlistUsers = [], defaultCanExecuteCommands = true) => scope({
  mode: 'open', defaultCanExecuteCommands, allowlistUsers,
});
const allowlist = (allowlistUsers = []) => scope({
  mode: 'allowlist', defaultCanExecuteCommands: false, allowlistUsers,
});
const policy = (direct = open(), group = open()) => ({ direct, group });

test('Host initialization preserves the channel access baselines and legacy migrations', () => {
  for (const channel of ['slack', 'discord', 'imessage', 'matrix']) {
    assert.deepEqual(initialAccessPolicyFor(channel), policy());
  }
  assert.deepEqual(initialAccessPolicyFor('telegram', {
    accessMode: 'compatible', allowedUsers: ['101'],
  }), policy(open(['101']), open()));
  assert.deepEqual(initialAccessPolicyFor('telegram', {
    accessMode: 'private-allowlist', allowedUsers: ['101'],
  }), policy(allowlist(['101']), allowlist()));
  assert.deepEqual(initialAccessPolicyFor('whatsapp', {
    accessMode: 'self-only', accountJid: '886900000000@s.whatsapp.net',
  }), policy(allowlist(), allowlist()));
  assert.deepEqual(initialAccessPolicyFor('whatsapp', {
    accessMode: 'private-allowlist',
    accountJid: '886900000000@lid',
    allowedNumbers: ['16505550999'],
  }), policy(allowlist(['16505550999@s.whatsapp.net']), allowlist()));
  assert.deepEqual(initialAccessPolicyFor('whatsapp', {
    accessMode: 'open', allowedNumbers: ['16505550999'],
  }), policy(open(['16505550999@s.whatsapp.net']), open()));
});

test('new bots outside Telegram inherit the initial access baseline', () => {
  for (const channel of ['slack', 'discord', 'whatsapp', 'imessage', 'matrix']) {
    assert.deepEqual(newBotAccessPolicyFor(channel), initialAccessPolicyFor(channel), channel);
  }
});

test('Host-only owner identities are not copied into public access-policy rows', () => {
  const cases = [
    ['discord', { ownerUserId: 'dc-private-owner' }, 'dc-private-owner'],
    ['whatsapp', {
      accessMode: 'private-allowlist',
      accountJid: '886900000000@lid',
      allowedNumbers: ['16505550999'],
    }, '886900000000@lid'],
  ];
  for (const [channel, config, ownerId] of cases) {
    assert.equal(JSON.stringify(initialAccessPolicyFor(channel, config)).includes(ownerId), false, channel);
  }
});

test('Host access provider reads the latest committed workspace policy', () => {
  let current = policy(allowlist(), allowlist());
  const provider = accessPolicyProvider({ accessPolicyFor: () => current }, 'bot_one', {
    channel: 'discord', config: { ownerUserId: 'dc_owner' },
  });
  assert.equal(provider.botId, 'bot_one');
  assert.equal(provider.getSettings(), current);
  current = policy();
  assert.equal(provider.getSettings(), current);
  assert.equal(provider.isPrivileged(['dc_owner'], 'direct'), true);
  assert.equal(provider.isPrivileged(['*'], 'group'), false);
  assert.equal(provider.isPrivileged(['dc_other'], 'direct'), false);
  assert.equal(provider.isPrivileged(['dc_owner'], 'unknown'), false);
  const whatsapp = accessPolicyProvider({ accessPolicyFor: () => current }, 'bot_wa', {
    channel: 'whatsapp',
    config: { accountJid: '16505550100@s.whatsapp.net' },
    equals: (left, right) => left.split('@')[0] === right.split('@')[0],
  });
  assert.equal(whatsapp.isPrivileged(['16505550100@lid'], 'group'), true);
});

test('Host privileged identities come only from durable owner or legacy authorization fields', () => {
  assert.deepEqual(privilegedSenderIdsFor('discord', { ownerUserId: 'dc-owner' }), ['dc-owner']);
  assert.deepEqual(privilegedSenderIdsFor('whatsapp', {
    accountJid: '886900000000@s.whatsapp.net',
  }), ['886900000000@s.whatsapp.net']);
  for (const channel of ['slack', 'telegram', 'discord']) {
    assert.deepEqual(privilegedSenderIdsFor(channel, { allowedUsers: ['legacy'] }), []);
  }
});

test('confirmed owners bypass live allowlist and command restrictions without granting other users access', () => {
  const cases = [
    ['whatsapp', { accountJid: '16505550100@s.whatsapp.net' }, '16505550100@s.whatsapp.net'],
    ['discord', { ownerUserId: '123456789012345678' }, '123456789012345678'],
  ];
  for (const [channel, config, owner] of cases) {
    let current;
    const provider = accessPolicyProvider({ accessPolicyFor: () => current }, channel, { channel, config });
    for (const restricted of [
      allowlist(),
      allowlist(['member']),
      allowlist([{ id: owner, canExecuteCommands: false }]),
      { ...open([], false), open: {
        defaultCanExecuteCommands: false,
        commandPermissionOverrides: [{ id: owner, canExecuteCommands: false }],
      } },
    ]) {
      current = policy(restricted, restricted);
      for (const conversationType of ['direct', 'group']) {
        for (const text of ['hello', '/status']) {
          assert.deepEqual(evaluateInboundAccess(provider, { conversationType, senderIds: owner, text }),
            { allowed: true, reason: 'privileged-sender' }, channel);
          assert.equal(evaluateInboundAccess(provider, {
            conversationType, senderIds: 'unrelated-user', text: '/status',
          }).allowed, false, channel);
        }
      }
    }
  }
});

test('wildcard-only and another bot owner never become privileged identities', () => {
  for (const [channel, config] of [
    ['discord', {}],
  ]) {
    const provider = accessPolicyProvider({ accessPolicyFor: () => policy(allowlist(), allowlist()) }, 'bot', {
      channel, config,
    });
    for (const senderIds of ['*', 'ou_owner', 'group-member-openid']) {
      assert.equal(evaluateInboundAccess(provider, {
        conversationType: 'direct', senderIds, text: '/status',
      }).reason, 'sender-not-allowed');
    }
  }
});

test('shared access-policy RPC payload is exact and validates the full atomic policy', () => {
  const value = policy(open([], false), allowlist());
  assert.equal(validAccessPolicyPayload({ botId: 'bot_one', policy: value }), true);
  assert.equal(validAccessPolicyPayload({ botId: 'bot_one', policy: value, extra: true }), false);
  assert.equal(validAccessPolicyPayload({ botId: '../bad', policy: value }), false);
  assert.equal(validAccessPolicyPayload({ botId: 'bot_one', accessMode: 'open' }), false);
  assert.equal(validAccessPolicyPayload({
    botId: 'bot_one',
    policy: {
      direct: { mode: 'open', defaultCanExecuteCommands: true, users: [] },
      group: { mode: 'open', defaultCanExecuteCommands: true, users: [] },
    },
  }), false, 'RPC accepts canonical scopes only');
  assert.equal(validAccessPolicyPayload({
    botId: 'bot_one',
    policy: { ...value, direct: { ...value.direct, mode: 'legacy' } },
  }), false);
});

function controllerFixture() {
  const calls = [];
  const snapshot = (accessPolicy = policy()) => ({
    schemaVersion: 2,
    revision: 1,
    bots: [{
      botId: 'bot_one',
      configured: true,
      connected: true,
      state: 'connected',
      accessPolicy,
    }],
  });
  const controller = {
    status: async () => snapshot(),
    bindCredentials: async () => snapshot(),
    reconnectBot: async () => snapshot(),
    deleteBot: async () => snapshot(),
    startProvisioning: async () => ({}),
    registrationStatus: async () => ({}),
    cancelProvisioning: async () => ({}),
    submitVerification: async () => ({}),
    approveSender: async () => snapshot(),
    revokeSender: async () => snapshot(),
    startRegistration: async () => ({}),
    cancelRegistration: async () => ({}),
    disconnect: async () => snapshot(),
    async updateAccessPolicy(botId, accessPolicy, projectStatus) {
      calls.push({ botId, policy: accessPolicy });
      const value = snapshot(accessPolicy);
      return projectStatus ? projectStatus(value) : value;
    },
  };
  return { controller, calls };
}

test('the Host RPCs accept only the unified bot.access-policy.set contract', async () => {
  const factories = [
    ['slack', createSlackRpcHandler, SLACK_ENDPOINTS],
    ['telegram', createTelegramRpcHandler, TELEGRAM_ENDPOINTS],
    ['discord', createDiscordRpcHandler, DISCORD_ENDPOINTS],
    ['whatsapp', createWhatsappRpcHandler, WHATSAPP_ENDPOINTS],
  ];
  const next = policy(open([], false), allowlist(['operator']));
  for (const [channel, createHandler, endpoints] of factories) {
    const { controller, calls } = controllerFixture();
    const handler = createHandler(controller);
    assert.equal(endpoints.setAccessPolicy, SET_ACCESS_POLICY_ENDPOINT, channel);
    const result = await handler(endpoints.setAccessPolicy, { botId: 'bot_one', policy: next });
    assert.equal(result.ok, true, `${channel}: ${JSON.stringify(result)}`);
    assert.deepEqual(calls, [{ botId: 'bot_one', policy: next }], channel);
    assert.deepEqual(result.value?.bots?.[0]?.accessPolicy, next, `${channel} update projection`);
    const status = await handler(endpoints.status, {});
    assert.equal(status.ok, true, `${channel} status: ${JSON.stringify(status)}`);
    assert.deepEqual(status.value?.bots?.[0]?.accessPolicy, policy(), `${channel} status projection`);
    const legacy = await handler(endpoints.setAccessPolicy, {
      botId: 'bot_one', accessMode: 'open', allowedUsers: [],
    });
    assert.equal(legacy.ok, false, channel);
    assert.equal(legacy.error.code, 'bad-request', channel);
    assert.equal(calls.length, 1, channel);
  }
});
