import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewBatches,parseReview} from '../server/publicationAi.ts';
test('publication reviews the entire compiled bundle including its tail',()=>{
 const files=[{path:'assets/main.js',content:Buffer.from('a'.repeat(190000)+'tail')}];
 const batches=reviewBatches(files);
 assert.ok(batches.length>1);
 assert.ok(batches.flat().at(-1)?.text.endsWith('tail'));
 assert.ok(batches.flat().every(part=>part.text.length<=32000));
});
test('publication accepts fenced JSON and fails closed on unknown verdicts',()=>{
 assert.equal(parseReview('```json\n{"verdict":"allow"}\n```'),'allow');
 assert.equal(parseReview('{"verdict":"reject"}'),'reject');
 assert.throws(()=>parseReview('{"ok":true}'));
});
