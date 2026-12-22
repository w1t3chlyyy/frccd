import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { marketModels } from '../server/marketCatalog.ts';

test('catalog exposes approximate request price at four times upstream', () => {
  const out = marketModels({ unit: '₽ за 1 млн токенов', data: [
    {id:'model/a',title:'Test',available:true,approx_msg:0.22,vision:true,secret:'not exported'},
    {id:'model/b',title:'Small',available:true,approx_msg:0},
    {id:'model/c',title:'Down',available:true,down:true,approx_msg:1},
    {id:'model/d',title:'Bad',available:true,approx_msg:-1},
    {id:'model/e',title:'Unavailable',available:false,approx_msg:1},
    {id:'model/f',title:'Missing price',available:true},
  ]});
  assert.deepEqual(out, [
    {id:'model/a',title:'Test',averageRub:0.88,lessThan:false,vision:true},
    {id:'model/b',title:'Small',averageRub:0.04,lessThan:true,vision:false},
  ]);
});
test('unexpected unit fails closed', () => assert.throws(() => marketModels({ unit:'$', data:[] })));

test('private token rates stay out of the public catalogue', async () => {
  const {loadMarketCatalog,loadMarketRates}=await import('../server/marketCatalog.ts');
  const old=globalThis.fetch;
  try {
    globalThis.fetch=(async()=>Response.json({unit:'₽ за 1 млн токенов',data:[{id:'model/private',title:'Example',available:true,approx_msg:0.01,price_in:1.25,price_out:3.5}]})) as typeof fetch;
    const list=await loadMarketCatalog();
    assert.equal(JSON.stringify(list).includes('price_in'),false);
    assert.deepEqual(await loadMarketRates('model/private'),{inputMicrorubPerMillion:1250000,outputMicrorubPerMillion:3500000});
  } finally {globalThis.fetch=old;}
});
