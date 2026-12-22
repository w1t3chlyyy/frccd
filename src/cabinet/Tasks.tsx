import { useCallback, useEffect, useId, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, UploadCloud } from 'lucide-react';
import { api } from './api';

type Task = {
  id: string;
  title: string;
  description: string;
  url: string | null;
  rewardPlan: string;
  rewardDays: number;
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
    e.preventDefault();
    setError('');
    if (!file || !caption.trim()) return setError('Прикрепите скриншот и добавьте подпись.');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      return setError('Нужен PNG, JPG или WebP размером до 2 МБ.');
    }
    setSending(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
        reader.readAsDataURL(file);
      });
      await api.submitTask(task.id, { caption: caption.trim(), screenshot: dataUrl });
      setFile(null);
      setCaption('');
      await onSent();
      setExpanded(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить задание.');
    } finally {
      setSending(false);
    }
  };

  const statusMeta =
    status === 'pending'
      ? { label: 'На проверке', cls: 'text-[#f0bf75]' }
      : status === 'approved'
        ? { label: 'Одобрено', cls: 'text-[#8fd1a8]' }
        : status === 'rejected'
          ? { label: 'Нужна повторная отправка', cls: 'text-[#f08a80]' }
          : null;

  return (
    <article className="border-b border-white/[0.1] py-5 first:border-t">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-[16px] font-semibold text-white">{task.title}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] tabular-nums text-[#a3a3a3]">
            <span className="font-medium text-[#ff6b00]">+{task.rewardDays} дн. · {task.rewardPlan}</span>
            {statusMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span className={statusMeta.cls}>{statusMeta.label}</span>
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded((v) => !v)}
          className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center rounded-lg px-4 text-[13.5px] font-semibold transition-colors whitespace-nowrap ${
            expanded || status === 'pending' || status === 'approved'
              ? 'border border-white/[0.14] text-white hover:border-[#ff6b00]'
              : 'bg-[#F26522] text-white hover:bg-[#ff6b00]'
          }`}
        >
          {expanded ? 'Свернуть' : status === 'pending' || status === 'approved' ? 'Подробнее' : 'Выполнить'}
        </button>
      </div>

      <div id={detailsId} hidden={!expanded} className="mt-4 space-y-4 pt-1">
        {task.description && (
          <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[#c4c4c4]">{task.description}</p>
        )}
        {task.url && (
          <div>
            <a
              className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#ff6b00] underline underline-offset-4 hover:text-white"
              href={task.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Открыть задание <ExternalLink size={14} />
            </a>
          </div>
        )}

        {status === 'pending' ? (
          <p className="text-[13.5px] text-[#f0bf75]">Отправлено на проверку.</p>
        ) : status === 'approved' ? (
          <p className="flex items-center gap-2 text-[13.5px] text-[#8fd1a8]">
            <CheckCircle2 size={16} /> Награда одобрена.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-3 rounded-xl border border-white/[0.1] bg-black p-4 sm:p-5">
            {status === 'rejected' && (
              <p className="text-[13px] text-[#f08a80]">
                Отклонено{task.submission?.reason ? `: ${task.submission.reason}` : ''}. Можно отправить повторно.
              </p>
            )}
            <label className="block text-[13px] text-[#e5e5e5]">
              Подпись к скриншоту
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={1000}
                rows={2}
                required
                className="mt-2 block w-full resize-y rounded-lg border border-white/[0.14] bg-black p-3 text-[14px] text-white placeholder:text-[#6e6e6e] outline-none focus:border-[#ff6b00]"
                placeholder="Коротко опишите, как выполнили задание"
              />
            </label>
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-white/[0.14] px-3.5 text-[13px] text-white transition-colors hover:border-[#ff6b00]">
              <UploadCloud size={16} className="text-[#ff6b00]" />
              <span className="truncate max-w-[260px]">{file ? file.name : 'Прикрепить скриншот (до 2 МБ)'}</span>
              <input
                className="sr-only"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                required
              />
            </label>
            {error && <p role="alert" className="text-[13px] text-[#f08a80]">{error}</p>}
            <div>
              <button
                disabled={sending}
                className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg bg-[#F26522] px-5 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#ff6b00] disabled:opacity-50"
              >
                {sending ? 'Отправляем…' : 'Отправить на проверку'}
              </button>
            </div>
          </form>
        )}
      </div>
    </article>
  );
}

export default function Tasks() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setTasks((await api.tasks()).items);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить задания');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="max-w-6xl">
      <header className="mb-6 border-b border-white/[0.1] pb-5">
        <h1 className="font-heading text-[28px] font-medium tracking-[-0.02em] text-white sm:text-4xl">Задания</h1>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[#a3a3a3]">
          Выполняйте задания, прикрепляйте скриншот и получайте дни подписки после проверки. Новая подписка начнётся после окончания текущей.
        </p>
      </header>

      {error ? (
        <div role="alert" className="rounded-xl border border-[#f08a80]/40 bg-black p-5 text-[14px] text-[#f08a80]">
          {error}{' '}
          <button onClick={() => void load()} className="ml-2 text-white underline underline-offset-4 cursor-pointer">
            Повторить
          </button>
        </div>
      ) : !tasks ? (
        <p className="flex items-center gap-2 py-8 text-[14px] text-[#a3a3a3]">
          <Loader2 className="h-4 w-4 animate-spin text-[#ff6b00]" /> Загружаем задания…
        </p>
      ) : !tasks.length ? (
        <div className="rounded-xl border border-white/[0.1] bg-black p-6 text-[14px] text-[#a3a3a3]">
          Пока нет доступных заданий. Загляните позже.
        </div>
      ) : (
        <div className="max-w-3xl">
          {tasks.map((task) => <Card key={task.id} task={task} onSent={load} />)}
        </div>
      )}
    </section>
  );
}
