import { useCallback, useEffect, useId, useState } from 'react';
import { CheckCircle2, ClipboardList, ExternalLink, Loader2, UploadCloud } from 'lucide-react';
import { api } from './api';

type Task = {
  id: string; title: string; description: string; url: string | null;
  rewardPlan: string; rewardDays: number;
  submission: null | { status: 'pending' | 'approved' | 'rejected'; reason: string | null };
};

function Card({ task, onSent }: { task: Task; onSent: () => Promise<void> }) {
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const [error, setError] = useState('');
  const status = task.submission?.status;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!file || !caption.trim()) return setError('Прикрепите скриншот и добавьте подпись.');
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024)
      return setError('Нужен PNG, JPG или WebP размером до 2 МБ.');
    setSending(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Не удалось прочитать файл')); reader.readAsDataURL(file); });
      await api.submitTask(task.id, { caption: caption.trim(), screenshot: dataUrl }); setFile(null); setCaption(''); await onSent(); setExpanded(false);
    } catch (err) { setError(err instanceof Error ? err.message : 'Не удалось отправить задание.'); }
    finally { setSending(false); }
  };
  return <article className="rounded-xl border border-white/10 bg-[#171717] p-4 sm:p-5">
    <div className="flex items-center gap-3 sm:gap-4">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#f26522]/10 text-[#ff995f]" aria-hidden="true"><ClipboardList size={21} /></div>
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-base font-semibold text-white sm:text-lg">{task.title}</h3>
        {status === 'pending' && <p className="mt-1 text-xs text-[#f0bf75]">На проверке</p>}
        {status === 'approved' && <p className="mt-1 text-xs text-[#90d6ad]">Одобрено</p>}
        {status === 'rejected' && <p className="mt-1 text-xs text-[#f69595]">Нужна повторная отправка</p>}
      </div>
      <button type="button" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(value => !value)} className="min-h-10 shrink-0 rounded-lg bg-[#f26522] px-3 text-sm font-semibold text-white hover:bg-[#db5617] sm:px-5">
        {expanded ? 'Свернуть' : status === 'pending' || status === 'approved' ? 'Подробнее' : 'Выполнить'}
      </button>
    </div>
    <div id={detailsId} hidden={!expanded} className="mt-4 border-t border-white/10 pt-4">
    {task.description && <p className="whitespace-pre-wrap text-sm leading-6 text-[#c4c4c4]">{task.description}</p>}
    <div className="mt-3 inline-flex rounded-lg border border-[#f26522]/30 bg-[#f26522]/10 px-3 py-2 text-sm text-[#ff995f]">{task.rewardDays} дн. {task.rewardPlan}</div>
    {task.url && <div><a className="mt-4 inline-flex items-center gap-2 text-sm text-[#ff995f] underline underline-offset-4" href={task.url} target="_blank" rel="noopener noreferrer">Открыть задание <ExternalLink size={15} /></a></div>}
    {status === 'pending' ? <p className="mt-5 text-sm text-[#f0bf75]">Отправлено на проверку</p> : status === 'approved' ? <p className="mt-5 flex items-center gap-2 text-sm text-[#90d6ad]"><CheckCircle2 size={17} /> Одобрено</p> : <form onSubmit={submit} className="mt-5 space-y-3">
      {status === 'rejected' && <p className="text-sm text-[#f69595]">Отклонено{task.submission?.reason ? `: ${task.submission.reason}` : ''}. Можно отправить повторно.</p>}
      <label className="block text-sm text-[#dedede]">Подпись к скриншоту<textarea value={caption} onChange={e => setCaption(e.target.value)} maxLength={1000} rows={2} required className="mt-2 block w-full resize-y rounded-lg border border-white/15 bg-[#0e0e0e] p-3 text-white outline-none focus:border-[#f26522]" placeholder="Напишите, как вы выполнили задание" /></label>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-[#dedede]"><UploadCloud size={18} className="text-[#ff995f]" /> <span>{file ? file.name : 'Прикрепить скриншот'}</span><input className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={e => setFile(e.target.files?.[0] || null)} required /></label>
      {error && <p role="alert" className="text-sm text-[#f69595]">{error}</p>}
      <button disabled={sending} className="min-h-11 rounded-lg bg-[#f26522] px-5 text-sm font-semibold text-white hover:bg-[#db5617] disabled:opacity-50">{sending ? 'Отправляем…' : 'Отправить на проверку'}</button>
    </form>}
    </div>
  </article>;
}

export default function Tasks() {
  const [tasks, setTasks] = useState<Task[] | null>(null); const [error, setError] = useState('');
  const load = useCallback(async () => { try { setTasks((await api.tasks()).items); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось загрузить задания'); } }, []);
  useEffect(() => { void load(); }, [load]);
  return <section className="max-w-3xl"><div className="mb-6 flex items-start gap-4"><div className="rounded-xl bg-[#f26522]/10 p-3 text-[#ff995f]"><ClipboardList size={24} /></div><div><h2 className="text-2xl font-semibold text-white">Задания</h2><p className="mt-1 text-sm leading-6 text-[#bdbdbd]">Выполняйте задания, отправляйте скриншот и получайте награды после проверки.</p><p className="mt-1 text-sm text-[#888]">Новая подписка начнётся после окончания текущей.</p></div></div>
    {error ? <div role="alert" className="rounded-xl border border-white/10 p-5 text-sm text-[#f69595]">{error} <button onClick={() => void load()} className="ml-2 underline">Повторить</button></div> : !tasks ? <p className="flex items-center gap-2 text-[#aaa]"><Loader2 className="animate-spin" size={17} /> Загружаем задания…</p> : !tasks.length ? <div className="rounded-xl border border-white/10 bg-[#171717] p-6 text-sm text-[#bdbdbd]">Пока нет доступных заданий. Загляните позже.</div> : <div className="space-y-4">{tasks.map(task => <Card key={task.id} task={task} onSent={load} />)}</div>}
  </section>;
}
