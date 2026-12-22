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

/** Окно «Владелец»: те же данные, что на карточке в программе (PRO/Ultra). */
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#121212] p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-3">
          <h3 className="flex items-center gap-2 font-heading text-[17px] font-medium text-white">
            <User className="h-4 w-4 shrink-0 text-[#F26522]" />
            <span>Владелец — {card.data.name || '—'}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] text-[#a3a3a3] transition-colors hover:bg-white/[0.06] hover:text-white cursor-pointer"
            aria-label="Закрыть"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-1">
          {rows.length ? (
            rows.map(([k, v]) => (
              <div key={k} className="flex gap-3 border-b border-white/[0.07] py-2.5 text-[13.5px] last:border-none">
                <span className="w-24 shrink-0 text-[12.5px] text-[#a3a3a3]">{k}</span>
                {k === 'Телефон' ? (
                  <a href={`tel:${v.replace(/[^+\d]/g, '')}`} className="break-all tabular-nums text-[#ff9b65] hover:text-white">{v}</a>
                ) : k === 'E-mail' && v.includes('@') && v.includes('.') ? (
                  <a href={`mailto:${v}`} className="break-all text-[#ff9b65] hover:text-white">{v}</a>
                ) : (
                  <span className="break-all text-[#e5e5e5] tabular-nums">{v}</span>
                )}
              </div>
            ))
          ) : (
            <p className="py-4 text-[13.5px] text-[#a3a3a3]">Данные владельца не найдены.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Раздел «База»: сохранённые карточки из программы (endpoint /api/app/cards). */
export default function BasePanel() {
  const [cards, setCards] = useState<CardRecord[] | null>(null);
  const [error, setError] = useState('');
  const [ownerCard, setOwnerCard] = useState<CardRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
    try {
      const r = await fetch(`/api/app/cards/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        setCards((c) => (c || []).filter((x) => x.id !== id));
        setConfirmDeleteId(null);
      } else {
        setError(j.message || 'Не удалось удалить карточку');
      }
    } catch {
      setError('Нет связи с сервером');
    }
  };

  if (cards === null && !error) {
    return (
      <div className="flex items-center gap-2 py-10 text-[14px] text-[#a3a3a3]">
        <Loader2 className="h-4 w-4 animate-spin" /> Загружаем базу…
      </div>
    );
  }

  return (
    <div className="max-w-5xl">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.08] pb-6">
        <div>
          <h1 className="font-heading text-[28px] font-medium tracking-[-0.02em] text-white sm:text-4xl">База</h1>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[#a3a3a3]">
            Сохранённые карточки из программы: адрес, контакты, владелец и быстрые ссылки на 2ГИС и Яндекс Карты.
          </p>
        </div>
        {cards !== null && (
          <span className="text-[13px] tabular-nums text-[#a3a3a3] whitespace-nowrap">
            {cards.length} {plural(cards.length)}
          </span>
        )}
      </header>

      {error && <p role="alert" className="mt-4 text-[13.5px] text-[#f08a80]">{error}</p>}

      {cards !== null && (
        cards.length === 0 ? (
          <div className="mt-6 rounded-xl border border-white/[0.08] bg-[#121212] p-8 text-center text-[14px] leading-relaxed text-[#a3a3a3]">
            База пока пуста. Сохраняйте карточки кнопкой «В базу» в программе — они сразу появятся здесь.
          </div>
        ) : (
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {cards.map((c) => {
              const d = c.data || {};
              const ow = d.owner || {};
              const ct = d.contacts || {};
              const hasOwner = Boolean(ow.name || ow.phone || ow.email || ow.inn);
              return (
                <article key={c.id} className="flex flex-col gap-2.5 rounded-xl border border-white/[0.08] bg-[#121212] p-5">
                  <div>
                    <h2 className="text-[15px] font-semibold leading-snug text-white">{d.name || '—'}</h2>
                    {d.rubrics?.length ? (
                      <p className="mt-1 text-[12.5px] text-[#a3a3a3]">{d.rubrics.join(' · ')}</p>
                    ) : null}
                  </div>
                  {d.address || d.city ? (
                    <p className="flex items-start gap-2 text-[13px] leading-snug text-[#c4c4c4]">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#a3a3a3]" />
                      <span>{[d.address, d.city].filter(Boolean).join(', ')}</span>
                    </p>
                  ) : null}
                  {ct.phone || ct.email || ct.telegram ? (
                    <p className="flex items-start gap-2 text-[13px] leading-snug tabular-nums text-[#c4c4c4]">
                      <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#a3a3a3]" />
                      <span className="break-all">{[ct.phone, ct.telegram ? `TG ${ct.telegram}` : '', ct.email].filter(Boolean).join(' · ')}</span>
                    </p>
                  ) : null}
                  {hasOwner && (
                    <button
                      type="button"
                      onClick={() => setOwnerCard(c)}
                      className="mt-0.5 inline-flex min-h-9 cursor-pointer items-center gap-1.5 self-start rounded-lg border border-white/[0.12] px-3 text-[12.5px] font-medium text-[#f0f0f0] transition-colors hover:border-white/30 hover:bg-white/[0.05] whitespace-nowrap"
                    >
                      <User className="h-3.5 w-3.5 text-[#F26522]" /> Владелец{ow.name ? ` · ${ow.name}` : ''}
                    </button>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3">
                    {safeHref(d.url) && (
                      <a
                        href={safeHref(d.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-[12.5px] font-medium text-[#e5e5e5] no-underline transition-colors hover:border-[#F26522]/60 hover:text-white whitespace-nowrap"
                      >
                        <Building2 className="h-3.5 w-3.5 text-[#F26522]" /> 2ГИС
                      </a>
                    )}
                    {safeHref(d.ymaps) && (
                      <a
                        href={safeHref(d.ymaps)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-[12.5px] font-medium text-[#e5e5e5] no-underline transition-colors hover:border-[#F26522]/60 hover:text-white whitespace-nowrap"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#F26522]" /> Яндекс
                      </a>
                    )}
                    {confirmDeleteId === c.id ? (
                      <div className="ml-auto inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => del(c.id)}
                          className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-[#f08a80]/50 bg-[#f08a80]/15 px-3 text-[12.5px] font-medium text-[#ffd4cf] transition-colors hover:bg-[#f08a80]/25 whitespace-nowrap"
                        >
                          Удалить
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-white/[0.12] px-3 text-[12.5px] text-[#c4c4c4] transition-colors hover:bg-white/[0.06] whitespace-nowrap"
                        >
                          Отмена
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(c.id)}
                        className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-[#a3a3a3] transition-colors hover:bg-[#f08a80]/10 hover:text-[#f08a80] whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Удалить
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {ownerCard && <OwnerModal card={ownerCard} onClose={() => setOwnerCard(null)} />}
    </div>
  );
}
