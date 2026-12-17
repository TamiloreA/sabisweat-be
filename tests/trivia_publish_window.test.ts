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

  it('anchors starts_at to publish time and closes_at to +24h when creating a published round with a midnight date', async () => {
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
        startsAt: '2026-12-17T00:00:00.000Z',
        closesAt: '2026-12-18T00:00:00.000Z',
        status: 'published',
        questions: SAMPLE_QUESTIONS,
      },
      undefined,
      publishNow
    );

    expect(insertedRound.starts_at).toBe('2026-12-17T13:26:03.000Z');
    expect(insertedRound.closes_at).toBe('2026-12-18T13:26:03.000Z');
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
        startsAt: '2026-12-24T09:00:00.000Z',
        closesAt: '2026-12-25T09:00:00.000Z',
        status: 'published',
        questions: SAMPLE_QUESTIONS,
      },
      undefined,
      publishNow
    );

    expect(insertedRound.starts_at).toBe('2026-12-24T09:00:00.000Z');
    expect(insertedRound.closes_at).toBe('2026-12-25T09:00:00.000Z');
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
