import { Router } from 'express';
import { optionalAuth } from '../middleware/auth';
import * as triviaController from '../controllers/triviaController';

/**
 * Public Content Studio Trivia Routes (/trivia/public/*)
 *
 * Mirrors /trivia/admin/* without requiring an Admin JWT so the temporary
 * Admin Web Content Studio (/studio) can manage Weekly Trivia rounds and
 * view question history + leaderboard immediately.
 */
const router = Router();

router.get('/rounds', triviaController.listAdminRounds);
router.post('/rounds', triviaController.createAdminRound);
router.get('/rounds/:id', triviaController.getAdminRoundById);
router.patch('/rounds/:id', triviaController.updateAdminRound);
router.delete('/rounds/:id', triviaController.deleteAdminRound);
router.get('/rounds/:id/participants', triviaController.listAdminRoundParticipants);
router.delete('/rounds/:id/participants/:userId', triviaController.removeAdminRoundParticipant);
router.delete('/participants/:userId', triviaController.removeAdminParticipant);
router.get('/questions', triviaController.listAdminQuestions);
router.get('/leaderboard', optionalAuth, triviaController.getLeaderboard);

export default router;
