import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, ExternalLink, GraduationCap, Loader2, LockKeyhole, MessageCircle } from 'lucide-react';
import { ApiError, api } from './api';

type Lesson = {
  id: string;
  chapter: string;
  title: string;
  lead: string;
  steps: string[];
  practice: string;
  link?: string;
  linkLabel?: string;
  image?: string;
  imageCaption?: string;
  prompt?: string;
};

export default function Potok({ identity, userId }: { identity: string; userId: string }) {
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('potok-progress:' + userId) || '[]');
    } catch {
      return [];
    }
  });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .potok()
      .then((r) => {
        if (active) setLessons(r.lessons);
      })
      .catch((e) => {
        if (active) setError(e instanceof ApiError && e.code === 'course_required' ? 'locked' : e.message || 'Не удалось загрузить курс.');
      });
    return () => {
      active = false;
    };
  }, []);

  const complete = (id: string) => {
    const next = done.includes(id) ? done.filter((x) => x !== id) : [...done, id];
    setDone(next);
    try {
      localStorage.setItem('potok-progress:' + userId, JSON.stringify(next));
    } catch { /* ignore */ }
  };

  if (error === 'locked') {
    return (
      <section className="max-w-xl rounded-xl border border-white/[0.1] bg-black p-6 sm:p-8">
        <LockKeyhole className="h-6 w-6 text-[#ff6b00]" />
        <h1 className="mt-4 font-heading text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-white">Обучение «Поток V2»</h1>
        <p className="mt-2.5 text-[14px] leading-relaxed text-[#a3a3a3]">
          Практический курс: создаём и публикуем сайты, подключаем сервисы и учимся продавать результат. Доступ открывает менеджер после покупки.
        </p>
        <a
          href="https://t.me/w1t3chlyyy"
          target="_blank"
          rel="noreferrer"
          className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#F26522] px-5 text-[13.5px] font-semibold text-white hover:bg-[#ff6b00] whitespace-nowrap"
        >
          Написать менеджеру <ArrowRight size={15} />
        </a>
      </section>
    );
  }

  if (error) {
    return (
      <p role="alert" className="py-8 text-[14px] text-[#f08a80]">
        {error} Обновите страницу и попробуйте ещё раз.
      </p>
    );
  }

  if (!lessons) {
    return (
      <div className="flex items-center gap-2 py-10 text-[14px] text-[#a3a3a3]">
        <Loader2 className="h-4 w-4 animate-spin text-[#ff6b00]" /> Загружаем уроки…
      </div>
    );
  }

  const lesson = lessons.find((x) => x.id === selected);
  const index = lessons.findIndex((x) => x.id === selected);

  return (
    <section className="potok-course max-w-6xl" onContextMenu={(e) => e.preventDefault()}>
      <style>{'@media print {.potok-course { display:none !important }}'}</style>

      {lesson ? (
        <div className="max-w-3xl">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="inline-flex items-center gap-2 text-[13.5px] text-[#a3a3a3] hover:text-white cursor-pointer"
            >
              <ArrowLeft size={15} /> Все уроки
            </button>
            <a
              href="https://t.me/w1t3chlyyy"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/[0.14] px-3.5 text-[13px] font-medium text-white hover:border-[#ff6b00] whitespace-nowrap"
            >
              <MessageCircle size={15} className="text-[#ff6b00]" /> Наставник
            </a>
          </div>

          <p className="text-[13px] font-medium tabular-nums text-[#ff6b00]">
            {lesson.chapter} · Урок {String(index + 1).padStart(2, '0')}
          </p>
          <h1 className="mt-2 font-heading text-[28px] sm:text-4xl font-medium tracking-[-0.02em] leading-tight text-white">
            {lesson.title}
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-[#b3b3b3]">{lesson.lead}</p>

          <ol className="mt-8 divide-y divide-white/[0.08] border-y border-white/[0.1]">
            {lesson.steps.map((step, i) => (
              <li key={i} className="flex gap-4 py-4">
                <span className="shrink-0 w-6 font-mono text-[13px] font-semibold tabular-nums text-[#ff6b00] pt-0.5">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <p className="text-[14.5px] leading-relaxed text-[#e5e5e5]">{step}</p>
              </li>
            ))}
          </ol>

          {lesson.image && (
            <figure className="mt-6 overflow-hidden rounded-xl border border-white/[0.1] bg-black p-4">
              <img src={lesson.image} alt={lesson.imageCaption || 'Иллюстрация к уроку'} className="mx-auto max-w-full rounded-lg" loading="lazy" />
              {lesson.imageCaption && <figcaption className="mt-3 text-[12.5px] text-[#a3a3a3]">{lesson.imageCaption}</figcaption>}
            </figure>
          )}

          {lesson.link && (
            <a
              href={lesson.link}
              target="_blank"
              rel="noreferrer"
              className="mt-5 inline-flex items-center gap-2 text-[14px] font-medium text-[#ff6b00] underline underline-offset-4 hover:text-white"
            >
              {lesson.linkLabel || 'Открыть инструкцию'} <ExternalLink size={14} />
            </a>
          )}

          {lesson.prompt && (
            <div className="mt-7 rounded-xl border border-white/[0.1] bg-black p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[14px] font-semibold text-white">Готовый промт</span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(lesson.prompt!);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    } catch { /* ignore */ }
                  }}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#ff6b00] hover:text-white cursor-pointer"
                >
                  <Copy size={14} /> {copied ? 'Скопировано' : 'Скопировать'}
                </button>
              </div>
              <p className="mt-3 whitespace-pre-wrap select-text text-[13.5px] leading-relaxed text-[#d4d4d4]">{lesson.prompt}</p>
            </div>
          )}

          <div className="mt-7 rounded-xl border border-[#ff6b00]/50 bg-[#ff6b00]/[.04] p-5">
            <div className="text-[13px] font-semibold text-[#ff6b00]">Практика</div>
            <p className="mt-2 text-[14.5px] leading-relaxed text-white">{lesson.practice}</p>
          </div>

          <div className="mt-7 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => complete(lesson.id)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#F26522] px-5 text-[13.5px] font-semibold text-white hover:bg-[#ff6b00] cursor-pointer whitespace-nowrap"
            >
              <Check size={15} /> {done.includes(lesson.id) ? 'Пройдено' : 'Отметить пройденным'}
            </button>
            {lessons[index + 1] && (
              <button
                type="button"
                onClick={() => {
                  setSelected(lessons[index + 1].id);
                  window.scrollTo(0, 0);
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/[0.14] px-5 text-[13.5px] font-medium text-white hover:border-[#ff6b00] cursor-pointer whitespace-nowrap"
              >
                Следующий урок <ArrowRight size={15} />
              </button>
            )}
          </div>

          <p className="mt-8 text-[12px] text-[#8a8a8a]">Материалы для личного использования · {identity}</p>
        </div>
      ) : (
        <>
          <header className="mb-8 flex flex-wrap items-end justify-between gap-6 border-b border-white/[0.1] pb-6">
            <div>
              <h1 className="font-heading text-[28px] sm:text-4xl font-medium tracking-[-0.02em] leading-tight text-white">
                Обучение · <span className="text-[#ff6b00]">Поток V2</span>
              </h1>
              <p className="mt-2 max-w-lg text-[14px] leading-relaxed text-[#a3a3a3]">
                От идеи до клиента: файлы, публикация, безопасность и первые продажи. Небольшие уроки с практикой в вашем темпе.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-right">
                <div className="flex items-center justify-end gap-2 text-[14px] font-semibold tabular-nums text-white">
                  <GraduationCap className="h-4 w-4 text-[#ff6b00]" />
                  {done.length} / {lessons.length}
                </div>
                <div className="mt-1.5 h-1 w-32 rounded-full bg-white/[0.12]">
                  <div
                    className="h-1 rounded-full bg-[#ff6b00] transition-all"
                    style={{ width: `${lessons.length ? (done.length / lessons.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
              <a
                href="https://t.me/w1t3chlyyy"
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/[0.14] px-4 text-[13px] font-medium text-white hover:border-[#ff6b00] whitespace-nowrap"
              >
                <MessageCircle size={15} className="text-[#ff6b00]" /> Наставник
              </a>
            </div>
          </header>

          <div className="space-y-8">
            {Array.from(new Set(lessons.map((l) => l.chapter))).map((chapter) => (
              <div key={chapter}>
                <h2 className="mb-3 text-[13px] font-medium text-[#a3a3a3]">{chapter}</h2>
                <div className="grid gap-3 md:grid-cols-2">
                  {lessons
                    .filter((l) => l.chapter === chapter)
                    .map((l) => (
                      <button
                        type="button"
                        key={l.id}
                        onClick={() => setSelected(l.id)}
                        className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.1] bg-black p-5 text-left transition-colors hover:border-[#ff6b00] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="text-[12.5px] font-medium tabular-nums text-[#ff6b00]">
                            Урок {String(lessons.indexOf(l) + 1).padStart(2, '0')}
                          </span>
                          <div className="mt-1.5 text-[16px] font-semibold text-white">{l.title}</div>
                          <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#a3a3a3]">{l.lead}</p>
                        </div>
                        {done.includes(l.id) ? (
                          <Check className="mt-1 shrink-0 text-[#ff6b00]" size={18} />
                        ) : (
                          <ArrowRight className="mt-1 shrink-0 text-[#a3a3a3]" size={18} />
                        )}
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
