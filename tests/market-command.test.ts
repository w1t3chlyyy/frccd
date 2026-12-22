import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseMarketCreditCommand as parse } from '../server/marketCommand.ts';
test('explicit command binds amount and exact username', () => {
  assert.deepEqual(parse('+300р Api @username'),{username:'@username',amountKopecks:30000});
  assert.deepEqual(parse('+3,50 ₽ API @test_user'),{username:'@test_user',amountKopecks:350});
});
test('ambiguous, invalid or imprecise instructions are not executed', () => {
  for (const cmd of ['300р Api @username','+300р Api @one @two','+0р Api @username','+0,999р Api @username','+1000001р Api @username','+300р Api username','+300р Api @user','+300р Api @username спасибо']) assert.equal(parse(cmd),null,cmd);
});
