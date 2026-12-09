import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { BotWorkspaceStore, createBotWorkspaceScope } from '../src/channels/shared/bot-workspace-store.mjs';
import { runWorkspaceCommand } from '../src/channels/shared/workspace-command.mjs';
import { TelegramStateStore } from '../src/channels/telegram/state-store.mjs';

async function fixture(t, { sessionCount = 1, beforeList } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-im-channel-workspace-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspaceA = join(root, 'a');
  const workspaceB = join(root, 'b');
  await Promise.all([mkdir(workspaceA), mkdir(workspaceB)]);
  const workspaces = await new BotWorkspaceStore(join(root, 'workspaces.json'), {
    defaultWorkspace: workspaceA,
  }).load();
  const botId = 'bot_channel_workspace';
  await workspaces.ensure(botId);
  const state = await new TelegramStateStore(join(root, 'state.json')).load();
  const listedWorkspaces = [];
  const adoptedSessions = [];
  const archivedSessionCalls = [];
  const target = {
    async ensureRunning() {},
    async listWorkspaces() { return [workspaceA, workspaceB]; },
    async listWorkspaceSessions(workspace) {
      listedWorkspaces.push(workspace);
      await beforeList?.(workspace);
      const name = workspace === workspaceB ? 'B' : 'A';
      return {
        workspace,
        sessions: Array.from({ length: sessionCount }, (_, index) => ({
          sessionId: `session-${name}${index ? `-${index + 1}` : ''}`,
          title: `Session ${name}${index ? ` ${index + 1}` : ''}`,
        })),
      };
    },
    async listModels() { return { groups: [], failures: [] }; },
    async adoptWorkspaceSession(sessionId) {
      adoptedSessions.push(sessionId);
      return { sessionId, workspace: sessionId === 'session-B' ? workspaceB : workspaceA };
    },
    async archiveWorkspaceSession(sessionId, options = {}) {
      archivedSessionCalls.push({ sessionId, stopActivity: options.stopActivity === true });
      return { archivedSessionIds: [sessionId] };
    },
  };
  const scope = createBotWorkspaceScope(target, { botId, workspaces, state });
  return {
    ...scope,
    workspaces,
    botId,
    workspaceA,
    workspaceB,
    listedWorkspaces,
    adoptedSessions,
    archivedSessionCalls,
  };
}

test('the production scope exposes sessionFor so /sessionlist marks the bound Session', async (t) => {
  const f = await fixture(t);
  const key = 'direct:10001';
  assert.equal(typeof f.harness.sessionFor, 'function');
  await f.state.setSession(key, 'session-A');

  const listed = await runWorkspaceCommand('/sessionlist', f.harness, key);
  assert.match(listed.message, /1\. Session A（当前绑定）\n   ID: session-A/);
});

test('title binding in a pinned workspace preserves the bot default and other chats', async (t) => {
  const f = await fixture(t);
  const key = 'direct:10001';
  const otherKey = 'direct:10002';
  await f.harness.switchConversationWorkspace(key, f.workspaceB);
  await f.state.setSession(otherKey, 'session-A');

  const bound = await runWorkspaceCommand('/session B', f.harness, key);

  assert.match(bound.message, /ID：session-B/);
  assert.equal(f.state.sessionFor(key), 'session-B');
  assert.equal(f.state.sessionFor(otherKey), 'session-A');
  assert.equal(f.harness.currentWorkspace(), f.workspaceA);
  assert.equal(f.harness.currentConversationWorkspace(key), f.workspaceB);
  assert.equal(f.workspaces.hasConversationWorkspaceOverride(f.botId, key), true);

  // Explicit IDs retain the documented bot-wide switching behavior.
  await runWorkspaceCommand('/session session-B', f.harness, key);
  assert.equal(f.harness.currentWorkspace(), f.workspaceB);
  assert.equal(f.state.sessionFor(otherKey), null);
});

test('a workspace change during title search rejects the stale selection', async (t) => {
  let release;
  let ready;
  const paused = new Promise((resolve) => { ready = resolve; });
  const resume = new Promise((resolve) => { release = resolve; });
  let block = true;
  const f = await fixture(t, {
    async beforeList() {
      if (!block) return;
      block = false;
      ready();
      await resume;
    },
  });
  const key = 'direct:10001';
  const otherKey = 'direct:10002';
  await f.harness.switchConversationWorkspace(key, f.workspaceB);
  await f.state.setSession(otherKey, 'session-A');
  const selecting = runWorkspaceCommand('/session B', f.harness, key);
  await paused;
  try {
    await f.harness.switchConversationWorkspace(key, f.workspaceA);
  } finally {
    release();
  }

  const result = await selecting;
  assert.match(result.message, /工作区或会话状态已发生变化/);
  assert.equal(f.harness.currentWorkspace(), f.workspaceA);
  assert.equal(f.harness.currentConversationWorkspace(key), f.workspaceA);
  assert.equal(f.state.sessionFor(key), null);
  assert.equal(f.state.sessionFor(otherKey), 'session-A');
});

test('the production scope exposes archiveWorkspaceSession for /sessionarchive', async (t) => {
  const f = await fixture(t, { sessionCount: 2 });
  assert.equal(typeof f.harness.archiveWorkspaceSession, 'function');

  const result = await runWorkspaceCommand('/sessionarchive session-A-2', f.harness, 'direct:10001');
  assert.deepEqual(f.archivedSessionCalls, [{ sessionId: 'session-A-2', stopActivity: false }]);
  assert.match(result.message, /^已归档会话：/);
  assert.match(result.message, /ID：session-A-2/);

  // An index only previews; the destructive call needs the explicit id.
  const preview = await runWorkspaceCommand('/sessionarchive 1', f.harness, 'direct:10001');
  assert.match(preview.message, /按序号归档只做预览/);
  assert.equal(f.archivedSessionCalls.length, 1);

  const withStop = await runWorkspaceCommand('/sessionarchive session-A --stop', f.harness, 'direct:10001');
  assert.deepEqual(f.archivedSessionCalls.at(-1), { sessionId: 'session-A', stopActivity: true });
  assert.match(withStop.message, /ID：session-A/);
});