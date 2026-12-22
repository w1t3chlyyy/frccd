import { sb, useSupabase } from './db.ts';
type Lookup = (id:string, provider:'cryptobot'|'xrocket')=>Promise<boolean>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function findPendingUnlinked(id:string, provider:'cryptobot'|'xrocket'):Promise<boolean> {
  if (!useSupabase) return false;
  const result=await sb().from('payments').select('id').eq('id',id).eq('provider',provider).eq('status','pending').is('provider_id',null).maybeSingle();
  if(result.error) throw new Error('payment correlation unavailable');
  return Boolean(result.data);
}
/** Only call after a verified webhook. Nonmatching external invoices are ignored. */
export async function needsInvoiceCorrelationRetry(candidate:unknown, provider:'cryptobot'|'xrocket', lookup:Lookup=findPendingUnlinked):Promise<boolean> {
  if(typeof candidate!=='string'||!UUID.test(candidate)) return false;
  return lookup(candidate,provider);
}
