import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationStateStore } from '../src/channels/shared/conversation-state-store.mjs';
import { TelegramHarnessBridge } from '../src/channels/telegram/telegram-bridge.mjs';
import { DiscordHarnessBridge } from '../src/channels/discord/discord-bridge.mjs';
import { SlackHarnessBridge } from '../src/channels/slack/slack-bridge.mjs';
import { WhatsappHarnessBridge } from '../src/channels/whatsapp/whatsapp-bridge.mjs';

const logger = { warn() {}, error() {}, info() {} };
const ANSWER = 'The deferred result is 42.';
const end = { seq: 4, type: 'turn/end', data: { turn: 3, reason: 'completed' } };
const openHistory = [
  { seq: 1, type: 'turn/start', data: { turn: 3 } },
  { seq: 2, type: 'user/message', data: { source: { rpcId: 'im-prompt' } } },
];
const completeHistory = [...openHistory,
  { seq: 3, type: 'assistant/message', data: { turn: 3, step: 0, message: { content: [{ type: 'text', text: ANSWER }] } } }, end];
const textChannels = {
  telegram: [TelegramHarnessBridge, { chatId: '-100', chatType: 'supergroup', replyToMessageId: 123, messageThreadId: 456 }],
  discord: [DiscordHarnessBridge, { channelId: 'discord-thread', replyToMessageId: 'source' }],
  slack: [SlackHarnessBridge, { channelId: 'slack-channel', threadTs: '123.456', recipientUserId: 'owner', recipientTeamId: 'team' }],
  whatsapp: [WhatsappHarnessBridge, { jid: 'owner@s.whatsapp.net', selfChat: true }],
};

function channelFixture(channel, record) {
  const [Bridge, target] = textChannels[channel];
  return {
    Store: ConversationStateStore, target,
    create: (options) => new Bridge({ ...options, bot: {
      sendText: async (to, text) => record(to, text),
      sendDelivery: async (to, block) => record(to, block.text),
    } }),
    message: (messageId, content) => ({ messageId, content, senderId: 'owner', senderIsBot: false,
      kind: 'direct', conversationId: 'chat', addressed: true,
      replyTarget: { ...target, ...(channel === 'whatsapp' ? { quoted: { key: { id: 'ephemeral' }, message: { conversation: 'original' } } } : {}) },
    }),
  };
}

for (const channel of Object.keys(textChannels)) {
  test(`${channel}: real message entry tracks timeout, supports scoped stop, resumes after restart and sends once to the original route`, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), `dsh-deferred-${channel}-`));
    const path = join(dir, 'state.json');
    const sent = [];
    const f = channelFixture(channel, (target, text) => { sent.push({ target, text }); return { messageId: 'out' }; });
    const stops = [];
    const listeners = [];
    let history = openHistory;
    let asks = 0;
    const harness = {
      sessionExists: async () => true, createSession: async () => 'session',
      ensureRunning: async () => true, stopActiveTurn: async () => false,
      stopDeferredTurn: async (sessionId, identity, options) => { stops.push({ sessionId, identity }); return options.isCurrent(); },
      ask: async () => { asks++; throw Object.assign(new Error('Harness stalled'), { code: 'harness-reply-timeout',
        details: { sessionId: 'session', promptRpcId: 'im-prompt', turn: 3, baselineSeq: 0 } }); },
      rpc: async (method) => { assert.equal(method, 'session.history'); return { events: history, hasMore: false }; },
      watchHarnessEvents: (listener) => { listeners.push(listener); },
    };
    harness.workspaceSession = (sessionId) => ({
      sessionId, sessionExists: harness.sessionExists, ask: harness.ask,
      stopActiveTurn: harness.stopActiveTurn,
      stopDeferredTurn: (identity, options) => harness.stopDeferredTurn(sessionId, identity, options),
    });
    const aborts = [];
    const bridges = [];
    const create = (state) => {
      const abort = new AbortController(); aborts.push(abort);
      const bridge = f.create({ harness, state, signal: abort.signal, logger }); bridges.push(bridge);
      return bridge;
    };
    t.after(async () => { aborts.forEach((a) => a.abort()); await Promise.all(bridges.map((b) => b.waitForIdle())); await rm(dir, { recursive: true, force: true }); });
    const state = await new f.Store(path).load();
    const bridge = create(state);
    await bridge.accept(f.message('input', 'please compute'));
    await bridge.waitForIdle();
    assert.equal(asks, 1);
    assert.equal(state.deferredEntries().length, 1);
    assert.equal(state.deferredEntries()[0].promptRpcId, 'im-prompt');
    await bridge.accept(f.message('stop', '/stop'));
    await bridge.waitForIdle();
    assert.deepEqual(stops, [{ sessionId: 'session', identity: { turn: 3, promptRpcId: 'im-prompt' } }]);
    aborts[0].abort();
    await bridge.waitForIdle();

    const restored = await new f.Store(path).load();
    assert.equal(restored.deferredEntries().length, 1);
    const restarted = create(restored);
    await restarted.waitForIdle();
    assert.equal(sent.filter((row) => row.text === ANSWER).length, 0);
    history = completeHistory;
    await Promise.all([listeners.at(-1).onReconnect(), listeners.at(-1).onSessionEvent({ sessionId: 'session', event: end })]);
    await restarted.waitForIdle();
    const results = sent.filter((row) => row.text === ANSWER);
    assert.deepEqual(results, [{ target: f.target, text: ANSWER }]);
    assert.deepEqual(restored.deferredEntries(), []);
    const reopened = await new f.Store(path).load();
    assert.deepEqual(reopened.deferredEntries(), []);
    assert.equal(asks, 1, 'recovery must not submit the prompt again');
  });
}
