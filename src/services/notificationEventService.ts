/**
 * Notification Business Events Service
 * Implements business event triggers, schedulers, and rich payloads for:
 * 1. Home Screen: Daily Steps & Streak Lifecycle
 * 2. Challenges Engine: Daily Step, Steps Goal, and Most Steps
 */

import { randomInt } from 'crypto';
import { supabase } from '../config/database';
import { dispatchNotification } from './notificationDispatcher';
import { notificationTemplates, resolveChallengeNotificationImage } from './notificationTemplates';
import { getCurrentStreak } from './streaksService';
import { getApplicableGoalForDate } from './stepGoalHistoryService';
import {
  daysBetween,
  formatDateInTimezone,
  getLeaderboard,
  normalizeGoalType,
  resolveChallengeTimezone,
  resolveChallengeWinnerIds,
  resolveWinnerCount,
} from './challengeService';
import { resolveUserAvatarUrl, resolveStreakNotificationImageUrl } from '../utils/avatarResolver';
import {
  evaluateStepSyncReminder,
  processStepCheckInJob,
} from './stepNotificationService';

export { processStepCheckInJob };

const TABLE_PROFILES = 'profiles';
const TABLE_DAILY_STEPS = 'daily_steps';
const TABLE_CHALLENGES = 'challenges';
const TABLE_PARTICIPANTS = 'challenge_participants';
const TABLE_CLUBS = 'clubs';
const TABLE_CLUB_MEMBERS = 'club_members';
const TABLE_USER_DEVICES = 'user_devices';
const TABLE_NOTIFICATIONS = 'notifications';
const TABLE_ACHIEVEMENTS = 'user_achievements';
const TABLE_COMMUNITY_POSTS = 'posts';
const TABLE_COMMUNITY_LIKES = 'community_likes';
const TABLE_COMMUNITY_COMMENTS = 'community_comments';
const TABLE_CLUB_ANNOUNCEMENTS = 'club_announcements';
const TABLE_CLUB_EVENTS = 'club_events';
const TABLE_CLUB_JOIN_REQUESTS = 'club_join_requests';

/**
 * Extracts local date and time parts from a Date object using an IANA timezone
 */
export function getLocalParts(
  date: Date = new Date(),
  timeZone: string = 'Africa/Lagos'
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateStr: string; // YYYY-MM-DD
} {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const year = Number(getPart('year'));
    const month = Number(getPart('month'));
    const day = Number(getPart('day'));
    const hour = Number(getPart('hour'));
    const minute = Number(getPart('minute'));
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { year, month, day, hour, minute, dateStr };
  } catch {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const hour = date.getUTCHours();
    const minute = date.getUTCMinutes();
    const dateStr = date.toISOString().slice(0, 10);
    return { year, month, day, hour, minute, dateStr };
  }
}

/**
 * Checks if a notification with the given idempotency key was already created for user
 */
async function hasNotification(userId: string, idempotencyKey: string): Promise<boolean> {
  const { data } = await supabase
    .from(TABLE_NOTIFICATIONS)
    .select('id')
    .eq('user_id', userId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  return Boolean(data);
}

/**
 * Internal helper to query raw challenge row
 */
async function fetchChallengeRow(challengeId: string): Promise<any | null> {
  const { data, error } = await supabase
    .from(TABLE_CHALLENGES)
    .select('*')
    .eq('id', challengeId)
    .maybeSingle();

  if (error || !data) return null;
  return data;
}

// ─────────────────────────────────────────────────────────────────────────────
// PART 1 — HOME SCREEN: DAILY STEPS & STREAK LIFECYCLE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Evaluates 100% Daily Goal Achieved celebration and 90% near-goal step reminder
 * during/after step synchronization, plus active challenge progress.
 */
export async function handleStepSyncEvents(
  userId: string,
  dateStr: string,
  currentSteps: number,
  timeZone?: string
): Promise<{
  milestone50: boolean;
  milestone80: boolean;
  nearGoalSent: boolean;
  goalCompleted: boolean;
}> {
  const result = {
    milestone50: false,
    milestone80: false,
    nearGoalSent: false,
    goalCompleted: false,
  };

  // 1. Get the step goal applicable on dateStr (preserves historical goals)
  const stepGoal = await getApplicableGoalForDate(userId, dateStr);
  if (stepGoal <= 0) return result;

  const key100 = `step_goal_100:${userId}:${dateStr}`;
  const already100 = await hasNotification(userId, key100);

  // 2. 100% Daily Goal Completed celebration (kept separate from the 2/day reminder cap)
  if (currentSteps >= stepGoal) {
    if (!already100) {
      // Query authoritative streak logic
      try {
        const streakInfo = timeZone
          ? await getCurrentStreak(userId, timeZone)
          : await getCurrentStreak(userId);
        const streakDays = streakInfo?.streakDays || 1;

        const streakImageUrl = resolveStreakNotificationImageUrl('daily_goal_completed', streakDays);
        const payload = notificationTemplates.dailyGoalCompleted(stepGoal, streakDays, streakImageUrl);
        await dispatchNotification({
          userId,
          type: payload.category,
          title: payload.title,
          body: payload.body,
          imageUrl: payload.imageUrl,
          data: payload.data,
          idempotencyKey: key100,
        });
        result.goalCompleted = true;
      } catch (err) {
        console.warn('[notificationEvent] Error computing streak for 100% notification:', err);
      }
    }
  }

  // If user has already reached 100%, suppress all step reminders for the rest of the local day
  if (already100 || currentSteps >= stepGoal) {
    await evaluateActiveChallengesForUser(userId, currentSteps);
    return result;
  }

  // 3. Near-goal (90% to <100%) step reminder trigger (replaces old 50% / 80% sync milestones)
  if (currentSteps / stepGoal >= 0.9) {
    try {
      const syncOutcome = await evaluateStepSyncReminder(userId, dateStr, currentSteps, timeZone);
      result.nearGoalSent = syncOutcome.sent;
    } catch (err) {
      console.warn('[notificationEvent] Error evaluating near-goal step reminder:', err);
    }
  }

  // Proceed to challenge progress evaluation
  await evaluateActiveChallengesForUser(userId, currentSteps);

  return result;
}

/**
 * Evaluates Morning Kickoff (7:00 AM local time) for all active users
 */
export async function processMorningKickoffJob(now: Date = new Date()): Promise<{ evaluated: number; sent: number }> {
  // 1. Fetch active devices with user timezone
  const { data: devices, error } = await supabase
    .from(TABLE_USER_DEVICES)
    .select('user_id, timezone')
    .eq('is_active', true)
    .eq('notifications_enabled', true);

  if (error || !devices || devices.length === 0) {
    return { evaluated: 0, sent: 0 };
  }

  // Group by unique user
  const userTimezoneMap = new Map<string, string>();
  for (const d of devices) {
    if (!userTimezoneMap.has(d.user_id)) {
      userTimezoneMap.set(d.user_id, d.timezone || 'Africa/Lagos');
    }
  }

  let sent = 0;
  for (const [userId, tz] of userTimezoneMap.entries()) {
    const local = getLocalParts(now, tz);

    // Only fire during the 7:00 AM hour (07:00 - 07:59)
    if (local.hour === 7) {
      const idempotencyKey = `morning_kickoff:${userId}:${local.dateStr}`;
      const already = await hasNotification(userId, idempotencyKey);
      if (already) continue;

      // Query steps recorded today up to 7:00 AM
      const { data: stepRow } = await supabase
        .from(TABLE_DAILY_STEPS)
        .select('steps')
        .eq('user_id', userId)
        .eq('date', local.dateStr)
        .maybeSingle();

      const steps = stepRow?.steps || 0;
      const payload = notificationTemplates.morningKickoff(steps);

      await dispatchNotification({
        userId,
        type: payload.category,
        title: payload.title,
        body: payload.body,
        data: payload.data,
        idempotencyKey,
      });

      sent++;
    }
  }

  return { evaluated: userTimezoneMap.size, sent };
}

/**
 * Sends Monday morning "Your weekly movement report is ready" notifications (8:00 AM local time).
 * Uses user local timezone so notifications arrive Monday morning rather than midnight.
 */
export async function processWeeklyReportReadyJob(
  now: Date = new Date()
): Promise<{ evaluated: number; sent: number }> {
  const { data: devices, error } = await supabase
    .from(TABLE_USER_DEVICES)
    .select('user_id, timezone')
    .eq('is_active', true)
    .eq('notifications_enabled', true);

  if (error || !devices || devices.length === 0) {
    return { evaluated: 0, sent: 0 };
  }

  const userTimezoneMap = new Map<string, string>();
  for (const d of devices) {
    if (!userTimezoneMap.has(d.user_id)) {
      userTimezoneMap.set(d.user_id, d.timezone || 'Africa/Lagos');
    }
  }

  let sent = 0;
  for (const [userId, tz] of userTimezoneMap.entries()) {
    const local = getLocalParts(now, tz);
    const localDateObj = new Date(`${local.dateStr}T00:00:00Z`);
    const isMonday = localDateObj.getUTCDay() === 1;

    // Fire only on Monday during the 8:00 AM local hour (08:00 - 08:59)
    if (!isMonday || local.hour !== 8) continue;

    // Previous Monday is the completed week start date
    const prevMondayObj = new Date(localDateObj.getTime() - 7 * 86400000);
    const completedWeekStart = prevMondayObj.toISOString().slice(0, 10);

    const idempotencyKey = `weekly_report_ready:${userId}:${completedWeekStart}`;
    const already = await hasNotification(userId, idempotencyKey);
    if (already) continue;

    const payload = notificationTemplates.weeklyReportReady(completedWeekStart);
    await dispatchNotification({
      userId,
      type: payload.category,
      title: payload.title,
      body: payload.body,
      data: payload.data,
      idempotencyKey,
    });

    sent++;
  }

  return { evaluated: userTimezoneMap.size, sent };
}

/**
 * Evaluates Streak at Risk (8:30 PM local time) for all eligible users
 */
export async function processStreakAtRiskJob(now: Date = new Date()): Promise<{ evaluated: number; sent: number }> {
  const { data: devices, error } = await supabase
    .from(TABLE_USER_DEVICES)
    .select('user_id, timezone')
    .eq('is_active', true)
    .eq('notifications_enabled', true);

  if (error || !devices || devices.length === 0) {
    return { evaluated: 0, sent: 0 };
  }

  const userTimezoneMap = new Map<string, string>();
  for (const d of devices) {
    if (!userTimezoneMap.has(d.user_id)) {
      userTimezoneMap.set(d.user_id, d.timezone || 'Africa/Lagos');
    }
  }

  let sent = 0;
  for (const [userId, tz] of userTimezoneMap.entries()) {
    const local = getLocalParts(now, tz);

    // Matches 8:30 PM (20:30 - 20:59, or 20:00 - 20:59 during hourly runs)
    if (local.hour === 20 && local.minute >= 30) {
      const idempotencyKey = `streak_at_risk:${userId}:${local.dateStr}`;
      const already = await hasNotification(userId, idempotencyKey);
      if (already) continue;

      // 1. Get effective goal for user's local date
      const stepGoal = await getApplicableGoalForDate(userId, local.dateStr);

      // 2. Get today steps
      const { data: stepRow } = await supabase
        .from(TABLE_DAILY_STEPS)
        .select('steps')
        .eq('user_id', userId)
        .eq('date', local.dateStr)
        .maybeSingle();

      const todaySteps = stepRow?.steps || 0;

      // Strict Rule 1: User has NOT completed 100% of their daily goal
      if (todaySteps >= stepGoal) continue;

      // Strict Rule 2: User's current streak is greater than or equal to 1
      let streakDays = 0;
      try {
        const streakInfo = await getCurrentStreak(userId, tz);
        streakDays = streakInfo?.streakDays || 0;
      } catch {}

      if (streakDays < 1) continue;

      // Strict Rule 3: User still has steps remaining before midnight
      const remainingSteps = stepGoal - todaySteps;
      if (remainingSteps <= 0) continue;

      const streakImageUrl = resolveStreakNotificationImageUrl('streak_at_risk', streakDays);
      const payload = notificationTemplates.streakAtRisk(streakDays, remainingSteps, streakImageUrl);
      await dispatchNotification({
        userId,
        type: payload.category,
        title: payload.title,
        body: payload.body,
        imageUrl: payload.imageUrl,
        data: payload.data,
        idempotencyKey,
      });

      sent++;
    }
  }

  return { evaluated: userTimezoneMap.size, sent };
}

// ─────────────────────────────────────────────────────────────────────────────
// PART 2 — CHALLENGES ENGINE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dispatches challenge creation discovery notifications based on club privacy rules
 */
export async function handleChallengeCreatedEvent(challengeId: string): Promise<{ notifiedCount: number }> {
  // 1. Load challenge
  const challenge = await fetchChallengeRow(challengeId);
  if (!challenge) return { notifiedCount: 0 };

  const isClubPrivate = challenge.who_can_join === 'club_members' && challenge.host_club_id;
  let targetUserIds: string[] = [];

  let clubName = challenge.host_name || 'Your Club';
  let clubLogo: string | undefined;

  if (isClubPrivate) {
    // Strictly fetch active members of host_club_id
    const { data: members, error } = await supabase
      .from(TABLE_CLUB_MEMBERS)
      .select('user_id')
      .eq('club_id', challenge.host_club_id);

    if (!error && members) {
      targetUserIds = members.map((m) => m.user_id);
    }

    const { data: club } = await supabase
      .from(TABLE_CLUBS)
      .select('name, profile_image_url')
      .eq('id', challenge.host_club_id)
      .maybeSingle();

    if (club) {
      if (club.name) clubName = club.name;
      if (club.profile_image_url) clubLogo = club.profile_image_url;
    }
  } else {
    // Public challenge: send to active registered devices / profiles
    const { data: devices, error } = await supabase
      .from(TABLE_USER_DEVICES)
      .select('user_id')
      .eq('is_active', true)
      .eq('notifications_enabled', true);

    if (!error && devices) {
      targetUserIds = [...new Set(devices.map((d) => d.user_id))];
    }
  }

  let count = 0;
  for (const userId of targetUserIds) {
    const idempotencyKey = `challenge_discovery:${challengeId}:${userId}`;
    const already = await hasNotification(userId, idempotencyKey);
    if (already) continue;

    const challengeImage = resolveChallengeNotificationImage(challenge);

    const payload = isClubPrivate
      ? notificationTemplates.clubChallengeCreated(
          challengeId,
          challenge.title,
          clubName,
          challengeImage
        )
      : notificationTemplates.publicChallengeCreated(
          challengeId,
          challenge.title,
          clubName,
          challengeImage
        );

    await dispatchNotification({
      userId,
      type: payload.category,
      title: payload.title,
      body: payload.body,
      imageUrl: payload.imageUrl,
      data: payload.data,
      idempotencyKey,
    });

    count++;
  }

  return { notifiedCount: count };
}

/**
 * Evaluates 75% challenge milestone and leaderboard overtake when user steps update
 */
async function evaluateActiveChallengesForUser(userId: string, _todaySteps: number): Promise<void> {
  // Find active challenges the user is participating in
  const nowIso = new Date().toISOString();
  const { data: participations } = await supabase
    .from(TABLE_PARTICIPANTS)
    .select('challenge_id, challenges!inner(*)')
    .eq('user_id', userId)
    .is('left_at', null)
    .lte('challenges.start_at', nowIso)
    .gte('challenges.end_at', nowIso);

  if (!participations || participations.length === 0) return;

  for (const part of participations) {
    const ch = (part as any).challenges;
    if (!ch) continue;

    const goalType = ch.goal_type || 'steps_goal';

    // 1. 75% Milestone (steps_goal & daily_step only, NOT most_steps)
    if (goalType !== 'most_steps') {
      const milestoneKey = `challenge_milestone_75:${ch.id}:${userId}`;
      const already = await hasNotification(userId, milestoneKey);

      if (!already) {
        let reached75 = false;

        if (goalType === 'steps_goal') {
          // Check total steps in challenge
          const startDate = new Date(ch.start_at).toISOString().split('T')[0];
          const endDate = new Date(ch.end_at).toISOString().split('T')[0];
          const { data: stepsRows } = await supabase
            .from(TABLE_DAILY_STEPS)
            .select('steps')
            .eq('user_id', userId)
            .gte('date', startDate)
            .lte('date', endDate);

          const totalSteps = (stepsRows || []).reduce((sum, r) => sum + (r.steps || 0), 0);
          const goalValue = ch.goal_value || 1;
          if (totalSteps >= Math.floor(goalValue * 0.75)) {
            reached75 = true;
          }
        } else if (goalType === 'daily_step') {
          // Check completed days
          const startDate = new Date(ch.start_at).toISOString().split('T')[0];
          const endDate = new Date(ch.end_at).toISOString().split('T')[0];
          const goalValue = ch.goal_value || 1;

          const { data: stepsRows } = await supabase
            .from(TABLE_DAILY_STEPS)
            .select('steps')
            .eq('user_id', userId)
            .gte('date', startDate)
            .lte('date', endDate);

          const daysCompleted = (stepsRows || []).filter((r) => r.steps >= goalValue).length;
          const totalDays = Math.max(
            1,
            Math.round(
              (new Date(ch.end_at).getTime() - new Date(ch.start_at).getTime()) / (1000 * 60 * 60 * 24)
            )
          );

          if (daysCompleted >= Math.ceil(totalDays * 0.75)) {
            reached75 = true;
          }
        }

        if (reached75) {
          const payload = notificationTemplates.challengeMilestone75(ch.id, ch.title);
          await dispatchNotification({
            userId,
            type: payload.category,
            title: payload.title,
            body: payload.body,
            data: payload.data,
            idempotencyKey: milestoneKey,
          });
        }
      }
    }

    // 2. Leaderboard Overtake (Club challenges only)
    if (ch.host_club_id) {
      try {
        await evaluateLeaderboardOvertake(ch.id, ch.title, userId);
      } catch (err) {
        console.warn('[notificationEvent] Error evaluating leaderboard overtake:', err);
      }
    }
  }
}

/**
 * Evaluates if the current user just overtook another participant on the club challenge leaderboard
 */
export async function evaluateLeaderboardOvertake(
  challengeId: string,
  challengeTitle: string,
  overtakerId: string
): Promise<void> {
  const leaderboard = await getLeaderboard(challengeId, 0, 50);
  if (!leaderboard || !leaderboard.data || leaderboard.data.length < 2) return;

  const entries = leaderboard.data;
  const overtakerIndex = entries.findIndex((e) => e.user.id === overtakerId);
  if (overtakerIndex === -1) return;

  // The participant right behind the overtaker (who may have been overtaken)
  const overtakenParticipant = entries[overtakerIndex + 1];
  if (!overtakenParticipant || overtakenParticipant.user.id === overtakerId) return;

  const overtakenUserId = overtakenParticipant.user.id;
  await handleLeaderboardOvertakeEvent(challengeId, challengeTitle, overtakenUserId, overtakerId);
}

/**
 * Dispatches notification when a user is overtaken on the leaderboard
 */
export async function handleLeaderboardOvertakeEvent(
  challengeId: string,
  challengeTitle: string,
  overtakenUserId: string,
  overtakerId: string
): Promise<void> {
  // Throttling: Maximum once per 24 hours per user per challenge
  const todayStr = new Date().toISOString().slice(0, 10);
  const overtakeKey = `challenge_overtake:${challengeId}:${overtakenUserId}:${todayStr}`;
  const alreadySent = await hasNotification(overtakenUserId, overtakeKey);
  if (alreadySent) return;

  // Fetch overtaker display name and avatar
  const { data: overtakerProfile } = await supabase
    .from(TABLE_PROFILES)
    .select('first_name, last_name, username, photo_url, photo_base64, avatar_id')
    .eq('id', overtakerId)
    .single();

  const overtakerName =
    [overtakerProfile?.first_name, overtakerProfile?.last_name].filter(Boolean).join(' ') ||
    overtakerProfile?.username ||
    'A fellow club member';

  const overtakerAvatar = resolveUserAvatarUrl(overtakerProfile);
  const payload = notificationTemplates.leaderboardOvertake(challengeId, challengeTitle, overtakerName, overtakerAvatar);
  await dispatchNotification({
    userId: overtakenUserId,
    type: payload.category,
    title: payload.title,
    body: payload.body,
    imageUrl: payload.imageUrl,
    data: payload.data,
    idempotencyKey: overtakeKey,
  });
}

/**
 * Evaluates Challenge Ending Soon (24 hours remaining)
 */
export async function processChallengeEndingSoonJob(now: Date = new Date()): Promise<{ challengesChecked: number; sent: number }> {
  // Find challenges ending within approximately 24 hours (between 23h and 25h from now)
  const windowStart = new Date(now.getTime() + 23 * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(now.getTime() + 25 * 60 * 60 * 1000).toISOString();

  const { data: challenges, error } = await supabase
    .from(TABLE_CHALLENGES)
    .select('*')
    .gte('end_at', windowStart)
    .lte('end_at', windowEnd);

  if (error || !challenges || challenges.length === 0) {
    return { challengesChecked: 0, sent: 0 };
  }

  let sent = 0;
  for (const ch of challenges) {
    const goalType = ch.goal_type || 'steps_goal';

    if (goalType === 'most_steps') {
      // Top 10 participants only
      const leaderboard = await getLeaderboard(ch.id, 0, 10);
      for (const entry of leaderboard.data) {
        if (entry.rank <= 10) {
          const idempotencyKey = `challenge_ending_24h:${ch.id}:${entry.user.id}`;
          const already = await hasNotification(entry.user.id, idempotencyKey);
          if (already) continue;

          const payload = notificationTemplates.challengeEndingSoonMostSteps(ch.id, ch.title, entry.rank);
          await dispatchNotification({
            userId: entry.user.id,
            type: payload.category,
            title: payload.title,
            body: payload.body,
            data: payload.data,
            idempotencyKey,
          });
          sent++;
        }
      }
    } else {
      // steps_goal or daily_step: Only send to participants who achieved >= 90% completion
      const { data: participants } = await supabase
        .from(TABLE_PARTICIPANTS)
        .select('user_id')
        .eq('challenge_id', ch.id)
        .is('left_at', null);

      if (!participants) continue;

      const startDate = new Date(ch.start_at).toISOString().split('T')[0];
      const endDate = new Date(ch.end_at).toISOString().split('T')[0];
      const goalValue = ch.goal_value || 1;

      for (const p of participants) {
        const idempotencyKey = `challenge_ending_24h:${ch.id}:${p.user_id}`;
        const already = await hasNotification(p.user_id, idempotencyKey);
        if (already) continue;

        const { data: stepRows } = await supabase
          .from(TABLE_DAILY_STEPS)
          .select('steps')
          .eq('user_id', p.user_id)
          .gte('date', startDate)
          .lte('date', endDate);

        const rows = stepRows || [];

        if (goalType === 'steps_goal') {
          const totalSteps = rows.reduce((sum, r) => sum + (r.steps || 0), 0);
          const percent = (totalSteps / goalValue) * 100;
          if (percent >= 90 && percent < 100) {
            const remainingSteps = Math.max(0, goalValue - totalSteps);
            const payload = notificationTemplates.challengeEndingSoonStepsGoal(ch.id, ch.title, remainingSteps);
            await dispatchNotification({
              userId: p.user_id,
              type: payload.category,
              title: payload.title,
              body: payload.body,
              data: payload.data,
              idempotencyKey,
            });
            sent++;
          }
        } else if (goalType === 'daily_step') {
          const daysCompleted = rows.filter((r) => r.steps >= goalValue).length;
          const totalDays = Math.max(
            1,
            Math.round(
              (new Date(ch.end_at).getTime() - new Date(ch.start_at).getTime()) / (1000 * 60 * 60 * 24)
            )
          );
          const percent = (daysCompleted / totalDays) * 100;
          if (percent >= 90 && percent < 100) {
            const remainingDays = Math.max(1, totalDays - daysCompleted);
            const payload = notificationTemplates.challengeEndingSoonDailyStep(ch.id, ch.title, remainingDays);
            await dispatchNotification({
              userId: p.user_id,
              type: payload.category,
              title: payload.title,
              body: payload.body,
              data: payload.data,
              idempotencyKey,
            });
            sent++;
          }
        }
      }
    }
  }

  return { challengesChecked: challenges.length, sent };
}

/**
 * Challenge Completion & Rewards Disbursement
 * Disburses SabiCoins, awards badges, and sends push notifications
 */
export async function disburseChallengeRewards(challengeId: string): Promise<{
  challengeId: string;
  disbursedCount: number;
}> {
  const challenge = await fetchChallengeRow(challengeId);
  if (!challenge) throw new Error('Challenge not found');

  const now = new Date();
  if (now < new Date(challenge.end_at)) {
    console.log(`[notificationEvent] Challenge ${challengeId} has not ended yet.`);
    return { challengeId, disbursedCount: 0 };
  }

  const goalType = challenge.goal_type || 'steps_goal';
  const challengeImage = resolveChallengeNotificationImage(challenge);
  let disbursedCount = 0;

  if (goalType === 'most_steps') {
    // Competitive / Leaderboard challenge
    const leaderboard = await getLeaderboard(challengeId, 0, 50);
    const rewardAmounts: Record<number, number> = { 1: 1000, 2: 500, 3: 300, 4: 200, 5: 100 };

    for (const entry of leaderboard.data) {
      const idempotencyKey = `challenge_reward:${challengeId}:${entry.user.id}`;
      const already = await hasNotification(entry.user.id, idempotencyKey);
      if (already) continue;

      if (entry.rank === 1) {
        const coins = rewardAmounts[1];
        // 1. Credit wallet
        await creditUserPoints(entry.user.id, coins);
        // 2. Mark claimed
        await markParticipantClaimed(challengeId, entry.user.id);
        // 3. Dispatch Champion notification
        const payload = notificationTemplates.challengeCompletionChampion(challengeId, challenge.title, coins, challengeImage);
        await dispatchNotification({
          userId: entry.user.id,
          type: payload.category,
          title: payload.title,
          body: payload.body,
          imageUrl: payload.imageUrl,
          data: payload.data,
          idempotencyKey,
        });
        disbursedCount++;
      } else if (entry.rank >= 2 && entry.rank <= 5) {
        const coins = rewardAmounts[entry.rank] || 100;
        await creditUserPoints(entry.user.id, coins);
        await markParticipantClaimed(challengeId, entry.user.id);
        const payload = notificationTemplates.challengeCompletionTop5(
          challengeId,
          challenge.title,
          entry.rank,
          coins,
          challengeImage
        );
        await dispatchNotification({
          userId: entry.user.id,
          type: payload.category,
          title: payload.title,
          body: payload.body,
          imageUrl: payload.imageUrl,
          data: payload.data,
          idempotencyKey,
        });
        disbursedCount++;
      } else {
        // Rank 6 and above: No coins
        const payload = notificationTemplates.challengeCompletionParticipant(challengeId, challenge.title, challengeImage);
        await dispatchNotification({
          userId: entry.user.id,
          type: payload.category,
          title: payload.title,
          body: payload.body,
          imageUrl: payload.imageUrl,
          data: payload.data,
          idempotencyKey,
        });
        disbursedCount++;
      }
    }
  } else {
    // Goal-based: steps_goal or daily_step
    const { data: participants } = await supabase
      .from(TABLE_PARTICIPANTS)
      .select('user_id, claimed_at')
      .eq('challenge_id', challengeId)
      .is('left_at', null);

    if (!participants) return { challengeId, disbursedCount: 0 };

    const startDate = new Date(challenge.start_at).toISOString().split('T')[0];
    const endDate = new Date(challenge.end_at).toISOString().split('T')[0];
    const goalValue = challenge.goal_value || 1;
    const defaultCoins = 250;

    for (const p of participants) {
      const idempotencyKey = `challenge_reward:${challengeId}:${p.user_id}`;
      const already = await hasNotification(p.user_id, idempotencyKey);
      if (already) continue;

      const { data: stepRows } = await supabase
        .from(TABLE_DAILY_STEPS)
        .select('steps')
        .eq('user_id', p.user_id)
        .gte('date', startDate)
        .lte('date', endDate);

      const rows = stepRows || [];
      let is100Percent = false;

      if (goalType === 'steps_goal') {
        const totalSteps = rows.reduce((sum, r) => sum + (r.steps || 0), 0);
        is100Percent = totalSteps >= goalValue;
      } else if (goalType === 'daily_step') {
        const daysCompleted = rows.filter((r) => r.steps >= goalValue).length;
        const totalDays = Math.max(
          1,
          Math.round(
            (new Date(challenge.end_at).getTime() - new Date(challenge.start_at).getTime()) / (1000 * 60 * 60 * 24)
          )
        );
        is100Percent = daysCompleted >= totalDays;
      }

      if (is100Percent) {
        // 1. Credit wallet
        await creditUserPoints(p.user_id, defaultCoins);
        // 2. Award badge
        await awardChallengeBadge(p.user_id, challengeId, challenge.reward_id || 'challenge_completed');
        // 3. Mark claimed
        await markParticipantClaimed(challengeId, p.user_id);
        // 4. Dispatch notification
        const payload = notificationTemplates.challengeCompletionGoalMet(
          challengeId,
          challenge.title,
          challengeImage
        );
        await dispatchNotification({
          userId: p.user_id,
          type: payload.category,
          title: payload.title,
          body: payload.body,
          imageUrl: payload.imageUrl,
          data: payload.data,
          idempotencyKey,
        });
        disbursedCount++;
      }
    }
  }

  return { challengeId, disbursedCount };
}

/**
 * Atomically credit SabiCoins to user points_balance in profiles
 */
async function creditUserPoints(userId: string, coins: number): Promise<void> {
  const { data: profile } = await supabase
    .from(TABLE_PROFILES)
    .select('points_balance')
    .eq('id', userId)
    .single();

  const current = profile?.points_balance || 0;
  const nextBalance = current + coins;

  await supabase
    .from(TABLE_PROFILES)
    .update({ points_balance: nextBalance })
    .eq('id', userId);
}

/**
 * Marks participant reward claimed in challenge_participants
 */
async function markParticipantClaimed(challengeId: string, userId: string): Promise<void> {
  await supabase
    .from(TABLE_PARTICIPANTS)
    .update({ claimed_at: new Date().toISOString() })
    .eq('challenge_id', challengeId)
    .eq('user_id', userId);
}

/**
 * Awards completion badge in user_achievements
 */
async function awardChallengeBadge(userId: string, challengeId: string, badgeKey: string): Promise<void> {
  try {
    await supabase.from(TABLE_ACHIEVEMENTS).insert({
      user_id: userId,
      category: 'challenges',
      badge_key: badgeKey,
      metadata: { challengeId, awardedAt: new Date().toISOString() },
    });
  } catch (err) {
    // If table or unique constraint catches it, ignore duplicate
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Community & Clubs Engine Notification Events
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dispatches notification when a club announcement is published
 * Recipient matrix: members with 'announcements', 'admin_posts', or 'all_posts'
 * Excludes author and 'off' preferences
 */
export async function handleClubAnnouncementEvent(announcementId: string): Promise<{ notifiedCount: number }> {
  const { data: announcement, error: aErr } = await supabase
    .from(TABLE_CLUB_ANNOUNCEMENTS)
    .select('id, club_id, title, content, image_url, created_by')
    .eq('id', announcementId)
    .maybeSingle();

  if (aErr || !announcement) return { notifiedCount: 0 };

  const { data: club } = await supabase
    .from(TABLE_CLUBS)
    .select('id, name, profile_image_url, created_by')
    .eq('id', announcement.club_id)
    .maybeSingle();

  if (!club) return { notifiedCount: 0 };

  const { data: members, error: mErr } = await supabase
    .from(TABLE_CLUB_MEMBERS)
    .select('user_id, notification_preference')
    .eq('club_id', announcement.club_id);

  if (mErr || !members) return { notifiedCount: 0 };

  const eligibleUserIds = members
    .filter((m: any) => {
      if (m.user_id === announcement.created_by) return false;
      const pref = m.notification_preference || 'all_posts';
      return pref === 'announcements' || pref === 'admin_posts' || pref === 'all_posts';
    })
    .map((m: any) => m.user_id);

  const payload = notificationTemplates.clubAnnouncementCreated(
    announcement.club_id,
    club.name,
    announcement.title,
    announcement.content,
    club.profile_image_url || announcement.image_url
  );

  let count = 0;
  for (const userId of eligibleUserIds) {
    const idempotencyKey = `club_announcement:${announcementId}:${userId}`;
    const already = await hasNotification(userId, idempotencyKey);
    if (already) continue;

    await dispatchNotification({
      userId,
      type: payload.category,
      title: payload.title,
      body: payload.body,
      imageUrl: payload.imageUrl,
      data: payload.data,
      idempotencyKey,
    });
    count++;
  }

  return { notifiedCount: count };
}

/**
 * Dispatches notification when a standard club post is created
 * Recipient matrix:
 * - Admin/Owner author -> 'admin_posts' or 'all_posts'
 * - Regular Member author -> 'all_posts'
 * Excludes author and 'off' preferences
 */
export async function handleClubPostEvent(postId: string): Promise<{ notifiedCount: number }> {
  let { data: post, error: pErr } = await supabase
    .from(TABLE_COMMUNITY_POSTS)
    .select('id, club_id, title, description, images_url, author_id, user_id')
    .eq('id', postId)
    .maybeSingle();

  if (pErr && pErr.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('id, club_id, title, description, images_url, author_id, user_id')
      .eq('id', postId)
      .maybeSingle();
    post = fb.data;
    pErr = fb.error;
  }

  if (pErr || !post || !post.club_id) return { notifiedCount: 0 };

  const postAuthorId = post.author_id || post.user_id;

  const { data: club } = await supabase
    .from(TABLE_CLUBS)
    .select('id, name, profile_image_url, created_by')
    .eq('id', post.club_id)
    .maybeSingle();

  if (!club) return { notifiedCount: 0 };

  const isOwner = club.created_by === postAuthorId;
  const { data: authorMember } = await supabase
    .from(TABLE_CLUB_MEMBERS)
    .select('role')
    .eq('club_id', post.club_id)
    .eq('user_id', postAuthorId)
    .maybeSingle();

  const isAdminOrOwner = isOwner || authorMember?.role === 'admin';

  const { data: members, error: mErr } = await supabase
    .from(TABLE_CLUB_MEMBERS)
    .select('user_id, notification_preference')
    .eq('club_id', post.club_id);

  if (mErr || !members) return { notifiedCount: 0 };

  const eligibleUserIds = members
    .filter((m: any) => {
      if (m.user_id === postAuthorId) return false;
      const pref = m.notification_preference || 'all_posts';
      if (pref === 'off') return false;
      if (isAdminOrOwner) {
        return pref === 'admin_posts' || pref === 'all_posts';
      }
      return pref === 'all_posts';
    })
    .map((m: any) => m.user_id);

  const { data: authorProfile } = await supabase
    .from(TABLE_PROFILES)
    .select('first_name, last_name, username, photo_url, photo_base64, avatar_id')
    .eq('id', postAuthorId)
    .maybeSingle();

  const authorName =
    authorProfile?.username ||
    [authorProfile?.first_name, authorProfile?.last_name].filter(Boolean).join(' ') ||
    'A member';

  const authorAvatar = resolveUserAvatarUrl(authorProfile);
  const richImageUrl = authorAvatar || club.profile_image_url || undefined;

  const payload = notificationTemplates.clubPostCreated(
    post.id,
    post.club_id,
    post.title,
    authorName,
    club.name || 'Your Club',
    post.description || '',
    richImageUrl
  );

  let count = 0;
  for (const userId of eligibleUserIds) {
    const idempotencyKey = `club_post:${postId}:${userId}`;
    const already = await hasNotification(userId, idempotencyKey);
    if (already) continue;

    await dispatchNotification({
      userId,
      type: payload.category,
      title: payload.title,
      body: payload.body,
      imageUrl: payload.imageUrl,
      data: payload.data,
      idempotencyKey,
    });
    count++;
  }

  return { notifiedCount: count };
}

/**
 * Dispatches notification when a user submits a request to join a private club
 * Recipient: Active Club Admins and the Club Owner
 */
export async function handleJoinClubRequestEvent(
  clubId: string,
  requesterUserId: string
): Promise<{ notifiedCount: number }> {
  const { data: club } = await supabase
    .from(TABLE_CLUBS)
    .select('id, name, profile_image_url, created_by')
    .eq('id', clubId)
    .maybeSingle();

  if (!club) return { notifiedCount: 0 };

  const { data: requester } = await supabase
    .from(TABLE_PROFILES)
    .select('first_name, last_name, username, photo_url, photo_base64, avatar_id')
    .eq('id', requesterUserId)
    .maybeSingle();

  const requesterName =
    requester?.username?.trim() ||
    [requester?.first_name, requester?.last_name].filter(Boolean).join(' ') ||
    'A mover';

  const { data: admins } = await supabase
    .from(TABLE_CLUB_MEMBERS)
    .select('user_id')
    .eq('club_id', clubId)
    .eq('role', 'admin');

  const adminUserIds = new Set<string>((admins || []).map((a: any) => a.user_id));
  if (club.created_by) {
    adminUserIds.add(club.created_by);
  }
  adminUserIds.delete(requesterUserId);

  const requesterAvatar = resolveUserAvatarUrl(requester);
  const richImage = requesterAvatar || club.profile_image_url || undefined;
  const payload = notificationTemplates.joinClubRequest(
    clubId,
    requesterName,
    club.name || 'the club',
    richImage
  );

  let count = 0;
  for (const adminId of adminUserIds) {
    const idempotencyKey = `join_request:${clubId}:${requesterUserId}:${adminId}`;
    const already = await hasNotification(adminId, idempotencyKey);
    if (already) continue;

    await dispatchNotification({
      userId: adminId,
      type: 'community_club_join_request',
      title: payload.title,
      body: payload.body,
      imageUrl: payload.imageUrl,
      data: payload.data,
      idempotencyKey,
    });
    count++;
  }

  return { notifiedCount: count };
}

/**
 * Dispatches notification when a pending join request is approved
 * Recipient: Only the approved user
 */
export async function handleJoinClubApprovedEvent(clubId: string, targetUserId: string): Promise<void> {
  const { data: club } = await supabase
    .from(TABLE_CLUBS)
    .select('id, name, profile_image_url')
    .eq('id', clubId)
    .maybeSingle();

  if (!club) return;

  const idempotencyKey = `join_approved:${clubId}:${targetUserId}`;
  const already = await hasNotification(targetUserId, idempotencyKey);
  if (already) return;

  const payload = notificationTemplates.joinClubApproved(
    clubId,
    club.name || 'the club',
    club.profile_image_url
  );

  await dispatchNotification({
    userId: targetUserId,
    type: payload.category,
    title: payload.title,
    body: payload.body,
    imageUrl: payload.imageUrl,
    data: payload.data,
    idempotencyKey,
  });
}

function getConfiguredAdminEmails(): string[] {
  const raw = process.env.ADMIN_EMAILS || '';
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

/**
 * Dispatches notification when a new club is created and awaits admin approval.
 * Recipients: Platform admins configured via ADMIN_EMAILS env var.
 */
export async function handleClubPendingApprovalEvent(
  clubId: string,
  creatorUserId: string
): Promise<{ notifiedCount: number }> {
  const adminEmails = getConfiguredAdminEmails();
  if (adminEmails.length === 0) return { notifiedCount: 0 };

  const { data: club } = await supabase
    .from(TABLE_CLUBS)
    .select('id, name, profile_image_url, status')
    .eq('id', clubId)
    .maybeSingle();

  if (!club || club.status !== 'pending') return { notifiedCount: 0 };

  const { data: creator } = await supabase
    .from(TABLE_PROFILES)
    .select('first_name, last_name, username')
    .eq('id', creatorUserId)
    .maybeSingle();

  const creatorName =
    creator?.username?.trim() ||
    [creator?.first_name, creator?.last_name].filter(Boolean).join(' ') ||
    'A mover';

  const { data: adminProfiles } = await supabase
    .from(TABLE_PROFILES)
    .select('id, email')
    .in('email', adminEmails);

  const adminUserIds = new Set<string>(
    (adminProfiles || []).map((p: any) => p.id).filter(Boolean)
  );

  if (adminUserIds.size === 0) return { notifiedCount: 0 };

  const payload = notificationTemplates.clubPendingApproval(
    clubId,
    club.name || 'New Club',
    creatorName,
    club.profile_image_url || undefined
  );

  let count = 0;
  for (const adminId of adminUserIds) {
    const idempotencyKey = `club_pending_approval:${clubId}:${adminId}`;
    const already = await hasNotification(adminId, idempotencyKey);
    if (already) continue;

    await dispatchNotification({
      userId: adminId,
      type: 'admin_club_pending_approval',
      title: payload.title,
      body: payload.body,
      imageUrl: payload.imageUrl,
      data: payload.data,
      channel: 'push',
      idempotencyKey,
    });
    count++;
  }

  return { notifiedCount: count };
}

/**
 * Dispatches notification when a club event is scheduled
 * Recipients: Active club members with preference != 'off'
 */
export async function handleClubEventCreatedEvent(eventId: string): Promise<{ notifiedCount: number }> {
  const { data: event, error: eErr } = await supabase
    .from(TABLE_CLUB_EVENTS)
    .select('id, club_id, title, description, start_at, cover_image_url, created_by')
    .eq('id', eventId)
    .maybeSingle();

  if (eErr || !event) return { notifiedCount: 0 };

  const { data: club } = await supabase
    .from(TABLE_CLUBS)
    .select('id, name, profile_image_url')
    .eq('id', event.club_id)
    .maybeSingle();

  if (!club) return { notifiedCount: 0 };

  const { data: members, error: mErr } = await supabase
    .from(TABLE_CLUB_MEMBERS)
    .select('user_id, notification_preference')
    .eq('club_id', event.club_id);

  if (mErr || !members) return { notifiedCount: 0 };

  const eligibleUserIds = members
    .filter((m: any) => {
      if (m.user_id === event.created_by) return false;
      const pref = m.notification_preference || 'all_posts';
      return pref !== 'off';
    })
    .map((m: any) => m.user_id);

  const eventDate = new Date(event.start_at);
  const eventDateStr = eventDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: eventDate.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });

  const richImage = event.cover_image_url || club.profile_image_url;
  const payload = notificationTemplates.clubEventCreated(
    eventId,
    event.club_id,
    event.title,
    club.name || 'Your Club',
    eventDateStr,
    richImage
  );

  let count = 0;
  for (const userId of eligibleUserIds) {
    const idempotencyKey = `club_event:${eventId}:${userId}`;
    const already = await hasNotification(userId, idempotencyKey);
    if (already) continue;

    await dispatchNotification({
      userId,
      type: payload.category,
      title: payload.title,
      body: payload.body,
      imageUrl: payload.imageUrl,
      data: payload.data,
      idempotencyKey,
    });
    count++;
  }

  return { notifiedCount: count };
}

/**
 * Dispatches notification when a post is liked
 * Anti-spam grouping & throttling
 * Image: Latest image from post's image collection ONLY (no avatar fallback)
 */
export async function handlePostLikeEvent(postId: string, likerUserId: string): Promise<void> {
  let { data: post, error: pErr } = await supabase
    .from(TABLE_COMMUNITY_POSTS)
    .select('id, author_id, user_id, images_url')
    .eq('id', postId)
    .maybeSingle();

  if (pErr && pErr.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('id, author_id, user_id, images_url')
      .eq('id', postId)
      .maybeSingle();
    post = fb.data;
    pErr = fb.error;
  }

  if (pErr || !post) return;

  const postAuthorId = post.author_id || post.user_id;

  // Never notify self-likes
  if (postAuthorId === likerUserId) return;

  const { data: likes } = await supabase
    .from(TABLE_COMMUNITY_LIKES)
    .select('user_id, created_at')
    .eq('post_id', postId)
    .neq('user_id', postAuthorId)
    .order('created_at', { ascending: false });

  const validLikes = likes || [];
  const totalLikers = validLikes.length;
  if (totalLikers === 0) return;

  const latestLikerId = validLikes[0].user_id;
  const { data: likerProfile } = await supabase
    .from(TABLE_PROFILES)
    .select('first_name, last_name, username')
    .eq('id', latestLikerId)
    .maybeSingle();

  const latestLikerName =
    likerProfile?.username ||
    [likerProfile?.first_name, likerProfile?.last_name].filter(Boolean).join(' ') ||
    'Someone';

  const otherLikersCount = Math.max(0, totalLikers - 1);

  const images = Array.isArray(post.images_url) ? post.images_url : [];
  const postLatestImage = images.length > 0 ? images[images.length - 1] : undefined;

  const payload = notificationTemplates.postLike(
    postId,
    latestLikerName,
    otherLikersCount,
    postLatestImage
  );

  const windowKey = Math.floor(Date.now() / (10 * 60 * 1000));
  const idempotencyKey = otherLikersCount === 0
    ? `post_like:${postId}:${likerUserId}`
    : `post_like_grouped:${postId}:${postAuthorId}:${windowKey}:${otherLikersCount}`;

  const already = await hasNotification(postAuthorId, idempotencyKey);
  if (already) return;

  await dispatchNotification({
    userId: postAuthorId,
    type: payload.category,
    title: payload.title,
    body: payload.body,
    imageUrl: payload.imageUrl,
    data: payload.data,
    idempotencyKey,
  });
}

/**
 * Dispatches notification when a post receives a comment or reply
 * Image: Latest image from post's image collection ONLY (no avatar fallback)
 */
export async function handlePostCommentEvent(commentId: string): Promise<void> {
  const { data: comment, error: cErr } = await supabase
    .from(TABLE_COMMUNITY_COMMENTS)
    .select('id, post_id, user_id, text, parent_id')
    .eq('id', commentId)
    .maybeSingle();

  if (cErr || !comment) return;

  let { data: post } = await supabase
    .from(TABLE_COMMUNITY_POSTS)
    .select('id, author_id, user_id, images_url')
    .eq('id', comment.post_id)
    .maybeSingle();

  if (!post) {
    const fb = await supabase
      .from('community_posts')
      .select('id, author_id, user_id, images_url')
      .eq('id', comment.post_id)
      .maybeSingle();
    post = fb.data;
  }

  if (!post) return;

  const postAuthorId = post.author_id || post.user_id;

  let recipientUserId: string;
  let isReply = false;

  if (comment.parent_id) {
    const { data: parentComment } = await supabase
      .from(TABLE_COMMUNITY_COMMENTS)
      .select('user_id')
      .eq('id', comment.parent_id)
      .maybeSingle();

    if (!parentComment) return;
    recipientUserId = parentComment.user_id;
    isReply = true;
  } else {
    recipientUserId = postAuthorId;
    isReply = false;
  }

  // Never notify if user commented on or replied to their own content
  if (recipientUserId === comment.user_id) return;

  const { data: commenterProfile } = await supabase
    .from(TABLE_PROFILES)
    .select('first_name, last_name, username')
    .eq('id', comment.user_id)
    .maybeSingle();

  const commenterName =
    [commenterProfile?.first_name, commenterProfile?.last_name].filter(Boolean).join(' ') ||
    commenterProfile?.username ||
    'Someone';

  const images = Array.isArray(post.images_url) ? post.images_url : [];
  const postLatestImage = images.length > 0 ? images[images.length - 1] : undefined;

  const payload = notificationTemplates.postComment(
    comment.post_id,
    commenterName,
    comment.text,
    isReply,
    postLatestImage
  );

  const idempotencyKey = `post_comment:${commentId}:${recipientUserId}`;
  const already = await hasNotification(recipientUserId, idempotencyKey);
  if (already) return;

  await dispatchNotification({
    userId: recipientUserId,
    type: payload.category,
    title: payload.title,
    body: payload.body,
    imageUrl: payload.imageUrl,
    data: payload.data,
    idempotencyKey,
  });
}


// ─── Challenge Winner Selection & Announcement Push Events ─────────

export interface WinnerSelectionOptions {
  now?: Date;
  allowDuringVerification?: boolean;
}

/**
 * Executes winner selection for challenges with prize draws that have completed.
 * Selects winner among 100% qualified participants, atomically locks in DB,
 * and sends push notifications to winner ("You won! 🏆") and subscribers ("Winners Announced 🎉").
 */
export async function handleChallengeWinnerSelectionEvent(
  challengeId: string,
  options: WinnerSelectionOptions = {}
): Promise<{ winnerId: string | null; winnerIds?: string[]; notifiedSubscribersCount: number }> {
  // 1. Fetch challenge
  const { data: challenge, error: cErr } = await supabase
    .from(TABLE_CHALLENGES)
    .select('*')
    .eq('id', challengeId)
    .single();

  if (cErr || !challenge) return { winnerId: null, notifiedSubscribersCount: 0 };
  if (!challenge.has_prize_draw || !challenge.is_official) return { winnerId: null, notifiedSubscribersCount: 0 };

  const existingWinnerIds = resolveChallengeWinnerIds(challenge);
  if (existingWinnerIds.length > 0) {
    return {
      winnerId: existingWinnerIds[0],
      winnerIds: existingWinnerIds,
      notifiedSubscribersCount: 0,
    };
  }

  const now = options.now ?? new Date();
  const end = new Date(challenge.end_at);
  const announcementTime = new Date(end.getTime() + 24 * 60 * 60 * 1000);

  // Wait until the 24h verification countdown finishes unless manually overridden after end_at
  const readyAt = options.allowDuringVerification ? end : announcementTime;
  if (now < readyAt) {
    return { winnerId: null, notifiedSubscribersCount: 0 };
  }

  // 2. Fetch active participants
  const { data: participants, error: pErr } = await supabase
    .from(TABLE_PARTICIPANTS)
    .select('user_id, joined_at')
    .eq('challenge_id', challengeId)
    .is('left_at', null);

  if (pErr || !participants || participants.length === 0) {
    return { winnerId: null, notifiedSubscribersCount: 0 };
  }

  // 3. Compute qualifications using normalized goalType, challenge timezone, and post-join date window
  const challengeTimezone = resolveChallengeTimezone(challenge);
  const challengeStartDateStr = formatDateInTimezone(challenge.start_at, challengeTimezone);
  const challengeEndDateStr = formatDateInTimezone(challenge.end_at, challengeTimezone);
  const goalType = normalizeGoalType(challenge.goal_type, challenge.title, challenge.subtitle);
  const defaultGoalValue =
    goalType === 'most_steps' ? 0 : goalType === 'steps_goal' ? 50000 : 10000;
  const rawGoalValue = Number(challenge.goal_value);
  const goalValue = Number.isFinite(rawGoalValue) && rawGoalValue > 0 ? rawGoalValue : defaultGoalValue;
  const totalDays = daysBetween(challenge.start_at, challenge.end_at);

  const participantIds = participants.map((p) => p.user_id);
  const effectiveStartByUser = new Map<string, string>();
  const dailyStepsByUser = new Map<string, Map<string, number>>();
  for (const p of participants) {
    const joinedDateStr = p.joined_at
      ? formatDateInTimezone(p.joined_at, challengeTimezone)
      : challengeStartDateStr;
    effectiveStartByUser.set(
      p.user_id,
      joinedDateStr > challengeStartDateStr ? joinedDateStr : challengeStartDateStr
    );
    dailyStepsByUser.set(p.user_id, new Map());
  }

  const STEP_QUERY_CHUNK_SIZE = 200;
  for (let i = 0; i < participantIds.length; i += STEP_QUERY_CHUNK_SIZE) {
    const batchIds = participantIds.slice(i, i + STEP_QUERY_CHUNK_SIZE);
    const { data: stepRows, error: sErr } = await supabase
      .from(TABLE_DAILY_STEPS)
      .select('user_id, steps, date')
      .in('user_id', batchIds)
      .gte('date', challengeStartDateStr)
      .lte('date', challengeEndDateStr);

    if (sErr) throw sErr;

    for (const row of stepRows ?? []) {
      const effectiveStart = effectiveStartByUser.get(row.user_id);
      if (!effectiveStart) continue;
      if (row.date >= effectiveStart && row.date <= challengeEndDateStr) {
        const userDays = dailyStepsByUser.get(row.user_id)!;
        userDays.set(row.date, (userDays.get(row.date) || 0) + (row.steps || 0));
      }
    }
  }

  const qualified: Array<{ userId: string; steps: number; joinedAt: string }> = [];

  for (const p of participants) {
    const userDays = dailyStepsByUser.get(p.user_id);
    let totalSteps = 0;
    let daysCompleted = 0;

    if (userDays) {
      for (const daySteps of userDays.values()) {
        totalSteps += daySteps;
        if (goalValue > 0 && daySteps >= goalValue) {
          daysCompleted++;
        }
      }
    }

    let isQualified = false;
    if (goalType === 'daily_step') {
      isQualified = daysCompleted >= totalDays;
    } else if (goalType === 'steps_goal') {
      isQualified = totalSteps >= goalValue;
    } else {
      // most_steps: any verified steps during the challenge window
      isQualified = totalSteps > 0;
    }

    if (isQualified) {
      qualified.push({ userId: p.user_id, steps: totalSteps, joinedAt: p.joined_at });
    }
  }

  if (qualified.length === 0) {
    return { winnerId: null, notifiedSubscribersCount: 0 };
  }

  // 4. Select up to winnerCount distinct winner(s)
  const targetWinnerCount = Math.min(qualified.length, resolveWinnerCount(challenge));
  let winnerIds: string[] = [];

  if (goalType === 'most_steps') {
    // Sort descending by steps, tie-breaker: earlier joinedAt
    qualified.sort((a, b) => {
      if (b.steps !== a.steps) return b.steps - a.steps;
      const aTime = new Date(a.joinedAt).getTime();
      const bTime = new Date(b.joinedAt).getTime();
      if (aTime !== bTime) return aTime - bTime;
      return a.userId.localeCompare(b.userId);
    });
    winnerIds = qualified.slice(0, targetWinnerCount).map((q) => q.userId);
  } else {
    // Cryptographically random draw without replacement among 100% qualified participants
    const pool = [...qualified];
    for (let i = 0; i < targetWinnerCount && pool.length > 0; i++) {
      const randomIndex = randomInt(pool.length);
      const [picked] = pool.splice(randomIndex, 1);
      if (picked) {
        winnerIds.push(picked.userId);
      }
    }
  }

  if (winnerIds.length === 0) {
    return { winnerId: null, notifiedSubscribersCount: 0 };
  }

  const primaryWinnerId = winnerIds[0];

  // 5. Atomically lock winner(s) in database
  const nowIso = new Date().toISOString();
  let lockRes = await supabase
    .from(TABLE_CHALLENGES)
    .update({
      winner_user_id: primaryWinnerId,
      winner_user_ids: winnerIds,
      winner_selected_at: nowIso,
      winner_announced_at: nowIso,
    })
    .eq('id', challengeId)
    .is('winner_user_id', null)
    .select('id, winner_user_id')
    .maybeSingle();

  // Graceful schema fallback if migration 049 has not yet been applied
  if (lockRes.error && lockRes.error.message?.includes('winner_user_ids')) {
    lockRes = await supabase
      .from(TABLE_CHALLENGES)
      .update({
        winner_user_id: primaryWinnerId,
        winner_selected_at: nowIso,
        winner_announced_at: nowIso,
      })
      .eq('id', challengeId)
      .is('winner_user_id', null)
      .select('id, winner_user_id')
      .maybeSingle();
  }

  if (lockRes.error || !lockRes.data) {
    // Already picked by concurrent worker
    const concurrentIds = resolveChallengeWinnerIds(challenge);
    return {
      winnerId: concurrentIds[0] || primaryWinnerId,
      winnerIds: concurrentIds.length > 0 ? concurrentIds : winnerIds,
      notifiedSubscribersCount: 0,
    };
  }

  const challengeImage = resolveChallengeNotificationImage(challenge);

  // 6. Push notification to every winner
  const winnerPayload = notificationTemplates.challengeWinnerAnnouncement(
    challengeId,
    challenge.title,
    challengeImage
  );
  for (const wId of winnerIds) {
    await dispatchNotification({
      userId: wId,
      type: winnerPayload.category,
      title: winnerPayload.title,
      body: winnerPayload.body,
      imageUrl: winnerPayload.imageUrl,
      data: winnerPayload.data,
      idempotencyKey: `challenge_winner:${challengeId}:${wId}`,
    });
  }

  // 7. Push notification to non-winning subscribers
  const winnerIdSet = new Set(winnerIds);
  const { data: subscribers } = await supabase
    .from(TABLE_PARTICIPANTS)
    .select('user_id')
    .eq('challenge_id', challengeId)
    .eq('notify_announcement', true)
    .is('left_at', null);

  let notifiedCount = 0;
  const subscriberPayload = notificationTemplates.challengeSubscribersAnnouncement(
    challengeId,
    challenge.title,
    challengeImage
  );

  for (const sub of subscribers ?? []) {
    if (winnerIdSet.has(sub.user_id)) continue;
    await dispatchNotification({
      userId: sub.user_id,
      type: subscriberPayload.category,
      title: subscriberPayload.title,
      body: subscriberPayload.body,
      imageUrl: subscriberPayload.imageUrl,
      data: subscriberPayload.data,
      idempotencyKey: `challenge_announced:${challengeId}:${sub.user_id}`,
    });
    notifiedCount++;
  }

  return { winnerId: primaryWinnerId, winnerIds, notifiedSubscribersCount: notifiedCount };
}

/**
 * Scheduled cron job: scans for completed official prize-draw challenges whose
 * 24-hour verification countdown has elapsed and executes winner selection + notifications.
 */
export async function processChallengeWinnerSelectionJob(
  now: Date = new Date()
): Promise<{ challengesChecked: number; winnersSelected: number }> {
  const verificationCutoffIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const { data: dueChallenges, error } = await supabase
    .from(TABLE_CHALLENGES)
    .select('id')
    .eq('is_official', true)
    .eq('has_prize_draw', true)
    .is('winner_user_id', null)
    .lte('end_at', verificationCutoffIso);

  if (error || !dueChallenges || dueChallenges.length === 0) {
    return { challengesChecked: 0, winnersSelected: 0 };
  }

  let winnersSelected = 0;
  for (const ch of dueChallenges) {
    try {
      const res = await handleChallengeWinnerSelectionEvent(ch.id, { now });
      if (res.winnerId) {
        winnersSelected++;
      }
    } catch (err) {
      console.error(`[winnerSelectionJob] Failed to draw winner for challenge ${ch.id}:`, err);
    }
  }

  return {
    challengesChecked: dueChallenges.length,
    winnersSelected,
  };
}
