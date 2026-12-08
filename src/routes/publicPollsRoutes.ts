import { Router } from 'express';
import * as publicPollsController from '../controllers/publicPollsController';

/**
 * Public Content Studio Official Community Polls Routes (/polls/public*)
 *
 * Manages official Sabi Sweat polls backed by `public.news` (`kind = 'poll'`),
 * `news_poll_options`, and `news_poll_votes` so created polls immediately surface
 * as green Official Sabi Sweat Poll cards on the mobile app.
 */
const router = Router();

router.get('/', publicPollsController.listPublicPolls);
router.post('/', publicPollsController.createPublicPoll);
router.patch('/:id/close', publicPollsController.closePublicPoll);
router.delete('/:id', publicPollsController.deletePublicPoll);

export default router;
