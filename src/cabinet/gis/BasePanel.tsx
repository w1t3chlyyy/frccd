import { useCallback, useEffect, useState } from 'react';
import { Building2, ExternalLink, Loader2, MapPin, Phone, Trash2, User, X } from 'lucide-react';
import { safeHref } from './lib';

interface OwnerInfo {
  name?: string;
  role?: string;
  inn?: string;
  phone?: string;
  email?: string;
  source?: string;
}

interface CardData {
  name?: string;
  rubrics?: string[];
  address?: string;
  city?: string;
  url?: string;
  ymaps?: string;
  owner?: OwnerInfo;
  contacts?: { phone?: string; telegram?: string; email?: string };
}

interface CardRecord {
  id: string;
  data: CardData;
}

interface CardsResponse {
  ok: boolean;
  cards?: CardRecord[];
  features?: string[];
  message?: string;
}

const plural = (n: number) => {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return 'карточка';
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'карточки';
  return 'карточек';
};

/** Поп-ап «Владелец»: те же данные, что на карточке в программе (PRO/Ultra). */
function OwnerModal({ card, onClose }: { card: CardRecord; onClose: () => void }) {
  const ow = card.data.owner || {};
  const rows: [string, string][] = [];
  if (ow.name) rows.push(['Имя', ow.name]);
  if (ow.role) rows.push(['Должность', ow.role]);
  if (ow.inn) rows.push(['ИНН', ow.inn]);
  if (ow.phone) rows.push(['Телефон', ow.phone]);
  if (ow.email) rows.push(['E-mail', ow.email]);
  if (ow.source) rows.push(['Источник', ow.source]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" onClick={onClose}>
      <div className="w-full max-w-md rounded-3xl border border-[rgba(255,255,255,0.12)] bg-[#141414] p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h3 className="flex items-center gap-2 font-heading text-[17px] font-semibold text-white">
            <User className="h-4.5 w-4.5 text-[#4ade80]" /> Владелец — {card.data.name || '—'}
          </h3>
          <button onClick={onClose} className="rounded-full bg-[rgba(255,255,255,0.08)] p-1.5 text-[#888888] transition-colors hover:text-white cursor-pointer" aria-label="Закрыть">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">
          {rows.length ? (
            rows.map(([k, v]) => (
              <div key={k} className="flex gap-3 border-b border-dashed border-[rgba(255,255,255,0.1)] py-2.5 text-[13.5px] last:border-none">
                <span className="w-24 shrink-0 text-[12px] text-[#888888]">{k}</span>
                {k === 'Телефон' ? (
                  <a href={`tel:${v.replace(/[^+\d]/g, '')}`} className="break-all text-[#F26522]">{v}</a>
                ) : k === 'E-mail' && v.includes('@') && v.includes('.') ? (
                  <a href={`mailto:${v}`} className="break-all text-[#F26522]">{v}</a>
                ) : (
                  <span className="break-all text-[#dddddd]">{v}</span>
                )}
              </div>
            ))
          ) : (
            <p className="py-2 text-[13.5px] text-[#888888]">Данные владельца не найдены.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Страница «База» миниаппа: те же сохранённые карточки, что в программе
 *  (общий endpoint /api/app/cards). Открывается по кнопке «Открыть базу» в боте. */
export default function BasePanel() {
  const [cards, setCards] = useState<CardRecord[] | null>(null);
  const [error, setError] = useState('');
  const [ownerCard, setOwnerCard] = useState<CardRecord | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await fetch('/api/app/cards', { credentials: 'same-origin' });
      const j = (await r.json().catch(() => ({}))) as CardsResponse;
      if (!r.ok || !j.ok) throw new Error(j.message || 'Не удалось загрузить базу');
      setCards(j.cards || []);
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить базу');
      setCards([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const del = async (id: string) => {
    if (!confirm('Удалить карточку из Базы?')) return;
    try {
      const r = await fetch(`/api/app/cards/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) setCards((c) => (c || []).filter((x) => x.id !== id));
    } catch { /* молча: карточка останется до обновления */ }
  };

  if (cards === null && !error) {
    return <div className="flex items-center gap-2 py-10 text-[14px] text-[#888888]"><Loader2 className="h-4 w-4 animate-spin" /> Загружаем базу…</div>;
  }

  return (
    <div>
      <h2 className="font-heading text-2xl font-medium tracking-[-0.02em] text-white sm:text-3xl">База</h2>
      <p className="mt-2 max-w-2xl text-[14px] text-[#cccccc]">
        Те же сохранённые карточки, что и в программе: название, адрес, контакты, владелец и быстрые ссылки на 2ГИС и Яндекс Карты.
      </p>

      {error && <p className="mt-4 text-[13px] text-red-400">{error}</p>}

      {cards !== null && (
        <>
          <p className="mt-4 text-[13px] text-[#888888]">{cards.length} {plural(cards.length)}</p>
          {cards.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-[rgba(255,255,255,0.1)] bg-[rgba(255,255,255,0.04)] p-8 text-center text-[13.5px] leading-relaxed text-[#888888]">
              База пуста. Сохраняйте карточки кнопкой «в Базу» в программе — они появятся и здесь.
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {cards.map((c) => {
                const d = c.data || {};
                const ow = d.owner || {};
                const ct = d.contacts || {};
                const hasOwner = Boolean(ow.name || ow.phone || ow.email || ow.inn);
                return (
                  <div key={c.id} className="flex flex-col gap-2 rounded-2xl border border-[rgba(255,255,255,0.1)] bg-[rgba(255,255,255,0.04)] p-4">
                    <h4 className="text-[15px] font-semibold leading-snug text-white">{d.name || '—'}</h4>
                    {d.rubrics?.length ? <p className="text-[12.5px] font-medium text-[#F26522]">{d.rubrics.join(' · ')}</p> : null}
                    {d.address || d.city ? (
                      <p className="flex items-start gap-1.5 text-[12.5px] leading-snug text-[#aaaaaa]">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {[d.address, d.city].filter(Boolean).join(', ')}
                      </p>
                    ) : null}
                    {ct.phone || ct.email || ct.telegram ? (
                      <p className="flex items-start gap-1.5 text-[12.5px] leading-snug text-[#aaaaaa]">
                        <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {[ct.phone, ct.telegram ? 'TG ' + ct.telegram : '', ct.email].filter(Boolean).join(' · ')}
                      </p>
                    ) : null}
                    {hasOwner && (
                      <button
                        type="button"
                        onClick={() => setOwnerCard(c)}
                        className="inline-flex cursor-pointer items-center gap-1.5 self-start rounded-lg border border-[rgba(74,222,128,0.3)] bg-[rgba(74,222,128,0.1)] px-2.5 py-1.5 text-[12px] font-medium text-[#4ade80] transition-colors hover:bg-[rgba(74,222,128,0.2)]"
                      >
                        <User className="h-3.5 w-3.5" /> Владелец{ow.name ? ' · ' + ow.name : ''}
                      </button>
                    )}
                    <div className="mt-1 flex flex-wrap gap-2 border-t border-dashed border-[rgba(255,255,255,0.1)] pt-3">
                      {safeHref(d.url) && (
                        <a href={safeHref(d.url)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(242,101,34,0.4)] bg-[rgba(242,101,34,0.1)] px-2.5 py-1.5 text-[12px] font-semibold text-[#F26522] no-underline transition-colors hover:bg-[rgba(242,101,34,0.2)]">
                          <Building2 className="h-3.5 w-3.5" /> 2ГИС
                        </a>
                      )}
                      {safeHref(d.ymaps) && (
                        <a href={safeHref(d.ymaps)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(255,92,92,0.3)] bg-[rgba(255,92,92,0.08)] px-2.5 py-1.5 text-[12px] font-semibold text-[#ff5c5c] no-underline transition-colors hover:bg-[rgba(255,92,92,0.16)]">
                          <ExternalLink className="h-3.5 w-3.5" /> Яндекс
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => del(c.id)}
                        className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.12)] bg-transparent px-2.5 py-1.5 text-[12px] font-semibold text-[#e5484d] transition-colors hover:bg-[rgba(248,113,113,0.12)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Удалить
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {ownerCard && <OwnerModal card={ownerCard} onClose={() => setOwnerCard(null)} />}
    </div>
  );
}
