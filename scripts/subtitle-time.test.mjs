import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'finalsub-time-tests-'));
after(() => fs.rm(temp, { recursive: true, force: true }));

const source = await fs.readFile(new URL('../src/lib/subtitleTime.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
}).outputText;
await fs.writeFile(path.join(temp, 'subtitleTime.mjs'), compiled);

const {
  timeToMs,
  msToTime,
  secondsToTime,
  shiftSubtitleRange,
  resolveInclusiveMergeRange,
  assColorToHexAndOpacity,
  hexAndOpacityToAssColor,
} = await import(pathToFileURL(path.join(temp, 'subtitleTime.mjs')));

test('msToTime and secondsToTime never produce 60 seconds or 1000 ms', () => {
  assert.equal(msToTime(59_999.6), '00:01:00,000');
  assert.equal(secondsToTime(59.9999), '00:01:00,000');
  assert.equal(secondsToTime(3599.9999), '01:00:00,000');
  assert.equal(msToTime(-500), '00:00:00,000');
  assert.equal(timeToMs('01:02:03,456'), 3_723_456);
  assert.equal(timeToMs('00:00:05.5'), 5_500);
});

test('shiftSubtitleRange preserves positive cue duration on negative offset clamping', () => {
  const shifted = shiftSubtitleRange(500, 1500, -2000);
  assert.equal(shifted.startMs, 0);
  assert.ok(shifted.endMs > shifted.startMs);
  assert.equal(shifted.endMs, 1000);

  const forward = shiftSubtitleRange(1000, 2500, 500);
  assert.deepEqual(forward, { startMs: 1500, endMs: 3000 });
});

test('resolveInclusiveMergeRange handles 1-based inclusive bounds and rejects invalid input', () => {
  assert.deepEqual(resolveInclusiveMergeRange(1, 3, 5), { start: 0, end: 3 });
  assert.deepEqual(resolveInclusiveMergeRange(4, 5, 5), { start: 3, end: 5 });
  assert.equal(resolveInclusiveMergeRange(3, 3, 5), null);
  assert.equal(resolveInclusiveMergeRange(0, 2, 5), null);
  assert.equal(resolveInclusiveMergeRange(1, 6, 5), null);
  assert.equal(resolveInclusiveMergeRange(Number.NaN, 3, 5), null);
});

test('ASS color <-> hex + opacity round-trips BGR channel order and inverted alpha', () => {
  assert.deepEqual(assColorToHexAndOpacity('&H00FFFFFF'), { hex: '#ffffff', opacity: 100 });
  assert.deepEqual(assColorToHexAndOpacity('&H0000FF80'), { hex: '#80ff00', opacity: 100 });
  assert.deepEqual(assColorToHexAndOpacity('&H80000000'), { hex: '#000000', opacity: 50 });
  assert.equal(hexAndOpacityToAssColor('#80ff00', 100), '&H0000FF80');
  assert.equal(hexAndOpacityToAssColor('#000000', 0), '&HFF000000');
  assert.equal(hexAndOpacityToAssColor('#ffffff', 100), '&H00FFFFFF');
});
