import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Stability, project, visible, addAttempt, decide, stats, markRow } from '../src/model.ts';

const template = { id: 'T', saved: true, pages: [{}, {}] };
const book = { template: 'T', saved: false, pages: [], history: [] };
const shot = (page, status = 'ok') => ({
  page,
  status,
  ms: 320,
  aligned: 'a',
  matrix: Array(9).fill(1),
});
test('page order, rejection and replacement survive a reload', () => {
  let b = addAttempt(book, shot(0, 'mismatch'), template);
  assert.equal(b.pages.length, 0);
  assert.throws(() => decide(b, 'accepted'));
  assert.throws(() => addAttempt(b, shot(1), template));
  b = addAttempt(b, shot(0), template);
  assert.equal(b.pages.length, 0);
  assert.throws(() => addAttempt(b, shot(0), template));
  b = decide(JSON.parse(JSON.stringify(b)), 'accepted');
  b = decide(addAttempt(b, shot(1), template), 'accepted');
  assert.throws(() => addAttempt(b, shot(2), template));
  b = addAttempt(b, shot(0, 'blur'), template);
  b = decide(addAttempt(b, shot(0), template), 'incorrect');
  assert.equal(b.pages[0], b.history[1]);
  b = decide(addAttempt(b, { ...shot(0), aligned: 'new' }, template), 'accepted');
  assert.equal(b.pages[0].aligned, 'new');
  assert.equal(b.pages.length, 2);
  assert.deepEqual(stats(b), { total: 2, firstGood: 1, wrong: 1, retries: 4, mean: 320 });
});
test('never accept without aligned image, homography and expected template', () => {
  assert.throws(() => addAttempt(book, shot(0), { ...template, id: 'another' }));
  for (const fields of [{ matrix: [] }, { aligned: undefined }])
    assert.throws(() => decide(addAttempt(book, { ...shot(0), ...fields }, template), 'accepted'));
});
test('marked starts persist and incomplete modern scans cannot advance', () => {
  const rows = markRow(markRow([], .55), .2);
  assert.deepEqual(rows, [.2, .55]);
  assert.deepEqual(markRow(rows, .56), [.2]);
  const empty = { ...book, template: undefined, id: 'T' };
  const flat = { ...shot(0), pageMatrix: Array(9).fill(1) };
  const t = decide(addAttempt(empty, flat), 'accepted', rows);
  assert.deepEqual(JSON.parse(JSON.stringify(t)).pages[0].starts, rows);
  const good = { ...flat, reference: 'f', reading: 'r', crops: ['1', '2'] };
  assert.equal(addAttempt(book, good, t).history[0].decision, 'pending');
  for (const bad of [{crops: ['1']}, {pageMatrix: []}, {reference: ''}, {status: 'alignment'}]) {
    assert.equal(addAttempt(book, {...good, ...bad}, t).history[0].decision, 'rejected');
  }
});
test('stability requires consecutive good frames and fires once', () => {
  const s = new Stability();
  const frame = (x, t) => s.update(x === null ? [] : [x], t, 3);
  [1, 3, 5, 7, null, 1, 1, 1, 1].forEach((x, i) => assert.equal(frame(x, i * 100), false));
  for (let i = 0; i < 10; i++) assert.equal(frame(1, 2000 + i * 100), i === 5);
});
test('holding, dropped or delayed samples restart the capture timer', () => {
  const gate = new Stability();
  const page = [10,10,310,10,310,430,10,430];
  for (const t of [0,125,250]) assert.equal(gate.update(page,t,5),false);
  assert.equal(gate.update([],375,5),false);
  assert.equal(gate.update(page,355,5),false);
  for (const t of [500,625,1000,1125,1250,1375]) assert.equal(gate.update(page,t,5),false);
  assert.equal(gate.update(page,1500,5),true);
  assert.equal(gate.update(page,1625,5),false);
  const retry = new Stability();
  for (const t of [0,125,250,375]) assert.equal(retry.update(page,t,5),false);
  assert.equal(retry.update(page,500,5),true);
});
test('a jump to a question hides the frame and resets stability even in manual mode', () => {
  const gate = new Stability();
  const page = [10,10,310,10,310,430,10,430];
  const box = [50,130,270,130,270,280,50,280];
  for (let i = 0; i < 5; i++) gate.update(page, 100*i, 5);
  assert.equal(gate.update(box, 500, 5), false);
  assert.equal(gate.count, 1);
  gate.update(page, 600, 5);
  assert.equal(gate.count, 1);
  gate.update(page, 700, 5);
  assert.equal(gate.count, 2);
});
test('rotated preview, center crop and clipping', () => {
  const f = { width: 400, height: 300, corners: [40, 20], rotation: 90 };
  assert.deepEqual(project({ ...f, rotation: 0 }, 800, 300, true), [240, 20]);
  assert.deepEqual(project(f, 300, 400), [280, 40]);
  assert.deepEqual(project({ ...f, rotation: 270 }, 300, 400), [20, 360]);
  assert.deepEqual(project({ ...f, rotation: 180 }, 400, 300), [360, 280]);
  const cropped = project(
    { ...f, rotation: 0, corners: [10, 10, 390, 10, 390, 290, 10, 290] },
    300,
    300
  );
  assert.equal(visible(cropped, 300, 300), false);
  const tallScreenFrame = {
    width: 400,
    height: 300,
    corners: [20, 20, 380, 20, 380, 280, 20, 280],
    rotation: 90,
  };
  assert.equal(visible(project(tallScreenFrame, 300, 650), 300, 650), false);
  assert.equal(visible(project(tallScreenFrame, 300, 650, true), 300, 650), true);
});
