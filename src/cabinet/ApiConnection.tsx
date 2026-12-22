import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Loader2, Terminal } from 'lucide-react';
import { marketFox } from './mascots';

type KeyInfo = { id: string; label: string; created_at: string };
type Run = {
  id: string;
  model: string;
  status: string;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_retail_microrub: number | null;
  charged_kopecks?: number | null;
  reserved_kopecks?: number | null;
  billing_status?: string | null;
  created_at: string;
};
type KeyData = { available: boolean; keys: KeyInfo[]; runs: Run[] };
type ConfirmAction = { type: 'rotate' | 'revoke'; id: string; label: string } | null;

const formatRubKopecks = (kopecks: number) =>
  new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kopecks / 100) + ' ₽';

function mask(value: string) {
  if (!value) return '';
  return `${value.slice(0, 12)}${'•'.repeat(18)}${value.slice(-6)}`;
}

export default function ApiConnection({ onUsageChange }: { onUsageChange?: () => void }) {
  const [data, setData] = useState<KeyData | null>(null);
  const [freshKey, setFreshKey] = useState('');
  const [showKey, setShowKey] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const base = `${window.location.origin}/api/market/v1`;

  async function load() {
    const r = await fetch('/api/market/keys', { credentials: 'same-origin' });
    if (!r.ok) throw new Error('Не удалось загрузить ключи.');
    const next: KeyData = await r.json();
    setData(next);
  }
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, []);

  async function create() {
    setBusy(true);
    setError('');
    setConfirmAction(null);
    try {
      const r = await fetch('/api/market/keys', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'Не удалось создать ключ.');
      setFreshKey(d.key || '');
      setShowKey(true);
      await load();
      onUsageChange?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function executeConfirmed() {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);
    setBusy(true);
    setError('');
    try {
      if (action.type === 'rotate') {
        const r = await fetch(`/api/market/keys/${encodeURIComponent(action.id)}/rotate`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.message || 'Не удалось перевыпустить ключ.');
        setFreshKey(d.key || '');
        setShowKey(true);
      } else {
        const r = await fetch(`/api/market/keys/${encodeURIComponent(action.id)}/revoke`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.message || 'Не удалось отключить ключ.');
        setFreshKey('');
      }
      await load();
      onUsageChange?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(v: string, name: string) {
    try {
      await navigator.clipboard.writeText(v);
      setCopied(name);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setError('Не удалось скопировать. Выделите текст вручную.');
    }
  }

  const estimate = (micro: number | null) =>
    micro === null || !Number.isSafeInteger(micro) || micro < 0
      ? null
      : (micro / 1_000_000).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + ' ₽';

  const runCostLabel = (run: Run) => {
    if (typeof run.charged_kopecks === 'number' && Number.isFinite(run.charged_kopecks) && run.charged_kopecks >= 0) {
      return formatRubKopecks(run.charged_kopecks);
    }
    if (run.billing_status === 'rejected' || run.billing_status === 'refunded') return '0,00 ₽';
    if ((run.billing_status === 'pending' || run.billing_status === 'reserved') && typeof run.reserved_kopecks === 'number') {
      return `резерв ${formatRubKopecks(run.reserved_kopecks)}`;
    }
    const est = estimate(run.estimated_retail_microrub);
    return est ? `≈ ${est}` : null;
  };

  const currentMasked = useMemo(() => mask(freshKey), [freshKey]);
  const copyButton = (v: string, n: string) => (
    <button
      type="button"
      onClick={() => void copy(v, n)}
      aria-label={`Скопировать ${n}`}
      className="shrink-0 rounded-lg p-2 text-[#a3a3a3] hover:bg-white/[0.08] hover:text-white cursor-pointer transition-colors"
    >
      {copied === n ? <Check size={16} className="text-[#F26522]" /> : <Copy size={16} />}
    </button>
  );

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#121212] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[18px] font-semibold tracking-tight text-white">Подключение API</h2>
          <p className="mt-1.5 max-w-xl text-[13.5px] leading-relaxed text-[#a3a3a3]">
            OpenAI-совместимый адрес: подключайте ключ к парсеру, своему коду, IDE или любому сервису с поддержкой Custom API.
          </p>
        </div>
        <img src={marketFox} alt="" className="hidden h-16 w-16 shrink-0 rounded-lg object-cover sm:block" />
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1.5 text-[12.5px] text-[#a3a3a3]">Base URL</div>
          <div className="flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0a0a0a] pl-3">
            <code className="min-w-0 flex-1 break-all py-2 font-mono text-[12.5px] text-[#e5e5e5]">{base}</code>
            {copyButton(base, 'адрес')}
          </div>
        </div>
        <div>
          <div className="mb-1.5 text-[12.5px] text-[#a3a3a3]">Авторизация</div>
          <div className="flex min-h-10 items-center rounded-lg border border-white/[0.1] bg-[#0a0a0a] px-3">
            <code className="font-mono text-[12.5px] text-[#e5e5e5]">Authorization: Bearer &lt;ключ&gt;</code>
          </div>
        </div>
      </div>

      <div className="mt-5 border-t border-white/[0.08] pt-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
          <Terminal size={15} className="text-[#F26522]" /> Быстрый старт
        </div>
        <ol className="mt-2.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-[#a3a3a3]">
          <li>Создайте ключ и сразу скопируйте его — он показывается один раз.</li>
          <li>Укажите Base URL и выберите модель из <code className="font-mono text-[#e5e5e5]">/models</code>.</li>
          <li>Отправляйте запросы в формате <code className="font-mono text-[#e5e5e5]">/chat/completions</code>.</li>
        </ol>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !data?.available}
          onClick={() => void create()}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#F26522] px-4 text-[13.5px] font-medium text-white hover:bg-[#e05a1a] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} Создать ключ
        </button>
        {data && !data.available && <span className="text-[13px] text-[#a3a3a3]">API временно недоступен.</span>}
      </div>

      {freshKey && (
        <div className="mt-4 rounded-lg border border-[#F26522]/40 bg-[#0a0a0a] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] text-[#ff9b65]">Скопируйте ключ сейчас — он больше не отобразится.</p>
            <div className="flex shrink-0 items-center gap-3">
              <button type="button" onClick={() => setShowKey((v) => !v)} className="text-[12.5px] text-[#e5e5e5] underline underline-offset-4 cursor-pointer">
                {showKey ? 'Скрыть' : 'Показать'}
              </button>
              <button type="button" onClick={() => setFreshKey('')} className="text-[12.5px] text-[#a3a3a3] hover:text-white cursor-pointer">
                Закрыть
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all font-mono text-[12.5px] text-white">{showKey ? freshKey : currentMasked}</code>
            {copyButton(freshKey, 'ключ')}
          </div>
        </div>
      )}

      {confirmAction && (
        <div role="alert" className="mt-4 rounded-lg border border-[#F26522]/40 bg-[#0a0a0a] p-3.5 text-[13px] leading-relaxed text-[#e5e5e5]">
          <p>
            {confirmAction.type === 'rotate'
              ? `Перевыпустить ключ «${confirmAction.label}»? Старый ключ сразу перестанет работать.`
              : `Отключить ключ «${confirmAction.label}»? Подключения с ним перестанут работать.`}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void executeConfirmed()}
              className="min-h-9 rounded-lg bg-[#F26522] px-3.5 font-medium text-white hover:bg-[#e05a1a] disabled:opacity-50 cursor-pointer"
            >
              {confirmAction.type === 'rotate' ? 'Перевыпустить' : 'Отключить'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmAction(null)}
              className="min-h-9 rounded-lg border border-white/[0.14] px-3.5 text-[#d4d4d4] hover:bg-white/[0.05] cursor-pointer"
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-[13px] text-[#f08a80]">{error}</p>}

      {Boolean(data?.keys?.length) && (
        <div className="mt-5 border-t border-white/[0.08] pt-4">
          <div className="mb-2 text-[13px] font-medium text-[#d4d4d4]">Активные ключи</div>
          <div className="divide-y divide-white/[0.06]">
            {data?.keys.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]">
                <div className="min-w-0">
                  <div className="text-white font-medium">{k.label}</div>
                  <div className="mt-0.5 text-[12px] tabular-nums text-[#a3a3a3]">
                    Создан {new Date(k.created_at).toLocaleDateString('ru-RU')}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmAction({ type: 'rotate', id: k.id, label: k.label })}
                    className="text-[#ff9b65] hover:text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    Перевыпустить
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmAction({ type: 'revoke', id: k.id, label: k.label })}
                    className="text-[#a3a3a3] hover:text-[#f08a80] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    Отключить
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {Boolean(data?.runs?.length) && (
        <div className="mt-4 border-t border-white/[0.08] pt-4">
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="font-medium text-[#d4d4d4]">Последние запросы</span>
            <button
              type="button"
              onClick={() => { void load(); onUsageChange?.(); }}
              className="text-[#a3a3a3] hover:text-white cursor-pointer"
            >
              Обновить
            </button>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {data?.runs.slice(0, 10).map((run) => {
              const cost = runCostLabel(run);
              const hasTokens = run.input_tokens !== null || run.output_tokens !== null;
              return (
                <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[#f0f0f0]">{run.model}</div>
                    <div className="mt-0.5 text-[12px] tabular-nums text-[#a3a3a3]">
                      {run.status === 'completed' ? 'Выполнен' : run.status === 'started' ? 'В работе' : 'Ошибка'}
                      {hasTokens && <> · {run.input_tokens ?? 0} / {run.output_tokens ?? 0} ток.</>} ·{' '}
                      {new Date(run.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  {cost && <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-white">{cost}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
