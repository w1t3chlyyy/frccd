import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('built ESM server imports successfully on cold start',()=>{
  // Run after npm run build; preview mode prevents production side effects.
  const result=spawnSync(process.execPath,['--input-type=module','-e',"await import('./api/index.js')"],{cwd:process.cwd(),env:{...process.env,VERCEL_ENV:'preview'},encoding:'utf8',timeout:15_000});
  assert.equal(result.status,0,result.stderr || String(result.error || 'server import failed'));
});
