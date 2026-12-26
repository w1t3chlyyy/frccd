import crypto from 'node:crypto';
import { canAccessNewFeatures, config, loadTokenPacks } from './config.ts';
import {
  activatePaidSubscription, isAdminTg, useSupabase, claimPayment, extendSubscription, findActivePromoCode, findPaymentByProviderId, getPlans, getUser, incrementPromoUse, insertPayment,
  newId, aiTokensAdd, revertPayment, setPaymentProviderId, consumeBudgetWindow, sb, type PaymentRecord, type User,
} from './db.ts';
import { isRouletteNote } from './promoSecurity.ts';
import { type PromoCode } from './config.ts';
import { sendBotText } from './bot.ts';
import { giftEligible, maybeSendGift } from './gifts.ts';
import { safeEqual } from './util.ts';
import { pingCrm } from './crm.ts';
import { marketFinanceReady } from './marketAdmin.ts';
import { isMarketTopupAmount } from '../shared/marketTopup.ts';
import { matchesCryptoMarketInvoice, matchesXrocketMarketInvoice } from './marketInvoice.ts';
import { getMarketQuote, saveMarketQuote, recordMarketPaymentReview } from './marketQuote.ts';
import { needsInvoiceCorrelationRetry } from './paymentCorrelation.ts';
import {
  addBonusQuotaToday,
  addLocalPublicationCredits,
  awardReferralCommission,
  creditLocalMarketAccount,
  creditWallet,
  debitWallet,
  getWallet,
  isWalletTopupAmount,
  LIMIT_PACKS,
  PUBLICATION_PRICE_RUB,
  WALLET_TOPUP_MAX_RUB,
  WALLET_TOPUP_MIN_RUB,
  type WalletRecord,
} from './wallet.ts';

export type PaymentMethod = 'cryptobot' | 'xrocket' | 'balance';

const CRYPTOBOT_API = 'https://pay.crypt.bot/api';
const XROCKET_API = 'https://pay.xrocket.tg'; // Legacy API (Rocket-Pay-Key)
const XROCKET_PAY_API = 'https://pay.api.xrocket.exchange'; // Pay API (Authorization: Bearer)

/** Какой API использовать: ключ Pay API — это JWT (eyJ…), ключ Legacy — короткая строка. */
function xrocketMode(): 'legacy' | 'pay' {
  if (config.xrocketApi !== 'auto') return config.xrocketApi;
  return config.xrocketKey.startsWith('eyJ') ? 'pay' : 'legacy';
}

/** Безопасная диагностика ключа для логов (сам ключ не пишем). */
function keyInfo() {
  const k = process.env.XROCKET_API_KEY || '';
  return {
    mode: xrocketMode(),
    len: config.xrocketKey.length,
    looksJwt: config.xrocketKey.startsWith('eyJ'),
    rawHadQuotesOrSpaces: k !== config.xrocketKey,
    hasInnerWhitespace: /\s/.test(config.xrocketKey),
    hasBearerPrefix: /^bearer\s/i.test(config.xrocketKey),
  };
}

async function activate(p: PaymentRecord) {
  const walletTopupMatch = p.planId.match(/^wallet_topup_([1-9][0-9]{0,6})$/);
  if (walletTopupMatch) {
    if (!(await claimPayment(p.id))) return;
    try {
      await creditWallet(p.userId, p.amountRub * 100, 'topup', 'Пополнение баланса', `pay:${p.id}`, p.id);
    } catch (e) {
      await revertPayment(p.id);
      throw e;
    }
    return;
  }
  if (/^market_topup_([1-9][0-9]{0,5}|1000000)$/.test(p.planId)) {
    if (!useSupabase) throw new Error('market storage unavailable');
    const result=await sb().rpc('fracs_market_activate_payment',{p_payment_id:p.id});
    if(result.error || !result.data) throw new Error('market payment activation failed');
    await awardReferralCommission(p.userId, p.amountRub * 100, 'Пополнение API', `pay:${p.id}`).catch((e) => console.error('[ref] market:', e));
    return;
  }
  const [user, plans] = await Promise.all([getUser(p.userId), getPlans()]);
  // Начисление права и подтверждение платежа выполняются одной транзакцией.
  if (p.planId === 'publication_30d') {
    if (!useSupabase) throw new Error('publication storage unavailable');
    const result = await sb().rpc('fracs_activate_publication_payment', { p_payment_id: p.id });
    if (result.error || result.data !== true) throw new Error('publication payment activation failed');
    await awardReferralCommission(p.userId, p.amountRub * 100, 'Публикация сайта (30 дн.)', `pay:${p.id}`).catch((e) => console.error('[ref] pub:', e));
    return;
  }
  const limitPack = LIMIT_PACKS.find((l) => l.id === p.planId);
  if (limitPack) {
    if (!(await claimPayment(p.id))) return;
    try {
      await addBonusQuotaToday(p.userId, limitPack.extraSearches);
      await awardReferralCommission(p.userId, p.amountRub * 100, limitPack.title, `pay:${p.id}`).catch((e) => console.error('[ref] limits:', e));
    } catch (e) {
      await revertPayment(p.id);
      throw e;
    }
    return;
  }
  // Пакет токенов Fracs AI — разовая покупка, баланс не истекает вместе с подпиской.
  const pack = loadTokenPacks().find((t) => t.id === p.planId);
  // Ранее выставленные счета прежнего каталога должны успешно завершиться.
  const legacyTokenAmounts: Record<string, number> = { tokens_100k: 100_000, tokens_500k: 500_000, tokens_1m: 1_000_000 };
  const tokens = pack?.tokens ?? legacyTokenAmounts[p.planId];
  if (tokens) {
    if (!user) return;
    if (!(await claimPayment(p.id))) return;
    try {
      await aiTokensAdd(user.id, tokens);
      await awardReferralCommission(user.id, p.amountRub * 100, pack ? `Токены ${pack.title}` : 'Токены Fracs AI', `pay:${p.id}`).catch((e) => console.error('[ref] tokens:', e));
      await sendBotText(user.tgId, 'tokens_granted', { tokens: tokens.toLocaleString('ru-RU'), url: `${config.appUrl}/app` });
    } catch (e) {
      await revertPayment(p.id);
      throw e;
    }
    return;
  }
  const plan = plans.find((x) => x.id === p.planId);
  if (!user || !plan) return;
  if (useSupabase) {
    // RPC атомарно фиксирует оплату, подписку и событие для CRM.
    const updated = await activatePaidSubscription(p.id, plan.days, !isAdminTg(user.tgId), plan.days === 30 && giftEligible(user), config.crmIntegrationEnabled);
    if (!updated) return;
    await awardReferralCommission(user.id, p.amountRub * 100, `Тариф ${plan.title}`, `pay:${p.id}`).catch((e) => console.error('[ref] sub:', e));
    // Сбой CRM не отменяет уже выданную подписку: событие останется в очереди.
    if (config.crmIntegrationEnabled) await pingCrm({payment_id:p.id});
    try { await sendBotText(user.tgId, 'subscription_active', { until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'), url: `${config.appUrl}/app` }); }
    catch (e) { console.error('[pay] subscription notification failed:',e); }
    if (plan.days === 30) await maybeSendGift(updated).catch((e) => console.error('[gifts] maybeSendGift:', e));
    return;
  }
  // Автономный dev-режим не подключён к CRM.
  if (!(await claimPayment(p.id))) return;
  try {
    const updated = await extendSubscription(user.id, plan.days, plan.id);
    await awardReferralCommission(user.id, p.amountRub * 100, `Тариф ${plan.title}`, `pay:${p.id}`).catch((e) => console.error('[ref] sub:', e));
    await sendBotText(user.tgId, 'subscription_active', { until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'), url: `${config.appUrl}/app` });
    if (plan.days === 30) await maybeSendGift(updated).catch((e) => console.error('[gifts] maybeSendGift:', e));
  } catch (e) {
    await revertPayment(p.id);
    throw e;
  }
}

export async function payWithBalance(
  user: User,
  planId: string,
  promoCode?: string,
): Promise<{ ok: true; activated: true; paymentId: string; amountRub: number; wallet: WalletRecord; title: string }> {
  if (!canAccessNewFeatures(user)) {
    throw Object.assign(new Error('Оплата с баланса пока доступна только администратору.'), { status: 403, code: 'feature_unavailable' });
  }
  const isPublication = planId === 'publication_30d';
  const topup = planId.match(/^market_topup_([1-9][0-9]{0,5}|1000000)$/);
  const isMarketTopup = Boolean(topup);
  const limitPack = LIMIT_PACKS.find((l) => l.id === planId);
  if (topup && !isMarketTopupAmount(Number(topup[1]) * 100)) {
    throw Object.assign(new Error('Минимальное пополнение API — 300 ₽.'), { status: 400 });
  }
  if ((isPublication || isMarketTopup || limitPack) && promoCode) {
    throw Object.assign(new Error('Промокоды здесь не применяются.'), { status: 400 });
  }
  const pack = isPublication || isMarketTopup || limitPack ? undefined : loadTokenPacks().find((t) => t.id === planId);
  const plans = pack || isPublication || isMarketTopup || limitPack ? [] : await getPlans();
  const plan = pack || isPublication || isMarketTopup || limitPack ? undefined : plans.find((p) => p.id === planId);
  if (!pack && !plan && !isPublication && !isMarketTopup && !limitPack) {
    throw Object.assign(new Error('Неизвестная услуга или тариф.'), { status: 400 });
  }

  let amountRub = isMarketTopup
    ? Number(topup![1])
    : isPublication
      ? PUBLICATION_PRICE_RUB
      : limitPack
        ? limitPack.priceRub
        : pack
          ? pack.priceRub
          : plan!.priceRub;

  let promo: PromoCode | null = null;
  if (promoCode) {
    promo = await findActivePromoCode(promoCode, user.id);
    if (!promo) throw Object.assign(new Error('Промокод не действителен или исчерпан'), { status: 400 });
    if (isRouletteNote(promo.note)) {
      const claim = await consumeBudgetWindow(`promo-claim:${promo.id}`, 1, 1, 8 * 86400_000, true);
      if (!claim.allowed) throw Object.assign(new Error('Промокод не действителен или исчерпан'), { status: 400 });
    }
    amountRub = Math.max(1, Math.round(amountRub * (1 - promo.discountPercent / 100)));
  }

  const amountKopecks = amountRub * 100;
  const orderId = newId();
  const kind = isMarketTopup
    ? 'purchase_api'
    : isPublication
      ? 'purchase_publication'
      : limitPack
        ? 'purchase_limits'
        : pack
          ? 'purchase_tokens'
          : 'purchase_subscription';
  const title = isMarketTopup
    ? `Пополнение баланса API (${amountRub} ₽)`
    : isPublication
      ? 'Публикация сайта на 30 дней'
      : limitPack
        ? `Продление лимитов: ${limitPack.title}`
        : pack
          ? `Токены Fracs AI: ${pack.title}`
          : `Подписка Fracs: ${plan!.title}`;

  // Списываем с единого баланса атомарно до выдачи услуги.
  await debitWallet(user.id, amountKopecks, kind, title, `bal-pay:${orderId}`, orderId);

  try {
    if (isMarketTopup) {
      if (useSupabase && marketFinanceReady()) {
        const rec: PaymentRecord = {
          id: orderId,
          userId: user.id,
          planId,
          amountRub,
          status: 'pending',
          provider: 'cryptobot',
          providerId: `balance:${orderId}`,
          createdAt: new Date().toISOString(),
          paidAt: null,
        };
        await insertPayment(rec);
        const result = await sb().rpc('fracs_market_activate_payment', { p_payment_id: rec.id });
        if (result.error || !result.data) throw new Error('Не удалось зачислить средства на баланс API.');
      } else {
        await creditLocalMarketAccount(user.id, amountKopecks);
      }
    } else if (isPublication) {
      if (useSupabase) {
        const { error } = await sb().from('publication_credits').insert({ id: orderId, user_id: user.id });
        if (error) throw new Error('Не удалось начислить публикацию сайта.');
      } else {
        await addLocalPublicationCredits(user.id, 1);
      }
    } else if (limitPack) {
      await addBonusQuotaToday(user.id, limitPack.extraSearches);
    } else if (pack) {
      await aiTokensAdd(user.id, pack.tokens);
      await sendBotText(user.tgId, 'tokens_granted', { tokens: pack.tokens.toLocaleString('ru-RU'), url: `${config.appUrl}/app` }).catch(() => {});
    } else if (plan) {
      const updated = await extendSubscription(user.id, plan.days, plan.id);
      await sendBotText(user.tgId, 'subscription_active', { until: new Date(updated.subscriptionUntil!).toLocaleDateString('ru-RU'), url: `${config.appUrl}/app` }).catch(() => {});
      if (plan.days === 30) await maybeSendGift(updated).catch((e) => console.error('[gifts] balance sub:', e));
    }
  } catch (e) {
    // Автоматический возврат на баланс, если выдача услуги завершилась ошибкой.
    await creditWallet(user.id, amountKopecks, 'refund', `Возврат: ${title}`, `bal-refund:${orderId}`, orderId).catch((err) => console.error('[wallet] refund failed:', err));
    throw e;
  }

  if (promo) await incrementPromoUse(promo.id).catch(() => {});
  await awardReferralCommission(user.id, amountKopecks, title, `bal:${orderId}`).catch((e) => console.error('[ref] balance:', e));

  const latest = await getWallet(user.id);
  return { ok: true, activated: true, paymentId: orderId, amountRub, wallet: latest, title };
}

async function getUsdtRubRate(): Promise<number> {
  try {
    const r = await fetch('https://api.coinbase.com/v2/exchange-rates?currency=USDT', {
      signal: AbortSignal.timeout(2500),
    });
    if (r.ok) {
      const j: any = await r.json();
      const rub = Number(j?.data?.rates?.RUB);
      if (Number.isFinite(rub) && rub > 20 && rub < 500) return rub;
    }
  } catch {
    /* fallback to configured rate */
  }
  return Number.isFinite(config.usdtRubRate) && config.usdtRubRate > 0 ? config.usdtRubRate : 95;
}

export async function createPayment(
  user: User,
  planId: string,
  method?: PaymentMethod,
  promoCode?: string,
): Promise<{ paymentId: string; confirmationUrl?: string; activated?: boolean; wallet?: WalletRecord; title?: string; amountRub?: number }> {
  if (method === 'balance') {
    const res = await payWithBalance(user, planId, promoCode);
    return { paymentId: res.paymentId, activated: true, wallet: res.wallet, title: res.title, amountRub: res.amountRub };
  }
  const isPublication = planId === 'publication_30d';
  const walletTopup = planId.match(/^wallet_topup_([1-9][0-9]{0,6})$/);
  const isWalletTopup = Boolean(walletTopup);
  const topup = planId.match(/^market_topup_([1-9][0-9]{0,5}|1000000)$/);
  const isMarketTopup = Boolean(topup);
  const limitPack = isWalletTopup || isMarketTopup || isPublication ? undefined : LIMIT_PACKS.find((l) => l.id === planId);
  if (!canAccessNewFeatures(user) && (planId === 'business' || isWalletTopup || Boolean(limitPack))) {
    throw Object.assign(new Error('Эта функция пока доступна только администратору.'), { status: 403, code: 'feature_unavailable' });
  }
  if (walletTopup && !isWalletTopupAmount(Number(walletTopup[1]))) {
    throw Object.assign(new Error(`Сумма пополнения баланса: от ${WALLET_TOPUP_MIN_RUB} до ${WALLET_TOPUP_MAX_RUB.toLocaleString('ru-RU')} ₽.`), { status: 400 });
  }
  if (topup && !isMarketTopupAmount(Number(topup[1]) * 100)) throw Object.assign(new Error('Минимальное пополнение API — 300 ₽.'), { status: 400 });
  if (isMarketTopup && (!useSupabase || !marketFinanceReady())) throw Object.assign(new Error('Пополнение API временно недоступно.'), { status: 503 });
  if (isPublication && !useSupabase) throw Object.assign(new Error('Оплата публикации временно недоступна.'), { status: 503 });
  if ((isPublication || isMarketTopup || isWalletTopup || limitPack) && promoCode) throw Object.assign(new Error('Промокоды здесь не применяются.'), { status: 400 });
  const pack = isPublication || isMarketTopup || isWalletTopup || limitPack ? undefined : loadTokenPacks().find((t) => t.id === planId);
  const plans = pack || isPublication || isMarketTopup || isWalletTopup || limitPack ? [] : await getPlans();
  const plan = pack || isPublication || isMarketTopup || isWalletTopup || limitPack ? undefined : plans.find((p) => p.id === planId);
  if (!pack && !plan && !isPublication && !isMarketTopup && !isWalletTopup && !limitPack) throw Object.assign(new Error('Неизвестный тариф'), { status: 400 });

  const chosen: 'cryptobot' | 'xrocket' =
    method === 'cryptobot' || method === 'xrocket' ? method : config.paymentProvider;
  let amountRub = isWalletTopup
    ? Number(walletTopup![1])
    : isMarketTopup
      ? Number(topup![1])
      : isPublication
        ? PUBLICATION_PRICE_RUB
        : limitPack
          ? limitPack.priceRub
          : pack
            ? pack.priceRub
            : plan!.priceRub;
  // Промокод: валидируем и применяем скидку до создания счёта.
  let promo: PromoCode | null = null;
  if (promoCode) {
    promo = await findActivePromoCode(promoCode, user.id);
    if (!promo) throw Object.assign(new Error('Промокод не действителен или исчерпан'), { status: 400 });
    // Призовой код одноразовый: атомарно «занимаем» его, чтобы два параллельных запроса не применили один код дважды.
    if (isRouletteNote(promo.note)) {
      const claim = await consumeBudgetWindow(`promo-claim:${promo.id}`, 1, 1, 8 * 86400_000, true);
      if (!claim.allowed) throw Object.assign(new Error('Промокод не действителен или исчерпан'), { status: 400 });
    }
    amountRub = Math.max(1, Math.round(amountRub * (1 - promo.discountPercent / 100)));
  }
  const title = isWalletTopup
    ? `Пополнение баланса Fracs (${amountRub} ₽)`
    : isMarketTopup
      ? 'Пополнение баланса API'
      : isPublication
        ? 'Публикация одного сайта на 30 дней'
        : limitPack
          ? `Продление лимитов: ${limitPack.title}`
          : pack
            ? `Токены Fracs AI: ${pack.title}`
            : `Подписка Fracs: ${plan!.title}`;

  const rec: PaymentRecord = {
    id: newId(),
    userId: user.id,
    planId: isWalletTopup || isMarketTopup ? planId : isPublication ? 'publication_30d' : limitPack ? limitPack.id : (pack ?? plan!).id,
    amountRub,
    status: 'pending',
    provider: chosen,
    providerId: null,
    createdAt: new Date().toISOString(),
    paidAt: null,
  };
  await insertPayment(rec);
  // Счёт создан — фиксируем использование промокода (лимит использований).
  if (promo) await incrementPromoUse(promo.id);

  const returnUrl = config.appUrl.startsWith('https://')
    ? `${config.appUrl}/app?${isWalletTopup ? 'wallet_paid=1' : isMarketTopup ? 'tab=market&market_paid=1' : isPublication ? 'tab=publication&publication_paid=1' : 'paid=1'}`
    : undefined;

  if (chosen === 'cryptobot') {
    if (!config.cryptobotToken) {
      throw Object.assign(new Error('Оплата через CryptoBot не настроена. Выберите «Реквизиты» для оплаты через @HelpManage.'), { status: 503 });
    }
    const resp = await fetch(`${CRYPTOBOT_API}/createInvoice`, {
      method: 'POST',
      headers: {
        'Crypto-Pay-API-Token': config.cryptobotToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        currency_type: 'fiat',
        fiat: 'RUB',
        amount: String(amountRub),
        accepted_assets: 'USDT,TON,BTC,ETH,LTC,BNB,TRX,USDC',
        description: title,
        payload: rec.id,
        ...(returnUrl ? { paid_btn_name: 'callback', paid_btn_url: returnUrl } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !json?.ok || !json?.result) {
      const msg = String(json?.error?.name || resp.status);
      throw Object.assign(
        new Error(
          resp.status === 401 || /UNAUTHORIZED/i.test(msg)
            ? 'CryptoBot отклонил токен (проверьте CRYPTOBOT_API_TOKEN на сервере).'
            : `Ошибка CryptoBot: ${msg}`,
        ),
        { status: 502 },
      );
    }
    await setPaymentProviderId(rec.id, String(json.result.invoice_id));
    const confirmationUrl = json.result.bot_invoice_url || json.result.web_app_invoice_url || json.result.mini_app_invoice_url;
    return { paymentId: rec.id, confirmationUrl };
  }

  if (!config.xrocketKey) {
    throw Object.assign(new Error('Оплата через xRocket не настроена. Выберите «Реквизиты» для оплаты через @HelpManage.'), { status: 503 });
  }
  const rate = await getUsdtRubRate();
  const usdtAmount = Math.max(0.1, Math.round((amountRub / rate) * 100) / 100);
  const description = `${title} (${amountRub} ₽)`;
  const mode = xrocketMode();
  // Store the exact quoted amount before creating a real invoice.
  if (isMarketTopup) await saveMarketQuote(rec.id,{mode,amountMinor:Math.round(usdtAmount*100)});

  const resp = mode === 'pay'
    ? await fetch(`${XROCKET_PAY_API}/api/v1/invoices`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.xrocketKey.replace(/^bearer\s+/i, '')}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        // Pay API: суммы — строки, ответ без обёртки success/data.
        body: JSON.stringify({
          priceAmount: usdtAmount.toFixed(2),
          priceCurrency: 'USDT',
          clientInvoiceId: rec.id,
          description,
          callback: { payload: { paymentId: rec.id } },
          ...(returnUrl ? { url: { successUrl: returnUrl } } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      })
    : await fetch(`${XROCKET_API}/tg-invoices`, {
        method: 'POST',
        headers: { 'Rocket-Pay-Key': config.xrocketKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: usdtAmount,
          numPayments: 1,
          currency: 'USDT',
          description,
          commentsEnabled: false,
          ...(returnUrl ? { callbackUrl: returnUrl } : {}),
          payload: rec.id,
        }),
        signal: AbortSignal.timeout(15_000),
      });

  const rawText = await resp.text().catch(() => '');
  let json: any = {};
  try { json = JSON.parse(rawText); } catch { /* не JSON (например, страница WAF) */ }

  const link: string | undefined = mode === 'pay'
    ? json?.links?.telegramBotLink || json?.links?.webLink || json?.links?.telegramMiniAppLink
    : json?.success ? json?.data?.link : undefined;
  const invoiceId = mode === 'pay' ? json?.id : json?.data?.id;

  if (!resp.ok || !link || invoiceId == null) {
    // Настоящая причина — в лог (Vercel Logs), пользователю — понятное сообщение.
    console.error('[pay][xrocket] create failed', {
      status: resp.status,
      contentType: resp.headers.get('content-type'),
      cfRay: resp.headers.get('cf-ray'),
      body: rawText.slice(0, 500),
      key: keyInfo(),
    });
    const errMsg = mode === 'pay'
      ? String(json?.detail || json?.title || json?.type || resp.status)
      : Array.isArray(json?.message)
        ? json.message.join('; ')
        : String(json?.message || (json?.errors ? JSON.stringify(json.errors) : resp.status));
    const isJson = Boolean(rawText) && Object.keys(json).length > 0;
    const hint = mode === 'pay'
      ? 'нужен Bearer-токен Pay API (@xRocket → Pay API → приложение → Settings → API Token), приложение должно быть на API Version «Current»'
      : 'нужен ключ Legacy API; токен нового Pay API (начинается с eyJ) сюда не подходит — задайте XROCKET_API_VERSION=pay';
    throw Object.assign(
      new Error(
        resp.status === 401
          ? `xRocket отклонил ключ (401, режим ${mode}): ${hint}.`
          : resp.status === 403 && !isJson
            ? `xRocket недоступен с сервера (403, ответ не JSON — похоже на блокировку WAF/IP), см. логи Vercel.`
            : `Ошибка xRocket (${resp.status}, режим ${mode}): ${errMsg}`,
      ),
      { status: 502 },
    );
  }
  await setPaymentProviderId(rec.id, String(invoiceId));
  return { paymentId: rec.id, confirmationUrl: String(link) };
}

/** Проверка подписи CryptoBot webhook: HMAC-SHA256(SHA256(token), rawBody). */
function verifyCryptoBotSig(rawBody: Buffer | undefined, signature: string): boolean {
  if (!config.cryptobotToken || !rawBody || !signature) return false;
  const secret = crypto.createHash('sha256').update(config.cryptobotToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(expected, signature.toLowerCase());
}

export async function handleCryptoBotWebhook(body: any, rawBody?: Buffer, signature = '', review=recordMarketPaymentReview) {
  if (!verifyCryptoBotSig(rawBody, signature)) return;
  if (body?.update_type !== 'invoice_paid') return;
  const inv = body?.payload;
  const invoiceId = inv?.invoice_id;
  if (invoiceId == null) return;

  const rec = await findPaymentByProviderId(String(invoiceId));
  if (!rec) {
    // The signed event may arrive before createInvoice saved the provider ID.
    const clientId = typeof inv?.payload === 'string' ? inv.payload : '';
    if (await needsInvoiceCorrelationRetry(clientId, 'cryptobot')) throw new Error('cryptobot invoice correlation pending');
    return;
  }
  if (rec.status !== 'pending' || rec.provider !== 'cryptobot') return;

  // Перепроверяем статус счёта напрямую через CryptoBot API
  const checkResp = await fetch(`${CRYPTOBOT_API}/getInvoices`, {
    method: 'POST',
    headers: { 'Crypto-Pay-API-Token': config.cryptobotToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ invoice_ids: String(invoiceId) }),
    signal: AbortSignal.timeout(15_000),
  });
  // Non-2xx requests trigger webhook retries instead of silently losing payment.
  if (!checkResp.ok) throw new Error('cryptobot invoice verification unavailable');
  const checkJson: any = await checkResp.json().catch(() => null);
  if (checkJson?.ok !== true || !Array.isArray(checkJson?.result?.items)) throw new Error('cryptobot invoice verification invalid');
  const real = checkJson.result.items.find((item: any) => String(item?.invoice_id ?? '') === String(invoiceId));
  if (!real) throw new Error('cryptobot invoice verification missing');
  if (real.status === 'paid') {
    if (rec.planId.startsWith('market_topup_') && !matchesCryptoMarketInvoice(real, {invoiceId:String(invoiceId),paymentId:rec.id,amountRub:rec.amountRub})) {
      await review(rec.id,'cryptobot','invoice_mismatch');
      console.error('[cryptobot] market invoice mismatch; manual reconciliation required', {paymentId:rec.id});
      return;
    }
    if (String(real.payload || '') === rec.id) await activate(rec);
  }
}

function verifyXRocketSig(
  rawBody: Buffer | undefined,
  headers: { legacySig?: string; signature?: string; timestamp?: string },
): boolean {
  if (!rawBody) return false;
  const legacySig = (headers.legacySig || '').trim();
  const signature = (headers.signature || '').trim();
  const timestamp = (headers.timestamp || '').trim();

  // Современная схема xRocket Pay API: Signature + Signature-Timestamp + XROCKET_WEBHOOK_TOKEN
  if (config.xrocketWebhookToken && signature && timestamp) {
    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum)) return false;
    const tsSec = tsNum > 1e12 ? tsNum / 1000 : tsNum;
    if (Math.abs(Date.now() / 1000 - tsSec) > 300) return false;
    const payload = `${timestamp}.${rawBody.toString('utf8')}`;
    const hmacHex = crypto.createHmac('sha256', config.xrocketWebhookToken).update(payload, 'utf8').digest('hex');
    const hmacB64 = crypto.createHmac('sha256', config.xrocketWebhookToken).update(payload, 'utf8').digest('base64');
    if (safeEqual(hmacHex, signature.toLowerCase()) || safeEqual(hmacB64, signature)) return true;
  }

  // Альтернативная/legacy схема: Rocket-Pay-Signature = HMAC-SHA256(SHA256(key), rawBody)
  if (legacySig) {
    for (const key of [config.xrocketWebhookToken, config.xrocketKey].filter(Boolean)) {
      const secret = crypto.createHash('sha256').update(key).digest();
      const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      if (safeEqual(expected, legacySig.toLowerCase())) return true;
    }
    return false;
  }

  // Если XROCKET_WEBHOOK_TOKEN не задан — fail-closed: подпись не проверяем, вебхук отклоняется.
  // Раньше тут было `return !config.xrocketWebhookToken` (true при пустом токене) — это позволяло
  // принимать произвольное тело без аутентификации.
  return false;
}

/** Проверка подписи xRocket webhook (Webhook Token / API Key) + проверка статуса счёта через API. */
export async function handleXRocketWebhook(
  body: any,
  rawBody?: Buffer,
  headers: { legacySig?: string; signature?: string; timestamp?: string } = {},
) {
  if (!config.xrocketKey) return;
  if (!verifyXRocketSig(rawBody, headers)) return;

  // Pay API: {id: <eventId>, type: 'invoice', data: {event, invoice: {id, clientInvoiceId, status}}}
  const isPayApi = body?.type === 'invoice' && body?.data?.invoice;
  const invoiceId = isPayApi
    ? body.data.invoice.id
    : body?.data?.id ?? body?.invoice?.id ?? body?.invoice_id ?? body?.id;
  if (invoiceId == null) return;

  const rec = await findPaymentByProviderId(String(invoiceId));
  if (!rec) {
    const candidate = isPayApi ? body.data.invoice.clientInvoiceId : body?.data?.payload ?? body?.invoice?.payload;
    if (await needsInvoiceCorrelationRetry(candidate, 'xrocket')) throw new Error('xrocket invoice correlation pending');
    return;
  }
  if (rec.status !== 'pending' || rec.provider !== 'xrocket') return;

  if (isPayApi) {
    // Не доверяем телу вебхука: перепроверяем счёт через API.
    const chk = await fetch(`${XROCKET_PAY_API}/api/v1/invoice?invoiceId=${encodeURIComponent(String(invoiceId))}`, {
      headers: { Authorization: `Bearer ${config.xrocketKey.replace(/^bearer\s+/i, '')}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!chk.ok) throw new Error('xrocket invoice verification unavailable');
    const inv: any = await chk.json().catch(() => null);
    if (!inv || typeof inv.status !== 'string') throw new Error('xrocket invoice verification invalid');
    if (inv?.status === 'paid') {
      if (rec.planId.startsWith('market_topup_')) {
        const quote=await getMarketQuote(rec.id);
        if (!quote || quote.mode!=='pay' || !matchesXrocketMarketInvoice(inv,{invoiceId:String(invoiceId),paymentId:rec.id,mode:'pay',amountMinor:quote.amountMinor})) {
          await recordMarketPaymentReview(rec.id,'xrocket',quote?'invoice_mismatch':'quote_missing');
          console.error('[xrocket] market invoice mismatch; manual reconciliation required', {paymentId:rec.id});return;
        }
      }
      if (String(inv?.clientInvoiceId || '') === rec.id) await activate(rec);
    }
    return;
  }

  const checkResp = await fetch(`${XROCKET_API}/tg-invoices/${encodeURIComponent(String(invoiceId))}`, {
    headers: { 'Rocket-Pay-Key': config.xrocketKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!checkResp.ok) throw new Error('xrocket invoice verification unavailable');
  const checkJson: any = await checkResp.json().catch(() => null);
  const real = checkJson?.data;
  if (!real || typeof real.status !== 'string') throw new Error('xrocket invoice verification invalid');
  if (real?.status === 'paid') {
    if (rec.planId.startsWith('market_topup_')) {
      const quote=await getMarketQuote(rec.id);
      if (!quote || quote.mode!=='legacy' || !matchesXrocketMarketInvoice(real,{invoiceId:String(invoiceId),paymentId:rec.id,mode:'legacy',amountMinor:quote.amountMinor})) {
        await recordMarketPaymentReview(rec.id,'xrocket',quote?'invoice_mismatch':'quote_missing');
        console.error('[xrocket] market invoice mismatch; manual reconciliation required', {paymentId:rec.id});return;
      }
    }
    if (String(real.payload || '') === rec.id) await activate(rec);
  }
}
