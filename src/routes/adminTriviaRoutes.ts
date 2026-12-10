/**
 * Admin Trivia Routes (Alias)
 *
 * Mirrors the admin endpoints from triviaRoutes.ts under /admin/trivia/rounds
 * to match the Admin Web Portal's /admin/* convention:
 * - POST /admin/trivia/rounds
 * - GET /admin/trivia/rounds
 * - GET /admin/trivia/rounds/:id
 * - PATCH /admin/trivia/rounds/:id
 * - DELETE /admin/trivia/rounds/:id
 */

import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import * as triviaController from '../controllers/triviaController';

const router = Router();

router.use(requireAuth);

router.post('/rounds', triviaController.createAdminRound);
router.get('/rounds', triviaController.listAdminRounds);
router.get('/questions', triviaController.listAdminQuestions);
router.get('/leaderboard', triviaController.getLeaderboard);
router.get('/rounds/:id/participants', triviaController.listAdminRoundParticipants);
router.delete('/rounds/:id/participants/:userId', triviaController.removeAdminRoundParticipant);
router.delete('/participants/:userId', triviaController.removeAdminParticipant);
router.get('/rounds/:id', triviaController.getAdminRoundById);
router.patch('/rounds/:id', triviaController.updateAdminRound);
router.delete('/rounds/:id', triviaController.deleteAdminRound);

export default router;
