import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { notify, tg } from './bot.ts';
import { settingsGet, settingsSet, broadcastAudienceCount, broadcastCreate, broadcastSummary } from './db.ts';
import { drainBroadcast } from './broadcast.ts';
const key = (id:number) => `broadcast-compose:${id}`;
type Draft = { state:'waiting'|'waiting_button'|'ready'|'sent'|'cancelled'; id:string; expires:number; previewId?:number; button?:{text:string;url:string} };
const ttl=30*60_000;
async function save(chatId:number,draft:Draft) {
  await settingsSet(key(chatId),draft);
  const got=await settingsGet<Draft>(key(chatId));
  if (!got || got.id!==draft.id || got.state!==draft.state) throw new Error('Не удалось сохранить черновик.');
}
export async function broadcastInput(msg:any):Promise<boolean> {
  const chat=msg.chat.id as number;
  if (config.adminTgId<=0 || msg.from.id!==config.adminTgId || chat!==config.adminTgId) return false;
  const cmd=String(msg.text||'').trim().split(/\s/)[0].split('@')[0].toLowerCase();
  if (cmd==='/broadcast') {
    await save(chat,{state:'waiting',id:randomUUID(),expires:Date.now()+ttl});
    await notify(chat,'Отправьте одним сообщением текст или медиа с подписью для рассылки. Форматирование сохраняется. Затем покажу предпросмотр и попрошу подтвердить. Отмена: /cancel_broadcast');
    return true;
  }
  if (cmd==='/cancel_broadcast') { await save(chat,{state:'cancelled',id:randomUUID(),expires:Date.now()}); await notify(chat,'Черновик рассылки отменён.'); return true; }
  const draft=await settingsGet<Draft>(key(chat));
  if (!draft || !['waiting','waiting_button'].includes(draft.state) || draft.expires<Date.now()) return false;
  if (draft.state==='waiting_button') {
    const parts=String(msg.text||'').split('|'); const text=(parts[0]||'').trim(); const raw=(parts[1]||'').trim();
    let url=''; try { const parsed=new URL(raw); if(parsed.protocol!=='https:' || parsed.username || parsed.password || raw.length>2048) throw new Error(); url=parsed.toString(); } catch { /* invalid URL */ }
    if(parts.length!==2 || !text || text.length>64 || !url) {await notify(chat,'Отправьте: Название кнопки | https://ссылка. Название — до 64 символов.');return true;}
    const result=await tg('editMessageReplyMarkup',{chat_id:chat,message_id:draft.previewId,reply_markup:{inline_keyboard:[[{text,url}]]}});
    if(!result?.ok) {await notify(chat,'Не удалось добавить кнопку в предпросмотр. Попробуйте другую ссылку.');return true;}
    draft.button={text,url}; draft.state='ready'; await save(chat,draft);
    await notify(chat,'Кнопка добавлена к предпросмотру выше. Отправить рассылку?',{reply_markup:{inline_keyboard:[[{text:'✅ Отправить',callback_data:`bc:send:${draft.id}`},{text:'Отмена',callback_data:`bc:cancel:${draft.id}`}],[{text:'✏️ Изменить кнопку',callback_data:`bc:button:${draft.id}`}]]}}); return true;
  }
  if (cmd.startsWith('/')) { await notify(chat,'Ожидаю сообщение для рассылки. Для отмены: /cancel_broadcast'); return true; }
  if (msg.media_group_id || msg.has_protected_content || !(msg.text || msg.photo || msg.video || msg.animation || msg.document || msg.audio || msg.voice)) {
    await notify(chat,'Поддерживается одно обычное сообщение: текст, фото, видео, GIF, файл или аудио. Альбомы и защищённый контент пока не поддерживаются.'); return true;
  }
  const copy=await tg('copyMessage',{chat_id:chat,from_chat_id:chat,message_id:msg.message_id});
  if (!copy?.ok || !Number.isSafeInteger(copy?.result?.message_id)) { await notify(chat,'Telegram не разрешил скопировать сообщение для предпросмотра. Рассылка не запущена.'); return true; }
  draft.state='ready'; draft.previewId=copy.result.message_id; await save(chat,draft);
  const count=await broadcastAudienceCount();
  await notify(chat,`Выше — предпросмотр. Потенциальных получателей: ${count}. Отправить?`,{reply_markup:{inline_keyboard:[[{text:'✅ Отправить',callback_data:`bc:send:${draft.id}`},{text:'Отмена',callback_data:`bc:cancel:${draft.id}`}],[{text:'➕ Добавить кнопку',callback_data:`bc:button:${draft.id}`}]]}});
  return true;
}
export async function broadcastCallback(cb:any):Promise<void> {
  if (!config.adminTgId || cb.from?.id!==config.adminTgId || cb.message?.chat?.id!==config.adminTgId || cb.message?.chat?.type!=='private') { await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Нет доступа'}); return; }
  const [,action,id]=String(cb.data).split(':'); const draft=await settingsGet<Draft>(key(config.adminTgId));
  if (!draft || draft.state!=='ready' || draft.id!==id || draft.expires<Date.now() || !draft.previewId) { await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Черновик устарел',show_alert:true}); return; }
  if (action==='button') { draft.state='waiting_button'; await save(config.adminTgId,draft); await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Ожидаю название и ссылку'}); await notify(config.adminTgId,'Отправьте название и ссылку через вертикальную черту:\nНапример: Открыть сайт | https://fracs.pro\nОтмена всей рассылки: /cancel_broadcast'); return; }
  if (action==='cancel') { draft.state='cancelled'; await save(config.adminTgId,draft); await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Отменено'}); return; }
  if (action!=='send') return;
  await tg('answerCallbackQuery',{callback_query_id:cb.id,text:'Добавляю в очередь'});
  const payload=JSON.stringify({kind:'tg-copy-v1',sourceChatId:config.adminTgId,sourceMessageId:draft.previewId,button:draft.button || null});
  const r=await broadcastCreate(draft.id,payload); // ID is stable, creation is idempotent.
  draft.state='sent'; await save(config.adminTgId,draft);
  await drainBroadcast().catch(e=>console.error('[broadcast]',e));
  const st=await broadcastSummary(draft.id);
  await notify(config.adminTgId,`Рассылка в очереди: ${r.total}. Отправлено: ${st.sent||0}, ожидают: ${st.pending||0}, ошибок: ${st.failed||0}, неизвестно: ${st.uncertain||0}. Остальное обработает очередь.`);
}
