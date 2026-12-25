import crypto from 'node:crypto';
import {
  getUser,
  isAdminTg,
  isSubscribed,
  settingsDelete,
  settingsGet,
  settingsSet,
  type User,
} from './db.ts';

export const TEAM_MAX_MEMBERS = 3;

export interface TeamMember {
  userId: string;
  firstName: string;
  username: string | null;
  email: string | null;
  joinedAt: string;
}

export interface TeamRecord {
  ownerId: string;
  code: string;
  maxMembers: number;
  members: TeamMember[];
  createdAt: string;
}

export interface TeamMembership {
  ownerId: string;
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

export interface EffectiveSubscription {
  active: boolean;
  until: string | null;
  planId: string | null;
  viaTeam: boolean;
  teamOwnerId?: string;
}

const TEAM_CODE_RE = /^[A-Za-z0-9_-]{6,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const teamKey = (ownerId: string) => `team:${ownerId}`;
const codeKey = (code: string) => `team-code:${code}`;
const memberKey = (userId: string) => `team-member:${userId}`;

const makeInviteCode = () => crypto.randomBytes(6).toString('base64url');

const teamLocks = new Map<string, Promise<unknown>>();
async function withTeamLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = teamLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => { release = resolve; });
  teamLocks.set(key, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (teamLocks.get(key) === next) teamLocks.delete(key);
  }
}

export const isBusinessOwner = (u: User): boolean =>
  isAdminTg(u.tgId) || (isSubscribed(u) && u.planId === 'business');

export async function getTeamMembership(userId: string): Promise<TeamMembership | null> {
  if (!UUID_RE.test(userId)) return null;
  const m = await settingsGet<TeamMembership>(memberKey(userId));
  if (!m || !m.ownerId || !UUID_RE.test(m.ownerId)) return null;
  return m;
}

async function loadTeam(ownerId: string): Promise<TeamRecord | null> {
  const t = await settingsGet<TeamRecord>(teamKey(ownerId));
  if (!t || !t.code) return null;
  return {
    ownerId: t.ownerId || ownerId,
    code: t.code,
    maxMembers: TEAM_MAX_MEMBERS,
    members: Array.isArray(t.members) ? t.members : [],
    createdAt: t.createdAt || new Date().toISOString(),
  };
}

export async function getOrCreateTeam(ownerId: string): Promise<TeamRecord> {
  const existing = await loadTeam(ownerId);
  if (existing) return existing;

  let code = makeInviteCode();
  // Ensure code uniqueness across owners.
  for (let i = 0; i < 5; i++) {
    const taken = await settingsGet<{ ownerId: string }>(codeKey(code));
    if (!taken) break;
    code = makeInviteCode();
  }

  const record: TeamRecord = {
    ownerId,
    code,
    maxMembers: TEAM_MAX_MEMBERS,
    members: [],
    createdAt: new Date().toISOString(),
  };
  await settingsSet(teamKey(ownerId), record);
  await settingsSet(codeKey(code), { ownerId });
  return record;
}

export async function regenerateTeamCode(ownerId: string): Promise<TeamRecord> {
  return withTeamLock(`t:${ownerId}`, async () => {
    const team = await getOrCreateTeam(ownerId);
    const oldCode = team.code;

    let nextCode = makeInviteCode();
    for (let i = 0; i < 5; i++) {
      const taken = await settingsGet<{ ownerId: string }>(codeKey(nextCode));
      if (!taken && nextCode !== oldCode) break;
      nextCode = makeInviteCode();
    }

    const updated: TeamRecord = { ...team, code: nextCode };
    await settingsSet(teamKey(ownerId), updated);
    await settingsSet(codeKey(nextCode), { ownerId });
    if (oldCode && oldCode !== nextCode) {
      await settingsDelete(codeKey(oldCode));
    }
    return updated;
  });
}

export async function resolveEffectiveSubscription(u: User): Promise<EffectiveSubscription> {
  if (isAdminTg(u.tgId)) {
    return { active: true, until: u.subscriptionUntil, planId: u.planId ?? 'business', viaTeam: false };
  }

  const ownActive = isSubscribed(u);
  if (ownActive && u.planId === 'business') {
    return { active: true, until: u.subscriptionUntil, planId: 'business', viaTeam: false };
  }

  const membership = await getTeamMembership(u.id);
  if (membership) {
    const owner = await getUser(membership.ownerId);
    if (owner && isBusinessOwner(owner)) {
      const team = await loadTeam(owner.id);
      const stillInTeam = team?.members.some((m) => m.userId === u.id) ?? false;
      if (stillInTeam) {
        const ownMs = ownActive && u.subscriptionUntil ? Date.parse(u.subscriptionUntil) : 0;
        const ownerMs = owner.subscriptionUntil ? Date.parse(owner.subscriptionUntil) : 0;
        const bestUntil = ownerMs >= ownMs ? owner.subscriptionUntil : u.subscriptionUntil;
        return { active: true, until: bestUntil, planId: 'business', viaTeam: true, teamOwnerId: owner.id };
      }
    }
  }

  return { active: ownActive, until: u.subscriptionUntil, planId: u.planId, viaTeam: false };
}

export async function resolveEffectiveUser(u: User): Promise<{ eff: EffectiveSubscription; user: User }> {
  const eff = await resolveEffectiveSubscription(u);
  const user: User = eff.active ? { ...u, subscriptionUntil: eff.until, planId: eff.planId } : u;
  return { eff, user };
}

export async function getTeamStatus(u: User, origin: string): Promise<TeamStatus> {
  const cleanOrigin = origin.replace(/\/$/, '');

  if (isBusinessOwner(u)) {
    const team = await getOrCreateTeam(u.id);
    return {
      isOwner: true,
      canInvite: true,
      code: team.code,
      inviteUrl: `${cleanOrigin}/app?ref=${encodeURIComponent(team.code)}`,
      maxMembers: TEAM_MAX_MEMBERS,
      members: team.members,
      memberOf: null,
    };
  }

  const membership = await getTeamMembership(u.id);
  if (membership) {
    const owner = await getUser(membership.ownerId);
    const team = owner ? await loadTeam(owner.id) : null;
    const stillInTeam = team?.members.some((m) => m.userId === u.id) ?? false;
    if (owner && stillInTeam) {
      return {
        isOwner: false,
        canInvite: false,
        code: null,
        inviteUrl: null,
        maxMembers: TEAM_MAX_MEMBERS,
        members: [],
        memberOf: {
          ownerId: owner.id,
          ownerName: owner.firstName,
          ownerUsername: owner.username,
          joinedAt: membership.joinedAt,
          active: isBusinessOwner(owner),
        },
      };
    }
  }

  return {
    isOwner: false,
    canInvite: false,
    code: null,
    inviteUrl: null,
    maxMembers: TEAM_MAX_MEMBERS,
    members: [],
    memberOf: null,
  };
}

export async function joinTeamByCode(
  user: User,
  rawCode: string,
): Promise<
  | { ok: true; alreadyMember?: boolean; ownerName: string }
  | { ok: false; status: number; error: string; message: string }
> {
  const code = rawCode.trim();
  if (!TEAM_CODE_RE.test(code)) {
    return { ok: false, status: 400, error: 'bad_code', message: 'Некорректная реферальная ссылка приглашения.' };
  }

  const ref = await settingsGet<{ ownerId: string }>(codeKey(code));
  if (!ref || !ref.ownerId || !UUID_RE.test(ref.ownerId)) {
    return { ok: false, status: 404, error: 'invite_not_found', message: 'Ссылка приглашения не найдена или устарела.' };
  }

  if (ref.ownerId === user.id) {
    return { ok: false, status: 400, error: 'self_invite', message: 'Нельзя присоединиться к собственной команде.' };
  }

  const owner = await getUser(ref.ownerId);
  if (!owner || !isBusinessOwner(owner)) {
    return { ok: false, status: 403, error: 'team_inactive', message: 'Подписка Business у владельца команды не активна.' };
  }

  return withTeamLock(`t:${owner.id}`, async () => {
    const team = await loadTeam(owner.id);
    if (!team || team.code !== code) {
      return { ok: false, status: 404, error: 'invite_not_found', message: 'Ссылка приглашения устарела. Попросите новую у владельца.' };
    }

    if (team.members.some((m) => m.userId === user.id)) {
      return { ok: true, alreadyMember: true, ownerName: owner.username ? `@${owner.username}` : owner.firstName };
    }

    const existingMembership = await getTeamMembership(user.id);
    if (existingMembership && existingMembership.ownerId !== owner.id) {
      const prevOwner = await getUser(existingMembership.ownerId);
      const prevTeam = prevOwner ? await loadTeam(prevOwner.id) : null;
      if (prevTeam?.members.some((m) => m.userId === user.id)) {
        return { ok: false, status: 409, error: 'already_in_team', message: 'Вы уже состоите в другой команде. Сначала выйдите из неё.' };
      }
    }

    if (team.members.length >= TEAM_MAX_MEMBERS) {
      return { ok: false, status: 409, error: 'team_full', message: `В команде уже максимум участников (${TEAM_MAX_MEMBERS}/${TEAM_MAX_MEMBERS}).` };
    }

    const now = new Date().toISOString();
    const member: TeamMember = {
      userId: user.id,
      firstName: user.firstName,
      username: user.username,
      email: user.email,
      joinedAt: now,
    };

    const updated: TeamRecord = {
      ...team,
      members: [...team.members, member],
    };
    await settingsSet(teamKey(owner.id), updated);
    await settingsSet(memberKey(user.id), { ownerId: owner.id, joinedAt: now } satisfies TeamMembership);

    return { ok: true, ownerName: owner.username ? `@${owner.username}` : owner.firstName };
  });
}

export async function removeTeamMember(
  owner: User,
  memberId: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string; message: string }> {
  if (!isBusinessOwner(owner)) {
    return { ok: false, status: 403, error: 'business_required', message: 'Управление командой доступно на тарифе Business.' };
  }
  if (!UUID_RE.test(memberId)) {
    return { ok: false, status: 400, error: 'bad_member', message: 'Некорректный ID участника.' };
  }

  return withTeamLock(`t:${owner.id}`, async () => {
    const team = await getOrCreateTeam(owner.id);
    const nextMembers = team.members.filter((m) => m.userId !== memberId);
    if (nextMembers.length === team.members.length) {
      return { ok: false, status: 404, error: 'member_not_found', message: 'Участник не найден в команде.' };
    }

    await settingsSet(teamKey(owner.id), { ...team, members: nextMembers });
    const membership = await getTeamMembership(memberId);
    if (membership?.ownerId === owner.id) {
      await settingsDelete(memberKey(memberId));
    }
    return { ok: true };
  });
}

export async function leaveTeam(
  user: User,
): Promise<{ ok: true } | { ok: false; status: number; error: string; message: string }> {
  const membership = await getTeamMembership(user.id);
  if (!membership) {
    return { ok: false, status: 404, error: 'not_in_team', message: 'Вы не состоите в команде.' };
  }

  return withTeamLock(`t:${membership.ownerId}`, async () => {
    const current = await getTeamMembership(user.id);
    if (!current) {
      return { ok: false, status: 404, error: 'not_in_team', message: 'Вы не состоите в команде.' };
    }
    const team = await loadTeam(current.ownerId);
    if (team) {
      const nextMembers = team.members.filter((m) => m.userId !== user.id);
      if (nextMembers.length !== team.members.length) {
        await settingsSet(teamKey(current.ownerId), { ...team, members: nextMembers });
      }
    }
    await settingsDelete(memberKey(user.id));
    return { ok: true };
  });
}
