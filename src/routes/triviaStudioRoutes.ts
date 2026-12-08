import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import * as triviaController from '../controllers/triviaController';

const router = Router();

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Still run timingSafeEqual on equal-length dummy buffers to avoid early-return timing signal
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Lightweight shared-passcode guard for the standalone Trivia Studio web app.
 * No user login required — set TRIVIA_STUDIO_KEY in the backend environment
 * and send it via `x-trivia-key` header (or `?key=` query param).
 */
export function requireTriviaStudioKey(req: Request, res: Response, next: NextFunction): void {
  const expectedKey = process.env.TRIVIA_STUDIO_KEY?.trim();
  if (!expectedKey) {
    res.status(503).json({
      success: false,
      message: 'Trivia Studio is not configured on this server (missing TRIVIA_STUDIO_KEY).',
    });
    return;
  }

  const headerKey = typeof req.headers['x-trivia-key'] === 'string' ? req.headers['x-trivia-key'].trim() : '';
  const queryKey = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  const providedKey = headerKey || queryKey;

  if (!providedKey || !safeCompare(providedKey, expectedKey)) {
    res.status(401).json({
      success: false,
      message: 'Invalid or missing Trivia Studio access key.',
    });
    return;
  }

  next();
}

router.use(requireTriviaStudioKey);

/**
 * GET /trivia/studio/verify
 * Verifies the shared access key before unlocking the Trivia Studio UI.
 */
router.get('/verify', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    data: { valid: true },
  });
});

/**
 * POST /trivia/studio/rounds
 * Creates a new Weekly Trivia round + questions (draft or published) via the standalone Trivia Studio.
 */
router.post('/rounds', triviaController.createAdminRound);

export default router;
