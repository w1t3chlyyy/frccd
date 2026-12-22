import { config } from './config.ts';

type SiteFile = { path: string; content: Buffer };

/** FracsAI проверяет только техническую целостность архива. Контент сайта не переписывается. */
export async function reviewStaticSiteWithFracsAi(files: SiteFile[]): Promise<{ available: boolean; ok: boolean; message?: string }> {
  if (!config.rusapixApiKey) return { available: false, ok: true };
  const manifest = files.map(f => `${f.path} (${f.content.length} bytes)`).join('\n');
  const index = files.find(f => f.path.toLowerCase() === 'index.html');
  const excerpt = index?.content.toString('utf8').slice(0, 12_000) || '';
  try {
    const response = await fetch(`${config.rusapixUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.rusapixApiKey}` },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model: config.rusapixFastModel,
        temperature: 0,
        max_tokens: 160,
        messages: [
          { role: 'system', content: 'Проверь статический сайт перед публикацией. Верни только JSON {"ok":true|false,"reason":"..."}. Не проси и не предлагай менять дизайн, HTML, CSS, JavaScript, тексты или изображения. Отклоняй только явный серверный код, повреждение структуры или отсутствие нормальной HTML-страницы.' },
          { role: 'user', content: `Манифест файлов:\n${manifest}\n\nНачало index.html:\n${excerpt}` },
        ],
      }),
    });
    if (!response.ok) return { available: false, ok: true };
    const payload: any = await response.json();
    const text = String(payload?.choices?.[0]?.message?.content || '').replace(/^```json\s*|```$/g, '').trim();
    const result = JSON.parse(text);
    if (result?.ok === false) return { available: true, ok: false, message: String(result.reason || 'FracsAI отклонила архив.') };
    return { available: true, ok: true };
  } catch {
    // AI is an additional quality gate; structural validation remains the hard gate.
    return { available: false, ok: true };
  }
}
