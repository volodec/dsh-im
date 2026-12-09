import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Every IM channel must dispatch the shared session-navigation commands through
// the one seam (session-nav-command.mjs), rather than keeping a private copy.
// Every remaining channel routes through the shared text-bridge base, which is
// where that seam lives now; this guard pins that it really imports and calls
// it. The behaviour itself is covered by session-nav-command.test.mjs.

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

const BRIDGES = [
  'src/channels/shared/text-harness-bridge.mjs',
];

for (const bridge of BRIDGES) {
  test(`${bridge} dispatches the shared session-navigation commands`, () => {
    const source = readFileSync(join(repoRoot, bridge), 'utf8');
    assert.match(source, /session-nav-command\.mjs/, `${bridge} must import the shared seam`);
    assert.match(source, /\bisSessionNavCommand\s*\(/, `${bridge} must detect session-navigation commands`);
    assert.match(source, /\brunSessionNavCommand\s*\(/, `${bridge} must dispatch through the shared seam`);
  });
}
