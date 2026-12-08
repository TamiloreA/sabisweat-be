/**
 * Admin Analytics Service
 *
 * Aggregates platform-wide user, step, coin, streak, and regional metrics from
 * the live SabiSweat Supabase tables (`profiles`, `daily_steps`, `points_transactions`)
 * for the Admin Web Dashboard (`Dashboard` stat cards, `Active Users`, `Regional Activity`,
 * and `Community Activity Map`).
 */

import { supabase } from '../config/database';

const PROFILES_TABLE = 'profiles';
const DAILY_STEPS_TABLE = 'daily_steps';
const POINTS_TRANSACTIONS_TABLE = 'points_transactions';

const PAGE_BATCH_SIZE = 1000;
const PARALLEL_PAGE_CONCURRENCY = 5;
const CACHE_TTL_MS = 60_000;

export interface AdminOverviewUserRow {
  userId: string;
  username: string | null;
  userName: string | null;
  email: string;
  sabiLevel: string;
  region: string;
  steps: number;
  streak: number;
  createdAt: string | null;
  isNew: boolean;
}

export interface AdminOverviewResponse {
  totalUsers: number;
  newUsers: number;
  averageStepsPerUser: number;
  usersByRegion: Array<{
    region: string;
    usersCount: number;
  }>;
  totalSteps: number;
  totalPoints: number;
  comparativeMetrics: {
    totalUsersDelta: number;
    newUsersDelta: number;
    averageStepsPerUserDelta: number;
    totalStepsDelta: number;
    totalPointsDelta: number;
  };
  table: {
    page: number;
    size: number;
    total: number;
    data: AdminOverviewUserRow[];
  };
}

export interface CommunityActivityCity {
  region: string;
  usersCount: number;
  totalSteps: number;
  communityActivity: Array<{
    date: string;
    steps: number;
  }>;
}

export interface CommunityActivityResponse {
  cities: CommunityActivityCity[];
}

interface ProfileMetricRow {
  id: string;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  city?: string | null;
  region?: string | null;
  sabi_level?: string | null;
  step_goal?: number | null;
  streak_count?: number | null;
  points_balance?: number | null;
  created_at?: string | null;
}

interface DailyStepMetricRow {
  user_id: string;
  date: string;
  steps: number | null;
}

interface AggregatedSnapshot {
  computedAt: number;
  totalUsers: number;
  newUsers: number;
  averageStepsPerUser: number;
  usersByRegion: Array<{ region: string; usersCount: number }>;
  totalSteps: number;
  totalPoints: number;
  comparativeMetrics: {
    totalUsersDelta: number;
    newUsersDelta: number;
    averageStepsPerUserDelta: number;
    totalStepsDelta: number;
    totalPointsDelta: number;
  };
  allUsersTable: AdminOverviewUserRow[];
  cities: CommunityActivityCity[];
}

let cachedSnapshot: AggregatedSnapshot | null = null;
let inFlightSnapshot: Promise<AggregatedSnapshot> | null = null;

export function clearAdminAnalyticsCache(): void {
  cachedSnapshot = null;
  inFlightSnapshot = null;
}

export function toCreatedDay(createdAt?: string | null): string {
  if (!createdAt) return '';
  const str = String(createdAt).trim();
  if (str.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}

export function isOnOrAfterCreatedDay(day: string, createdDay: string): boolean {
  if (!day) return false;
  if (!createdDay) return true;
  return day >= createdDay;
}

function resolveProfileRegion(profile: ProfileMetricRow): string {
  const city = typeof profile.city === 'string' ? profile.city.trim() : '';
  if (city) return city;
  const region = typeof profile.region === 'string' ? profile.region.trim() : '';
  if (region) return region;
  return 'Other';
}

async function fetchAllProfiles(): Promise<ProfileMetricRow[]> {
  const rows: ProfileMetricRow[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from(PROFILES_TABLE)
      .select(
        'id, username, first_name, last_name, email, city, region, sabi_level, step_goal, streak_count, points_balance, created_at'
      )
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE_BATCH_SIZE - 1);

    if (error) {
      throw new Error(`Failed to fetch profiles: ${error.message}`);
    }

    const batch = (data || []) as ProfileMetricRow[];
    rows.push(...batch);
    if (batch.length < PAGE_BATCH_SIZE) break;
    offset += PAGE_BATCH_SIZE;
  }

  return rows;
}

async function fetchAllDailySteps(): Promise<DailyStepMetricRow[]> {
  const { count, error: countError } = await supabase
    .from(DAILY_STEPS_TABLE)
    .select('id', { count: 'exact', head: true });

  if (countError) {
    throw new Error(`Failed to count daily_steps: ${countError.message}`);
  }

  const totalRows = count ?? 0;
  if (totalRows === 0) return [];

  const totalPages = Math.ceil(totalRows / PAGE_BATCH_SIZE);
  const allRows: DailyStepMetricRow[] = [];

  for (let startPage = 0; startPage < totalPages; startPage += PARALLEL_PAGE_CONCURRENCY) {
    const pagePromises: Array<Promise<DailyStepMetricRow[]>> = [];
    const endPage = Math.min(totalPages, startPage + PARALLEL_PAGE_CONCURRENCY);

    for (let p = startPage; p < endPage; p += 1) {
      const from = p * PAGE_BATCH_SIZE;
      const to = from + PAGE_BATCH_SIZE - 1;
      pagePromises.push(
        (async () => {
          const { data, error } = await supabase
            .from(DAILY_STEPS_TABLE)
            .select('user_id, date, steps')
            .range(from, to);

          if (error) {
            throw new Error(`Failed to fetch daily_steps page ${p}: ${error.message}`);
          }
          return (data || []) as DailyStepMetricRow[];
        })()
      );
    }

    const batches = await Promise.all(pagePromises);
    for (const batch of batches) {
      allRows.push(...batch);
    }
  }

  return allRows;
}

async function fetchPointsDeltaLast30Days(cutoff30Iso: string): Promise<number> {
  let totalPointsThisMonth = 0;
  let offset = 0;

  try {
    while (true) {
      const { data, error } = await supabase
        .from(POINTS_TRANSACTIONS_TABLE)
        .select('amount')
        .gte('created_at', cutoff30Iso)
        .range(offset, offset + PAGE_BATCH_SIZE - 1);

      if (error) break;
      const batch = (data || []) as Array<{ amount?: number | null }>;
      for (const row of batch) {
        totalPointsThisMonth += Number(row.amount || 0);
      }
      if (batch.length < PAGE_BATCH_SIZE) break;
      offset += PAGE_BATCH_SIZE;
    }
  } catch {
    return 0;
  }

  return totalPointsThisMonth;
}

function computeStreakFromDays(
  dayStepsMap: Map<string, number>,
  stepGoal: number,
  now: Date
): number {
  const goal = stepGoal > 0 ? stepGoal : 8000;
  let streak = 0;
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const todayStr = cursor.toISOString().slice(0, 10);

  if ((dayStepsMap.get(todayStr) ?? 0) >= goal) {
    streak += 1;
  }

  cursor.setUTCDate(cursor.getUTCDate() - 1);
  for (let i = 0; i < 60; i += 1) {
    const dayStr = cursor.toISOString().slice(0, 10);
    if ((dayStepsMap.get(dayStr) ?? 0) < goal) break;
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  return streak;
}

async function computeAggregatedSnapshot(now = new Date()): Promise<AggregatedSnapshot> {
  const nowMs = now.getTime();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;
  const cutoff30Date = new Date(nowMs - thirtyDaysMs).toISOString().slice(0, 10);
  const cutoff30Iso = new Date(nowMs - thirtyDaysMs).toISOString();

  const [profiles, stepRows, totalPointsThisMonth] = await Promise.all([
    fetchAllProfiles(),
    fetchAllDailySteps(),
    fetchPointsDeltaLast30Days(cutoff30Iso),
  ]);

  const totalUsers = profiles.length;
  let totalPoints = 0;
  let newUsers = 0;
  let newUsersLastMonth = 0;

  const createdDayByUser = new Map<string, string>();
  const regionKeyByUser = new Map<string, string>();
  const regionBuckets = new Map<string, number>();
  const cityStats = new Map<
    string,
    { usersCount: number; totalSteps: number; activityMap: Map<string, number> }
  >();

  for (const profile of profiles) {
    const uid = String(profile.id);
    totalPoints += Number(profile.points_balance || 0);

    const createdAt = profile.created_at ? new Date(profile.created_at).getTime() : NaN;
    if (Number.isFinite(createdAt)) {
      const diff = nowMs - createdAt;
      if (diff >= 0 && diff <= thirtyDaysMs) {
        newUsers += 1;
      } else if (diff > thirtyDaysMs && diff <= sixtyDaysMs) {
        newUsersLastMonth += 1;
      }
    }

    createdDayByUser.set(uid, toCreatedDay(profile.created_at));

    const regionLabel = resolveProfileRegion(profile);
    const regionKey = regionLabel.toLowerCase();
    regionKeyByUser.set(uid, regionKey);
    regionBuckets.set(regionKey, (regionBuckets.get(regionKey) ?? 0) + 1);

    if (!cityStats.has(regionKey)) {
      cityStats.set(regionKey, { usersCount: 0, totalSteps: 0, activityMap: new Map() });
    }
    cityStats.get(regionKey)!.usersCount += 1;
  }

  let totalSteps = 0;
  let totalStepsThisMonth = 0;
  const stepsByUser = new Map<string, number>();
  const userDaySteps = new Map<string, Map<string, number>>();

  for (const row of stepRows) {
    const uid = String(row.user_id || '');
    if (!uid || !createdDayByUser.has(uid)) continue;

    const day = String(row.date || '').slice(0, 10);
    const createdDay = createdDayByUser.get(uid) || '';
    if (!isOnOrAfterCreatedDay(day, createdDay)) continue;

    const steps = Math.max(0, Number(row.steps || 0));
    totalSteps += steps;
    if (day >= cutoff30Date) {
      totalStepsThisMonth += steps;
    }

    stepsByUser.set(uid, (stepsByUser.get(uid) ?? 0) + steps);

    let dayMap = userDaySteps.get(uid);
    if (!dayMap) {
      dayMap = new Map<string, number>();
      userDaySteps.set(uid, dayMap);
    }
    dayMap.set(day, (dayMap.get(day) ?? 0) + steps);

    const regionKey = regionKeyByUser.get(uid) || 'other';
    const cStats = cityStats.get(regionKey);
    if (cStats) {
      cStats.totalSteps += steps;
      if (day) {
        cStats.activityMap.set(day, (cStats.activityMap.get(day) ?? 0) + steps);
      }
    }
  }

  const averageStepsPerUser = totalUsers > 0 ? Math.round(totalSteps / totalUsers) : 0;

  const usersAsOfLastMonth = Math.max(1, totalUsers - newUsers);
  const totalUsersDelta = totalUsers > 0 ? (newUsers / usersAsOfLastMonth) * 100 : 0;
  const newUsersDelta =
    newUsersLastMonth > 0
      ? ((newUsers - newUsersLastMonth) / newUsersLastMonth) * 100
      : newUsers > 0
        ? 100
        : 0;

  const totalStepsLastMonthCumulative = Math.max(0, totalSteps - totalStepsThisMonth);
  const averageStepsPerUserLastMonthCumulative = Math.round(
    totalStepsLastMonthCumulative / usersAsOfLastMonth
  );
  const averageStepsPerUserDelta =
    averageStepsPerUserLastMonthCumulative > 0
      ? ((averageStepsPerUser - averageStepsPerUserLastMonthCumulative) /
          averageStepsPerUserLastMonthCumulative) *
        100
      : averageStepsPerUser > 0
        ? 100
        : 0;

  const totalStepsDelta =
    totalStepsLastMonthCumulative > 0
      ? (totalStepsThisMonth / totalStepsLastMonthCumulative) * 100
      : totalStepsThisMonth > 0
        ? 100
        : 0;

  const totalPointsLastMonthCumulative = Math.max(0, totalPoints - totalPointsThisMonth);
  const totalPointsDelta =
    totalPointsLastMonthCumulative > 0
      ? (totalPointsThisMonth / totalPointsLastMonthCumulative) * 100
      : totalPointsThisMonth > 0
        ? 100
        : 0;

  const usersByRegion = Array.from(regionBuckets.entries())
    .map(([region, usersCount]) => ({ region, usersCount }))
    .sort((a, b) => b.usersCount - a.usersCount);

  const allUsersTable: AdminOverviewUserRow[] = profiles.map((profile) => {
    const uid = String(profile.id);
    const first = typeof profile.first_name === 'string' ? profile.first_name.trim() : '';
    const last = typeof profile.last_name === 'string' ? profile.last_name.trim() : '';
    const fullName = [first, last].filter(Boolean).join(' ').trim() || null;

    const computedStreak = computeStreakFromDays(
      userDaySteps.get(uid) ?? new Map<string, number>(),
      Number(profile.step_goal || 8000),
      now
    );
    const storedStreak = Number(profile.streak_count || 0);
    const streak = Math.max(computedStreak, Number.isFinite(storedStreak) ? storedStreak : 0);

    const createdAtIso =
      typeof profile.created_at === 'string' && profile.created_at.trim()
        ? profile.created_at.trim()
        : null;
    const createdAtMs = createdAtIso ? new Date(createdAtIso).getTime() : NaN;
    const isNew =
      Number.isFinite(createdAtMs) &&
      nowMs - createdAtMs >= 0 &&
      nowMs - createdAtMs <= thirtyDaysMs;

    return {
      userId: uid,
      username: profile.username ? String(profile.username) : null,
      userName: fullName,
      email: typeof profile.email === 'string' ? profile.email : '',
      sabiLevel: profile.sabi_level ? String(profile.sabi_level) : 'Starter',
      region: resolveProfileRegion(profile),
      steps: stepsByUser.get(uid) ?? 0,
      streak,
      createdAt: createdAtIso,
      isNew,
    };
  });

  const cities: CommunityActivityCity[] = Array.from(cityStats.entries())
    .map(([region, stats]) => ({
      region,
      usersCount: stats.usersCount,
      totalSteps: stats.totalSteps,
      communityActivity: Array.from(stats.activityMap.entries())
        .map(([date, steps]) => ({ date, steps }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) => b.totalSteps - a.totalSteps);

  return {
    computedAt: nowMs,
    totalUsers,
    newUsers,
    averageStepsPerUser,
    usersByRegion,
    totalSteps,
    totalPoints,
    comparativeMetrics: {
      totalUsersDelta,
      newUsersDelta,
      averageStepsPerUserDelta,
      totalStepsDelta,
      totalPointsDelta,
    },
    allUsersTable,
    cities,
  };
}

async function getSnapshot(): Promise<AggregatedSnapshot> {
  const useCache = process.env.NODE_ENV !== 'test';
  const nowMs = Date.now();

  if (useCache && cachedSnapshot && nowMs - cachedSnapshot.computedAt < CACHE_TTL_MS) {
    return cachedSnapshot;
  }

  if (useCache && inFlightSnapshot) {
    return inFlightSnapshot;
  }

  const promise = computeAggregatedSnapshot().then((snapshot) => {
    if (useCache) {
      cachedSnapshot = snapshot;
    }
    return snapshot;
  });

  if (useCache) {
    inFlightSnapshot = promise.finally(() => {
      inFlightSnapshot = null;
    });
    return inFlightSnapshot;
  }

  return promise;
}

export async function getAdminAnalyticsOverview(options?: {
  page?: number;
  size?: number;
  usePagination?: boolean;
  region?: string;
  onlyNew?: boolean;
}): Promise<AdminOverviewResponse> {
  const snapshot = await getSnapshot();
  const regionFilter = (options?.region || '').trim().toLowerCase();

  let filteredRows = regionFilter
    ? snapshot.allUsersTable.filter((row) => row.region.toLowerCase().includes(regionFilter))
    : snapshot.allUsersTable;

  if (options?.onlyNew) {
    filteredRows = filteredRows.filter((row) => row.isNew);
  }

  const totalTableRows = filteredRows.length;
  const usePagination = Boolean(options?.usePagination);
  const page = Math.max(1, options?.page ?? 1);
  const size = usePagination
    ? Math.min(100, Math.max(1, options?.size ?? 20))
    : totalTableRows;

  const offset = usePagination ? (page - 1) * size : 0;
  const pageData = usePagination ? filteredRows.slice(offset, offset + size) : filteredRows;

  return {
    totalUsers: snapshot.totalUsers,
    newUsers: snapshot.newUsers,
    averageStepsPerUser: snapshot.averageStepsPerUser,
    usersByRegion: snapshot.usersByRegion,
    totalSteps: snapshot.totalSteps,
    totalPoints: snapshot.totalPoints,
    comparativeMetrics: snapshot.comparativeMetrics,
    table: {
      page,
      size,
      total: totalTableRows,
      data: pageData,
    },
  };
}

export async function getAdminCommunityActivity(): Promise<CommunityActivityResponse> {
  const snapshot = await getSnapshot();
  return { cities: snapshot.cities };
}
