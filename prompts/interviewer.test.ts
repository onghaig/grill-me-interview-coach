import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getInterviewerSystemInstruction, SYSTEM_DESIGN_QUESTIONS, SystemDesignQuestion } from './interviewer.ts';

const q = SYSTEM_DESIGN_QUESTIONS[0];
const behavioral: SystemDesignQuestion = {
  ...q,
  type: 'behavioral',
  plannedQuestions: [{ competency: 'Ownership', question: 'Tell me about a time you owned an outage.', followUps: ['what did you do'] }],
};

test('a timed interview states its length and keeps to the clock', () => {
  const text = getInterviewerSystemInstruction(q, { mode: 'timed', minutes: 45 });
  assert.match(text, /45-minute interview/);
  assert.match(text, /Keep to the clock/);
  assert.doesNotMatch(text, /no time limit/i);
});

test('practice mode never tells the interviewer to hurry', () => {
  const text = getInterviewerSystemInstruction(q, { mode: 'practice' });
  assert.match(text, /untimed practice session/);
  assert.match(text, /There is no time limit/);
  assert.doesNotMatch(text, /Keep to the clock/);
  assert.doesNotMatch(text, /minute interview/);
});

test('no fixed 30 minute wording is left in any mode or question type', () => {
  for (const question of [q, behavioral, { ...q, type: 'coding' as const }, { ...q, type: 'low_level_design' as const }]) {
    const practice = getInterviewerSystemInstruction(question, { mode: 'practice' });
    assert.doesNotMatch(practice, /30-minute|thirty minutes/, `practice, ${question.type}`);
    const long = getInterviewerSystemInstruction(question, { mode: 'timed', minutes: 45 });
    assert.doesNotMatch(long, /30-minute|thirty minutes/, `45 min, ${question.type}`);
    assert.doesNotMatch(long, /\{PACING\}/);
  }
});

test('behavioral pacing follows the timing', () => {
  assert.match(getInterviewerSystemInstruction(behavioral, { mode: 'timed', minutes: 30 }), /six to eight stories in 30 minutes/);
  assert.match(getInterviewerSystemInstruction(behavioral, { mode: 'timed', minutes: 45 }), /eight to ten stories in 45 minutes/);
  assert.match(getInterviewerSystemInstruction(behavioral, { mode: 'practice' }), /at the candidate's pace/);
});

test('the default is the normal 30 minute interview', () => {
  assert.match(getInterviewerSystemInstruction(q), /30-minute interview/);
});

const stage = (n: number) => ({ title: `Stage title ${n}`, brief: `Brief ${n}.`, requirements: [`req ${n}`], probes: [`probe ${n}`], advanceWhen: `solid ${n}` });
const lld: SystemDesignQuestion = { ...q, type: 'low_level_design' };
const staged: SystemDesignQuestion = { ...lld, format: 'progressive', stages: [1, 2, 3, 4].map(stage) };

test('a staged low-level design interview gets the stage plan and the release rules', () => {
  const text = getInterviewerSystemInstruction(staged, { mode: 'timed', minutes: 45 });
  assert.match(text, /staged interview/);
  assert.match(text, /Never mention later stages/);
  assert.match(text, /advance_stage/);
  assert.match(text, /<<STAGE n>>/);
  assert.match(text, /Stage plan/);
  for (let i = 1; i <= 4; i++) assert.match(text, new RegExp(`${i}\\. Stage title ${i}: Brief ${i}\\.`));
  assert.match(text, /currently on stage 1/);
  assert.doesNotMatch(text, /\{STAGE_PACING\}|\{PACING\}/);
});

test('the current stage is stated and clamped', () => {
  assert.match(getInterviewerSystemInstruction(staged, { mode: 'practice' }, 2), /currently on stage 3/);
  assert.match(getInterviewerSystemInstruction(staged, { mode: 'practice' }, 99), /currently on stage 4/);
  assert.match(getInterviewerSystemInstruction(staged, { mode: 'practice' }, -5), /currently on stage 1/);
});

test('staged pacing follows the timing', () => {
  assert.match(getInterviewerSystemInstruction(staged, { mode: 'timed', minutes: 45 }), /Roughly 11 minutes per stage/);
  const practice = getInterviewerSystemInstruction(staged, { mode: 'practice' });
  assert.match(practice, /There is no clock/);
  assert.doesNotMatch(practice, /minutes per stage/);
});

test('single-part and non-design questions get no stage text at all', () => {
  for (const question of [lld, { ...lld, format: 'single' as const }, { ...staged, type: 'coding' as const }, { ...lld, format: 'progressive' as const, stages: [stage(1), stage(2)] }]) {
    const text = getInterviewerSystemInstruction(question, { mode: 'timed', minutes: 45 });
    assert.doesNotMatch(text, /Stage plan|staged interview|advance_stage/);
  }
  assert.match(getInterviewerSystemInstruction(lld), /Follow the phases: clarify requirements and use cases/);
});
