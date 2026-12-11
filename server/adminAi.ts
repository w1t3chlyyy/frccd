import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { settingsGet, settingsSet, settingsInsertIfAbsent } from './db.ts';
import { invokeConfirmedAdminOperation } from './adminRoutes.ts';
import { notify, tg } from './bot.ts';
type Operation={method:'get'|'post';route:string;body:Record<string,unknown>};
type Draft={id:string;op:Operation;expires:number};
const names:Record<string,string>={
  'get /tasks':'Список заданий','post /tasks/create':'Создать задание','post /tasks/active':'Изменить активность задания',
  'get /users':'Пользователи','post /grant':'Выдать подписку','post /revoke':'Отозвать подписку','get /token-packs':'Пакеты токенов','post /tokens/grant':'Выдать токены',
  'get /plans':'Тарифы','post /plan':'Изменить тариф','post /plans/reset':'Сбросить тарифы','get /training':'Уроки','post /training/save':'Сохранить урок','post /training/delete':'Удалить урок',
  'get /channels':'Обязательные каналы','post /channels':'Заменить список обязательных каналов','post /channels/check':'Проверить канал',
  'get /promocodes':'Промокоды','post /promocodes/save':'Сохранить промокод','post /promocodes/delete':'Удалить промокод','post /promocodes/toggle':'Переключить промокод',
  'get /stars':'Баланс и подарки','post /stars/topup':'Выставить счёт на звёзды','get /texts':'Тексты бота','post /texts/save':'Изменить текст бота','get /emoji-pack':'Пак эмодзи','get /broadcast/audience':'Аудитория рассылки'
};
const schema=`Операции method route {body}: get /tasks; post /tasks/create {title,description,url,rewardPlan,rewardDays}; post /tasks/active {id,active}; get /users; post /grant {id или tgId или email,days,planId}; post /revoke {id или tgId или email}; get /token-packs; post /tokens/grant {id или tgId или email,packId или tokens}; get /plans; post /plan {id,title?,priceRub?,days?,badge?,description?}; post /plans/reset {}; get /training; post /training/save {id?,title,body}; post /training/delete {id}; get /channels; post /channels {channels:[...]}; post /channels/check {id}; get /promocodes; post /promocodes/save {id?,code,discountPercent,maxUses,validUntil?,active,note?}; post /promocodes/delete {id}; post /promocodes/toggle {id}; get /stars; post /stars/topup {amount}; get /texts; post /texts/save {key,text}; get /emoji-pack; get /broadcast/audience. Только эти пути. Для рассылки попроси /broadcast. Не выдумывай идентификаторы, тариф, сумму и параметры; если не хватает — задай вопрос. При необходимости попроси сначала посмотреть список. Не выполняй нескольких действий за один раз.`;
function render(data:any) {const text=JSON.stringify(data,null,2)||'Нет ответа';return text.length<=3500?text:text.slice(0,3400)+'\n… Ответ сокращён; полный список в админке.';}
export async function handleAdminAi(chatId:number,text:string):Promise<boolean> {
  if (chatId!==config.adminTgId || !config.adminTgId || text.startsWith('/')) return false;
  if (text.length>3000) {await notify(chatId,'Напишите запрос до 3000 символов.');return true;}
  const p=config.rusapixApiKey?{url:config.rusapixUrl,key:config.rusapixApiKey,model:config.rusapixFastModel}:config.openrouterApiKey?{url:config.openrouterUrl,key:config.openrouterApiKey,model:config.openrouterFreeModel}:null;
  if (!p) {await notify(chatId,'ИИ не настроен. Для рассылки используйте /broadcast.');return true;}
  try {
    const r=await fetch(p.url+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${p.key}`},signal:AbortSignal.timeout(30000),body:JSON.stringify({model:p.model,temperature:0,messages:[{role:'system',content:`Ты помощник владельца Fracs. Верни только JSON: {"answer":"краткий ответ или уточнение", "operation":null или {"method":"get|post","route":"/путь","body":{}}}. Не утверждай, что действие выполнено. ${schema}`},{role:'user',content:text}]})});
    if(!r.ok) throw new Error(`AI HTTP ${r.status}`);
    const json:any=await r.json(); const raw=String(json?.choices?.[0]?.message?.content||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    const result=JSON.parse(raw), op=result?.operation;
    if (!op) {await notify(chatId,String(result?.answer||'Уточните запрос.').slice(0,2000));return true;}
    if (!['get','post'].includes(op.method)||!names[`${op.method} ${op.route}`]||!op.body||typeof op.body!=='object'||Array.isArray(op.body)) throw new Error('Unsupported operation');
    if (op.route==='/grant') op.body.requestId=randomUUID();
    const encoded=JSON.stringify(op.body);if(encoded.length>2600){await notify(chatId,'Слишком длинное действие для проверки. Используйте админ-панель.');return true;}
    const operation:Operation={method:op.method,route:op.route,body:JSON.parse(encoded)};
    if(operation.method==='get'||operation.route==='/channels/check') {const out=await invokeConfirmedAdminOperation(operation.method,operation.route,operation.body);await notify(chatId,`${names[`${op.method} ${op.route}`]}:\n${render(out.data)}`);return true;}
    const draft:Draft={id:randomUUID(),op:operation,expires:Date.now()+15*60_000};
    await settingsSet(`admin-ai:${draft.id}`,draft);
    if (!(await settingsGet<Draft>(`admin-ai:${draft.id}`))) throw new Error('Draft not saved');
    await notify(chatId,`Проверьте действие: ${names[`${op.method} ${op.route}`]}\n\nПараметры:\n${encoded}\n\nБез подтверждения ничего не изменится.`,{reply_markup:{inline_keyboard:[[{text:'✅ Подтвердить',callback_data:`aic:yes:${draft.id}`},{text:'Отмена',callback_data:`aic:no:${draft.id}`}]]}});
  } catch(e) {console.error('[admin-ai]',e);await notify(chatId,'Не удалось обработать запрос. Уточните его или используйте админ-панель.');}
  return true;
}
export async function handleAdminAiCallback(cb:any):Promise<void> {
  if (!config.adminTgId||cb.from?.id!==config.adminTgId||cb.message?.chat?.id!==config.adminTgId||cb.message?.chat?.type!=='private'){await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Нет доступа'});return;}
  const [,action,id]=String(cb.data).split(':');if(!/^[0-9a-f-]{36}$/i.test(id||'')) return;
  const draft=await settingsGet<Draft>(`admin-ai:${id}`);
  if(!draft||draft.expires<Date.now()){await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Запрос устарел',show_alert:true});return;}
  if(!['yes','no'].includes(action)) return;
  if(!await settingsInsertIfAbsent(`admin-ai-consumed:${id}`,{at:Date.now()})){await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Уже обработано'});return;}
  if(action==='no'){await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Отменено'});return;}
  await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Выполняю'});
  try {const out=await invokeConfirmedAdminOperation(draft.op.method,draft.op.route,draft.op.body);await notify(config.adminTgId,`${out.status>=400?'Не выполнено':'Результат'}:\n${render(out.data)}`);}
  catch(e){console.error('[admin-ai] action',e);await notify(config.adminTgId,'Не удалось получить результат. Перед повтором проверьте состояние в админке: действие могло выполниться.');}
}
