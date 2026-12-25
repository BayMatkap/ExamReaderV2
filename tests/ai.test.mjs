import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRubricDrafts, normalizeReading, normalizeRubricDraft, questionsFor, rubricText, sameRubric, scoreProposal } from '../src/ai.ts';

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
test('rubric drafts normalize criteria/bounds and merge cleanly in overwrite or fill-empty modes', () => {
  assert.deepEqual(normalizeRubricDraft({
    answer:'  Dandanakan + Pasinler  ',
    max:null,
    criteria:[{text:'  Dandanakan sonucu  ',points:'7'},{text:'Pasinler sonucu',points:8},{text:'',points:null}],
    note:'  Açık  ',
  }), {
    answer:'Dandanakan + Pasinler',
    max:15,
    criteria:[{text:'Dandanakan sonucu',points:7},{text:'Pasinler sonucu',points:8}],
    note:'Açık',
  });
  assert.deepEqual(normalizeRubricDraft({answer:'Cevap',max:0,note:''}),{answer:'Cevap',max:null,criteria:[]});
  assert.deepEqual(normalizeRubricDraft({answer:'Cevap',max:1500}),{answer:'Cevap',max:null,criteria:[]});
  const existing = {
    'S1·1':{answer:'Eski',max:'10',criteria:[{text:'Eski ölçüt',points:'10'}]},
    'S1·2':{answer:'',max:'',criteria:[]},
  };
  const drafts = {
    'S1·1':{answer:'Yeni',max:15,criteria:[{text:'Ö1',points:7},{text:'Ö2',points:8}]},
    'S1·2':{answer:'İkinci',max:14,criteria:[{text:'Ö3',points:14}]},
  };
  assert.deepEqual(mergeRubricDrafts(existing,drafts,'fill-empty'), {
    'S1·1':{answer:'Eski',max:'10',criteria:[{text:'Eski ölçüt',points:'10'}]},
    'S1·2':{answer:'İkinci',max:'14',criteria:[{text:'Ö3',points:'14'}]},
  });
  assert.deepEqual(mergeRubricDrafts(existing,drafts,'overwrite'), {
    'S1·1':{answer:'Yeni',max:'15',criteria:[{text:'Ö1',points:'7'},{text:'Ö2',points:'8'}]},
    'S1·2':{answer:'İkinci',max:'14',criteria:[{text:'Ö3',points:'14'}]},
  });
  const r1 = {answer:'Özet',max:15,criteria:[{text:'Ö1',points:7},{text:'Ö2',points:8}]};
  assert.match(rubricText(r1), /Özet[\s\S]*- Ö1 \(7 puan\)[\s\S]*- Ö2 \(8 puan\)/);
  assert.equal(sameRubric(r1,{...r1,criteria:[{text:'Ö1',points:7},{text:'Ö2',points:8}]}),true);
  assert.equal(sameRubric(r1,{...r1,criteria:[{text:'Ö1',points:5},{text:'Ö2',points:10}]}),false);
});
