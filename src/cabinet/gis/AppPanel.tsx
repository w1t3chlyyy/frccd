import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import { Check, Copy, Download, KeyRound, Loader2, Monitor, ShieldCheck } from 'lucide-react';

interface Info {
  key: string;
  until: string | null;
  version: string | null;
  platforms: { id: string; label: string; available: boolean }[];
}

async function fetchInfo(): Promise<Info> {
  const r = await fetch('/api/app/info', { credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || 'error', j.message);
  return j as Info;
}

const STEPS: [string, string][] = [
  ['Скачайте и распакуйте', 'Выберите свою систему и распакуйте архив в любую папку.'],
  ['Установите браузер', 'Потребуется актуальный Google Chrome (или Microsoft Edge на Windows).'],
  ['Запустите FracsParser', 'Откроется окно консоли и интерфейс программы в браузере. Не закрывайте консоль во время работы.'],
  ['Введите ключ', 'Один раз вставьте ключ лицензии. Программа работает, пока активна подписка.'],
];

/** Раздел для подписчиков: скачивание программы и ключ лицензии. */
export default function AppPanel() {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetchInfo().then(setInfo).catch((e) => setError(e.message || 'Не удалось загрузить данные'));
  }, []);

  const copy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* буфер недоступен */ }
  };

  if (error) return <p role="alert" className="text-[14px] text-[#f08a80]">{error}</p>;
  if (!info) {
    return (
      <div className="flex items-center gap-2 py-10 text-[14px] text-[#a3a3a3]">
        <Loader2 className="h-4 w-4 animate-spin text-[#ff6b00]" /> Загружаем данные…
      </div>
    );
  }

  const anyBuilt = info.platforms.some((p) => p.available);

  return (
    <div className="max-w-6xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.1] pb-5">
        <div>
          <h1 className="font-heading text-[28px] font-medium tracking-[-0.02em] text-white sm:text-4xl">Программа Fracs Parser</h1>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[#a3a3a3]">
            Работает на вашем компьютере: без серверных лимитов, с фильтрами, шаблонами сообщений и выгрузкой в HTML, CSV, XLSX и JSON.
          </p>
        </div>
        {info.version && <span className="text-[13px] font-medium tabular-nums text-[#ff6b00] whitespace-nowrap">версия {info.version}</span>}
      </header>

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <section className="rounded-xl border border-white/[0.1] bg-black p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-heading text-[18px] font-medium text-white">
            <Download className="h-4.5 w-4.5 text-[#ff6b00]" /> Скачать
          </h2>

          <div className="mt-4 divide-y divide-white/[0.08] border-t border-white/[0.08]">
            {info.platforms.map((p) => (
              <div key={p.id} className="flex min-h-14 items-center justify-between gap-3 py-2.5">
                <span className="flex items-center gap-2.5 text-[14px] font-medium text-white">
                  <Monitor className="h-4 w-4 text-[#ff6b00]" /> {p.label}
                </span>
                {p.available ? (
                  <a
                    href={`/api/app/download/${p.id}`}
                    className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg bg-[#F26522] px-4 text-[13px] font-semibold text-white no-underline transition-colors hover:bg-[#ff6b00] whitespace-nowrap"
                  >
                    Скачать
                  </a>
                ) : (
                  <span className="text-[13px] text-[#a3a3a3]">Скоро</span>
                )}
              </div>
            ))}
          </div>

          {!anyBuilt && (
            <p className="mt-3 text-[13px] text-[#ff6b00]">
              Сборки ещё не опубликованы. Напишите в поддержку{' '}
              <a href="https://t.me/HelpManage" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-white">
                @HelpManage
              </a>{' '}
              — пришлём файл вручную.
            </p>
          )}
          <p className="mt-4 text-[12.5px] leading-relaxed text-[#a3a3a3]">
            Windows может показать предупреждение SmartScreen («Подробнее» → «Выполнить в любом случае»). На macOS: правый клик по файлу → «Открыть».
          </p>
        </section>

        <section className="rounded-xl border border-white/[0.1] bg-black p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-heading text-[18px] font-medium text-white">
            <KeyRound className="h-4.5 w-4.5 text-[#ff6b00]" /> Ключ лицензии
          </h2>
          <div className="mt-4 break-all rounded-lg border border-white/[0.12] bg-black px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-white select-all">
            {info.key}
          </div>
          <button
            type="button"
            onClick={copy}
            className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#F26522] px-4 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#ff6b00] cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Скопировано' : 'Скопировать ключ'}
          </button>
          <p className="mt-4 flex items-start gap-2 text-[13px] leading-relaxed text-[#a3a3a3]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#ff6b00]" />
            <span>
              Ключ личный — не передавайте его третьим лицам. Подписка активна до{' '}
              <span className="tabular-nums font-medium text-white">
                {info.until ? new Date(info.until).toLocaleDateString('ru-RU') : '—'}
              </span>.
            </span>
          </p>
        </section>
      </div>

      <section className="mt-8 border-t border-white/[0.1] pt-6">
        <h2 className="font-heading text-[17px] font-medium text-white">Быстрый запуск</h2>
        <ol className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="flex items-start gap-3">
              <span className="w-5 shrink-0 font-mono text-[13px] font-semibold tabular-nums text-[#ff6b00]">{i + 1}.</span>
              <div>
                <p className="text-[14px] font-medium text-white">{title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-[#a3a3a3]">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
