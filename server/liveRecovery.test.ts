import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveRecovery, CloseInfo } from './liveRecovery.ts';

const info: CloseInfo = { model: 'test-model', why: 'code 1011: deadline' };

interface Fake {
  gen: number;
  clientOpen: boolean;
  handle: string | null;
  canResume: boolean;
  connectCalls: Array<{ handle: string; gen: number }>;
  connectImpl: (handle: string, gen: number) => Promise<string>;
  adopted: string[];
  discarded: string[];
  interrupted: number;
  failedAttempts: number[];
  dropped: number;
  sleeps: number[];
}

function setup(over: Partial<Fake> = {}) {
  const f: Fake = {
    gen: 1,
    clientOpen: true,
    handle: 'handle-1',
    canResume: true,
    connectCalls: [],
    connectImpl: async () => 'resumed-session',
    adopted: [],
    discarded: [],
    interrupted: 0,
    failedAttempts: [],
    dropped: 0,
    sleeps: [],
    ...over,
  };
  const recovery = createLiveRecovery<string>({
    getGen: () => f.gen,
    clientOpen: () => f.clientOpen,
    getHandle: () => f.handle,
    canResume: () => f.canResume,
    connect: (handle, gen) => {
      f.connectCalls.push({ handle, gen });
      return f.connectImpl(handle, gen);
    },
    adopt: (s) => f.adopted.push(s),
    discard: (s) => { f.discarded.push(s); },
    onInterrupted: () => { f.interrupted++; },
    onAttemptFailed: (_e, n) => f.failedAttempts.push(n),
    onDropped: () => { f.dropped++; },
    sleep: async (ms) => { f.sleeps.push(ms); },
  });
  return { f, recovery };
}

test('a goAway-style close with a saved handle resumes and does not end the interview', async () => {
  const { f, recovery } = setup();
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'resumed');
  assert.deepEqual(f.connectCalls, [{ handle: 'handle-1', gen: 1 }]);
  assert.deepEqual(f.adopted, ['resumed-session']);
  assert.equal(f.interrupted, 1);
  assert.equal(f.dropped, 0);
});

test('it resumes from the newest handle, not the one from the first connect', async () => {
  const { f, recovery } = setup({ handle: 'handle-1' });
  f.handle = 'handle-7';
  await recovery.onClose(1, true, info);
  assert.equal(f.connectCalls[0].handle, 'handle-7');
});

test('a close we caused (generation moved on) is ignored', async () => {
  const { f, recovery } = setup({ gen: 2 });
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'ignored');
  assert.equal(f.interrupted, 0);
  assert.equal(f.connectCalls.length, 0);
  assert.equal(f.dropped, 0);
});

test('a failed fallback attempt never established, so its close must not run the drop handler', async () => {
  // Regression for the second bug: this used to release the lease and clear the heartbeat while the next model was being tried
  const { f, recovery } = setup();
  const outcome = await recovery.onClose(1, false, info);
  assert.equal(outcome, 'ignored');
  assert.equal(f.interrupted, 0);
  assert.equal(f.dropped, 0);
  assert.equal(f.connectCalls.length, 0);
});

test('with no handle yet there is nothing to resume from, so the interview ends', async () => {
  const { f, recovery } = setup({ handle: null });
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'dropped');
  assert.equal(f.connectCalls.length, 0);
  assert.equal(f.dropped, 1);
});

test('without the saved setup it cannot rebuild the connection, so the interview ends', async () => {
  const { f, recovery } = setup({ canResume: false });
  assert.equal(await recovery.onClose(1, true, info), 'dropped');
  assert.equal(f.connectCalls.length, 0);
});

test('a failing resume is retried with growing backoff and then succeeds', async () => {
  let n = 0;
  const { f, recovery } = setup({
    connectImpl: async () => {
      if (++n < 3) throw new Error('boom');
      return 'third-time';
    },
  });
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'resumed');
  assert.equal(f.connectCalls.length, 3);
  assert.deepEqual(f.failedAttempts, [1, 2]);
  assert.deepEqual(f.sleeps, [500, 1000]);
  assert.deepEqual(f.adopted, ['third-time']);
  assert.equal(f.dropped, 0);
});

test('three failed resumes end the interview', async () => {
  const { f, recovery } = setup({ connectImpl: async () => { throw new Error('nope'); } });
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'dropped');
  assert.equal(f.connectCalls.length, 3);
  assert.equal(f.dropped, 1);
  assert.equal(f.adopted.length, 0);
});

test('if the interview is ended while reconnecting, the new connection is closed and nothing else happens', async () => {
  const { f, recovery } = setup();
  f.connectImpl = async () => {
    f.gen++; // the user pressed stop while the connection was opening
    return 'orphan';
  };
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'superseded');
  assert.deepEqual(f.discarded, ['orphan']);
  assert.equal(f.adopted.length, 0);
  assert.equal(f.dropped, 0);
});

test('if the interview is ended while every attempt fails, it does not report a drop', async () => {
  const { f, recovery } = setup();
  f.connectImpl = async () => {
    f.gen++;
    throw new Error('late failure');
  };
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'superseded');
  assert.equal(f.dropped, 0);
});

test('if the browser has gone away it does not reconnect', async () => {
  const { f, recovery } = setup({ clientOpen: false });
  const outcome = await recovery.onClose(1, true, info);
  assert.equal(outcome, 'superseded');
  assert.equal(f.connectCalls.length, 0);
  assert.equal(f.dropped, 0);
});

test('a second close during a reconnect does not start a second loop', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { f, recovery } = setup({
    connectImpl: async () => {
      await gate;
      return 'only-one';
    },
  });
  const first = recovery.onClose(1, true, info);
  const second = await recovery.onClose(1, true, info);
  assert.equal(second, 'busy');
  release();
  assert.equal(await first, 'resumed');
  assert.equal(f.connectCalls.length, 1);
  assert.equal(f.dropped, 0);
});

test('after a resume, a later close can resume again', async () => {
  const { f, recovery } = setup();
  assert.equal(await recovery.onClose(1, true, info), 'resumed');
  assert.equal(await recovery.onClose(1, true, info), 'resumed');
  assert.equal(f.connectCalls.length, 2);
});
