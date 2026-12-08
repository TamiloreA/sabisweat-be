import {
  computeStandardCompetitionRanks,
  isRoundClosed,
  normalizeQuestionOptions,
  resolveProfileDisplayName,
  getTriviaResults,
  submitTriviaAnswers,
  createAdminTriviaRound,
  listAdminTriviaRounds,
  listAdminTriviaQuestions,
  listAdminTriviaRoundParticipants,
} from '../src/services/triviaService';
import { supabase } from '../src/config/database';

describe('Weekly Trivia pure helpers', () => {
  it('assigns standard competition ranks (1, 2, 2, 4, 4) with isJointRank flags', () => {
    const ranked = computeStandardCompetitionRanks([
      { userId: 'ayo', score: 5, totalQuestions: 5, points: 100, submittedAt: '2026-11-24T10:00:00Z' },
      { userId: 'moses', score: 4, totalQuestions: 5, points: 80, submittedAt: '2026-11-24T10:05:00Z' },
      { userId: 'you', score: 4, totalQuestions: 5, points: 80, submittedAt: '2026-11-24T10:10:00Z' },
      { userId: 'tami', score: 3, totalQuestions: 5, points: 60, submittedAt: '2026-11-24T10:15:00Z' },
      { userId: 'zara', score: 3, totalQuestions: 5, points: 60, submittedAt: '2026-11-24T10:20:00Z' },
    ]);

    expect(ranked.map((r) => ({ id: r.userId, rank: r.rank, joint: r.isJointRank }))).toEqual([
      { id: 'ayo', rank: 1, joint: false },
      { id: 'moses', rank: 2, joint: true },
      { id: 'you', rank: 2, joint: true },
      { id: 'tami', rank: 4, joint: true },
      { id: 'zara', rank: 4, joint: true },
    ]);
  });

  it('detects open vs closed rounds based on status and closes_at', () => {
    const now = new Date('2026-11-25T12:00:00Z');
    expect(isRoundClosed({ status: 'published', closes_at: '2026-11-26T12:00:00Z' }, now)).toBe(false);
    expect(isRoundClosed({ status: 'published', closes_at: '2026-11-25T11:59:59Z' }, now)).toBe(true);
    expect(isRoundClosed({ status: 'closed', closes_at: '2026-11-26T12:00:00Z' }, now)).toBe(true);
  });

  it('normalizes string or object question options with A-D labels', () => {
    const opts = normalizeQuestionOptions([
      'Taking the stairs',
      { text: 'Sitting at your desk' },
      { id: 'C', label: 'C', text: 'Watching TV' },
    ]);
    expect(opts).toEqual([
      { id: 'A', label: 'A', text: 'Taking the stairs' },
      { id: 'B', label: 'B', text: 'Sitting at your desk' },
      { id: 'C', label: 'C', text: 'Watching TV' },
    ]);
  });

  it('prefers username over full name on Trivia leaderboard entries', () => {
    expect(
      resolveProfileDisplayName({
        username: 'themo',
        first_name: 'Moses',
        last_name: 'Oyemade',
      })
    ).toBe('themo');

    expect(
      resolveProfileDisplayName({
        username: '   ',
        first_name: 'Moses',
        last_name: 'Oyemade',
      })
    ).toBe('Moses Oyemade');

    expect(resolveProfileDisplayName({ username: null, first_name: null, last_name: null })).toBe(
      'Mover'
    );
  });
});

describe('Weekly Trivia service invariants', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps results & explanations locked while round is still open', async () => {
    const now = new Date('2026-11-25T12:00:00Z');
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      id: 'r-1',
                      week_label: 'THIS WEEK',
                      week_number: 48,
                      title: 'Move your mind.',
                      subtitle: 'A little knowledge. A stronger community.',
                      duration_hours: 24,
                      points_per_question: 20,
                      starts_at: '2026-11-25T08:00:00Z',
                      closes_at: '2026-11-26T08:00:00Z',
                      status: 'published',
                    },
                    error: null,
                  }),
              }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          select: () => ({
            eq: () => ({
              order: () =>
                Promise.resolve({
                  data: [
                    {
                      id: 'q-1',
                      sort_order: 0,
                      category: 'MOVEMENT',
                      prompt: 'Which counts as everyday movement?',
                      options: [{ id: 'A', label: 'A', text: 'Taking the stairs' }],
                      correct_option_id: 'A',
                      explanation: 'Small daily movements count too.',
                    },
                  ],
                  error: null,
                }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_submissions') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      answers: { 'q-1': 'A' },
                      status: 'submitted',
                      score: 1,
                      points_earned: 20,
                      notify_on_results: true,
                    },
                    error: null,
                  }),
              }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const res = await getTriviaResults('r-1', 'user-1', now);
    expect(res).not.toBeNull();
    expect(res?.isLocked).toBe(true);
    expect(res?.review).toEqual([]);
    expect(res?.score).toBe(0);
    expect(res?.pointsEarned).toBe(0);
    expect(res?.round.score).toBeUndefined();
  });

  it('scores submission server-side but omits score from submit response while open', async () => {
    const now = new Date('2026-11-25T12:00:00Z');
    let savedRow: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: {
                    id: 'r-1',
                    status: 'published',
                    closes_at: '2026-11-26T08:00:00Z',
                    points_per_question: 20,
                  },
                  error: null,
                }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          select: () => ({
            eq: () =>
              Promise.resolve({
                data: [
                  {
                    id: 'q-1',
                    options: [
                      { id: 'A', label: 'A', text: 'Taking the stairs' },
                      { id: 'B', label: 'B', text: 'Watching TV' },
                    ],
                    correct_option_id: 'A',
                  },
                  {
                    id: 'q-2',
                    options: [
                      { id: 'A', label: 'A', text: 'Speed' },
                      { id: 'B', label: 'B', text: 'Community' },
                    ],
                    correct_option_id: 'B',
                  },
                ],
                error: null,
              }),
          }),
        } as any;
      }
      if (table === 'trivia_submissions') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () => Promise.resolve({ data: null, error: null }),
              }),
            }),
          }),
          upsert: (payload: any) => {
            savedRow = payload;
            return Promise.resolve({ error: null });
          },
        } as any;
      }
      return {} as any;
    });

    const response = await submitTriviaAnswers('r-1', 'user-1', { 'q-1': 'A', 'q-2': 'A' }, now);
    expect(response.submitted).toBe(true);
    expect(response.answeredCount).toBe(2);
    expect((response as any).score).toBeUndefined();
    expect(savedRow.score).toBe(1);
    expect(savedRow.points_earned).toBe(20);
    expect(savedRow.status).toBe('submitted');
  });

  it('rejects admin round creation if correctOptionId does not match any option', async () => {
    await expect(
      createAdminTriviaRound({
        title: 'Bad Round',
        closesAt: '2026-11-28T12:00:00Z',
        questions: [
          {
            prompt: 'Test?',
            options: ['Yes', 'No'],
            correctOptionId: 'Z',
          },
        ],
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it('listAdminTriviaRounds computes averageScore and filters by category (1A)', async () => {
    const rounds = [
      { id: 'r-1', title: 'Week 1', starts_at: '2026-12-03T09:00:00Z', status: 'closed' },
      { id: 'r-2', title: 'Week 2', starts_at: '2026-12-10T09:00:00Z', status: 'published' },
    ];
    const questions = [
      { id: 'q-1', round_id: 'r-1', sort_order: 0, category: 'MOVEMENT', prompt: 'Steps Q' },
      { id: 'q-2', round_id: 'r-2', sort_order: 0, category: 'RECOVERY', prompt: 'Sleep Q' },
    ];
    const submissions = [
      { round_id: 'r-1', status: 'submitted', score: 4 },
      { round_id: 'r-1', status: 'submitted', score: 2 },
      { round_id: 'r-1', status: 'draft', score: 0 },
      { round_id: 'r-2', status: 'submitted', score: 5 },
    ];

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: () => ({
            order: () => ({
              order: () => Promise.resolve({ data: rounds, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          select: () => ({
            in: () => ({
              order: () => Promise.resolve({ data: questions, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_submissions') {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: submissions, error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const allRounds = await listAdminTriviaRounds();
    expect(allRounds).toHaveLength(2);
    expect(allRounds[0]).toMatchObject({ id: 'r-1', participantCount: 2, draftCount: 1, averageScore: 3 });
    expect(allRounds[1]).toMatchObject({ id: 'r-2', participantCount: 1, draftCount: 0, averageScore: 5 });

    const recoveryOnly = await listAdminTriviaRounds({ category: 'recovery' });
    expect(recoveryOnly).toHaveLength(1);
    expect(recoveryOnly[0].id).toBe('r-2');
  });

  it('listAdminTriviaQuestions returns sorted flat history with category and search filters (1B)', async () => {
    const rounds = [
      {
        id: 'r-old',
        title: 'Week 1 Challenge',
        week_label: 'Week 1',
        week_number: 1,
        status: 'closed',
        starts_at: '2026-12-03T09:00:00.000Z',
      },
      {
        id: 'r-new',
        title: 'Week 2 Challenge',
        week_label: 'Week 2',
        week_number: 2,
        status: 'published',
        starts_at: '2026-12-10T09:00:00.000Z',
      },
    ];
    const questions = [
      {
        id: 'q-old-1',
        round_id: 'r-old',
        sort_order: 1,
        category: 'MOVEMENT',
        prompt: 'Daily step target?',
        options: [{ id: 'A', label: 'A', text: '10k' }, { id: 'B', label: 'B', text: '2k' }],
        correct_option_id: 'A',
        explanation: 'Walking daily helps endurance.',
      },
      {
        id: 'q-new-2',
        round_id: 'r-new',
        sort_order: 2,
        category: 'NUTRITION',
        prompt: 'Best hydration source?',
        options: [{ id: 'A', label: 'A', text: 'Water' }, { id: 'B', label: 'B', text: 'Soda' }],
        correct_option_id: 'A',
        explanation: 'Water replenishes electrolytes and endurance.',
      },
      {
        id: 'q-new-1',
        round_id: 'r-new',
        sort_order: 1,
        category: 'RECOVERY',
        prompt: 'Recommended sleep hours?',
        options: [{ id: 'A', label: 'A', text: '8h' }, { id: 'B', label: 'B', text: '3h' }],
        correct_option_id: 'A',
        explanation: 'Quality sleep aids recovery.',
      },
    ];

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: rounds, error: null }),
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          select: () => ({
            in: () => ({
              order: () => Promise.resolve({ data: questions, error: null }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const all = await listAdminTriviaQuestions();
    expect(all.total).toBe(3);
    expect(all.data.map((q) => q.id)).toEqual(['q-new-1', 'q-new-2', 'q-old-1']);
    expect(all.data[0]).toMatchObject({
      round_title: 'Week 2 Challenge',
      round_status: 'published',
      category: 'RECOVERY',
    });

    const searched = await listAdminTriviaQuestions({ search: 'endurance' });
    expect(searched.total).toBe(2);
    expect(searched.data.map((q) => q.id)).toEqual(['q-new-2', 'q-old-1']);

    const nutritionOnly = await listAdminTriviaQuestions({ category: 'nutrition' });
    expect(nutritionOnly.total).toBe(1);
    expect(nutritionOnly.data[0].id).toBe('q-new-2');
  });

  it('listAdminTriviaRoundParticipants returns submitted participants without email/phone PII (1C)', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { id: 'r-1' }, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          select: () => ({
            eq: () => Promise.resolve({ count: 5, error: null }),
          }),
        } as any;
      }
      if (table === 'trivia_submissions') {
        return {
          select: () => ({
            eq: () => ({
              eq: () =>
                Promise.resolve({
                  data: [
                    {
                      user_id: 'u-2',
                      score: 3,
                      points_earned: 60,
                      status: 'submitted',
                      submitted_at: '2026-12-06T15:00:00.000Z',
                    },
                    {
                      user_id: 'u-1',
                      score: 5,
                      points_earned: 100,
                      status: 'submitted',
                      submitted_at: '2026-12-06T14:22:00.000Z',
                    },
                  ],
                  error: null,
                }),
            }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            in: () =>
              Promise.resolve({
                data: [
                  { id: 'u-1', first_name: 'Jane', last_name: 'Doe', username: 'janedoe' },
                  { id: 'u-2', first_name: 'John', last_name: 'Smith', username: 'johnsmith' },
                ],
                error: null,
              }),
          }),
        } as any;
      }
      return {} as any;
    });

    const res = await listAdminTriviaRoundParticipants('r-1');
    expect(res).toEqual({
      total: 2,
      data: [
        {
          userId: 'u-1',
          displayName: 'Jane Doe',
          username: 'janedoe',
          score: 5,
          totalQuestions: 5,
          points: 100,
          status: 'submitted',
          submittedAt: '2026-12-06T14:22:00.000Z',
        },
        {
          userId: 'u-2',
          displayName: 'John Smith',
          username: 'johnsmith',
          score: 3,
          totalQuestions: 5,
          points: 60,
          status: 'submitted',
          submittedAt: '2026-12-06T15:00:00.000Z',
        },
      ],
    });
  });
});
