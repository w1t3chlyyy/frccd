import { config } from './config.ts';
import { confirmTaskDraft, getTaskRecord, getUser, markTaskNotified, pendingTaskNotifications, reviewTaskSubmission, settingsDelete, settingsGet, settingsSet, taskScreenshot } from './db.ts';
import { notify, tg } from './bot.ts';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rejectKey = (id:number) => `task-rejection:${id}`;
export async function drainTaskNotifications(limit=10) {
  if (!config.botToken || !config.adminTgId) return;
  for (const sub of await pendingTaskNotifications(limit)) {
    try {
      const [task,user,blob] = await Promise.all([getTaskRecord(sub.task_id),getUser(sub.user_id),taskScreenshot(sub.screenshot_path)]);
      if (!task || !user) continue;
      const text = `Задание: ${task.title}\nПользователь: ${user.firstName}${user.username ? ` (@${user.username})` : ''}\nНаграда: ${sub.reward_days} дн. ${sub.reward_plan}\n\n${sub.caption}`.slice(0,1024);
      const form = new FormData();
      form.append('chat_id', String(config.adminTgId)); form.append('photo',blob,'screenshot'); form.append('caption',text);
      form.append('reply_markup',JSON.stringify({inline_keyboard:[[{text:'✅ Одобрить',callback_data:`task:a:${sub.id}`},{text:'❌ Отклонить',callback_data:`task:r:${sub.id}`}]]}));
      const resp = await fetch(`https://api.telegram.org/bot${config.botToken}/sendPhoto`, {method:'POST',body:form,signal:AbortSignal.timeout(20_000)});
      const result:any = await resp.json();
      if (result.ok) await markTaskNotified(sub.id,sub.screenshot_path);
      else console.warn('[tasks] Telegram notification failed:',result.description);
    } catch (e) { console.error('[tasks] notification failed:',e); }
  }
}
export async function handleTaskCallback(cb:any):Promise<boolean> {
  const m = String(cb.data || '').match(/^task:([ard]):([0-9a-f-]{36})$/i);
  if (!m || !ID.test(m[2])) return false;
  if (cb.from?.id !== config.adminTgId || !config.adminTgId) { await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Нет доступа'}); return true; }
  if (m[1] === 'd') {
    const task = await confirmTaskDraft(m[2]);
    await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Задание создано'});
    await notify(config.adminTgId, `✅ Задание «${task.title}» создано.`);
  } else if (m[1] === 'r') {
    await settingsSet(rejectKey(config.adminTgId), { id:m[2], expires:Date.now()+15*60_000 });
    await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Напишите причину'});
    await notify(config.adminTgId,'Напишите причину отклонения одним сообщением. Отмена: /cancel_task_review');
  } else {
    const result = await reviewTaskSubmission(m[2],true);
    await tg('answerCallbackQuery',{callback_query_id:cb.id,text:result.changed ? 'Одобрено' : 'Уже рассмотрено'});
    if (result.changed) {
      const u = await getUser(result.submission.user_id);
      await notify(u?.tgId || null,'✅ Задание одобрено! Награда активируется после окончания текущей подписки.');
    }
  }
  return true;
}
export async function handleTaskRejectionText(chatId:number,text:string):Promise<boolean> {
  if (chatId !== config.adminTgId) return false;
  const pending = await settingsGet<{id:string;expires:number}>(rejectKey(chatId));
  if (!pending) return false;
  if (text === '/cancel_task_review' || pending.expires < Date.now()) {
    await settingsDelete(rejectKey(chatId)); await notify(chatId,'Отклонение отменено.'); return true;
  }
  const reason = text.trim();
  if (!reason || reason.length>1000) { await notify(chatId,'Укажите причину длиной до 1000 символов.'); return true; }
  const result = await reviewTaskSubmission(pending.id,false,reason);
  await settingsDelete(rejectKey(chatId));
  if (result.changed) {
    const u = await getUser(result.submission.user_id);
    await notify(u?.tgId || null,`Задание отклонено: ${reason}\nМожно отправить его повторно.`);
  }
  await notify(chatId,result.changed ? 'Задание отклонено.' : 'Заявка уже рассмотрена.');
  return true;
}
