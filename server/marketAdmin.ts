import { config } from './config.ts';
import { sb, useSupabase } from './db.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Private beta: access remains restricted to the configured owner.
export const marketFinanceReady = () => useSupabase && Number.isSafeInteger(config.adminTgId) && config.adminTgId > 0;

export type MarketRecipient = { id: string; username: string | null; firstName: string; tgId: number | null };
export async function resolveMarketRecipient(input: string): Promise<MarketRecipient | null> {
  if (!useSupabase) throw new Error('market storage unavailable');
  const raw=input.trim(); let query=sb().from('users').select('id,username,first_name,tg_id');
  if (UUID.test(raw)) query=query.eq('id',raw);
  else if (/^@[A-Za-z0-9_]{5,32}$/.test(raw)) query=query.ilike('username',raw.slice(1).replace(/[%_\\]/g,'\\$&'));
  else if (/^\d{5,16}$/.test(raw) && Number.isSafeInteger(Number(raw))) query=query.eq('tg_id',Number(raw));
  else if (/^[^\s@%_\\]+@[^\s@%_\\]+\.[^\s@%_\\]+$/.test(raw)) query=query.ilike('email',raw.toLowerCase());
  else throw new Error('invalid recipient');
  const r=await query.limit(2); if(r.error) throw new Error('recipient lookup failed');
  if((r.data||[]).length>1) throw new Error('ambiguous recipient');
  const u=r.data?.[0]; return u ? {id:u.id, username:u.username, firstName:u.first_name || 'Пользователь', tgId:u.tg_id == null ? null : Number(u.tg_id)} : null;
}
export async function creditMarketWallet(userId: string, amountKopecks: number, requestId: string) {
  if (!marketFinanceReady() || !useSupabase || !config.adminTgId) throw new Error('market finance unavailable');
  if (!UUID.test(userId) || !UUID.test(requestId) || !Number.isSafeInteger(amountKopecks) || amountKopecks < 100 || amountKopecks > 100_000_000) throw new Error('invalid credit');
  const result=await sb().rpc('fracs_market_admin_credit',{p_user_id:userId,p_amount_kopecks:amountKopecks,p_request_id:requestId,p_actor_tg_id:config.adminTgId});
  if(result.error || !result.data) throw new Error('credit failed');
  return result.data as {balance_kopecks:number;credited:boolean};
}
