import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateRetailMicrorub,parseTokenRates} from '../server/marketEstimate.ts';

test('estimate uses four times the token rates with sub-kopeck precision',()=>{
 const rates=parseTokenRates(2.9,2.9);assert.ok(rates);
 assert.equal(estimateRetailMicrorub({prompt_tokens:32,completion_tokens:5},rates),430);
 assert.equal(estimateRetailMicrorub({prompt_tokens:1,completion_tokens:0},rates),12);
 assert.equal(estimateRetailMicrorub({prompt_tokens:0,completion_tokens:0},rates),0);
 assert.equal(estimateRetailMicrorub({prompt_tokens:1},rates),null);
 assert.equal(estimateRetailMicrorub({prompt_tokens:-1,completion_tokens:0},rates),null);
});
test('invalid rates never produce a price',()=>{
 for(const v of [undefined,null,NaN,Infinity,-1,1_000_001,'1']) assert.equal(parseTokenRates(v,1),null);
 assert.equal(estimateRetailMicrorub({prompt_tokens:1,completion_tokens:1},null),null);
});
