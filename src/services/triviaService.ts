import { supabase } from '../config/database';
import { isExcludedFromTriviaLeaderboard } from '../utils/officialAuthors';
import {
  AdminCreateTriviaQuestionInput,
  AdminCreateTriviaRoundInput,
  AdminUpdateTriviaRoundInput,
  TriviaLeaderboardResponse,
  TriviaOption,
  TriviaOverviewResponse,
  TriviaQuestionPublic,
  TriviaQuestionRevealed,
  TriviaResultsResponse,
  TriviaRoundDetailResponse,
  TriviaRoundSummary,
  TriviaStandingEntry,
  TriviaUserState,
} from '../models/triviaModel';

const ROUNDS_TABLE = 'trivia_rounds';
const QUESTIONS_TABLE = 'trivia_questions';
const SUBMISSIONS_TABLE = 'trivia_submissions';
const PROFILES_TABLE = 'profiles';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const MONTH_SHORT_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

const WEEKDAY_SHORT_TRIVIA = ['Sun', 'Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat'] as const;

/**
 * Computes the 1-based week-of-month (Week 1..5) from a round's start date so trivia
 * week numbering restarts at Week 1 at the start of every calendar month.
 */
function resolveMonthlyWeekNumber(startsAt: string | null | undefined): number | null {
  if (!startsAt) return null;
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return null;
  return Math.ceil(d.getUTCDate() / 7);
}

function formatMonthlyWeekLabel(startsAt: string | null | undefined, fallback?: string | null): string {
  if (startsAt) {
    const d = new Date(startsAt);
    if (!Number.isNaN(d.getTime())) {
      const weekNum = Math.ceil(d.getUTCDate() / 7);
      const dayName = WEEKDAY_SHORT_TRIVIA[d.getUTCDay()];
      const dayNum = d.getUTCDate();
      const monthName = MONTH_SHORT_NAMES[d.getUTCMonth()];
      return `Week ${weekNum} · ${dayName} ${dayNum} ${monthName}`;
    }
  }
  return fallback || 'This week';
}

export function isRoundClosed(round: { status?: string; closes_at: string }, now: Date = new Date()): boolean {
  if (round.status === 'closed' || round.status === 'archived') return true;
  const closesMs = new Date(round.closes_at).getTime();
  if (Number.isNaN(closesMs)) return false;
  return now.getTime() >= closesMs;
}

export function hasRoundStarted(
  round: { starts_at?: string | null },
  now: Date = new Date()
): boolean {
  if (!round.starts_at) return true;
  const startsMs = new Date(round.starts_at).getTime();
  if (Number.isNaN(startsMs)) return true;
  return now.getTime() >= startsMs;
}

export function calculateDurationHours(
  startsAt: string | Date | null | undefined,
  closesAt: string | Date | null | undefined,
  fallbackHours?: number | null
): number {
  if (startsAt && closesAt) {
    const startsMs = startsAt instanceof Date ? startsAt.getTime() : new Date(startsAt).getTime();
    const closesMs = closesAt instanceof Date ? closesAt.getTime() : new Date(closesAt).getTime();
    if (!Number.isNaN(startsMs) && !Number.isNaN(closesMs) && closesMs > startsMs) {
      return Math.max(1, Math.round((closesMs - startsMs) / (1000 * 60 * 60)));
    }
  }
  return typeof fallbackHours === 'number' && fallbackHours > 0 ? Math.round(fallbackHours) : 24;
}

export function normalizeQuestionOptions(
  rawOptions: Array<{ id?: string; label?: string; text: string } | string>
): TriviaOption[] {
  if (!Array.isArray(rawOptions)) return [];
  const normalized: TriviaOption[] = [];
  for (let i = 0; i < rawOptions.length; i++) {
    const item = rawOptions[i];
    const fallbackLetter = OPTION_LETTERS[i] ?? String(i + 1);
    if (typeof item === 'string') {
      const text = item.trim();
      if (!text) continue;
      normalized.push({ id: fallbackLetter, label: fallbackLetter, text });
    } else if (item && typeof item === 'object' && typeof item.text === 'string' && item.text.trim()) {
      const id = (typeof item.id === 'string' && item.id.trim()) || (typeof item.label === 'string' && item.label.trim()) || fallbackLetter;
      const label = (typeof item.label === 'string' && item.label.trim()) || id;
      normalized.push({ id, label, text: item.text.trim() });
    }
  }
  return normalized;
}

export interface RankableRow {
  userId: string;
  score: number;
  totalQuestions: number;
  points: number;
  roundsPlayed?: number;
  submittedAt?: string | null;
}

/**
 * Standard competition ranking (1, 2, 2, 4, 4):
 * Equal points share the same rank; next rank skips accordingly.
 * Marks `isJointRank = true` whenever 2 or more entries share a rank.
 */
export function computeStandardCompetitionRanks(
  rows: RankableRow[]
): Array<RankableRow & { rank: number; isJointRank: boolean }> {
  const sorted = [...rows].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.score !== a.score) return b.score - a.score;
    const aTime = a.submittedAt ? new Date(a.submittedAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.submittedAt ? new Date(b.submittedAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return a.userId.localeCompare(b.userId);
  });

  const withRanks = sorted.map((row, index) => {
    let rank = index + 1;
    if (index > 0 && sorted[index - 1].points === row.points) {
      // Find first occurrence of this points total
      let firstIdx = index - 1;
      while (firstIdx > 0 && sorted[firstIdx - 1].points === row.points) {
        firstIdx--;
      }
      rank = firstIdx + 1;
    }
    return { ...row, rank, isJointRank: false };
  });

  const rankCounts = new Map<number, number>();
  for (const r of withRanks) {
    rankCounts.set(r.rank, (rankCounts.get(r.rank) ?? 0) + 1);
  }

  return withRanks.map((r) => ({
    ...r,
    isJointRank: (rankCounts.get(r.rank) ?? 0) > 1,
  }));
}

function isMissingTableError(error: any): boolean {
  return error?.code === 'PGRST205' || error?.code === '42P01';
}

export function resolveProfileDisplayName(profile: any): string {
  if (!profile) return 'Mover';
  const username = typeof profile.username === 'string' ? profile.username.trim() : '';
  if (username) return username;
  const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  return 'Mover';
}

async function fetchProfilesMap(userIds: string[]): Promise<Map<string, any>> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const { data, error } = await supabase
    .from(PROFILES_TABLE)
    .select('id, email, username, first_name, last_name, photo_url, photo_base64, avatar_id')
    .in('id', uniqueIds);

  if (error) throw error;
  return new Map((data ?? []).map((p: any) => [p.id, p]));
}

function isUserExcludedFromLeaderboard(userId: string, profilesMap: Map<string, any>): boolean {
  return isExcludedFromTriviaLeaderboard(profilesMap.get(userId));
}

function resolveUserState(
  closed: boolean,
  submission: any | null
): TriviaUserState {
  const submitted = submission?.status === 'submitted';
  if (closed) {
    return submitted ? 'results_ready' : 'missed';
  }
  if (submitted) return 'submitted';
  const answeredKeys =
    submission?.answers && typeof submission.answers === 'object'
      ? Object.keys(submission.answers).filter((k) => Boolean(submission.answers[k]))
      : [];
  if (answeredKeys.length > 0) return 'in_progress';
  return 'not_started';
}

function mapRoundSummary(
  round: any,
  questionCount: number,
  participantCount: number,
  userSubmission: any | null,
  now: Date,
  rankInfo?: { rank: number; isJointRank: boolean } | null
): TriviaRoundSummary {
  const closed = isRoundClosed(round, now);
  const userState = resolveUserState(closed, userSubmission);
  const answeredCount =
    userSubmission?.answers && typeof userSubmission.answers === 'object'
      ? Object.values(userSubmission.answers).filter((v) => typeof v === 'string' && v.trim()).length
      : 0;

  const pointsPerQuestion = round.points_per_question ?? 20;
  const monthlyWeekNumber = resolveMonthlyWeekNumber(round.starts_at) ?? round.week_number ?? null;
  const summary: TriviaRoundSummary = {
    id: round.id,
    weekLabel: formatMonthlyWeekLabel(round.starts_at, round.week_label),
    weekNumber: monthlyWeekNumber,
    title: round.title,
    subtitle: round.subtitle || '',
    questionCount,
    durationHours: calculateDurationHours(round.starts_at, round.closes_at, round.duration_hours),
    pointsPerQuestion,
    totalPoints: questionCount * pointsPerQuestion,
    startsAt: round.starts_at,
    closesAt: round.closes_at,
    isClosed: closed,
    participantCount,
    userState,
    answeredCount,
    notifyOnResults: Boolean(userSubmission?.notify_on_results),
  };

  if (closed && userSubmission?.status === 'submitted') {
    summary.score = userSubmission.score ?? 0;
    summary.pointsEarned = userSubmission.points_earned ?? 0;
    if (rankInfo) {
      summary.rank = rankInfo.rank;
      summary.isJointRank = rankInfo.isJointRank;
    }
  }

  return summary;
}

async function computeRankForUserInRound(
  roundId: string,
  userId: string,
  questionCount: number
): Promise<{ rank: number | null; isJointRank: boolean; participantCount: number }> {
  const { data: subs, error } = await supabase
    .from(SUBMISSIONS_TABLE)
    .select('user_id, score, points_earned, submitted_at')
    .eq('round_id', roundId)
    .eq('status', 'submitted');

  if (error) throw error;
  const submitted = subs ?? [];
  const profilesMap = await fetchProfilesMap(submitted.map((s: any) => s.user_id));
  const rows: RankableRow[] = submitted
    .filter((s: any) => !isUserExcludedFromLeaderboard(s.user_id, profilesMap))
    .map((s: any) => ({
      userId: s.user_id,
      score: s.score ?? 0,
      totalQuestions: questionCount,
      points: s.points_earned ?? 0,
      submittedAt: s.submitted_at,
    }));

  const ranked = computeStandardCompetitionRanks(rows);
  const mine = ranked.find((r) => r.userId === userId);
  return {
    rank: mine?.rank ?? null,
    isJointRank: mine?.isJointRank ?? false,
    participantCount: ranked.length,
  };
}

export async function getTriviaOverview(
  userId?: string,
  now: Date = new Date()
): Promise<TriviaOverviewResponse> {
  const { data: rounds, error } = await supabase
    .from(ROUNDS_TABLE)
    .select('*')
    .in('status', ['published', 'closed'])
    .order('starts_at', { ascending: false })
    .limit(60);

  if (error) {
    if (isMissingTableError(error)) {
      return { currentRound: null, previousRound: null, pastRounds: [] };
    }
    throw error;
  }

  if (!rounds?.length) {
    return { currentRound: null, previousRound: null, pastRounds: [] };
  }

  const startedRounds = rounds.filter((r: any) => hasRoundStarted(r, now));
  const futurePublishedRounds = rounds
    .filter((r: any) => r.status === 'published' && !hasRoundStarted(r, now))
    .sort((a: any, b: any) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

  // Prefer the newest currently open round; otherwise the nearest upcoming scheduled round;
  // otherwise the newest closed round.
  const openRound = startedRounds.find((r: any) => !isRoundClosed(r, now));
  const currentRow = openRound ?? futurePublishedRounds[0] ?? startedRounds[0] ?? null;
  if (!currentRow) {
    return { currentRound: null, previousRound: null, pastRounds: [] };
  }
  const closedRows = startedRounds.filter((r: any) => isRoundClosed(r, now));
  const previousRow = closedRows.find((r: any) => r.id !== currentRow.id) ?? null;

  const relevantRounds = [currentRow, ...(previousRow ? [previousRow] : []), ...closedRows];
  const targetIds = Array.from(new Set(relevantRounds.map((r: any) => r.id)));

  const [questionsRes, submissionsRes] = await Promise.all([
    supabase.from(QUESTIONS_TABLE).select('id, round_id').in('round_id', targetIds),
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('round_id, user_id, answers, status, score, points_earned, notify_on_results, submitted_at')
      .in('round_id', targetIds),
  ]);

  if (questionsRes.error) throw questionsRes.error;
  if (submissionsRes.error) throw submissionsRes.error;

  const questionCounts = new Map<string, number>();
  for (const q of questionsRes.data ?? []) {
    questionCounts.set(q.round_id, (questionCounts.get(q.round_id) ?? 0) + 1);
  }

  const allSubmittedUserIds = (submissionsRes.data ?? [])
    .filter((s: any) => s.status === 'submitted')
    .map((s: any) => s.user_id);
  const profilesMap = await fetchProfilesMap(allSubmittedUserIds);

  const buildSummary = (row: any): TriviaRoundSummary => {
    const qCount = questionCounts.get(row.id) ?? 0;
    const roundSubs = (submissionsRes.data ?? []).filter((s: any) => s.round_id === row.id);
    const submittedSubs = roundSubs.filter(
      (s: any) => s.status === 'submitted' && !isUserExcludedFromLeaderboard(s.user_id, profilesMap)
    );
    const mine = userId ? roundSubs.find((s: any) => s.user_id === userId) ?? null : null;

    let rankInfo: { rank: number; isJointRank: boolean } | null = null;
    if (isRoundClosed(row, now) && mine?.status === 'submitted') {
      const ranked = computeStandardCompetitionRanks(
        submittedSubs.map((s: any) => ({
          userId: s.user_id,
          score: s.score ?? 0,
          totalQuestions: qCount,
          points: s.points_earned ?? 0,
          submittedAt: s.submitted_at,
        }))
      );
      const myRank = ranked.find((r) => r.userId === userId);
      if (myRank) {
        rankInfo = { rank: myRank.rank, isJointRank: myRank.isJointRank };
      }
    }

    return mapRoundSummary(row, qCount, submittedSubs.length, mine, now, rankInfo);
  };

  return {
    currentRound: buildSummary(currentRow),
    previousRound: previousRow ? buildSummary(previousRow) : null,
    pastRounds: closedRows.map(buildSummary),
  };
}

export async function getTriviaRoundDetail(
  roundId: string,
  userId?: string,
  now: Date = new Date()
): Promise<TriviaRoundDetailResponse | null> {
  const { data: round, error } = await supabase
    .from(ROUNDS_TABLE)
    .select('*')
    .eq('id', roundId)
    .in('status', ['published', 'closed'])
    .maybeSingle();

  if (error) throw error;
  if (!round) return null;
  if (!hasRoundStarted(round, now)) {
    throw { status: 400, message: 'This trivia round has not opened yet' };
  }

  const [questionsRes, subsRes] = await Promise.all([
    supabase
      .from(QUESTIONS_TABLE)
      .select('id, sort_order, category, prompt, options')
      .eq('round_id', roundId)
      .order('sort_order', { ascending: true }),
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('user_id, answers, status, score, points_earned, notify_on_results, submitted_at')
      .eq('round_id', roundId),
  ]);

  if (questionsRes.error) throw questionsRes.error;
  if (subsRes.error) throw subsRes.error;

  const questions: TriviaQuestionPublic[] = (questionsRes.data ?? []).map((q: any) => ({
    id: q.id,
    sortOrder: q.sort_order ?? 0,
    category: q.category || 'MOVEMENT',
    prompt: q.prompt,
    options: normalizeQuestionOptions(q.options),
  }));

  const allSubs = subsRes.data ?? [];
  const rawSubmittedSubs = allSubs.filter((s: any) => s.status === 'submitted');
  const detailProfilesMap = await fetchProfilesMap(rawSubmittedSubs.map((s: any) => s.user_id));
  const submittedSubs = rawSubmittedSubs.filter(
    (s: any) => !isUserExcludedFromLeaderboard(s.user_id, detailProfilesMap)
  );
  const mine = userId ? allSubs.find((s: any) => s.user_id === userId) ?? null : null;

  let rankInfo: { rank: number; isJointRank: boolean } | null = null;
  if (isRoundClosed(round, now) && mine?.status === 'submitted') {
    const ranked = computeStandardCompetitionRanks(
      submittedSubs.map((s: any) => ({
        userId: s.user_id,
        score: s.score ?? 0,
        totalQuestions: questions.length,
        points: s.points_earned ?? 0,
        submittedAt: s.submitted_at,
      }))
    );
    const myRank = ranked.find((r) => r.userId === userId);
    if (myRank) rankInfo = { rank: myRank.rank, isJointRank: myRank.isJointRank };
  }

  const draftAnswers: Record<string, string> =
    mine?.answers && typeof mine.answers === 'object' ? { ...mine.answers } : {};

  return {
    round: mapRoundSummary(round, questions.length, submittedSubs.length, mine, now, rankInfo),
    questions,
    draftAnswers,
  };
}

export async function saveTriviaDraft(
  roundId: string,
  userId: string,
  answers: Record<string, string>,
  now: Date = new Date()
): Promise<{ saved: boolean; answeredCount: number; answers: Record<string, string> }> {
  const { data: round, error: roundErr } = await supabase
    .from(ROUNDS_TABLE)
    .select('id, status, starts_at, closes_at')
    .eq('id', roundId)
    .maybeSingle();

  if (roundErr) throw roundErr;
  if (!round || round.status === 'draft' || round.status === 'archived') {
    throw { status: 404, message: 'Trivia round not found' };
  }
  if (!hasRoundStarted(round, now)) {
    throw { status: 400, message: 'This trivia round has not opened yet' };
  }
  if (isRoundClosed(round, now)) {
    throw { status: 400, message: 'This trivia round has already closed' };
  }

  const { data: existing } = await supabase
    .from(SUBMISSIONS_TABLE)
    .select('id, status, answers')
    .eq('round_id', roundId)
    .eq('user_id', userId)
    .maybeSingle();

  if (existing?.status === 'submitted') {
    throw { status: 409, message: 'Submitted answers cannot be changed' };
  }

  const cleanedAnswers: Record<string, string> = {};
  for (const [k, v] of Object.entries(answers ?? {})) {
    if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
      cleanedAnswers[k.trim()] = v.trim();
    }
  }

  const { error: upsertErr } = await supabase.from(SUBMISSIONS_TABLE).upsert(
    {
      round_id: roundId,
      user_id: userId,
      answers: cleanedAnswers,
      status: 'draft',
      updated_at: now.toISOString(),
    },
    { onConflict: 'round_id,user_id' }
  );

  if (upsertErr) throw upsertErr;

  return {
    saved: true,
    answeredCount: Object.keys(cleanedAnswers).length,
    answers: cleanedAnswers,
  };
}

export async function submitTriviaAnswers(
  roundId: string,
  userId: string,
  answers: Record<string, string>,
  now: Date = new Date()
): Promise<{
  submitted: boolean;
  roundId: string;
  answeredCount: number;
  closesAt: string;
  notifyOnResults: boolean;
}> {
  const { data: round, error: roundErr } = await supabase
    .from(ROUNDS_TABLE)
    .select('*')
    .eq('id', roundId)
    .maybeSingle();

  if (roundErr) throw roundErr;
  if (!round || round.status === 'draft' || round.status === 'archived') {
    throw { status: 404, message: 'Trivia round not found' };
  }
  if (!hasRoundStarted(round, now)) {
    throw { status: 400, message: 'This trivia round has not opened yet' };
  }
  if (isRoundClosed(round, now)) {
    throw { status: 400, message: 'This trivia round has already closed' };
  }

  const [existingRes, questionsRes] = await Promise.all([
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('id, status, notify_on_results')
      .eq('round_id', roundId)
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from(QUESTIONS_TABLE)
      .select('id, options, correct_option_id')
      .eq('round_id', roundId),
  ]);

  if (existingRes.error) throw existingRes.error;
  if (questionsRes.error) throw questionsRes.error;

  if (existingRes.data?.status === 'submitted') {
    throw { status: 409, message: 'You have already submitted answers for this round' };
  }

  const questions = questionsRes.data ?? [];
  if (questions.length === 0) {
    throw { status: 400, message: 'Trivia round has no questions' };
  }

  const cleanedAnswers: Record<string, string> = {};
  let score = 0;

  for (const q of questions) {
    const selected = typeof answers?.[q.id] === 'string' ? answers[q.id].trim() : '';
    if (!selected) {
      throw { status: 400, message: 'Please answer all questions before submitting' };
    }
    const validOptions = normalizeQuestionOptions(q.options);
    const matchesOption = validOptions.some((o) => o.id === selected);
    if (!matchesOption) {
      throw { status: 400, message: 'Invalid answer option selected' };
    }
    cleanedAnswers[q.id] = selected;
    if (selected === q.correct_option_id) {
      score += 1;
    }
  }

  const pointsPerQuestion = round.points_per_question ?? 20;
  const pointsEarned = score * pointsPerQuestion;

  const { error: upsertErr } = await supabase.from(SUBMISSIONS_TABLE).upsert(
    {
      round_id: roundId,
      user_id: userId,
      answers: cleanedAnswers,
      status: 'submitted',
      submitted_at: now.toISOString(),
      score,
      points_earned: pointsEarned,
      notify_on_results: true,
      updated_at: now.toISOString(),
    },
    { onConflict: 'round_id,user_id' }
  );

  if (upsertErr) throw upsertErr;

  // Deliberately omit score & pointsEarned from response while round is open
  return {
    submitted: true,
    roundId,
    answeredCount: questions.length,
    closesAt: round.closes_at,
    notifyOnResults: true,
  };
}

export async function setTriviaNotifyPreference(
  roundId: string,
  userId: string,
  notifyOnResults: boolean
): Promise<{ roundId: string; notifyOnResults: boolean }> {
  const { data: existing, error: fetchErr } = await supabase
    .from(SUBMISSIONS_TABLE)
    .select('id')
    .eq('round_id', roundId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existing) {
    throw { status: 404, message: 'No submission found for this round' };
  }

  const { error } = await supabase
    .from(SUBMISSIONS_TABLE)
    .update({ notify_on_results: notifyOnResults, updated_at: new Date().toISOString() })
    .eq('id', existing.id);

  if (error) throw error;
  return { roundId, notifyOnResults };
}

export async function getTriviaResults(
  roundId: string,
  userId: string,
  now: Date = new Date()
): Promise<TriviaResultsResponse | null> {
  const { data: round, error } = await supabase
    .from(ROUNDS_TABLE)
    .select('*')
    .eq('id', roundId)
    .in('status', ['published', 'closed'])
    .maybeSingle();

  if (error) throw error;
  if (!round) return null;
  if (!hasRoundStarted(round, now)) {
    throw { status: 400, message: 'This trivia round has not opened yet' };
  }

  const [questionsRes, userSubRes] = await Promise.all([
    supabase
      .from(QUESTIONS_TABLE)
      .select('id, sort_order, category, prompt, options, correct_option_id, explanation')
      .eq('round_id', roundId)
      .order('sort_order', { ascending: true }),
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('answers, status, score, points_earned, notify_on_results')
      .eq('round_id', roundId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (questionsRes.error) throw questionsRes.error;
  if (userSubRes.error) throw userSubRes.error;

  const questions = questionsRes.data ?? [];
  const closed = isRoundClosed(round, now);
  const userSub = userSubRes.data ?? null;

  if (!closed) {
    return {
      round: mapRoundSummary(round, questions.length, 0, userSub, now),
      isLocked: true,
      score: 0,
      totalQuestions: questions.length,
      pointsEarned: 0,
      rank: null,
      isJointRank: false,
      participantCount: 0,
      review: [],
    };
  }

  const rankResult = await computeRankForUserInRound(roundId, userId, questions.length);
  const participantCount = rankResult.participantCount;
  const userAnswers = userSub?.answers && typeof userSub.answers === 'object' ? userSub.answers : {};

  const review: TriviaQuestionRevealed[] = questions.map((q: any) => {
    const opts = normalizeQuestionOptions(q.options);
    const userOptionId = typeof userAnswers[q.id] === 'string' ? userAnswers[q.id] : null;
    const userOption = opts.find((o) => o.id === userOptionId) ?? null;
    const correctOption = opts.find((o) => o.id === q.correct_option_id) ?? null;

    return {
      id: q.id,
      sortOrder: q.sort_order ?? 0,
      category: q.category || 'MOVEMENT',
      prompt: q.prompt,
      options: opts,
      correctOptionId: q.correct_option_id,
      correctOptionText: correctOption?.text ?? q.correct_option_id,
      explanation: q.explanation || '',
      userOptionId,
      userOptionText: userOption?.text ?? null,
      isCorrect: Boolean(userOptionId && userOptionId === q.correct_option_id),
    };
  });

  const score = userSub?.status === 'submitted' ? (userSub.score ?? 0) : 0;
  const pointsEarned = userSub?.status === 'submitted' ? (userSub.points_earned ?? 0) : 0;

  return {
    round: mapRoundSummary(
      round,
      questions.length,
      participantCount,
      userSub,
      now,
      rankResult.rank !== null
        ? { rank: rankResult.rank, isJointRank: rankResult.isJointRank }
        : null
    ),
    isLocked: false,
    score,
    totalQuestions: questions.length,
    pointsEarned,
    rank: rankResult.rank,
    isJointRank: rankResult.isJointRank,
    participantCount,
    review,
  };
}

const MONTH_FULL_NAMES_TRIVIA = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

function formatTriviaMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const idx = parseInt(m, 10) - 1;
  if (idx >= 0 && idx < 12 && y) {
    return `${MONTH_FULL_NAMES_TRIVIA[idx]} ${y}`;
  }
  return monthKey;
}

export async function getTriviaLeaderboard(
  scope: 'week' | 'month' | 'all_time',
  userId?: string,
  roundId?: string,
  month?: string,
  now: Date = new Date()
): Promise<TriviaLeaderboardResponse> {
  if (scope === 'all_time' || scope === 'month') {
    const targetMonthKey =
      scope === 'month'
        ? month && /^\d{4}-\d{2}$/.test(month)
          ? month
          : now.toISOString().slice(0, 7)
        : null;
    const monthLabel = targetMonthKey ? formatTriviaMonthLabel(targetMonthKey) : null;
    const emptyLabel = scope === 'month' ? (monthLabel || 'This month') : 'All time';

    const { data: closedRounds, error: roundsErr } = await supabase
      .from(ROUNDS_TABLE)
      .select('id, points_per_question, status, starts_at, closes_at')
      .in('status', ['published', 'closed']);

    if (roundsErr) {
      if (isMissingTableError(roundsErr)) {
        return {
          scope,
          roundId: null,
          monthKey: targetMonthKey,
          monthLabel,
          roundsCompleted: 0,
          weekLabel: emptyLabel,
          weekNumber: null,
          isLocked: false,
          closesAt: null,
          participantCount: 0,
          pointsPerQuestion: 20,
          currentUserEntry: null,
          standings: [],
        };
      }
      throw roundsErr;
    }

    const revealedRounds = (closedRounds ?? []).filter((r: any) => {
      if (!isRoundClosed(r, now)) return false;
      if (targetMonthKey) {
        const startMonth = typeof r.starts_at === 'string' ? r.starts_at.slice(0, 7) : '';
        return startMonth === targetMonthKey;
      }
      return true;
    });
    const revealedRoundIds = revealedRounds.map((r: any) => r.id);

    if (revealedRoundIds.length === 0) {
      return {
        scope,
        roundId: null,
        monthKey: targetMonthKey,
        monthLabel,
        roundsCompleted: 0,
        weekLabel: emptyLabel,
        weekNumber: null,
        isLocked: false,
        closesAt: null,
        participantCount: 0,
        pointsPerQuestion: 20,
        currentUserEntry: null,
        standings: [],
      };
    }

    const [subsRes, questionsRes] = await Promise.all([
      supabase
        .from(SUBMISSIONS_TABLE)
        .select('round_id, user_id, score, points_earned, submitted_at')
        .in('round_id', revealedRoundIds)
        .eq('status', 'submitted'),
      supabase.from(QUESTIONS_TABLE).select('round_id').in('round_id', revealedRoundIds),
    ]);

    if (subsRes.error) throw subsRes.error;
    if (questionsRes.error) throw questionsRes.error;

    const qCountByRound = new Map<string, number>();
    for (const q of questionsRes.data ?? []) {
      qCountByRound.set(q.round_id, (qCountByRound.get(q.round_id) ?? 0) + 1);
    }

    const totalsByUser = new Map<string, RankableRow>();
    for (const sub of subsRes.data ?? []) {
      const existing = totalsByUser.get(sub.user_id);
      const qCount = qCountByRound.get(sub.round_id) ?? 0;
      if (existing) {
        existing.score += sub.score ?? 0;
        existing.totalQuestions += qCount;
        existing.points += sub.points_earned ?? 0;
        existing.roundsPlayed = (existing.roundsPlayed ?? 0) + 1;
      } else {
        totalsByUser.set(sub.user_id, {
          userId: sub.user_id,
          score: sub.score ?? 0,
          totalQuestions: qCount,
          points: sub.points_earned ?? 0,
          roundsPlayed: 1,
          submittedAt: sub.submitted_at,
        });
      }
    }

    const profilesMap = await fetchProfilesMap(Array.from(totalsByUser.keys()));
    const eligibleTotals = Array.from(totalsByUser.values()).filter(
      (row) => !isUserExcludedFromLeaderboard(row.userId, profilesMap)
    );
    const ranked = computeStandardCompetitionRanks(eligibleTotals);

    const standings: TriviaStandingEntry[] = ranked.map((r) => {
      const profile = profilesMap.get(r.userId);
      const isCurrentUser = Boolean(userId && r.userId === userId);
      return {
        rank: r.rank,
        isJointRank: r.isJointRank,
        userId: r.userId,
        displayName: isCurrentUser ? 'You' : resolveProfileDisplayName(profile),
        username: profile?.username ?? null,
        photoUrl: profile?.photo_url || profile?.photo_base64 || null,
        avatarId: profile?.avatar_id ?? null,
        score: r.score,
        totalQuestions: r.totalQuestions,
        points: r.points,
        roundsPlayed: r.roundsPlayed ?? 1,
        isCurrentUser,
      };
    });

    const currentUserEntry = standings.find((s) => s.isCurrentUser) ?? null;

    return {
      scope,
      roundId: null,
      monthKey: targetMonthKey,
      monthLabel,
      roundsCompleted: revealedRoundIds.length,
      weekLabel: emptyLabel,
      weekNumber: null,
      isLocked: false,
      closesAt: null,
      participantCount: standings.length,
      pointsPerQuestion: 20,
      currentUserEntry,
      standings: standings.slice(0, 50),
    };
  }

  // Weekly leaderboard
  let round: any = null;
  if (roundId) {
    const { data, error } = await supabase
      .from(ROUNDS_TABLE)
      .select('*')
      .eq('id', roundId)
      .in('status', ['published', 'closed'])
      .maybeSingle();
    if (error) throw error;
    round = data;
  } else {
    const { data, error } = await supabase
      .from(ROUNDS_TABLE)
      .select('*')
      .in('status', ['published', 'closed'])
      .lte('starts_at', now.toISOString())
      .order('starts_at', { ascending: false })
      .limit(5);
    if (error) {
      if (isMissingTableError(error)) {
        return {
          scope: 'week',
          roundId: null,
          weekLabel: 'This week',
          weekNumber: null,
          isLocked: false,
          closesAt: null,
          participantCount: 0,
          pointsPerQuestion: 20,
          currentUserEntry: null,
          standings: [],
        };
      }
      throw error;
    }
    round = data?.[0] ?? null;
  }

  if (!round) {
    return {
      scope: 'week',
      roundId: null,
      weekLabel: 'This week',
      weekNumber: null,
      isLocked: false,
      closesAt: null,
      participantCount: 0,
      pointsPerQuestion: 20,
      currentUserEntry: null,
      standings: [],
    };
  }

  const closed = isRoundClosed(round, now);
  const monthlyWeekNumber = resolveMonthlyWeekNumber(round.starts_at) ?? round.week_number ?? null;
  const weekLabel = formatMonthlyWeekLabel(round.starts_at, round.week_label);

  if (!closed) {
    const { data: lockedSubs, error: lockedSubsErr } = await supabase
      .from(SUBMISSIONS_TABLE)
      .select('user_id')
      .eq('round_id', round.id)
      .eq('status', 'submitted');

    if (lockedSubsErr) throw lockedSubsErr;
    const lockedUserIds = (lockedSubs ?? []).map((s: any) => s.user_id);
    const lockedProfilesMap = await fetchProfilesMap(lockedUserIds);
    const eligibleCount = lockedUserIds.filter(
      (uid: string) => !isUserExcludedFromLeaderboard(uid, lockedProfilesMap)
    ).length;

    return {
      scope: 'week',
      roundId: round.id,
      weekLabel,
      weekNumber: monthlyWeekNumber,
      isLocked: true,
      closesAt: round.closes_at,
      participantCount: eligibleCount,
      pointsPerQuestion: round.points_per_question ?? 20,
      currentUserEntry: null,
      standings: [],
    };
  }

  const [subsRes, qCountRes] = await Promise.all([
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('user_id, score, points_earned, submitted_at')
      .eq('round_id', round.id)
      .eq('status', 'submitted'),
    supabase
      .from(QUESTIONS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('round_id', round.id),
  ]);

  if (subsRes.error) throw subsRes.error;
  const totalQuestions = qCountRes.count ?? 0;

  const submittedRows = subsRes.data ?? [];
  const profilesMap = await fetchProfilesMap(submittedRows.map((s: any) => s.user_id));
  const ranked = computeStandardCompetitionRanks(
    submittedRows
      .filter((s: any) => !isUserExcludedFromLeaderboard(s.user_id, profilesMap))
      .map((s: any) => ({
        userId: s.user_id,
        score: s.score ?? 0,
        totalQuestions,
        points: s.points_earned ?? 0,
        submittedAt: s.submitted_at,
      }))
  );
  const standings: TriviaStandingEntry[] = ranked.map((r) => {
    const profile = profilesMap.get(r.userId);
    const isCurrentUser = Boolean(userId && r.userId === userId);
    return {
      rank: r.rank,
      isJointRank: r.isJointRank,
      userId: r.userId,
      displayName: isCurrentUser ? 'You' : resolveProfileDisplayName(profile),
      username: profile?.username ?? null,
      photoUrl: profile?.photo_url || profile?.photo_base64 || null,
      avatarId: profile?.avatar_id ?? null,
      score: r.score,
      totalQuestions,
      points: r.points,
      isCurrentUser,
    };
  });

  const currentUserEntry = standings.find((s) => s.isCurrentUser) ?? null;

  return {
    scope: 'week',
    roundId: round.id,
    weekLabel,
    weekNumber: monthlyWeekNumber,
    isLocked: false,
    closesAt: round.closes_at,
    participantCount: standings.length,
    pointsPerQuestion: round.points_per_question ?? 20,
    currentUserEntry,
    standings: standings.slice(0, 50),
  };
}

// ─── Admin Portal Upload & Management ───────────────────────────────────────

const VALID_TRIVIA_STATUSES = new Set(['draft', 'published', 'closed', 'archived']);

function validateAdminQuestions(questions: AdminCreateTriviaQuestionInput[]) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw { status: 400, message: 'At least one question is required' };
  }

  return questions.map((q, index) => {
    if (!q || typeof q.prompt !== 'string' || !q.prompt.trim()) {
      throw { status: 400, message: `Question ${index + 1} requires a prompt` };
    }
    const normalizedOptions = normalizeQuestionOptions(q.options);
    if (normalizedOptions.length < 2) {
      throw { status: 400, message: `Question ${index + 1} requires at least 2 options` };
    }
    const correctId = typeof q.correctOptionId === 'string' ? q.correctOptionId.trim() : '';
    if (!normalizedOptions.some((o) => o.id === correctId)) {
      throw {
        status: 400,
        message: `Question ${index + 1} correctOptionId must match one of its option ids`,
      };
    }

    return {
      sort_order: index,
      category: (typeof q.category === 'string' && q.category.trim().toUpperCase()) || 'MOVEMENT',
      prompt: q.prompt.trim(),
      options: normalizedOptions,
      correct_option_id: correctId,
      explanation: typeof q.explanation === 'string' ? q.explanation.trim() : '',
    };
  });
}

const FUTURE_SCHEDULE_GRACE_MS = 5 * 60 * 1000;

export async function createAdminTriviaRound(
  input: AdminCreateTriviaRoundInput,
  adminUserId?: string,
  now: Date = new Date()
) {
  if (!input.title || !input.title.trim()) {
    throw { status: 400, message: 'title is required' };
  }

  const status = input.status || 'published';
  if (!VALID_TRIVIA_STATUSES.has(status)) {
    throw { status: 400, message: "status must be one of 'draft', 'published', 'closed', or 'archived'" };
  }

  const parsedStarts = input.startsAt ? new Date(input.startsAt) : null;
  if (input.startsAt && (!parsedStarts || Number.isNaN(parsedStarts.getTime()))) {
    throw { status: 400, message: 'Invalid startsAt ISO timestamp' };
  }

  const parsedCloses = input.closesAt ? new Date(input.closesAt) : null;
  if (input.closesAt && (!parsedCloses || Number.isNaN(parsedCloses.getTime()))) {
    throw { status: 400, message: 'Valid closesAt ISO timestamp is required' };
  }

  if (status !== 'published' && !parsedCloses) {
    throw { status: 400, message: 'Valid closesAt ISO timestamp is required' };
  }

  const validatedQuestions = validateAdminQuestions(input.questions);

  // Respect exact startsAt / closesAt timestamps sent by the Admin Web dashboard;
  // only fall back to `now` / `durationHours` when omitted.
  const startsDate = parsedStarts ?? new Date(now.getTime());
  const requestedDurationHours =
    typeof input.durationHours === 'number' && input.durationHours > 0
      ? Math.round(input.durationHours)
      : 24;
  const closesDate =
    parsedCloses ?? new Date(startsDate.getTime() + requestedDurationHours * 60 * 60 * 1000);

  if (closesDate.getTime() <= startsDate.getTime()) {
    throw { status: 400, message: 'closesAt must be after startsAt' };
  }

  const durationHours = parsedCloses
    ? calculateDurationHours(startsDate, closesDate, requestedDurationHours)
    : requestedDurationHours;

  const startsIso = startsDate.toISOString();
  const autoWeekNumber = resolveMonthlyWeekNumber(startsIso);
  const autoWeekLabel = formatMonthlyWeekLabel(startsIso, 'This week');

  const { data: round, error: roundErr } = await supabase
    .from(ROUNDS_TABLE)
    .insert({
      week_label: input.weekLabel?.trim() || autoWeekLabel,
      week_number: typeof input.weekNumber === 'number' ? input.weekNumber : autoWeekNumber,
      title: input.title.trim(),
      subtitle: input.subtitle?.trim() || '',
      duration_hours: durationHours,
      points_per_question:
        typeof input.pointsPerQuestion === 'number' && input.pointsPerQuestion > 0
          ? Math.round(input.pointsPerQuestion)
          : 20,
      starts_at: startsIso,
      closes_at: closesDate.toISOString(),
      status,
      created_by: adminUserId || null,
    })
    .select('*')
    .single();

  if (roundErr) throw roundErr;

  const { data: insertedQuestions, error: qErr } = await supabase
    .from(QUESTIONS_TABLE)
    .insert(validatedQuestions.map((q) => ({ ...q, round_id: round.id })))
    .select('*')
    .order('sort_order', { ascending: true });

  if (qErr) throw qErr;

  return {
    ...round,
    questions: insertedQuestions ?? [],
  };
}

export async function listAdminTriviaRounds(filters?: {
  status?: string;
  month?: string;
  category?: string;
}) {
  let query = supabase
    .from(ROUNDS_TABLE)
    .select('*')
    .order('starts_at', { ascending: false })
    .order('created_at', { ascending: false });

  if (filters?.status && filters.status !== 'all') {
    if (!VALID_TRIVIA_STATUSES.has(filters.status)) {
      throw { status: 400, message: "status filter must be one of 'all', 'draft', 'published', 'closed', or 'archived'" };
    }
    query = query.eq('status', filters.status);
  }

  const { data: roundsRaw, error } = await query;

  if (error) throw error;
  let rounds = roundsRaw ?? [];

  if (filters?.month && /^\d{4}-\d{2}$/.test(filters.month)) {
    rounds = rounds.filter(
      (r: any) => typeof r.starts_at === 'string' && r.starts_at.slice(0, 7) === filters.month
    );
  }

  if (!rounds.length) return [];

  const roundIds = rounds.map((r: any) => r.id);
  const [qRes, subRes] = await Promise.all([
    supabase.from(QUESTIONS_TABLE).select('*').in('round_id', roundIds).order('sort_order', { ascending: true }),
    supabase.from(SUBMISSIONS_TABLE).select('round_id, status, score').in('round_id', roundIds),
  ]);

  if (qRes.error) throw qRes.error;
  if (subRes.error) throw subRes.error;

  const normalizedCategory =
    filters?.category && filters.category.trim() && filters.category.trim().toLowerCase() !== 'all'
      ? filters.category.trim().toUpperCase()
      : null;

  const allQuestions = qRes.data ?? [];
  const allSubmissions = subRes.data ?? [];

  const enriched = rounds.map((r: any) => {
    const roundQuestions = allQuestions.filter((q: any) => q.round_id === r.id);
    const roundSubs = allSubmissions.filter((s: any) => s.round_id === r.id);
    const submitted = roundSubs.filter((s: any) => s.status === 'submitted');
    const draftCount = roundSubs.filter((s: any) => s.status === 'draft').length;
    const averageScore =
      submitted.length > 0
        ? Number(
            (
              submitted.reduce(
                (acc: number, s: any) => acc + (typeof s.score === 'number' ? s.score : 0),
                0
              ) / submitted.length
            ).toFixed(2)
          )
        : 0;

    return {
      ...r,
      questions: roundQuestions,
      participantCount: submitted.length,
      draftCount,
      averageScore,
    };
  });

  if (normalizedCategory) {
    return enriched.filter((round: any) =>
      round.questions.some(
        (q: any) => String(q.category || 'MOVEMENT').trim().toUpperCase() === normalizedCategory
      )
    );
  }

  return enriched;
}

export interface AdminTriviaQuestionHistoryItem {
  id: string;
  round_id: string;
  sort_order: number;
  category: string;
  prompt: string;
  options: TriviaOption[];
  correct_option_id: string;
  explanation: string;
  round_title: string;
  week_label: string;
  week_number: number | null;
  round_status: string;
  starts_at: string;
}

export async function listAdminTriviaQuestions(filters?: {
  category?: string;
  search?: string;
  status?: string;
}): Promise<{ total: number; data: AdminTriviaQuestionHistoryItem[] }> {
  let roundsQuery = supabase
    .from(ROUNDS_TABLE)
    .select('id, title, week_label, week_number, status, starts_at')
    .order('starts_at', { ascending: false });

  if (filters?.status && filters.status !== 'all') {
    if (!VALID_TRIVIA_STATUSES.has(filters.status)) {
      throw {
        status: 400,
        message: "status filter must be one of 'all', 'draft', 'published', 'closed', or 'archived'",
      };
    }
    roundsQuery = roundsQuery.eq('status', filters.status);
  }

  const { data: rounds, error: roundsErr } = await roundsQuery;
  if (roundsErr) {
    if (isMissingTableError(roundsErr)) return { total: 0, data: [] };
    throw roundsErr;
  }

  if (!rounds || rounds.length === 0) {
    return { total: 0, data: [] };
  }

  const roundMap = new Map<string, any>(rounds.map((r: any) => [r.id, r]));
  const roundIds = rounds.map((r: any) => r.id);

  const { data: questions, error: qErr } = await supabase
    .from(QUESTIONS_TABLE)
    .select('*')
    .in('round_id', roundIds)
    .order('sort_order', { ascending: true });

  if (qErr) throw qErr;

  const normalizedCategory =
    filters?.category && filters.category.trim() && filters.category.trim().toLowerCase() !== 'all'
      ? filters.category.trim().toUpperCase()
      : null;
  const searchLower =
    filters?.search && filters.search.trim() ? filters.search.trim().toLowerCase() : null;

  let items: AdminTriviaQuestionHistoryItem[] = (questions ?? [])
    .map((q: any) => {
      const parentRound = roundMap.get(q.round_id);
      if (!parentRound) return null;
      const category = String(q.category || 'MOVEMENT').trim().toUpperCase() || 'MOVEMENT';
      return {
        id: q.id,
        round_id: q.round_id,
        sort_order: typeof q.sort_order === 'number' ? q.sort_order : 0,
        category,
        prompt: q.prompt || '',
        options: normalizeQuestionOptions(q.options),
        correct_option_id: q.correct_option_id || '',
        explanation: q.explanation || '',
        round_title: parentRound.title || '',
        week_label: formatMonthlyWeekLabel(parentRound.starts_at, parentRound.week_label),
        week_number:
          resolveMonthlyWeekNumber(parentRound.starts_at) ?? parentRound.week_number ?? null,
        round_status: parentRound.status || 'draft',
        starts_at: parentRound.starts_at,
      };
    })
    .filter((item): item is AdminTriviaQuestionHistoryItem => item !== null);

  if (normalizedCategory) {
    items = items.filter((item) => item.category === normalizedCategory);
  }

  if (searchLower) {
    items = items.filter(
      (item) =>
        item.prompt.toLowerCase().includes(searchLower) ||
        item.explanation.toLowerCase().includes(searchLower)
    );
  }

  // Sort by starts_at DESC, sort_order ASC
  items.sort((a, b) => {
    const aMs = a.starts_at ? new Date(a.starts_at).getTime() : 0;
    const bMs = b.starts_at ? new Date(b.starts_at).getTime() : 0;
    if (bMs !== aMs) return bMs - aMs;
    return a.sort_order - b.sort_order;
  });

  return {
    total: items.length,
    data: items,
  };
}

export interface AdminTriviaParticipantItem {
  userId: string;
  displayName: string;
  username: string | null;
  score: number;
  totalQuestions: number;
  points: number;
  status: string;
  submittedAt: string | null;
}

export async function listAdminTriviaRoundParticipants(
  roundId: string
): Promise<{ total: number; data: AdminTriviaParticipantItem[] } | null> {
  const { data: round, error: roundErr } = await supabase
    .from(ROUNDS_TABLE)
    .select('id')
    .eq('id', roundId)
    .maybeSingle();

  if (roundErr) throw roundErr;
  if (!round) return null;

  const [qCountRes, subsRes] = await Promise.all([
    supabase
      .from(QUESTIONS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('round_id', roundId),
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('user_id, score, points_earned, status, submitted_at')
      .eq('round_id', roundId)
      .eq('status', 'submitted'),
  ]);

  if (qCountRes.error) throw qCountRes.error;
  if (subsRes.error) throw subsRes.error;

  const totalQuestions = qCountRes.count ?? 0;
  const subs = subsRes.data ?? [];

  if (subs.length === 0) {
    return { total: 0, data: [] };
  }

  const profilesMap = await fetchProfilesMap(subs.map((s: any) => s.user_id));

  const sorted = [...subs].sort((a: any, b: any) => {
    const pointsDiff = (b.points_earned ?? 0) - (a.points_earned ?? 0);
    if (pointsDiff !== 0) return pointsDiff;
    const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    const aTime = a.submitted_at ? new Date(a.submitted_at).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.submitted_at ? new Date(b.submitted_at).getTime() : Number.MAX_SAFE_INTEGER;
    return aTime - bTime;
  });

  const data: AdminTriviaParticipantItem[] = sorted.map((s: any) => {
    const profile = profilesMap.get(s.user_id);
    const fullName = [profile?.first_name, profile?.last_name]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' ')
      .trim();
    const username =
      typeof profile?.username === 'string' && profile.username.trim()
        ? profile.username.trim()
        : null;

    return {
      userId: s.user_id,
      displayName: fullName || username || 'Mover',
      username,
      score: typeof s.score === 'number' ? s.score : 0,
      totalQuestions,
      points: typeof s.points_earned === 'number' ? s.points_earned : 0,
      status: s.status || 'submitted',
      submittedAt: s.submitted_at ?? null,
    };
  });

  return {
    total: data.length,
    data,
  };
}

export async function getAdminTriviaRoundById(roundId: string) {
  const { data: round, error } = await supabase
    .from(ROUNDS_TABLE)
    .select('*')
    .eq('id', roundId)
    .maybeSingle();

  if (error) throw error;
  if (!round) return null;

  const [qRes, subRes] = await Promise.all([
    supabase
      .from(QUESTIONS_TABLE)
      .select('*')
      .eq('round_id', roundId)
      .order('sort_order', { ascending: true }),
    supabase
      .from(SUBMISSIONS_TABLE)
      .select('status, score')
      .eq('round_id', roundId),
  ]);

  if (qRes.error) throw qRes.error;
  if (subRes.error) throw subRes.error;

  const subs = subRes.data ?? [];
  const submitted = subs.filter((s: any) => s.status === 'submitted');
  const draftCount = subs.filter((s: any) => s.status === 'draft').length;
  const averageScore =
    submitted.length > 0
      ? Number(
          (
            submitted.reduce((acc: number, s: any) => acc + (typeof s.score === 'number' ? s.score : 0), 0) /
            submitted.length
          ).toFixed(2)
        )
      : 0;

  return {
    ...round,
    questions: qRes.data ?? [],
    participantCount: submitted.length,
    draftCount,
    averageScore,
  };
}

export async function updateAdminTriviaRound(
  roundId: string,
  input: AdminUpdateTriviaRoundInput,
  now: Date = new Date()
) {
  const { data: existing, error: existingErr } = await supabase
    .from(ROUNDS_TABLE)
    .select('id, status, starts_at, closes_at, duration_hours')
    .eq('id', roundId)
    .maybeSingle();

  if (existingErr) throw existingErr;
  if (!existing) throw { status: 404, message: 'Trivia round not found' };

  const patch: Record<string, any> = { updated_at: now.toISOString() };

  let nextStartsIso = existing.starts_at;
  let nextClosesIso = existing.closes_at;

  const isPublishingNow =
    existing.status !== 'published' && input.status === 'published';

  const parsedInputStarts =
    typeof input.startsAt === 'string' ? new Date(input.startsAt) : null;
  if (typeof input.startsAt === 'string' && (!parsedInputStarts || Number.isNaN(parsedInputStarts.getTime()))) {
    throw { status: 400, message: 'Invalid startsAt ISO timestamp' };
  }

  const parsedInputCloses =
    typeof input.closesAt === 'string' ? new Date(input.closesAt) : null;
  if (typeof input.closesAt === 'string' && (!parsedInputCloses || Number.isNaN(parsedInputCloses.getTime()))) {
    throw { status: 400, message: 'Invalid closesAt ISO timestamp' };
  }

  const hasExplicitWindow = Boolean(parsedInputStarts || parsedInputCloses);
  const existingStartsMs = existing.starts_at ? new Date(existing.starts_at).getTime() : NaN;
  const isExistingFuture =
    !Number.isNaN(existingStartsMs) && existingStartsMs > now.getTime() + FUTURE_SCHEDULE_GRACE_MS;

  let windowModified = false;

  if (isPublishingNow && !hasExplicitWindow && !isExistingFuture) {
    // 1-click "Publish draft now" with no explicit timestamps supplied
    const effectiveDurationHours =
      typeof input.durationHours === 'number' && input.durationHours > 0
        ? Math.round(input.durationHours)
        : typeof existing.duration_hours === 'number' && existing.duration_hours > 0
          ? Math.round(existing.duration_hours)
          : 24;

    nextStartsIso = now.toISOString();
    nextClosesIso = new Date(
      now.getTime() + effectiveDurationHours * 60 * 60 * 1000
    ).toISOString();

    patch.starts_at = nextStartsIso;
    patch.closes_at = nextClosesIso;
    patch.duration_hours = effectiveDurationHours;
    windowModified = true;

    if (input.weekLabel === undefined) {
      patch.week_label = formatMonthlyWeekLabel(nextStartsIso, 'This week');
    }
    if (input.weekNumber === undefined) {
      patch.week_number = resolveMonthlyWeekNumber(nextStartsIso);
    }
  } else {
    if (parsedInputStarts) {
      nextStartsIso = parsedInputStarts.toISOString();
      patch.starts_at = nextStartsIso;
      windowModified = true;
      if (input.weekLabel === undefined) {
        patch.week_label = formatMonthlyWeekLabel(nextStartsIso, 'This week');
      }
      if (input.weekNumber === undefined) {
        patch.week_number = resolveMonthlyWeekNumber(nextStartsIso);
      }
    }

    if (parsedInputCloses) {
      nextClosesIso = parsedInputCloses.toISOString();
      patch.closes_at = nextClosesIso;
      windowModified = true;
    }
  }

  if (new Date(nextClosesIso).getTime() <= new Date(nextStartsIso).getTime()) {
    throw { status: 400, message: 'closesAt must be after startsAt' };
  }

  if (input.status !== undefined) {
    if (!VALID_TRIVIA_STATUSES.has(input.status)) {
      throw { status: 400, message: "status must be one of 'draft', 'published', 'closed', or 'archived'" };
    }
    patch.status = input.status;
  }

  if (typeof input.weekLabel === 'string') patch.week_label = input.weekLabel.trim();
  if (input.weekNumber !== undefined) patch.week_number = input.weekNumber;
  if (typeof input.title === 'string' && input.title.trim()) patch.title = input.title.trim();
  if (typeof input.subtitle === 'string') patch.subtitle = input.subtitle.trim();
  if (windowModified) {
    patch.duration_hours = calculateDurationHours(
      nextStartsIso,
      nextClosesIso,
      typeof input.durationHours === 'number' ? input.durationHours : existing.duration_hours
    );
  } else if (typeof input.durationHours === 'number' && input.durationHours > 0) {
    patch.duration_hours = Math.round(input.durationHours);
  }
  if (typeof input.pointsPerQuestion === 'number' && input.pointsPerQuestion > 0) {
    patch.points_per_question = Math.round(input.pointsPerQuestion);
  }

  const { data: updated, error } = await supabase
    .from(ROUNDS_TABLE)
    .update(patch)
    .eq('id', roundId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!updated) throw { status: 404, message: 'Trivia round not found' };

  if (Array.isArray(input.questions)) {
    const validatedQuestions = validateAdminQuestions(input.questions);
    const { error: delErr } = await supabase.from(QUESTIONS_TABLE).delete().eq('round_id', roundId);
    if (delErr) throw delErr;
    const { data: inserted, error: insErr } = await supabase
      .from(QUESTIONS_TABLE)
      .insert(validatedQuestions.map((q) => ({ ...q, round_id: roundId })))
      .select('*')
      .order('sort_order', { ascending: true });
    if (insErr) throw insErr;
    return { ...updated, questions: inserted ?? [] };
  }

  return updated;
}

export async function deleteAdminTriviaRound(roundId: string) {
  const { data, error } = await supabase
    .from(ROUNDS_TABLE)
    .delete()
    .eq('id', roundId)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw { status: 404, message: 'Trivia round not found' };
  return { id: roundId, deleted: true };
}

export async function removeAdminTriviaRoundParticipant(roundId: string, userId: string) {
  const trimmedRoundId = typeof roundId === 'string' ? roundId.trim() : '';
  const trimmedUserId = typeof userId === 'string' ? userId.trim() : '';

  if (!trimmedRoundId || !trimmedUserId) {
    throw { status: 400, message: 'roundId and userId are required' };
  }

  const { data: round, error: roundErr } = await supabase
    .from(ROUNDS_TABLE)
    .select('id')
    .eq('id', trimmedRoundId)
    .maybeSingle();

  if (roundErr) throw roundErr;
  if (!round) {
    throw { status: 404, message: 'Trivia round not found' };
  }

  const { data: deleted, error: delErr } = await supabase
    .from(SUBMISSIONS_TABLE)
    .delete()
    .eq('round_id', trimmedRoundId)
    .eq('user_id', trimmedUserId)
    .select('id');

  if (delErr) throw delErr;
  if (!deleted || deleted.length === 0) {
    throw { status: 404, message: 'Participant submission not found for this round' };
  }

  return {
    roundId: trimmedRoundId,
    userId: trimmedUserId,
    deleted: true,
    deletedCount: deleted.length,
  };
}

export async function removeAdminTriviaParticipantAllRounds(userId: string) {
  const trimmedUserId = typeof userId === 'string' ? userId.trim() : '';

  if (!trimmedUserId) {
    throw { status: 400, message: 'userId is required' };
  }

  const { data: deleted, error: delErr } = await supabase
    .from(SUBMISSIONS_TABLE)
    .delete()
    .eq('user_id', trimmedUserId)
    .select('id, round_id');

  if (delErr) throw delErr;
  const rows = deleted ?? [];

  return {
    userId: trimmedUserId,
    deleted: true,
    deletedCount: rows.length,
    removedRoundIds: rows.map((r: any) => r.round_id).filter(Boolean),
  };
}
