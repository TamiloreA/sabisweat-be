/**
 * Admin User Service
 *
 * Provides Admin Web Dashboard user inspection (`GET /admin/debug/users/:userId`)
 * and metric adjustments (`POST /admin/debug/users/:userId/adjust`) backed by
 * live Supabase tables (`profiles`, `daily_steps`, `challenge_participants`,
 * `challenges`, `reward_redemptions`, `rewards`, `partners`, `points_transactions`).
 */

import { supabase } from '../config/database';
import { determineUserSabiLevel, recordPointsTransaction } from './pointsService';
import {
  clearAdminAnalyticsCache,
  isOnOrAfterCreatedDay,
  toCreatedDay,
} from './adminAnalyticsService';

const PROFILES_TABLE = 'profiles';
const DAILY_STEPS_TABLE = 'daily_steps';
const CHALLENGE_PARTICIPANTS_TABLE = 'challenge_participants';
const CHALLENGES_TABLE = 'challenges';
const REWARD_REDEMPTIONS_TABLE = 'reward_redemptions';
const REWARDS_TABLE = 'rewards';
const PARTNERS_TABLE = 'partners';
const POINTS_TRANSACTIONS_TABLE = 'points_transactions';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface AdminUserDetailsResponse {
  userId: string;
  auth: {
    email: string;
    createdAt: string;
    lastSignInAt: string;
  };
  profile: {
    user_id: string;
    username: string | null;
    photo_base64: string | null;
    photo_url: string | null;
    first_name: string | null;
    last_name: string | null;
    dob: string | null;
    gender: string | null;
    referral_code: string | null;
    city: string | null;
    region: string | null;
    country: string | null;
    main_goal: string | null;
    walking_frequency: string | null;
    starting_goal: number | null;
    leaderboard_visible: boolean;
    sharing_default: boolean;
    onboarding_status: string;
    created_at: string;
    updated_at: string;
    stride_length_m: number | null;
    invited_by_user_id: string | null;
    sabi_level: 'Starter' | 'Mover' | 'Strider' | 'Champion' | 'Legend';
    points_balance: number;
    finished_onboarded_at: string | null;
  };
  metrics: {
    totalSteps: number;
    averageStepsPerDay: number;
    distanceCoveredMeters: number;
    distanceCoveredKm: number;
    activeDays: number;
    pointsBalance: number;
    sabiLevel: 'Starter' | 'Mover' | 'Strider' | 'Champion' | 'Legend';
    startingGoal: number;
    currentStreakDays: number;
    longestStreakDays: number;
  };
  challengePerformance: Array<{
    challengeId: string;
    challenge: string;
    steps: number;
    coins: number;
    status: string;
  }>;
  redemptionHistory: Array<{
    redemptionId: string;
    rewardId: string;
    reward: string | null;
    partnerId: string;
    partner: string | null;
    points: number;
    coins: number;
    status: string;
    createdAt: string;
    redeemedAt: string | null;
    completedAt: string | null;
  }>;
  stepHeatmap: Array<{
    date: string;
    count: number;
  }>;
  activityTimeline: Array<{
    id: string;
    title: string;
    description: string;
    date: string;
    type:
      | 'signup'
      | 'challenge_join'
      | 'challenge_complete'
      | 'reward_redeemed'
      | 'milestone'
      | 'other';
  }>;
}

export interface AdjustUserMetricsInput {
  day?: string;
  stepsAction?: 'add' | 'remove';
  steps?: number;
  coinsAction?: 'add' | 'remove';
  coins?: number;
  reason?: string;
  adminUserId?: string | null;
}

export interface AdjustUserMetricsResult {
  ok: boolean;
  userId: string;
  day: string;
  adjustments: {
    stepsChanged: number;
    coinsChanged: number;
  };
  metrics: {
    stepsForDay: number | null;
    pointsBalance: number | null;
  };
}

function iterateDateRange(startDay: string, endDay: string): string[] {
  if (!startDay || !endDay || startDay > endDay) return [];
  const days: string[] = [];
  const start = new Date(`${startDay}T00:00:00.000Z`);
  const end = new Date(`${endDay}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];

  const cur = new Date(start);
  let safety = 0;
  while (cur <= end && safety < 400) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    safety += 1;
  }
  return days;
}

async function fetchUserProfile(userId: string): Promise<Record<string, any> | null> {
  const { data: byId, error: byIdErr } = await supabase
    .from(PROFILES_TABLE)
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (byIdErr) {
    throw new Error(`Failed to fetch user profile: ${byIdErr.message}`);
  }
  if (byId) return byId as Record<string, any>;

  // Fallback if a legacy caller passes user_id column value
  const { data: byUserId, error: byUserIdErr } = await supabase
    .from(PROFILES_TABLE)
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (byUserIdErr) {
    return null;
  }
  return (byUserId as Record<string, any> | null) ?? null;
}

export async function getAdminUserDetails(
  userId: string
): Promise<AdminUserDetailsResponse | null> {
  const profile = await fetchUserProfile(userId);
  if (!profile) return null;

  const canonicalUserId = String(profile.id || userId);
  const createdDay = toCreatedDay(profile.created_at);

  // Fetch Supabase Auth metadata, daily_steps, challenge participations, and redemptions in parallel
  const [authResult, stepsResult, participantsResult, redemptionsResult] = await Promise.all([
    (async () => {
      try {
        const res = await supabase.auth.admin.getUserById(canonicalUserId);
        if (!res.error && res.data?.user) {
          return res.data.user;
        }
      } catch {
        // Non-fatal: fall back to profile columns
      }
      return null;
    })(),
    (async () => {
      const rows: Array<{ date: string; steps: number | null; distance_km?: number | null }> = [];
      let offset = 0;
      while (true) {
        let query = supabase
          .from(DAILY_STEPS_TABLE)
          .select('date, steps, distance_km')
          .eq('user_id', canonicalUserId)
          .order('date', { ascending: true })
          .range(offset, offset + 999);
        if (createdDay) {
          query = query.gte('date', createdDay);
        }
        const { data, error } = await query;
        if (error) {
          throw new Error(`Failed to fetch daily_steps: ${error.message}`);
        }
        const batch = (data || []) as Array<{
          date: string;
          steps: number | null;
          distance_km?: number | null;
        }>;
        rows.push(...batch);
        if (batch.length < 1000) break;
        offset += 1000;
      }
      return rows;
    })(),
    (async () => {
      const { data, error } = await supabase
        .from(CHALLENGE_PARTICIPANTS_TABLE)
        .select('challenge_id, joined_at, left_at, claimed_at')
        .eq('user_id', canonicalUserId)
        .order('joined_at', { ascending: false });
      if (error) {
        throw new Error(`Failed to fetch challenge_participants: ${error.message}`);
      }
      return (data || []) as Array<{
        challenge_id: string;
        joined_at?: string | null;
        left_at?: string | null;
        claimed_at?: string | null;
      }>;
    })(),
    (async () => {
      const { data, error } = await supabase
        .from(REWARD_REDEMPTIONS_TABLE)
        .select('id, reward_id, partner_id, points_spent, status, created_at, completed_at')
        .eq('user_id', canonicalUserId)
        .order('created_at', { ascending: false });
      if (error) {
        // Graceful fallback if table hasn't been created in an environment
        return [] as Array<Record<string, any>>;
      }
      return (data || []) as Array<Record<string, any>>;
    })(),
  ]);

  const strideMeters =
    Number(profile.stride_length_m) > 0 ? Number(profile.stride_length_m) : 0.762;
  const stepGoal = Number(profile.step_goal) > 0 ? Number(profile.step_goal) : 8000;

  let totalSteps = 0;
  let distanceCoveredMeters = 0;
  let activeDays = 0;
  const stepsByDay = new Map<string, number>();

  for (const row of stepsResult) {
    const day = String(row.date || '').slice(0, 10);
    if (!day || !isOnOrAfterCreatedDay(day, createdDay)) continue;

    const steps = Math.max(0, Number(row.steps || 0));
    totalSteps += steps;
    stepsByDay.set(day, (stepsByDay.get(day) ?? 0) + steps);

    const distKm = Number(row.distance_km || 0);
    const distMeters = distKm > 0 ? distKm * 1000 : steps > 0 ? steps * strideMeters : 0;
    distanceCoveredMeters += distMeters;

    if (steps > 0) activeDays += 1;
  }

  const averageStepsPerDay = activeDays > 0 ? Math.round(totalSteps / activeDays) : 0;

  // Compute current streak and longest streak across sorted days
  const sortedDays = Array.from(stepsByDay.entries()).sort(([a], [b]) => a.localeCompare(b));
  const now = new Date();
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const todayIso = cursor.toISOString().slice(0, 10);

  let computedCurrentStreak = 0;
  if ((stepsByDay.get(todayIso) ?? 0) >= stepGoal) {
    computedCurrentStreak += 1;
  }
  cursor.setUTCDate(cursor.getUTCDate() - 1);
  for (let i = 0; i < 365; i += 1) {
    const dayStr = cursor.toISOString().slice(0, 10);
    if ((stepsByDay.get(dayStr) ?? 0) < stepGoal) break;
    computedCurrentStreak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  let computedLongestStreak = 0;
  let currentRun = 0;
  let prevHitDate: Date | null = null;
  for (const [dayStr, steps] of sortedDays) {
    if (steps >= stepGoal) {
      const curDate = new Date(`${dayStr}T00:00:00.000Z`);
      if (prevHitDate && curDate.getTime() - prevHitDate.getTime() === 86_400_000) {
        currentRun += 1;
      } else {
        currentRun = 1;
      }
      prevHitDate = curDate;
      if (currentRun > computedLongestStreak) {
        computedLongestStreak = currentRun;
      }
    } else {
      currentRun = 0;
      prevHitDate = null;
    }
  }

  const storedCurrentStreak = Number(profile.streak_count || 0);
  const storedLongestStreak = Number(profile.longest_streak_days || 0);
  const currentStreakDays = Math.max(
    computedCurrentStreak,
    Number.isFinite(storedCurrentStreak) ? storedCurrentStreak : 0
  );
  const longestStreakDays = Math.max(
    computedLongestStreak,
    currentStreakDays,
    Number.isFinite(storedLongestStreak) ? storedLongestStreak : 0
  );

  // Enrich challenge performance
  const activeParticipations = participantsResult.filter((p) => !p.left_at);
  const challengeIds = Array.from(
    new Set(activeParticipations.map((p) => String(p.challenge_id || '')).filter(Boolean))
  );

  const challengeById = new Map<
    string,
    { title: string; startAt: string; endAt: string; goalType: string; goalValue: number }
  >();
  const challengeCoinsById = new Map<string, number>();

  if (challengeIds.length > 0) {
    const challengeReferenceIds = challengeIds.map((id) => `challenge_${id}`);
    const [challengesRes, challengeCoinsRes] = await Promise.all([
      supabase
        .from(CHALLENGES_TABLE)
        .select('id, title, start_at, end_at, goal_type, goal_value')
        .in('id', challengeIds),
      supabase
        .from(POINTS_TRANSACTIONS_TABLE)
        .select('amount, reference_id')
        .eq('user_id', canonicalUserId)
        .eq('source', 'challenge_complete')
        .in('reference_id', challengeReferenceIds),
    ]);

    for (const c of (challengesRes.data || []) as Array<Record<string, any>>) {
      const cid = String(c.id || '');
      if (!cid) continue;
      challengeById.set(cid, {
        title: String(c.title || 'Unknown challenge'),
        startAt: String(c.start_at || ''),
        endAt: String(c.end_at || ''),
        goalType: String(c.goal_type || 'daily_step'),
        goalValue: Number(c.goal_value || 0),
      });
    }

    for (const tx of (challengeCoinsRes.data || []) as Array<Record<string, any>>) {
      const ref = String(tx.reference_id || '');
      const cid = ref.startsWith('challenge_') ? ref.slice('challenge_'.length) : '';
      if (!cid) continue;
      challengeCoinsById.set(
        cid,
        (challengeCoinsById.get(cid) ?? 0) + Number(tx.amount || 0)
      );
    }
  }

  const challengePerformance = activeParticipations.map((p) => {
    const cid = String(p.challenge_id || '');
    const challenge = challengeById.get(cid);
    const startDay = challenge?.startAt ? challenge.startAt.slice(0, 10) : '';
    const endDay = challenge?.endAt ? challenge.endAt.slice(0, 10) : '';
    const joinedDay = p.joined_at ? String(p.joined_at).slice(0, 10) : startDay;
    const evalStart = joinedDay && joinedDay > startDay ? joinedDay : startDay;
    const effectiveEnd = endDay && todayIso < endDay ? todayIso : endDay;

    const daysInChallenge = startDay && endDay ? iterateDateRange(startDay, endDay) : [];
    let steps = 0;
    let completedDays = 0;
    for (const day of daysInChallenge) {
      const daySteps = stepsByDay.get(day) ?? 0;
      steps += daySteps;
      if (
        challenge &&
        challenge.goalValue > 0 &&
        evalStart <= day &&
        day <= effectiveEnd &&
        daySteps >= challenge.goalValue
      ) {
        completedDays += 1;
      }
    }

    const goalType = (challenge?.goalType || '').toLowerCase();
    const goalValue = challenge?.goalValue ?? 0;
    const metGoal =
      Boolean(p.claimed_at) ||
      (goalType === 'steps_goal'
        ? goalValue > 0 && steps >= goalValue
        : daysInChallenge.length > 0 && completedDays >= daysInChallenge.length);

    const status = metGoal
      ? 'completed'
      : startDay && todayIso < startDay
        ? 'upcoming'
        : endDay && todayIso > endDay
          ? 'ended'
          : 'active';

    return {
      challengeId: cid,
      challenge: challenge?.title || 'Unknown challenge',
      steps,
      coins: challengeCoinsById.get(cid) ?? 0,
      status,
    };
  });

  // Enrich redemption history
  const rewardIds = Array.from(
    new Set(redemptionsResult.map((r) => String(r.reward_id || '')).filter(Boolean))
  );
  const partnerIds = Array.from(
    new Set(redemptionsResult.map((r) => String(r.partner_id || '')).filter(Boolean))
  );

  const rewardById = new Map<string, string | null>();
  const partnerById = new Map<string, string | null>();

  await Promise.all([
    rewardIds.length > 0
      ? (async () => {
          const { data } = await supabase
            .from(REWARDS_TABLE)
            .select('id, title')
            .in('id', rewardIds);
          for (const rw of (data || []) as Array<Record<string, any>>) {
            rewardById.set(String(rw.id || ''), rw.title ? String(rw.title) : null);
          }
        })()
      : Promise.resolve(),
    partnerIds.length > 0
      ? (async () => {
          const { data } = await supabase
            .from(PARTNERS_TABLE)
            .select('id, name')
            .in('id', partnerIds);
          for (const pt of (data || []) as Array<Record<string, any>>) {
            partnerById.set(String(pt.id || ''), pt.name ? String(pt.name) : null);
          }
        })()
      : Promise.resolve(),
  ]);

  const redemptionHistory = redemptionsResult.map((r) => {
    const rewardId = String(r.reward_id || '');
    const partnerId = String(r.partner_id || '');
    const points = Number(r.points_spent || 0);
    const createdAt = String(r.created_at || '');
    const completedAt = r.completed_at ? String(r.completed_at) : null;

    return {
      redemptionId: String(r.id || ''),
      rewardId,
      reward: rewardById.get(rewardId) ?? null,
      partnerId,
      partner: partnerById.get(partnerId) ?? null,
      points,
      coins: points,
      status: String(r.status || '').toLowerCase(),
      createdAt,
      redeemedAt: completedAt || createdAt || null,
      completedAt,
    };
  });

  const stepHeatmap = sortedDays.map(([date, count]) => ({ date, count }));

  // Build real activity timeline
  const activityTimeline: AdminUserDetailsResponse['activityTimeline'] = [];
  const authCreatedAt = authResult?.created_at || String(profile.created_at || '');
  if (authCreatedAt) {
    activityTimeline.push({
      id: `signup-${canonicalUserId}`,
      type: 'signup',
      title: 'Signed Up',
      description:
        profile.onboarding_status === 'completed'
          ? 'Completed onboarding successfully.'
          : 'Created Sabi Sweat account.',
      date: authCreatedAt,
    });
  }

  for (const p of activeParticipations.slice(0, 10)) {
    const cid = String(p.challenge_id || '');
    const title = challengeById.get(cid)?.title || 'a challenge';
    if (p.joined_at) {
      activityTimeline.push({
        id: `challenge-join-${cid}`,
        type: 'challenge_join',
        title: 'Joined Challenge',
        description: `Joined "${title}"`,
        date: String(p.joined_at),
      });
    }
    if (p.claimed_at) {
      activityTimeline.push({
        id: `challenge-complete-${cid}`,
        type: 'challenge_complete',
        title: 'Completed Challenge',
        description: `Completed "${title}"`,
        date: String(p.claimed_at),
      });
    }
  }

  for (const r of redemptionHistory.slice(0, 10)) {
    if (r.createdAt) {
      activityTimeline.push({
        id: `redemption-${r.redemptionId}`,
        type: 'reward_redeemed',
        title: 'Redeemed a Reward',
        description: `Claimed "${r.reward || 'Reward'}"${r.partner ? ` from ${r.partner}` : ''}`,
        date: r.completedAt || r.createdAt,
      });
    }
  }

  activityTimeline.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );

  const pointsBalance = Number(profile.points_balance || 0);
  const sabiLevel = determineUserSabiLevel(profile.sabi_level, totalSteps);
  const authEmail = String(authResult?.email || profile.email || '');
  const authLastSignInAt = String(authResult?.last_sign_in_at || profile.updated_at || '');
  const resolvedCity =
    (typeof profile.city === 'string' && profile.city.trim()) ||
    (typeof profile.region === 'string' && profile.region.trim()) ||
    null;

  return {
    userId: canonicalUserId,
    auth: {
      email: authEmail,
      createdAt: authCreatedAt,
      lastSignInAt: authLastSignInAt,
    },
    profile: {
      user_id: canonicalUserId,
      username: profile.username ?? null,
      photo_base64: profile.photo_base64 ?? null,
      photo_url: profile.photo_url ?? null,
      first_name: profile.first_name ?? null,
      last_name: profile.last_name ?? null,
      dob: profile.date_of_birth ?? profile.dob ?? null,
      gender: profile.gender ?? null,
      referral_code: profile.referral_code ?? null,
      city: resolvedCity,
      region: profile.region ?? null,
      country: profile.country ?? null,
      main_goal: profile.main_goal ?? null,
      walking_frequency: profile.walking_frequency ?? null,
      starting_goal: stepGoal,
      leaderboard_visible: Boolean(profile.leaderboard_visible ?? true),
      sharing_default: Boolean(profile.sharing_default ?? false),
      onboarding_status: String(profile.onboarding_status || 'pending'),
      created_at: String(profile.created_at || ''),
      updated_at: String(profile.updated_at || ''),
      stride_length_m:
        profile.stride_length_m !== null && profile.stride_length_m !== undefined
          ? Number(profile.stride_length_m)
          : null,
      invited_by_user_id: profile.invited_by_user_id ?? null,
      sabi_level: sabiLevel,
      points_balance: pointsBalance,
      finished_onboarded_at: profile.finished_onboarded_at ?? null,
    },
    metrics: {
      totalSteps,
      averageStepsPerDay,
      distanceCoveredMeters: Math.round(distanceCoveredMeters * 100) / 100,
      distanceCoveredKm: Math.round((distanceCoveredMeters / 1000) * 100) / 100,
      activeDays,
      pointsBalance,
      sabiLevel,
      startingGoal: stepGoal,
      currentStreakDays,
      longestStreakDays,
    },
    challengePerformance,
    redemptionHistory,
    stepHeatmap,
    activityTimeline,
  };
}

export async function adjustAdminUserMetrics(
  userId: string,
  input: AdjustUserMetricsInput
): Promise<AdjustUserMetricsResult> {
  const applySteps =
    (input.stepsAction === 'add' || input.stepsAction === 'remove') &&
    Number(input.steps || 0) > 0;
  const applyCoins =
    (input.coinsAction === 'add' || input.coinsAction === 'remove') &&
    Number(input.coins || 0) > 0;

  if (!applySteps && !applyCoins) {
    throw { status: 400, message: 'Provide a positive steps or coins adjustment' };
  }

  const profile = await fetchUserProfile(userId);
  if (!profile) {
    throw { status: 404, message: 'User not found' };
  }
  const canonicalUserId = String(profile.id || userId);

  const rawDay = typeof input.day === 'string' ? input.day.trim() : '';
  if (rawDay && !DATE_ONLY_REGEX.test(rawDay)) {
    throw { status: 400, message: 'day must be in YYYY-MM-DD format' };
  }
  const targetDay = rawDay || new Date().toISOString().slice(0, 10);

  let stepsChanged = 0;
  let newStepsForDay: number | null = null;
  if (applySteps) {
    const requested = Math.max(0, Math.floor(Number(input.steps || 0)));
    const signed = input.stepsAction === 'remove' ? -requested : requested;

    const { data: existing, error: readErr } = await supabase
      .from(DAILY_STEPS_TABLE)
      .select('steps, step_goal')
      .eq('user_id', canonicalUserId)
      .eq('date', targetDay)
      .maybeSingle();

    if (readErr) {
      throw { status: 500, message: `Failed to read daily_steps: ${readErr.message}` };
    }

    const currentSteps = Number((existing as { steps?: number } | null)?.steps || 0);
    const updatedSteps = Math.max(0, currentSteps + signed);
    stepsChanged = updatedSteps - currentSteps;

    const nowIso = new Date().toISOString();
    const { error: upsertErr } = await supabase.from(DAILY_STEPS_TABLE).upsert(
      {
        user_id: canonicalUserId,
        date: targetDay,
        steps: updatedSteps,
        step_goal:
          Number((existing as { step_goal?: number } | null)?.step_goal) ||
          Number(profile.step_goal) ||
          8000,
        source: 'admin_adjustment',
        synced_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'user_id,date' }
    );

    if (upsertErr) {
      throw { status: 500, message: `Failed to update daily_steps: ${upsertErr.message}` };
    }
    newStepsForDay = updatedSteps;
  }

  let coinsChanged = 0;
  let newPointsBalance: number | null = null;
  if (applyCoins) {
    const requested = Math.max(0, Math.floor(Number(input.coins || 0)));
    const signed = input.coinsAction === 'remove' ? -requested : requested;
    const currentBalance = Number(profile.points_balance || 0);
    const finalDelta =
      signed < 0 ? -Math.min(currentBalance, Math.abs(signed)) : signed;

    if (finalDelta !== 0) {
      const referenceId = `admin_adjust_${canonicalUserId}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      const tx = await recordPointsTransaction(
        canonicalUserId,
        finalDelta,
        'admin_adjustment',
        (input.reason && input.reason.trim()) || 'Admin adjustment',
        referenceId,
        {
          adjustedByAdminId: input.adminUserId || null,
          coinsAction: input.coinsAction || null,
          requestedCoins: requested,
        }
      );

      if (!tx.ok) {
        throw { status: 500, message: tx.reason || 'Failed to record coin adjustment' };
      }
      newPointsBalance = tx.balance;
      coinsChanged = tx.balance - currentBalance;
    } else {
      newPointsBalance = currentBalance;
      coinsChanged = 0;
    }
  }

  clearAdminAnalyticsCache();

  return {
    ok: true,
    userId: canonicalUserId,
    day: targetDay,
    adjustments: {
      stepsChanged,
      coinsChanged,
    },
    metrics: {
      stepsForDay: newStepsForDay,
      pointsBalance: newPointsBalance,
    },
  };
}
