import test from 'node:test';
import assert from 'node:assert/strict';
import { questionsFor, scoreProposal } from '../src/ai.ts';

test('only accepted, complete crops from the marked template enter the AI queue', () => {
  const page = {decision:'accepted',status:'ok',aligned:'scan',pageMatrix:Array(9).fill(1),crops:['q1']};
  const template = [{starts:[.25]}];
  assert.deepEqual(questionsFor([page],template),[{id:'S1·1',source:'q1'}]);
  for (const change of [{decision:'pending'},{status:'mismatch'},{crops:[]},{pageMatrix:[]}])
    assert.throws(() => questionsFor([{...page,...change}],template));
  assert.throws(() => questionsFor([],template));
  assert.throws(() => questionsFor([page],[{starts:[]}]));
});
test('scores are bounded by the answer key and review results have no score', () => {
  assert.equal(scoreProposal(4.5,5,false),4.5);
  assert.equal(scoreProposal(0,5,false),0);
  for (const score of [-1,6,Infinity,NaN,"4",null])
    assert.equal(scoreProposal(score,5,false),null);
  assert.equal(scoreProposal(3,5,true),null);
});
