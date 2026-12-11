import { config } from './config.ts';
import { tg } from './bot.ts';
import { broadcastClaim, broadcastFinish, broadcastRequeue } from './db.ts';
import { sleep } from './util.ts';

/** Never retry a message whose Telegram result may have been accepted but is unknown. */
export async function drainBroadcast(limit=100): Promise<void> {
  if (!config.botToken) return;
  for (let n=0; n<limit; n++) {
    const item = await broadcastClaim();
    if (!item) return;
    try {
      const r = await tg('sendMessage',{ chat_id:item.tgId, text:item.message });
      if (r?.ok) await broadcastFinish(item.broadcastId,item.tgId,'sent');
      else if (r?.error_code === 429) { await broadcastRequeue(item.broadcastId,item.tgId); return; }
      else await broadcastFinish(item.broadcastId,item.tgId,'failed',String(r?.description || 'Telegram error'));
    } catch (e:any) {
      // Sending may have succeeded; do not blindly resend.
      await broadcastFinish(item.broadcastId,item.tgId,'uncertain',String(e?.message || e)).catch(console.error);
    }
    await sleep(50);
  }
}
