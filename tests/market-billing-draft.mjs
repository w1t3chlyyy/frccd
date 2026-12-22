// Isolated draft test only; run from the repository root after installing @electric-sql/pglite without saving.
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const db=new PGlite();const u='00000000-0000-0000-0000-000000000001',v='00000000-0000-0000-0000-000000000002',a='10000000-0000-0000-0000-000000000001',b='10000000-0000-0000-0000-000000000002',c='10000000-0000-0000-0000-000000000003';
try {
 await db.exec(`create role anon;create role authenticated;create role service_role;create table public.users(id uuid primary key);create table public.market_wallets(user_id uuid primary key references public.users(id),balance_kopecks bigint not null default 0,updated_at timestamptz default now());insert into public.users values('${u}'),('${v}');insert into public.market_wallets(user_id,balance_kopecks) values('${u}',2),('${v}',1);`);
 await db.exec(await readFile(new URL('../docs/drafts/market_billing.sql', import.meta.url),'utf8'));
 async function reserve(user,id,n){return (await db.query('select public.fracs_market_reserve_usage($1,$2,$3) as x',[user,id,n])).rows[0].x}
 async function settle(user,id,n){return (await db.query('select public.fracs_market_settle_usage($1,$2,$3) as x',[user,id,n])).rows[0].x}
 async function balance(user){const x=(await db.query('select balance_kopecks,balance_microrub_remainder from public.market_wallets where user_id=$1',[user])).rows[0];return Number(x.balance_kopecks)*10000+x.balance_microrub_remainder}
 assert.equal((await reserve(u,a,15000)).status,'reserved'); assert.equal(await balance(u),5000);
 assert.equal((await reserve(u,a,15000)).created,false);assert.equal(await balance(u),5000);
 assert.equal((await reserve(u,b,6000)).status,'insufficient');assert.equal(await balance(u),5000);
 await assert.rejects(()=>reserve(u,a,14000));await assert.rejects(()=>settle(u,a,15001));await assert.rejects(()=>settle(v,a,100));assert.equal(await balance(u),5000);
 assert.equal((await settle(u,a,430)).settled,true);assert.equal(await balance(u),19570);assert.equal((await settle(u,a,430)).settled,false);assert.equal(await balance(u),19570);await assert.rejects(()=>settle(u,a,431));
 const r=await Promise.all([reserve(v,b,9000),reserve(v,c,9000)]);assert.equal(r.filter(x=>x.status==='reserved').length,1);assert.equal(await balance(v),1000);
 console.log('Draft SQL tests passed: sub-kopeck amounts, insufficient funds, retries, isolation and competing reservations');
}finally{await db.close()}
