import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { settingsGet, settingsSet, settingsInsertIfAbsent, findUser, getUser, getPlans } from './db.ts';
import { invokeConfirmedAdminOperation } from './adminRoutes.ts';
import { notify, tg } from './bot.ts';
import { parseMarketCreditCommand } from './marketCommand.ts';
import { marketFinanceReady, resolveMarketRecipient } from './marketAdmin.ts';
type Operation={method:'get'|'post';route:string;body:Record<string,unknown>};
type Draft={id:string;op:Operation;expires:number};
const names:Record<string,string>={
  'get /tasks':'Список заданий','post /tasks/create':'Создать задание','post /tasks/active':'Изменить активность задания',
  'get /users':'Пользователи','post /grant':'Выдать подписку','post /revoke':'Отозвать подписку','get /token-packs':'Пакеты токенов','post /tokens/grant':'Выдать токены',
  'post /publication/grant':'Выдать публикацию сайта на 30 дней','post /publication/renew':'Продлить сайт fracs.pro','post /potok/access':'Управление доступом к Потоку V2',
  'post /wallet/adjust':'Изменить основной баланс Fracs (₽)','post /limits/grant':'Выдать доп. лимиты поиска сегодня',
  'get /requisites':'Заявки по реквизитам','post /requisites/approve':'Подтвердить заявку по реквизитам','post /requisites/decline':'Отклонить заявку по реквизитам',
  'get /market/topups':'Заявки на пополнение API','post /market/topups/approve':'Подтвердить заявку на пополнение API','post /market/topups/decline':'Отклонить заявку на пополнение API',
  'get /market/payment-reviews':'Платежи API на проверке','post /market/payment-reviews/resolve':'Закрыть проверку платежа API',
  'get /plans':'Тарифы','post /plan':'Изменить тариф','post /plans/reset':'Сбросить тарифы','get /training':'Уроки','post /training/save':'Сохранить урок','post /training/delete':'Удалить урок',
  'get /channels':'Обязательные каналы','post /channels':'Заменить список обязательных каналов','post /channels/check':'Проверить канал',
  'get /promocodes':'Промокоды','post /promocodes/save':'Сохранить промокод','post /promocodes/delete':'Удалить промокод','post /promocodes/toggle':'Переключить промокод',
  'get /stars':'Баланс и подарки','post /stars/topup':'Выставить счёт на звёзды','get /texts':'Тексты бота','post /texts/save':'Изменить текст бота','get /emoji-pack':'Пак эмодзи','get /broadcast/audience':'Аудитория рассылки'
};
const schema=`Операции method route {body}: get /tasks; post /tasks/create {title,description,url,rewardPlan,rewardDays}; post /tasks/active {id,active}; get /users; post /grant {id или tgId или email или identifier,days,planId}; post /revoke {id или tgId или email или identifier}; post /wallet/adjust {id или tgId или email или identifier,amountRub,reason?}; post /limits/grant {id или tgId или email или identifier,extraSearches}; get /token-packs; post /tokens/grant {id или tgId или email или identifier,packId или tokens}; post /publication/grant {id или tgId или email или identifier,count}; post /publication/renew {slug,days}; post /potok/access {id или tgId или email или identifier,enabled}; get /requisites {status?}; post /requisites/approve {requestId}; post /requisites/decline {requestId}; get /market/topups; post /market/topups/approve {requestId}; post /market/topups/decline {requestId}; get /market/payment-reviews; post /market/payment-reviews/resolve {paymentId}; get /plans; post /plan {id,title?,priceRub?,days?,badge?,description?}; post /plans/reset {}; get /training; post /training/save {id?,title,body}; post /training/delete {id}; get /channels; post /channels {channels:[...]}; post /channels/check {id}; get /promocodes; post /promocodes/save {id?,code,discountPercent,maxUses,validUntil?,active,note?}; post /promocodes/delete {id}; post /promocodes/toggle {id}; get /stars; post /stars/topup {amount}; get /texts; post /texts/save {key,text}; get /emoji-pack; get /broadcast/audience. Только эти пути. Для рассылки попроси /broadcast. Не выдумывай идентификаторы, тариф, сумму и параметры; если не хватает — задай вопрос. При необходимости попроси сначала посмотреть список. Не выполняй нескольких действий за один раз.`;
function render(data:any) {const text=JSON.stringify(data,null,2)||'Нет ответа';return text.length<=3500?text:text.slice(0,3400)+'\n… Ответ сокращён; полный список в админке.';}
// Временный контекст нужен для диалога «ID» → «до какого числа подписка?».
const contextKey=(id:number)=>`admin-ai-user-context:${id}`;
const uuidPattern='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
function userIdentifiers(text:string):string[] {
  const pattern=new RegExp(`(?:${uuidPattern})|(?:[A-Za-z0-9._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,})|(?:@[A-Za-z][A-Za-z0-9_]{3,31})|(?<![\\w-])(?:\\d{5,16})(?![\\w-])`,'gi');
  const matches:string[]=text.match(pattern)||[];
  // A numeric Telegram ID can be shorter when it is the whole message.
  if (!matches.length && /^\d{1,16}$/.test(text.trim())) matches.push(text.trim());
  return [...new Set(matches.map(x=>x.toLowerCase()))];
}
function subscriptionQuestion(text:string):boolean {
  const t=text.toLowerCase();
  const read=/(подписк|оплачен|оплачена|до\s+какого|до\s+когда)/i.test(t) || (/тариф/i.test(t) && /(пользоват|клиент|аккаунт|человек|\b(?:id|telegram)\b|@| у |него|неё|нее)/i.test(t));
  const action=/(выда(?:й|ть|йте|ча)|продл(?:и|ить|ите|ение)|отозв|сним(?:и|ите|ать)|снят|удал|измен|добав|созда|назнач|отключ|сброс|купи|оформи|отмен|аннулир|обнул|активиру|деактив|замен|закры|постав)/i.test(t);
  return read && !action;
}
function soleIdentifier(text:string,ids:string[]):boolean {
  return ids.length===1 && text.trim().toLowerCase()===ids[0];
}
async function answerUser(chatId:number,identifier:string):Promise<void> {
  // A failed lookup must not leave a different person in the conversation context.
  await settingsSet(contextKey(chatId),{identifier:'',expires:0});
  if (/^\d+$/.test(identifier) && (!Number.isSafeInteger(Number(identifier)) || Number(identifier)<1)) {await notify(chatId,'Некорректный Telegram ID. Проверьте число.');return;}
  const raw=await findUser(identifier);
  if (!raw) {
    await settingsSet(contextKey(chatId),{identifier:'',expires:0});
    await notify(chatId,`Пользователь ${identifier} не найден. Проверьте ID, @username или email.`); return;
  }
  // getUser resolves the queued-subscription state, as in the user's cabinet.
  const user=await getUser(raw.id);
  if (!user) {await notify(chatId,'Не удалось получить актуальную подписку пользователя. Попробуйте ещё раз.');return;}
  await settingsSet(contextKey(chatId),{identifier,expires:Date.now()+15*60_000});
  const plans=await getPlans();
  const plan=plans.find(p=>p.id===user.planId)?.title || user.planId || 'не указан';
  const label=[user.firstName, user.username ? `@${user.username}` : '',user.tgId ? `Telegram ID: ${user.tgId}` : ''].filter(Boolean).join(' · ');
  if (!user.subscriptionUntil) {await notify(chatId,`${label}\n\nАктивной подписки нет.`);return;}
  const until=new Date(user.subscriptionUntil);
  if (!Number.isFinite(until.getTime())) {await notify(chatId,`${label}\n\nНе удалось определить дату окончания подписки.`);return;}
  const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Moscow'}).format(until);
  const active=until.getTime()>Date.now();
  await notify(chatId,`${label}\n\n${active?'Тариф':'Последний тариф'}: ${plan}\n${active?'Действует до':'Закончилась'}: ${date} (МСК).`);
}
function renderUsers(data:any):string {
  const users=Array.isArray(data?.users)?data.users:[];
  if (!users.length) return 'Пользователи не найдены.';
  const lines=users.slice(0,20).map((u:any)=>{
    const name=String(u.firstName||'Пользователь').replace(/\s+/g,' ');
    const who=u.username?`@${u.username}`:(u.tgId?`ID ${u.tgId}`:'без Telegram');
    const dt=u.subscriptionUntil?new Date(u.subscriptionUntil):null;
    const until=dt && Number.isFinite(dt.getTime()) ? new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeZone:'Europe/Moscow'}).format(dt) : '';
    return `• ${name} (${who}) — ${u.active&&until?`подписка до ${until}`:'нет активной подписки'}`;
  });
  return lines.join('\n')+(users.length>20?'\n… Показаны первые 20. Для точного поиска отправьте ID или @username.':'');
}
export async function handleAdminAi(chatId:number,text:string):Promise<boolean> {
  if (chatId!==config.adminTgId || !config.adminTgId || text.startsWith('/')) return false;
  if (text.length>3000) {await notify(chatId,'Напишите запрос до 3000 символов.');return true;}
  // The assistant never decides amounts or recipients: accept this explicit form only.
  const marketCredit=parseMarketCreditCommand(text);
  if (marketCredit || (/^\s*\+/.test(text) && /\bapi\b/i.test(text))) {
    if (!marketCredit) { await notify(chatId,'Укажите команду точно: +300р API @username'); return true; }
    if (!marketFinanceReady()) { await notify(chatId,'Пополнение баланса API ещё не подключено.'); return true; }
    try {
      const recipient=await resolveMarketRecipient(marketCredit.username);
      if (!recipient) { await notify(chatId,`Пользователь ${marketCredit.username} не найден.`); return true; }
      const operation:Operation={method:'post',route:'/market/topup',body:{id:recipient.id,amountKopecks:marketCredit.amountKopecks,requestId:randomUUID()}};
      const draft:Draft={id:randomUUID(),op:operation,expires:Date.now()+15*60_000};
      await settingsSet(`admin-ai:${draft.id}`,draft);
      if (!(await settingsGet<Draft>(`admin-ai:${draft.id}`))) throw new Error('Draft not saved');
      const amount=(marketCredit.amountKopecks/100).toLocaleString('ru-RU',{minimumFractionDigits:2});
      await notify(chatId,`Проверьте начисление на баланс API:\n${recipient.firstName} ${recipient.username?'@'+recipient.username:''}${recipient.tgId?' · Telegram ID '+recipient.tgId:''}\nСумма: ${amount} ₽\n\nПодтвердите только после проверки оплаты.`,{reply_markup:{inline_keyboard:[[{text:'✅ Подтвердить',callback_data:`aic:yes:${draft.id}`},{text:'Отмена',callback_data:`aic:no:${draft.id}`}]]}});
    } catch { await notify(chatId,'Не удалось однозначно найти пользователя. Уточните данные.'); }
    return true;
  }
  const ids=userIdentifiers(text);
  if (soleIdentifier(text,ids) || subscriptionQuestion(text)) {
    try {
      if (ids.length>1) {await notify(chatId,'Укажите одного пользователя: Telegram ID, @username, email или UUID.');return true;}
      let identifier=ids[0];
      if (!identifier) {const context=await settingsGet<{identifier:string;expires:number}>(contextKey(chatId));if(context?.identifier&&context.expires>Date.now()) identifier=context.identifier;}
      if (!identifier) {await notify(chatId,'Укажите Telegram ID, @username, email или UUID пользователя.');return true;}
      await answerUser(chatId,identifier);
    } catch(e) {console.error('[admin-ai] user lookup',e);await notify(chatId,'Не удалось получить данные пользователя. Попробуйте ещё раз.');}
    return true;
  }
  const p=config.rusapixApiKey?{url:config.rusapixUrl,key:config.rusapixApiKey,model:config.rusapixFastModel}:config.openrouterApiKey?{url:config.openrouterUrl,key:config.openrouterApiKey,model:config.openrouterFreeModel}:null;
  if (!p) {await notify(chatId,'ИИ не настроен. Для рассылки используйте /broadcast.');return true;}
  try {
    const r=await fetch(p.url+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${p.key}`},signal:AbortSignal.timeout(30000),body:JSON.stringify({model:p.model,temperature:0,messages:[{role:'system',content:`Ты помощник владельца Fracs. Верни только JSON: {"answer":"краткий ответ или уточнение", "operation":null или {"method":"get|post","route":"/путь","body":{}}}. Не утверждай, что действие выполнено. ${schema}`},{role:'user',content:text}]})});
    if(!r.ok) throw new Error(`AI HTTP ${r.status}`);
    const json:any=await r.json(); const raw=String(json?.choices?.[0]?.message?.content||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    const result=JSON.parse(raw), op=result?.operation;
    if (!op) {await notify(chatId,String(result?.answer||'Уточните запрос.').slice(0,2000));return true;}
    if (!['get','post'].includes(op.method)||!names[`${op.method} ${op.route}`]||!op.body||typeof op.body!=='object'||Array.isArray(op.body)) throw new Error('Unsupported operation');
    if (op.route === '/grant' || op.route === '/tokens/grant' || op.route === '/publication/grant' || op.route === '/wallet/adjust' || op.route === '/limits/grant' || op.route === '/publication/renew') op.body.requestId = randomUUID();
    const encoded=JSON.stringify(op.body);if(encoded.length>2600){await notify(chatId,'Слишком длинное действие для проверки. Используйте админ-панель.');return true;}
    const operation:Operation={method:op.method,route:op.route,body:JSON.parse(encoded)};
    if(operation.method==='get'||operation.route==='/channels/check') {
      // A request about a particular ID must never dump an unrelated user list.
      if (operation.route==='/users' && ids.length) {
        if (ids.length!==1) {await notify(chatId,'Укажите одного пользователя.');return true;}
        await answerUser(chatId,ids[0]);return true;
      }
      const out=await invokeConfirmedAdminOperation(operation.method,operation.route,operation.body);
      await notify(chatId,operation.route==='/users' && out.status<400 ? `Пользователи:\n${renderUsers(out.data)}` : `${names[`${op.method} ${op.route}`]}:\n${render(out.data)}`);return true;
    }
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
