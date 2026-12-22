import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { marketModels } from '../server/marketCatalog.ts';

test('catalog sanitizes models and triples prices', () => {
  const out = marketModels({ unit: '₽ за 1 млн токенов', data: [
    {id:'model/a',title:'Test',available:true,price_in:0.1234,price_out:1.2345,vision:true, secret:'not exported'},
    {id:'model/b',title:'Down',available:true,down:true,price_in:1,price_out:1},
    {id:'model/c',title:'Bad',available:true,price_in:-1,price_out:1},
    {id:'model/d',title:'Unavailable',available:false,price_in:1,price_out:1},
  ]});
  assert.deepEqual(out, [{id:'model/a',title:'Test',priceIn:0.3702,priceOut:3.7035,vision:true}]);
});

test('unexpected unit fails closed', () => {
  assert.throws(() => marketModels({ unit: '$', data: [] }));
});
