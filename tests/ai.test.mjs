import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRubricDrafts, normalizeReading, normalizeRubricDraft, questionsFor, scoreProposal } from '../src/ai.ts';

test('only accepted, complete crops from the marked template enter the AI queue', () => {
  const page = {decision:'accepted',status:'ok',aligned:'scan',pageMatrix:Array(9).fill(1),crops:['q1']};
  const template = [{starts:[.25]}];
  assert.deepEqual(questionsFor([page],template),[{id:'S1·1',source:'q1'}]);
  for (const change of [{decision:'pending'},{status:'mismatch'},{crops:[]},{pageMatrix:[]}])
    assert.throws(() => questionsFor([{...page,...change}],template));
  assert.throws(() => questionsFor([],template));
  assert.throws(() => questionsFor([page],[{starts:[]}]));
  const manual = {...page,status:'review',pageMatrix:undefined};
  assert.deepEqual(questionsFor([manual],template),[{id:'S1·1',source:'q1'}]);
  assert.throws(() => questionsFor([{...manual,decision:'pending'}],template));
});
test('scores are bounded by the answer key and review results have no score', () => {
  assert.equal(scoreProposal(4.5,5,false),4.5);
  assert.equal(scoreProposal(0,5,false),0);
  for (const score of [-1,6,Infinity,NaN,"4",null])
    assert.equal(scoreProposal(score,5,false),null);
  assert.equal(scoreProposal(3,5,true),null);
});
test('doubtful text is masked while legible evidence and confidence are retained', () => {
  const reading = normalizeReading({status:'uncertain',text:'Bir örnek ve ⟦bir⟧ başka örnek; bir kent.',
    model_confidence:.8,doubts:[{excerpt:'⟦bir⟧',reason:'Belirsiz'}]});
  assert.equal(reading.text,'Bir örnek ve ⟦bir⟧ başka örnek; bir kent.');
  assert.equal(reading.gradingText,'Bir örnek ve [OKUNAMADI] başka örnek; bir kent.');
  assert.equal(reading.status,'uncertain');
  assert.equal(reading.model_confidence,.8);
  assert.equal(normalizeReading({status:'uncertain',text:'Tahmin'}).status,'unreadable');
  assert.equal(normalizeReading({status:'uncertain',text:'Küçük ⟦işaret'}).gradingText,undefined);
  assert.equal(normalizeReading({status:'read',text:'[OKUNAMADI]'}).status,'unreadable');
});
test('rubric drafts normalize bounds and merge cleanly in overwrite or fill-empty modes', () => {
  assert.deepEqual(normalizeRubricDraft({answer:'  Dandanakan (7p) + Pasinler (8p)  ',max:'15',note:'  Açık  '}),
    {answer:'Dandanakan (7p) + Pasinler (8p)',max:15,note:'Açık'});
  assert.deepEqual(normalizeRubricDraft({answer:'Cevap',max:0,note:''}),{answer:'Cevap',max:null});
  assert.deepEqual(normalizeRubricDraft({answer:'Cevap',max:1500}),{answer:'Cevap',max:null});
  const existing = {'S1·1':{answer:'Eski',max:'10'},'S1·2':{answer:'',max:''}};
  const drafts = {'S1·1':{answer:'Yeni',max:15},'S1·2':{answer:'İkinci',max:14}};
  assert.deepEqual(mergeRubricDrafts(existing,drafts,'fill-empty'),
    {'S1·1':{answer:'Eski',max:'10'},'S1·2':{answer:'İkinci',max:'14'}});
  assert.deepEqual(mergeRubricDrafts(existing,drafts,'overwrite'),
    {'S1·1':{answer:'Yeni',max:'15'},'S1·2':{answer:'İkinci',max:'14'}});
});
