import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeStages, sanitizeQuestion, clampStageIndex, nextStageIndex, extractStageMarker, isProgressive } from './stages.ts';

const stage = (n: number) => ({ title: `T${n}`, brief: `Brief ${n}`, requirements: ['a', 'b'], probes: ['p'], advanceWhen: 'when solid' });

test('fewer than three usable stages is a single-part question', () => {
  assert.equal(normalizeStages([stage(1), stage(2)]).format, 'single');
  assert.equal(normalizeStages([stage(1), stage(2), { title: '', brief: 'x' }]).format, 'single');
  assert.equal(normalizeStages(undefined).format, 'single');
});

test('three to five stages are kept, extras trimmed, junk stripped', () => {
  const r = normalizeStages([1, 2, 3, 4, 5, 6, 7].map(stage));
  assert.equal(r.format, 'progressive');
  assert.equal(r.stages!.length, 5);
  const messy = normalizeStages([stage(1), stage(2), { ...stage(3), requirements: ['ok', '', null, 5], probes: 'nope' }]);
  assert.deepEqual(messy.stages![2].requirements, ['ok', '5']);
  assert.deepEqual(messy.stages![2].probes, []);
});

test('the start-of-interview question keeps its type, library id and stages (regression: type was dropped)', () => {
  const q = sanitizeQuestion({ id: 'lib-parking', type: 'low_level_design', libraryId: 'parking', title: 'Parking Lot', format: 'progressive', stages: [1, 2, 3].map(stage) });
  assert.equal(q.type, 'low_level_design');
  assert.equal(q.libraryId, 'parking');
  assert.equal(q.stages!.length, 3);
  assert.ok(isProgressive(q));
  const b = sanitizeQuestion({ type: 'behavioral', title: 'B', plannedQuestions: [{ competency: 'Ownership', question: 'Tell me', followUps: ['why'] }] });
  assert.equal(b.plannedQuestions![0].competency, 'Ownership');
});

test('stages are ignored unless the question is low-level design and says progressive', () => {
  assert.equal(sanitizeQuestion({ type: 'coding', format: 'progressive', stages: [1, 2, 3].map(stage) }).stages, undefined);
  assert.equal(sanitizeQuestion({ type: 'low_level_design', stages: [1, 2, 3].map(stage) }).stages, undefined);
  assert.equal(sanitizeQuestion({ title: 'x' }).type, undefined);
  assert.equal(sanitizeQuestion({ type: 'bogus' }).type, undefined);
});

test('stage index is clamped and only advances one step', () => {
  const q = { stages: [1, 2, 3, 4].map(stage) };
  assert.equal(clampStageIndex(99, q), 3);
  assert.equal(clampStageIndex(-2, q), 0);
  assert.equal(clampStageIndex('x', q), 0);
  assert.equal(nextStageIndex(0, 1, q), 1);
  assert.equal(nextStageIndex(1, 1, q), null);
  assert.equal(nextStageIndex(0, 2, q), null);
  assert.equal(nextStageIndex(3, 4, q), null);
});

test('the text-chat stage marker is stripped from what is shown', () => {
  assert.deepEqual(extractStageMarker('Okay, nice. Now add pricing. <<STAGE 2>>'), { text: 'Okay, nice. Now add pricing.', stage: 2 });
  assert.deepEqual(extractStageMarker('No marker here.'), { text: 'No marker here.', stage: null });
});
