import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, CreditCard, ExternalLink, Loader2, Rocket, Send, Wallet, X } from 'lucide-react';
import { api } from './api';
import type { AppConfig } from './types';

const FEATURE_LABELS: Record<string, string> = {
  owners: 'Поиск владельцев (руководитель / ИП, ИНН, контакты)',
  training: 'Раздел «Обучение»',
  team_invite: 'Приглашение в команду по реф-ссылке (до 3 чел.)',
  unlimited_parse: 'Парсинг без интервалов и лимитов',
};

export default function PlansModal({
  config,
  onClose,
  onActivated,
  initialPromo,
  newFeaturesEnabled = false,
  balanceKopecks = 0,
  onOpenWallet,
}: {
  config: AppConfig;
  onClose: () => void;
  onActivated: () => void;
  initialPromo?: string;
  newFeaturesEnabled?: boolean;
  balanceKopecks?: number;
  onOpenWallet?: () => void;
}) {
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [invoiceUrl, setInvoiceUrl] = useState('');
  const [invoiceProvider, setInvoiceProvider] = useState('');
  const [error, setError] = useState('');
  // Промокод: promoInput — что ввёл пользователь; promoCode/promoDiscount — валидированный.
  const [promoInput, setPromoInput] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoDiscount, setPromoDiscount] = useState(0);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoMsg, setPromoMsg] = useState('');

  const applyPromo = async () => {
    const code = promoInput.trim();
    if (!code) { setPromoMsg('Введите код'); return; }
    setPromoBusy(true); setPromoMsg('');
    try {
      const r = await api.validatePromo(code);
      if (r.ok && r.discountPercent > 0) {
        setPromoCode(r.code || code.toUpperCase());
        setPromoDiscount(r.discountPercent);
        setPromoMsg(`−${r.discountPercent}% применено`);
      } else {
        setPromoCode(''); setPromoDiscount(0);
        setPromoMsg('Промокод не действителен или исчерпан');
      }
    } catch (e: any) {
      setPromoCode(''); setPromoDiscount(0);
      setPromoMsg(e.message || 'Ошибка проверки промокода');
    } finally { setPromoBusy(false); }
  };

  // Открыто из «Моих бонусов» рулетки: код приза подставляем и проверяем сразу.
  useEffect(() => {
    if (!initialPromo) return;
    setPromoInput(initialPromo);
    api.validatePromo(initialPromo).then((r) => {
      if (r.ok && r.discountPercent > 0) {
        setPromoCode(r.code || initialPromo.toUpperCase());
        setPromoDiscount(r.discountPercent);
        setPromoMsg(`−${r.discountPercent}% применено`);
      } else {
        setPromoMsg('Промокод не действителен или исчерпан');
      }
    }).catch(() => {});
  }, [initialPromo]);

  const selectedPlan = config.plans.find((p) => p.id === selectedPlanId) || null;
  const finalPriceRub = selectedPlan
    ? promoDiscount > 0
      ? Math.max(1, Math.round(selectedPlan.priceRub * (1 - promoDiscount / 100)))
      : selectedPlan.priceRub
    : 0;
  const finalPriceKopecks = finalPriceRub * 100;
  const canAffordBalance = Boolean(selectedPlan && balanceKopecks >= finalPriceKopecks);
  const shortfallKopecks = selectedPlan ? Math.max(0, finalPriceKopecks - balanceKopecks) : 0;
  const supportUser = (config.supportUsername || 'HelpManage').replace(/^@/, '');

  // Пока ждём оплату по инвойсу CryptoBot / xRocket — проверяем активацию подписки
  useEffect(() => {
    if (!invoiceUrl) return;
    let stopped = false;
    const t = setInterval(async () => {
      try {
        const m = await api.me();
        if (stopped) return;
        if (m.subscription?.active) {
          clearInterval(t);
          onActivated();
        }
      } catch {
        /* повторим */
      }
    }, 2500);
    return () => { stopped = true; clearInterval(t); };
  }, [invoiceUrl, onActivated]);

  const payWith = async (method: 'cryptobot' | 'xrocket' | 'balance') => {
    if (!selectedPlan) return;
    setBusy(method);
    setError('');
    try {
      const r = await api.pay(selectedPlan.id, method, promoCode || undefined);
      if (method === 'balance' && r.activated) {
        setBusy('');
        onActivated();
        return;
      }
      if (r.confirmationUrl) {
        setInvoiceUrl(r.confirmationUrl);
        setInvoiceProvider(method === 'cryptobot' ? 'CryptoBot' : 'xRocket');
        setBusy('');
        return;
      }
      setError('Не удалось получить ссылку на оплату.');
      setBusy('');
    } catch (e: any) {
      setError(e.message || 'Не удалось создать платёж');
      setBusy('');
    }
  };

  const requisitesHref = selectedPlan
    ? `https://t.me/${supportUser}?text=${encodeURIComponent(
        `Здравствуйте! Хочу оплатить подписку Fracs по реквизитам: ${selectedPlan.title} (${finalPriceRub.toLocaleString('ru-RU')} ₽ / ${selectedPlan.days} дн.${promoCode ? `, промокод ${promoCode}` : ''}).`,
      )}`
    : `https://t.me/${supportUser}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="absolute inset-0 bg-black/80" />
      <div role="dialog" aria-modal="true" aria-label="Подписка" className="relative z-10 bg-[#070707] border border-white/[0.14] rounded-xl w-full max-w-lg sm:max-w-2xl lg:max-w-5xl max-h-[calc(100dvh-2rem)] overflow-y-auto p-6 sm:p-8 shadow-2xl">
        <button type="button" onClick={onClose} aria-label="Закрыть" className="absolute top-4 right-4 w-9 h-9 rounded-lg border border-white/[0.12] hover:border-[#ff6b00] text-[#a3a3a3] hover:text-white flex items-center justify-center cursor-pointer transition-colors">
          <X className="w-4 h-4" />
        </button>

        {!selectedPlan ? (
          <>
            <h3 className="font-heading text-2xl font-medium tracking-[-0.02em] text-white">Подписка Fracs</h3>
            <ul className="mt-4 grid gap-2.5 text-[13.5px] leading-relaxed text-[#c4c4c4] sm:grid-cols-3 sm:gap-x-6">
              {[
                'Программа Fracs Parser для Windows, macOS и Linux прямо на вашем ПК',
                'Фильтры, шаблоны Telegram, выгрузка HTML / CSV / XLSX / JSON, Яндекс Карты',
                'Контакты и выгрузки по Telegram-поискам в кабинете',
              ].map((t) => (
                <li key={t} className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-[#ff6b00] shrink-0 mt-0.5" />{t}</li>
              ))}
            </ul>

            <div className="mt-6 flex flex-col gap-3.5">
              <div className="order-1 lg:order-2 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {config.plans.slice(0, 3).map((p) => {
                  const extras = (p.features ?? []).filter((f) => FEATURE_LABELS[f]);
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => { setSelectedPlanId(p.id); setError(''); setInvoiceUrl(''); }}
                      className="flex flex-col justify-between gap-4 p-5 rounded-xl border border-white/[0.12] bg-black hover:border-[#ff6b00] text-left transition-colors cursor-pointer"
                    >
                      <div>
                        <p className="text-[16px] font-semibold text-white">{p.title}</p>
                        {p.badge && <p className="text-[12.5px] font-medium text-[#ff6b00] mt-0.5">{p.badge}</p>}
                        {p.description && <p className="text-[13px] text-[#a3a3a3] mt-1.5 leading-relaxed">{p.description}</p>}
                        {extras.length > 0 && (
                          <ul className="mt-2.5 space-y-1">
                            {extras.map((f) => (
                              <li key={f} className="flex items-start gap-1.5 text-[12.5px] text-[#d4d4d4]"><CheckCircle2 className="w-3.5 h-3.5 text-[#ff6b00] shrink-0 mt-0.5" />{FEATURE_LABELS[f]}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-white/[0.1] pt-3">
                        <span className="font-heading text-xl font-medium text-white tabular-nums">{p.priceRub.toLocaleString('ru-RU')} ₽</span>
                        <span className="text-[13px] font-semibold text-[#ff6b00]">Выбрать →</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {config.plans.slice(3).map((p) => {
                const extras = (p.features ?? []).filter((f) => FEATURE_LABELS[f]);
                return (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() => { setSelectedPlanId(p.id); setError(''); setInvoiceUrl(''); }}
                    className="order-2 lg:order-1 fx-card-hot w-full flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-5 rounded-xl hover:border-[#ff6b00] text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="inline-block mb-2 rounded-full bg-[#F26522]/15 px-3 py-1 text-[12px] text-[#F26522]">Новый</span>
                      <p className="text-[16px] font-semibold text-white">{p.title}</p>
                      {p.badge && <p className="text-[12.5px] font-medium text-[#ff6b00] mt-0.5">{p.badge}</p>}
                      {p.description && <p className="text-[13px] text-[#a3a3a3] mt-1.5 leading-relaxed">{p.description}</p>}
                    </div>
                    {extras.length > 0 && (
                      <ul className="space-y-1 shrink-0">
                        {extras.map((f) => (
                          <li key={f} className="flex items-start gap-1.5 text-[12.5px] text-[#d4d4d4]"><CheckCircle2 className="w-3.5 h-3.5 text-[#ff6b00] shrink-0 mt-0.5" />{FEATURE_LABELS[f]}</li>
                        ))}
                      </ul>
                    )}
                    <div className="flex lg:flex-col items-center lg:items-end justify-between gap-1 shrink-0 lg:pl-5 lg:border-l border-white/[0.1]">
                      <span className="font-heading text-xl font-medium text-white tabular-nums">{p.priceRub.toLocaleString('ru-RU')} ₽</span>
                      <span className="text-[13px] font-semibold text-[#ff6b00]">Выбрать →</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => { setSelectedPlanId(null); setError(''); setInvoiceUrl(''); setBusy(''); }}
              className="inline-flex items-center gap-1.5 text-[13.5px] text-[#a3a3a3] hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> К выбору тарифа
            </button>

            <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-white/[0.1] pb-4">
              <div>
                <h3 className="font-heading text-xl font-medium text-white">Оплата тарифа «{selectedPlan.title}»</h3>
                <p className="text-[13px] text-[#a3a3a3] mt-1 tabular-nums">Доступ на {selectedPlan.days} дн. · выберите способ оплаты</p>
              </div>
              <span className="font-heading text-2xl font-medium text-[#ff6b00] tabular-nums">
                {promoDiscount > 0 ? (
                  <>
                    <span className="line-through text-[#a3a3a3] text-base font-normal mr-2">{selectedPlan.priceRub.toLocaleString('ru-RU')} ₽</span>
                    {Math.max(1, Math.round(selectedPlan.priceRub * (1 - promoDiscount / 100))).toLocaleString('ru-RU')} ₽
                  </>
                ) : (selectedPlan.priceRub.toLocaleString('ru-RU') + ' ₽')}
              </span>
            </div>

            {/* Промокод */}
            {!invoiceUrl && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-[180px]">
                  <label className="block text-[12.5px] text-[#a3a3a3] mb-1.5">Промокод (скидка)</label>
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); setPromoMsg(''); }}
                    placeholder="Например: PROMO2026"
                    disabled={promoBusy}
                    className="w-full min-h-10 px-3 rounded-lg bg-black border border-white/[0.14] text-[14px] text-white placeholder:text-[#6e6e6e] focus:border-[#ff6b00] outline-none uppercase tracking-wide"
                  />
                </div>
                <button
                  type="button"
                  onClick={applyPromo}
                  disabled={promoBusy || !promoInput.trim()}
                  className="min-h-10 px-4 rounded-lg bg-transparent hover:border-[#ff6b00] text-[13.5px] font-medium text-white border border-white/[0.14] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {promoBusy ? 'Проверка…' : promoDiscount > 0 ? 'Изменить' : 'Применить'}
                </button>
                {promoMsg && (
                  <span className={`text-[12.5px] ${promoDiscount > 0 ? 'text-[#8fd1a8]' : 'text-[#ff6b00]'}`}>{promoMsg}</span>
                )}
              </div>
            )}

            {invoiceUrl ? (
              <div className="rounded-xl border border-[#ff6b00]/55 bg-[#ff6b00]/[.04] p-5 space-y-4">
                <p className="text-[14px] text-white">
                  Счёт на оплату через <strong>{invoiceProvider}</strong> сформирован. Нажмите кнопку ниже, чтобы завершить оплату:
                </p>
                <a
                  href={invoiceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center justify-center gap-2.5 w-full sm:w-auto px-6 rounded-lg bg-[#F26522] hover:bg-[#ff6b00] text-white text-[14px] font-semibold transition-colors"
                >
                  Перейти к оплате в {invoiceProvider} <ExternalLink className="w-4 h-4" />
                </a>
                <p className="text-[13px] text-[#d4d4d4] flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" /> Ждём подтверждения оплаты — подписка активируется автоматически.
                </p>
              </div>
            ) : (
              <div className={`grid gap-3 ${newFeaturesEnabled ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
                {newFeaturesEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!canAffordBalance && onOpenWallet) {
                        onClose();
                        onOpenWallet();
                        return;
                      }
                      void payWith('balance');
                    }}
                    disabled={!!busy}
                    className={`flex flex-col justify-between gap-3 p-5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60 ${
                      canAffordBalance
                        ? 'border-[#F26522]/60 bg-[#F26522]/[.08] hover:border-[#ff6b00]'
                        : 'border-white/[0.12] bg-black hover:border-[#ff6b00]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Wallet className="w-4.5 h-4.5 text-[#ff6b00]" />
                      {busy === 'balance' && <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />}
                    </div>
                    <div>
                      <p className="font-semibold text-white">С баланса</p>
                      <p className="text-[12.5px] leading-relaxed text-[#d4d4d4] mt-1 tabular-nums">
                        Доступно: {(balanceKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽
                      </p>
                      {!canAffordBalance && (
                        <p className="text-[12px] text-[#a3a3a3] mt-0.5 tabular-nums">
                          Не хватает {(shortfallKopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: shortfallKopecks % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })} ₽
                        </p>
                      )}
                    </div>
                    <span className="text-[13px] font-semibold text-[#ff6b00]">
                      {canAffordBalance ? `Списать ${finalPriceRub.toLocaleString('ru-RU')} ₽ →` : 'Пополнить баланс →'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => payWith('cryptobot')}
                  disabled={!!busy}
                  className="flex flex-col justify-between gap-3 p-5 rounded-xl border border-white/[0.12] bg-black hover:border-[#ff6b00] text-left transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Send className="w-4.5 h-4.5 text-[#ff6b00]" />
                    {busy === 'cryptobot' && <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />}
                  </div>
                  <div>
                    <p className="font-semibold text-white">CryptoBot</p>
                    <p className="text-[12.5px] leading-relaxed text-[#a3a3a3] mt-1">USDT, TON, BTC, ETH и другие монеты через @CryptoBot</p>
                  </div>
                  <span className="text-[13px] font-semibold text-[#ff6b00]">Оплатить →</span>
                </button>

                <button
                  type="button"
                  onClick={() => payWith('xrocket')}
                  disabled={!!busy}
                  className="flex flex-col justify-between gap-3 p-5 rounded-xl border border-white/[0.12] bg-black hover:border-[#ff6b00] text-left transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Rocket className="w-4.5 h-4.5 text-[#ff6b00]" />
                    {busy === 'xrocket' && <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />}
                  </div>
                  <div>
                    <p className="font-semibold text-white">xRocket</p>
                    <p className="text-[12.5px] leading-relaxed text-[#a3a3a3] mt-1">Мгновенная оплата в USDT через @xRocket</p>
                  </div>
                  <span className="text-[13px] font-semibold text-[#ff6b00]">Оплатить →</span>
                </button>

                <a
                  href={requisitesHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => { api.requestPlan(selectedPlan.id).catch(() => {}); }}
                  className="flex flex-col justify-between gap-3 p-5 rounded-xl border border-white/[0.12] bg-black hover:border-[#ff6b00] text-left transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <CreditCard className="w-4.5 h-4.5 text-[#ff6b00]" />
                    <ExternalLink className="w-4 h-4 text-[#a3a3a3]" />
                  </div>
                  <div>
                    <p className="font-semibold text-white">Реквизиты</p>
                    <p className="text-[12.5px] leading-relaxed text-[#a3a3a3] mt-1">Оплата переводом через поддержку @{supportUser} в Telegram</p>
                  </div>
                  <span className="text-[13px] font-semibold text-[#ff6b00]">Написать в @{supportUser} →</span>
                </a>
              </div>
            )}
            {newFeaturesEnabled && !invoiceUrl && onOpenWallet && (
              <p className="text-[12.5px] text-[#a3a3a3]">
                Не хватает на балансе?{' '}
                <button
                  type="button"
                  onClick={() => { onClose(); onOpenWallet(); }}
                  className="text-[#ff6b00] hover:text-white underline underline-offset-2 cursor-pointer"
                >
                  Пополнить баланс
                </button>
              </p>
            )}
          </div>
        )}

        {error && <p className="text-[13.5px] text-[#f08a80] mt-4">{error}</p>}
        <p className="text-[12px] text-[#888888] mt-5">
          Доступные способы оплаты: {newFeaturesEnabled ? 'основной баланс, ' : ''}CryptoBot, xRocket или перевод по реквизитам через поддержку{' '}
          <a href={`https://t.me/${supportUser}`} target="_blank" rel="noopener noreferrer" className="text-[#cccccc] underline underline-offset-2 hover:text-[#ffffff]">@{supportUser}</a>.
        </p>
        <p className="text-[12px] text-[#888888] mt-2">
          Оплачивая подписку, вы принимаете условия{' '}
          <a href="/offer" target="_blank" rel="noreferrer" className="text-[#cccccc] underline underline-offset-2 hover:text-[#ffffff]">
            публичной оферты
          </a>,{' '}
          <a href="/terms" target="_blank" rel="noreferrer" className="text-[#cccccc] underline underline-offset-2 hover:text-[#ffffff]">
            пользовательского соглашения
          </a>{' '}
          и{' '}
          <a href="/privacy" target="_blank" rel="noreferrer" className="text-[#cccccc] underline underline-offset-2 hover:text-[#ffffff]">
            политики конфиденциальности
          </a>.
        </p>
      </div>
    </div>
  );
}
