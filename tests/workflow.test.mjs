import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Stability, project, visible, addAttempt, addStudentScan, canReviewScan, cropsMatch, decide, effectiveStarts, manualCropsVerified, reviewExistingScan, stats, markRow, studentPages, studentReady, updateManualCrops } from '../src/model.ts';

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

const blankExam = { ...template, pages: [{ starts: [.2] }, { starts: [.3, .6] }] };
const scan = (page, changes = {}) => ({
  ...shot(page), original: `original-${page}`, aligned: `aligned-${page}`, contentId: `image-${page}`,
  pageMatrix: Array(9).fill(1), reference: `blank-${page}`, reading: `reading-${page}`,
  crops: blankExam.pages[page].starts.map((_, q) => `crop-${page}-${q}`), ...changes,
});

test('a saved ML Kit rejection can be reviewed without another scan and verified crops persist', () => {
  const failed = scan(0, { status: 'alignment', preview: 'mlkit', aligned: undefined, crops: undefined });
  const rejected = addStudentScan(book, [failed, scan(1)], [0, 1], blankExam);
  const partial = decide(rejected, 'accepted');
  assert.equal(canReviewScan(partial.history[0]), true);
  assert.equal(canReviewScan({ ...failed, reason: 'duplicate' }), false);
  assert.equal(canReviewScan({ ...failed, status: 'mismatch', reason: 'wrongPage' }), false);
  assert.equal(canReviewScan({ ...failed, status: 'mismatch', reason: 'pageOrder' }), true);
  const review = addStudentScan(partial, [reviewExistingScan(failed, blankExam.pages[0])], [0], blankExam);
  assert.equal(studentReady(review, blankExam), false);
  assert.deepEqual(review.history.at(-1).starts, [.2]);
  const approved = decide(review, 'accepted', [.24], ['manual-crop-0']);
  assert.equal(approved.pages[0].aligned, failed.original);
  assert.deepEqual(approved.pages[0].starts, [.24]);
  assert.deepEqual(approved.pages[0].crops, ['manual-crop-0']);
  assert.deepEqual(effectiveStarts(approved.pages[0], blankExam.pages[0]), [.24]);
  assert.equal(manualCropsVerified(approved.pages[0], blankExam.pages[0]), true);
  assert.equal(studentReady(approved, blankExam), true);
  const adjusted = updateManualCrops(approved, 0, [.28], ['manual-crop-0b']);
  assert.deepEqual(adjusted.pages[0].crops, ['manual-crop-0b']);
  assert.deepEqual(effectiveStarts(adjusted.pages[0], blankExam.pages[0]), [.28]);
  assert.equal(manualCropsVerified(adjusted.pages[0], blankExam.pages[0]), true);
  assert.equal(manualCropsVerified(adjusted.pages[0], { starts: [.2, .5] }), false);
  assert.equal(cropsMatch({ crops: ['crop'], cropStarts: [.2] }, [.3]), false);
});

test('all results from one scan survive reload and require individual approval', () => {
  let work = addStudentScan(book, [scan(0), scan(1)], [0, 1], blankExam);
  assert.deepEqual(work.history.map(attempt => attempt.decision), ['pending', 'pending']);
  assert.deepEqual(work.pages, []);
  work = decide(JSON.parse(JSON.stringify(work)), 'accepted');
  assert.equal(studentReady(work, blankExam), false);
  work = decide(work, 'accepted');
  assert.deepEqual(work.pages.map(page => page.crops), [['crop-0-0'], ['crop-1-0', 'crop-1-1']]);
  assert.equal(studentReady(work, blankExam), true);
});

test('short, rejected and duplicate scans require recovery before completion', () => {
  const short = decide(addStudentScan(book, [scan(0)], [0, 1], blankExam), 'accepted');
  assert.equal(studentReady(short, blankExam), false);
  assert.deepEqual(studentPages(short, blankExam).filter(page => !page.ready).map(page => page.page), [1]);
  const duplicate = addStudentScan(short, [scan(1, { contentId: 'image-0' })], [1], blankExam);
  assert.equal(duplicate.history.at(-1).reason, 'duplicate');
  assert.equal(studentReady(duplicate, blankExam), false);
  assert.throws(() => addStudentScan(book, [scan(1), scan(0)], [0, 1], blankExam));

  const rejected = addStudentScan(book, [scan(0, { status: 'mismatch' }), scan(1)], [0, 1], blankExam);
  const outOfOrderApproval = decide(rejected, 'accepted');
  assert.deepEqual(outOfOrderApproval.pages.map(page => page.page), [1]);
  assert.equal(studentReady(outOfOrderApproval, blankExam), false);
  const repaired = decide(addStudentScan(outOfOrderApproval, [scan(0)], [0], blankExam), 'accepted');
  assert.equal(studentReady(repaired, blankExam), true);

  const replacement = addStudentScan({ ...repaired, saved: true }, [scan(0, { original: 'new' })], [0], blankExam);
  assert.equal(replacement.pages[0].original, 'original-0');
  const refused = decide(replacement, 'incorrect');
  assert.equal(refused.pages[0].original, 'original-0');
  assert.equal(studentReady(refused, blankExam), false);
  const accepted = decide(replacement, 'accepted');
  assert.equal(accepted.pages[0].original, 'new');
  assert.equal(studentReady(accepted, blankExam), true);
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
