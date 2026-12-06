import { config } from './config.ts';
/** Из общей БД передаём только идентификатор события. Ошибки не откатывают оплату. */
export async function pingCrm(body: {payment_id:string} | {drain:true}): Promise<boolean> {
  const url=config.crmHookUrl, secret=config.crmHookSecret;
  if (!url || !secret) return false;
  try {
    const parsed=new URL(url);
    if (parsed.protocol!=='https:' || parsed.username || parsed.password) throw new Error('CRM_HOOK_URL должен быть HTTPS');
    const res=await fetch(parsed, {method:'POST',headers:{'content-type':'application/json','x-hook-secret':secret},body:JSON.stringify(body),signal:AbortSignal.timeout(3500)});
    if (!res.ok) {console.error('[crm] delivery failed:',res.status);return false;}
    return true;
  } catch(e) {console.error('[crm] delivery unavailable:',e instanceof Error ? e.name : 'error');return false;}
}
