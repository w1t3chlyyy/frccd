export interface Plan { id: string; title: string; days: number; priceRub: number; badge?: string; description?: string; features?: string[] }
export interface TokenPack { id: string; title: string; tokens: number; priceRub: number; badge?: string }
export interface LimitPack {
  id: string;
  title: string;
  extraSearches: number;
  priceRub: number;
}
export interface WalletTx {
  id: string;
  amountKopecks: number;
  kind:
    | 'topup'
    | 'purchase_subscription'
    | 'purchase_tokens'
    | 'purchase_publication'
    | 'purchase_api'
    | 'purchase_limits'
    | 'referral_bonus'
    | 'admin_adjust'
    | 'refund';
  title: string;
  createdAt: string;
  refId?: string;
}
export interface WalletSummary {
  balanceKopecks: number;
  totalDepositedKopecks: number;
  totalSpentKopecks: number;
  totalReferralEarnedKopecks: number;
}
export interface WalletState extends WalletSummary {
  transactions: WalletTx[];
  bonusQuotaToday?: number;
  limitPacks?: LimitPack[];
  minTopupRub?: number;
  maxTopupRub?: number;
}
export interface ReferralEntry {
  userId: string;
  displayName: string;
  joinedAt: string;
  purchasesCount: number;
  earnedKopecks: number;
}
export interface ReferralStatus {
  code: string;
  inviteUrl: string;
  percent: number;
  totalInvited: number;
  totalEarnedKopecks: number;
  hasReferrer: boolean;
  referrals: ReferralEntry[];
}
export interface AppConfig {
  payment: 'cryptobot' | 'xrocket';
  paymentMethods?: { cryptobot: boolean; xrocket: boolean; requisites: boolean };
  supportUsername?: string;
  botUsername?: string;
  plans: Plan[];
  /** Пакеты токенов Fracs AI: разовая покупка поверх подписки Ultra, баланс не истекает. */
  tokenPacks?: TokenPack[];
  newFeaturesEnabled?: boolean;
  limitPacks?: LimitPack[];
  publicationPriceRub?: number;
  publicationRenewPriceRub?: number;
  walletMinTopupRub?: number;
  adminUsername?: string;
}
export interface TeamMember {
  userId: string;
  firstName: string;
  username: string | null;
  email: string | null;
  joinedAt: string;
}

export interface TeamStatus {
  isOwner: boolean;
  canInvite: boolean;
  code: string | null;
  inviteUrl: string | null;
  maxMembers: number;
  members: TeamMember[];
  memberOf: {
    ownerId: string;
    ownerName: string;
    ownerUsername: string | null;
    joinedAt: string;
    active: boolean;
  } | null;
}

export interface Me {
  user: {
    id: string;
    firstName: string;
    username: string | null;
    email?: string | null;
    tgId?: number | null;
    createdAt?: string;
    avatarUrl?: string | null;
  } | null;
  admin?: boolean;
  newFeaturesEnabled?: boolean;
  subscription?: {
    active: boolean;
    until: string | null;
    planId?: string | null;
    planTitle?: string | null;
    viaTeam?: boolean;
  };
  features?: string[];
  cooldownHours?: number;
  unlimitedParse?: boolean;
  team?: TeamStatus;
  wallet?: WalletSummary;
  referral?: ReferralStatus;
  /** true — пользователь отписался от обязательных каналов: действия в кабинете блокируются. */
  channelsRequired?: boolean;
  trial?: { maps: boolean; tg: boolean };
  quota?: { used: number; limit: number | null; baseLimit?: number; bonusToday?: number; unlimited?: boolean };
}
export interface CityItem { id: string; name: string; region: string }

export interface MapsRow { id: string; name: string; category: string; address: string; phone: string | null; rating: number | null; reviews: number | null; url: string | null }
export interface TgRow { id: string; username: string; name: string; chat: string; text: string; date: string; link: string }

export interface SearchView {
  id: string;
  kind: 'maps' | 'tg';
  createdAt: string;
  demo: boolean;
  query: { niche?: string; cityLabel?: string; phrase?: string; days?: number };
  stats: Record<string, number>;
  rowsTotal: number;
  teaser: (MapsRow | TgRow)[];
  /** Полные строки одноразового Maps trial; API отдаёт их только при первом успешном poll. */
  trialRows?: MapsRow[];
}

export type DuckId = 'shrug' | 'thinking' | 'surprised' | 'nod' | 'detective' | 'snow' | 'clover' | 'bolt' | 'gift' | 'drop';
export interface RoulettePrize {
  id: string;
  kind: 'discount' | 'tariff';
  title: string;
  createdAt: string;
  status: 'active' | 'used' | 'expired' | 'activated' | 'queued';
  code?: string;
  percent?: number;
  expiresAt?: string;
  days?: number;
}
export interface RouletteState { canSpin: boolean; nextSpinAt: string | null; winChance: number; prizes: RoulettePrize[] }
export interface SpinResult { reels: [DuckId, DuckId, DuckId]; win: boolean; prize: RoulettePrize | null; nextSpinAt: string }
