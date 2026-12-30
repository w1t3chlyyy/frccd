import type { Request, Response } from 'express';
import { config } from './config.ts';
import { verifyInitData } from './webapp.ts';
import { sb } from './db.ts';

const from = '2026-01-01T00:00:00+03:00';
const end = Date.parse('2027-01-01T00:00:00+03:00');
export const recapOpen = (now = Date.now()) => now >= Date.parse(from) && now < end;
export function recapMenu(base:string, now=Date.now(), cabinet=base+'/app') {
  return {inline_keyboard:[
    [{text:'Личный кабинет',url:cabinet},{text:'Оферта',url:base+'/offer'}],
    [{text:'Конфиденциальность',url:base+'/privacy'},{text:'Соглашение',url:base+'/terms'}],
    ...(recapOpen(now)?[[{text:'Итоги года',style:'danger',web_app:{url:base+'/year.html'}}]]:[])
  ]};
}
export async function recap(req:Request,res:Response) {
  res.set('Cache-Control','private, no-store');
  if (!recapOpen()) return res.sendStatus(410);
  const auth=verifyInitData(req.get('x-tg-initdata') || '');
  const id=auth.user?.id;
  if (!auth.ok || !id || !Number.isSafeInteger(id) || id<1) return res.sendStatus(401);
  try {
    const owner=id===config.adminTgId;
    let values:number[];
    if(owner) values=[38723,121,10,278600];
    else {
      const db=sb();
      const {data,error}=await db.from('users').select('id').eq('tg_id',id).maybeSingle();
      if(error) throw error;
      const count=async(table:string,postcard=false)=>{
        if(!data) return 0;
        let query=db.from(table).select('*',{count:'exact',head:true}).eq('user_id',data.id)
          .gte('created_at',from).lt('created_at',new Date(end).toISOString());
        if(postcard) query=query.eq('postcard_built',true);
        const result=await query;
        if(result.error || result.count===null) throw new Error('count');
        return result.count;
      };
      values=await Promise.all([count('cards'),count('demos'),count('cards',true),count('published_sites')]);
    }
    if(!recapOpen()) return res.sendStatus(410);
    return res.json({owner,values,remaining:end-Date.now()});
  } catch { return res.sendStatus(503); }
}
