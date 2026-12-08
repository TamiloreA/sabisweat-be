import { requireTriviaStudioKey } from '../src/routes/triviaStudioRoutes';
import * as triviaController from '../src/controllers/triviaController';
import * as triviaService from '../src/services/triviaService';

jest.mock('../src/services/triviaService', () => ({
  ...jest.requireActual('../src/services/triviaService'),
  createAdminTriviaRound: jest.fn(),
}));

function makeMockRes() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('Standalone Trivia Studio Guard & Round Creation', () => {
  const originalKey = process.env.TRIVIA_STUDIO_KEY;

  afterEach(() => {
    jest.clearAllMocks();
    if (originalKey === undefined) {
      delete process.env.TRIVIA_STUDIO_KEY;
    } else {
      process.env.TRIVIA_STUDIO_KEY = originalKey;
    }
  });

  it('returns 503 when TRIVIA_STUDIO_KEY is not configured', () => {
    delete process.env.TRIVIA_STUDIO_KEY;
    const req: any = { headers: {}, query: {} };
    const res = makeMockRes();
    const next = jest.fn();

    requireTriviaStudioKey(req, res, next);

    expect(res.statusCode).toBe(503);
    expect(res.body.success).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when access key is missing or invalid', () => {
    process.env.TRIVIA_STUDIO_KEY = 'sabi-secret-123';

    const missingRes = makeMockRes();
    const next1 = jest.fn();
    requireTriviaStudioKey({ headers: {}, query: {} } as any, missingRes, next1);
    expect(missingRes.statusCode).toBe(401);
    expect(next1).not.toHaveBeenCalled();

    const wrongRes = makeMockRes();
    const next2 = jest.fn();
    requireTriviaStudioKey(
      { headers: { 'x-trivia-key': 'wrong-key' }, query: {} } as any,
      wrongRes,
      next2
    );
    expect(wrongRes.statusCode).toBe(401);
    expect(next2).not.toHaveBeenCalled();
  });

  it('authorizes valid key via x-trivia-key header and ?key= query param', () => {
    process.env.TRIVIA_STUDIO_KEY = 'sabi-secret-123';

    const res1 = makeMockRes();
    const next1 = jest.fn();
    requireTriviaStudioKey(
      { headers: { 'x-trivia-key': 'sabi-secret-123' }, query: {} } as any,
      res1,
      next1
    );
    expect(next1).toHaveBeenCalledTimes(1);

    const res2 = makeMockRes();
    const next2 = jest.fn();
    requireTriviaStudioKey(
      { headers: {}, query: { key: 'sabi-secret-123' } } as any,
      res2,
      next2
    );
    expect(next2).toHaveBeenCalledTimes(1);
  });

  it('creates a trivia round cleanly without req.user via createAdminRound', async () => {
    (triviaService.createAdminTriviaRound as jest.Mock).mockResolvedValue({
      id: 'round-uuid-1',
      title: 'Move your mind.',
      status: 'published',
      questions: [{ id: 'q-1', prompt: 'Sample?' }],
    });

    const payload = {
      title: 'Move your mind.',
      subtitle: 'A little knowledge. A stronger community.',
      startsAt: '2026-12-10T09:00:00.000Z',
      closesAt: '2026-12-11T09:00:00.000Z',
      pointsPerQuestion: 20,
      status: 'published',
      questions: [
        {
          category: 'MOVEMENT',
          prompt: 'Sample?',
          options: [
            { id: 'A', label: 'A', text: 'One' },
            { id: 'B', label: 'B', text: 'Two' },
          ],
          correctOptionId: 'A',
          explanation: 'Because one.',
        },
      ],
    };

    const req: any = { body: payload };
    const res = makeMockRes();
    const next = jest.fn();

    await triviaController.createAdminRound(req, res, next);

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.id).toBe('round-uuid-1');
    expect(triviaService.createAdminTriviaRound).toHaveBeenCalledWith(payload, undefined);
    expect(next).not.toHaveBeenCalled();
  });
});
