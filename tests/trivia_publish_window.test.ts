import { supabase } from '../src/config/database';
import * as triviaService from '../src/services/triviaService';

const SAMPLE_QUESTIONS = [
  {
    category: 'NUTRITION',
    prompt: 'How many calories are in one gram of fat?',
    options: [
      { id: 'A', text: '9' },
      { id: 'B', text: '4' },
    ],
    correctOptionId: 'A',
    explanation: 'Fat provides 9 calories per gram.',
  },
];

describe('Trivia 24-hour window starts from publish time', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('stores and preserves exact admin-chosen startsAt, closesAt, and calculated durationHours on create', async () => {
    const publishNow = new Date('2026-12-21T09:15:00.000Z');
    let insertedRound: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          insert: jest.fn((payload: any) => {
            insertedRound = payload;
            return {
              select: jest.fn(() => ({
                single: jest.fn().mockResolvedValue({
                  data: { id: 'round-new', ...payload },
                  error: null,
                }),
              })),
            };
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          insert: jest.fn((rows: any[]) => ({
            select: jest.fn(() => ({
              order: jest.fn().mockResolvedValue({ data: rows, error: null }),
            })),
          })),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await triviaService.createAdminTriviaRound(
      {
        title: 'Food for Thought',
        startsAt: '2026-12-21T08:00:00.000Z',
        closesAt: '2026-12-22T20:00:00.000Z',
        durationHours: 24,
        status: 'published',
        questions: SAMPLE_QUESTIONS,
      },
      undefined,
      publishNow
    );

    expect(insertedRound.starts_at).toBe('2026-12-21T08:00:00.000Z');
    expect(insertedRound.closes_at).toBe('2026-12-22T20:00:00.000Z');
    expect(insertedRound.duration_hours).toBe(36);
  });

  it('defaults starts_at to publish time when startsAt is omitted on create', async () => {
    const publishNow = new Date('2026-12-21T09:15:00.000Z');
    let insertedRound: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          insert: jest.fn((payload: any) => {
            insertedRound = payload;
            return {
              select: jest.fn(() => ({
                single: jest.fn().mockResolvedValue({
                  data: { id: 'round-now', ...payload },
                  error: null,
                }),
              })),
            };
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          insert: jest.fn((rows: any[]) => ({
            select: jest.fn(() => ({
              order: jest.fn().mockResolvedValue({ data: rows, error: null }),
            })),
          })),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await triviaService.createAdminTriviaRound(
      {
        title: 'Instant Publish',
        closesAt: '',
        durationHours: 24,
        status: 'published',
        questions: SAMPLE_QUESTIONS,
      } as any,
      undefined,
      publishNow
    );

    expect(insertedRound.starts_at).toBe('2026-12-21T09:15:00.000Z');
    expect(insertedRound.closes_at).toBe('2026-12-22T09:15:00.000Z');
    expect(insertedRound.duration_hours).toBe(24);
  });

  it('preserves an explicitly scheduled future startsAt/closesAt window', async () => {
    const publishNow = new Date('2026-12-17T13:26:03.000Z');
    let insertedRound: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          insert: jest.fn((payload: any) => {
            insertedRound = payload;
            return {
              select: jest.fn(() => ({
                single: jest.fn().mockResolvedValue({
                  data: { id: 'round-future', ...payload },
                  error: null,
                }),
              })),
            };
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          insert: jest.fn((rows: any[]) => ({
            select: jest.fn(() => ({
              order: jest.fn().mockResolvedValue({ data: rows, error: null }),
            })),
          })),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await triviaService.createAdminTriviaRound(
      {
        title: 'Next Week Trivia',
        startsAt: '2026-12-24T08:00:00.000Z',
        closesAt: '2026-12-25T08:00:00.000Z',
        status: 'published',
        questions: SAMPLE_QUESTIONS,
      },
      undefined,
      publishNow
    );

    expect(insertedRound.starts_at).toBe('2026-12-24T08:00:00.000Z');
    expect(insertedRound.closes_at).toBe('2026-12-25T08:00:00.000Z');
    expect(insertedRound.duration_hours).toBe(24);
  });

  it('respects explicit startsAt/closesAt when publishing or editing a round and recalculates duration_hours', async () => {
    const editNow = new Date('2026-12-21T10:00:00.000Z');
    let updatedPatch: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(() => ({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: 'round-draft',
                  status: 'draft',
                  starts_at: '2026-12-21T00:00:00.000Z',
                  closes_at: '2026-12-22T00:00:00.000Z',
                  duration_hours: 24,
                },
                error: null,
              }),
            })),
          })),
          update: jest.fn((patch: any) => {
            updatedPatch = patch;
            return {
              eq: jest.fn(() => ({
                select: jest.fn(() => ({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'round-draft', ...patch },
                    error: null,
                  }),
                })),
              })),
            };
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await triviaService.updateAdminTriviaRound(
      'round-draft',
      {
        status: 'published',
        startsAt: '2026-12-21T08:00:00.000Z',
        closesAt: '2026-12-23T08:00:00.000Z',
      },
      editNow
    );

    expect(updatedPatch.starts_at).toBe('2026-12-21T08:00:00.000Z');
    expect(updatedPatch.closes_at).toBe('2026-12-23T08:00:00.000Z');
    expect(updatedPatch.duration_hours).toBe(48);
  });

  it('returns nearest future scheduled published round in getTriviaOverview and blocks early submission until startsAt', async () => {
    const beforeStart = new Date('2026-12-21T07:45:00.000Z');
    const scheduledRound = {
      id: 'round-next',
      title: 'Upcoming Morning Trivia',
      subtitle: 'Opens at 9:00 AM WAT',
      week_label: 'Week 3',
      week_number: 3,
      duration_hours: 24,
      points_per_question: 20,
      starts_at: '2026-12-21T08:00:00.000Z',
      closes_at: '2026-12-22T08:00:00.000Z',
      status: 'published',
    };
    const closedRound = {
      id: 'round-prev',
      title: 'Last Week Trivia',
      subtitle: '',
      week_label: 'Week 2',
      week_number: 2,
      duration_hours: 24,
      points_per_question: 20,
      starts_at: '2026-12-14T08:00:00.000Z',
      closes_at: '2026-12-15T08:00:00.000Z',
      status: 'published',
    };

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: () => ({
            in: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: [scheduledRound, closedRound], error: null }),
              }),
            }),
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: scheduledRound, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'trivia_questions') {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [{ id: 'q-1', round_id: 'round-next' }], error: null }),
          }),
        } as any;
      }
      if (table === 'trivia_submissions') {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [], error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const overview = await triviaService.getTriviaOverview('user-1', beforeStart);
    expect(overview.currentRound?.id).toBe('round-next');
    expect(overview.currentRound?.startsAt).toBe('2026-12-21T08:00:00.000Z');
    expect(overview.previousRound?.id).toBe('round-prev');
    expect(overview.pastRounds?.map((r) => r.id)).toEqual(['round-prev']);

    await expect(
      triviaService.submitTriviaAnswers('round-next', 'user-1', { 'q-1': 'A' }, beforeStart)
    ).rejects.toMatchObject({ status: 400, message: 'This trivia round has not opened yet' });
  });

  it('starts a fresh 24h window when publishing a draft round via updateAdminTriviaRound', async () => {
    const publishNow = new Date('2026-12-17T14:00:00.000Z');
    let updatedPatch: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(() => ({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: 'round-draft',
                  status: 'draft',
                  starts_at: '2026-12-17T00:00:00.000Z',
                  closes_at: '2026-12-18T00:00:00.000Z',
                  duration_hours: 24,
                },
                error: null,
              }),
            })),
          })),
          update: jest.fn((patch: any) => {
            updatedPatch = patch;
            return {
              eq: jest.fn(() => ({
                select: jest.fn(() => ({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'round-draft', ...patch },
                    error: null,
                  }),
                })),
              })),
            };
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await triviaService.updateAdminTriviaRound(
      'round-draft',
      { status: 'published' },
      publishNow
    );

    expect(updatedPatch.starts_at).toBe('2026-12-17T14:00:00.000Z');
    expect(updatedPatch.closes_at).toBe('2026-12-18T14:00:00.000Z');
    expect(updatedPatch.duration_hours).toBe(24);
  });

  it('does not reset the active window when editing an already-published round title', async () => {
    const editNow = new Date('2026-12-17T18:00:00.000Z');
    let updatedPatch: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'trivia_rounds') {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(() => ({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: 'round-live',
                  status: 'published',
                  starts_at: '2026-12-17T13:26:03.000Z',
                  closes_at: '2026-12-18T13:26:03.000Z',
                  duration_hours: 24,
                },
                error: null,
              }),
            })),
          })),
          update: jest.fn((patch: any) => {
            updatedPatch = patch;
            return {
              eq: jest.fn(() => ({
                select: jest.fn(() => ({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'round-live', ...patch },
                    error: null,
                  }),
                })),
              })),
            };
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await triviaService.updateAdminTriviaRound(
      'round-live',
      { title: 'Food for Thought (Edited)' },
      editNow
    );

    expect(updatedPatch.starts_at).toBeUndefined();
    expect(updatedPatch.closes_at).toBeUndefined();
    expect(updatedPatch.title).toBe('Food for Thought (Edited)');
  });
});
