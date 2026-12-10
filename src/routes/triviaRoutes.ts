import { Router } from 'express';
import { optionalAuth, requireAuth } from '../middleware/auth';
import * as triviaController from '../controllers/triviaController';

const router = Router();

/**
 * @openapi
 * /trivia/leaderboard:
 *   get:
 *     summary: Get Weekly Trivia leaderboard (public or authenticated)
 *     description: >
 *       Returns trivia standings scoped by `week` (latest or specific `roundId`),
 *       `month` (calendar month cumulative standings via optional `month=YYYY-MM`),
 *       or `all_time` (cumulative across all closed rounds).
 *       When a Bearer token is supplied, `currentUserEntry` and `isCurrentUser` are populated.
 *     tags: [Trivia]
 *     parameters:
 *       - in: query
 *         name: scope
 *         schema:
 *           type: string
 *           enum: [week, month, all_time]
 *           default: week
 *       - in: query
 *         name: roundId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Optional round UUID when `scope=week`
 *       - in: query
 *         name: month
 *         schema:
 *           type: string
 *           example: "2026-12"
 *         description: Optional `YYYY-MM` month filter when `scope=month` (defaults to current UTC month)
 *     responses:
 *       200:
 *         description: Leaderboard standings
 */
router.get('/leaderboard', optionalAuth, triviaController.getLeaderboard);

router.use(requireAuth);

// ─── Member endpoints (News tab Weekly Trivia) ──────────────────────────────

/**
 * @openapi
 * /trivia/overview:
 *   get:
 *     summary: Get Weekly Trivia overview for the current user
 *     description: Returns the current round, previous round, and full archive of closed past rounds (`pastRounds`) for the News tab banner and Weekly Trivia screen.
 *     tags: [Trivia]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Trivia overview loaded
 *       401:
 *         description: Missing or invalid bearer token
 */
router.get('/overview', triviaController.getOverview);

/**
 * @openapi
 * /trivia/rounds/{id}:
 *   get:
 *     summary: Get trivia round questions (answers hidden) and user draft
 *     tags: [Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Round detail with questions and saved draft answers
 *       404:
 *         description: Trivia round not found
 */
router.get('/rounds/:id', triviaController.getRoundDetail);

/**
 * @openapi
 * /trivia/rounds/{id}/draft:
 *   put:
 *     summary: Save in-progress trivia draft answers
 *     tags: [Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [answers]
 *             properties:
 *               answers:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *                 example: { "question-uuid-1": "B", "question-uuid-2": "A" }
 *     responses:
 *       200:
 *         description: Draft saved
 *       400:
 *         description: Invalid payload or round already closed/submitted
 */
router.put('/rounds/:id/draft', triviaController.saveDraft);

/**
 * @openapi
 * /trivia/rounds/{id}/submit:
 *   post:
 *     summary: Submit final answers for an open trivia round
 *     tags: [Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [answers]
 *             properties:
 *               answers:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *                 example: { "question-uuid-1": "B", "question-uuid-2": "A" }
 *     responses:
 *       200:
 *         description: Answers submitted and locked until round closes
 *       400:
 *         description: Missing answers or round already closed
 */
router.post('/rounds/:id/submit', triviaController.submitAnswers);

/**
 * @openapi
 * /trivia/rounds/{id}/notify:
 *   patch:
 *     summary: Toggle push notification when round results unlock
 *     tags: [Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [notifyOnResults]
 *             properties:
 *               notifyOnResults:
 *                 type: boolean
 *                 example: true
 *     responses:
 *       200:
 *         description: Notification preference updated
 */
router.patch('/rounds/:id/notify', triviaController.toggleNotify);

/**
 * @openapi
 * /trivia/rounds/{id}/results:
 *   get:
 *     summary: Get unlocked trivia results, correct answers, explanations, and rank
 *     tags: [Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Round results and answer review (locked if round is still open)
 *       404:
 *         description: Trivia round not found
 */
router.get('/rounds/:id/results', triviaController.getResults);

// ─── Admin portal endpoints (upload & manage weekly trivia rounds) ──────────

/**
 * @openapi
 * /trivia/admin/rounds:
 *   post:
 *     summary: Create a Weekly Trivia round with questions (Admin)
 *     description: >
 *       Creates a trivia round and all its questions in a single request.
 *       Also available at the alias `POST /admin/trivia/rounds`.
 *       If `weekLabel` and `weekNumber` are omitted, they are automatically derived from `startsAt`
 *       using monthly week numbering (restarting at Week 1 every calendar month, e.g. `Week 1 · Thur 3 Dec`).
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminCreateTriviaRoundRequest'
 *           example:
 *             title: "Move your mind."
 *             subtitle: "A little knowledge. A stronger community."
 *             startsAt: "2026-12-03T00:00:00.000Z"
 *             closesAt: "2026-12-04T00:00:00.000Z"
 *             durationHours: 24
 *             pointsPerQuestion: 20
 *             status: "published"
 *             questions:
 *               - category: "MOVEMENT"
 *                 prompt: "How many minutes of moderate aerobic activity per week does the WHO recommend for adults?"
 *                 options:
 *                   - id: "A"
 *                     label: "A"
 *                     text: "60 minutes"
 *                   - id: "B"
 *                     label: "B"
 *                     text: "150 minutes"
 *                   - id: "C"
 *                     label: "C"
 *                     text: "300 minutes"
 *                   - id: "D"
 *                     label: "D"
 *                     text: "45 minutes"
 *                 correctOptionId: "B"
 *                 explanation: "The WHO recommends at least 150 to 300 minutes of moderate-intensity aerobic activity each week."
 *               - category: "RECOVERY"
 *                 prompt: "Which habit best supports muscle recovery after a long walk or run?"
 *                 options:
 *                   - id: "A"
 *                     label: "A"
 *                     text: "Skipping sleep"
 *                   - id: "B"
 *                     label: "B"
 *                     text: "Hydration, protein, and quality sleep"
 *                   - id: "C"
 *                     label: "C"
 *                     text: "Avoiding water for 6 hours"
 *                   - id: "D"
 *                     label: "D"
 *                     text: "Sprinting immediately afterwards"
 *                 correctOptionId: "B"
 *                 explanation: "Hydration, adequate protein, and 7 to 9 hours of sleep drive muscle repair and recovery."
 *     responses:
 *       201:
 *         description: Trivia round and questions created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/AdminTriviaRoundResponse'
 *       400:
 *         description: Validation error (missing title/questions, invalid timestamps, closesAt <= startsAt, or invalid correctOptionId)
 *       401:
 *         description: Missing or invalid bearer token
 */
router.post('/admin/rounds', triviaController.createAdminRound);

/**
 * @openapi
 * /trivia/admin/rounds:
 *   get:
 *     summary: List all Weekly Trivia rounds with questions and participant counts (Admin)
 *     description: >
 *       Returns all trivia rounds ordered by `starts_at` descending, including full questions
 *       (with `correct_option_id` and `explanation`) and `participantCount`.
 *       Also available at the alias `GET /admin/trivia/rounds`.
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [all, draft, published, closed, archived]
 *           default: all
 *         description: Optional filter by round status
 *       - in: query
 *         name: month
 *         schema:
 *           type: string
 *           example: "2026-12"
 *         description: Optional `YYYY-MM` filter matching round `starts_at` month
 *       - in: query
 *         name: category
 *         schema:
 *           type: string
 *           example: "MOVEMENT"
 *         description: Optional case-insensitive question category filter (e.g. MOVEMENT, RECOVERY, NUTRITION)
 *     responses:
 *       200:
 *         description: List of trivia rounds
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/AdminTriviaRoundResponse'
 *       400:
 *         description: Invalid status filter
 *       401:
 *         description: Missing or invalid bearer token
 */
router.get('/admin/rounds', triviaController.listAdminRounds);

/**
 * @openapi
 * /trivia/admin/questions:
 *   get:
 *     summary: List historical Weekly Trivia questions across all rounds (Admin)
 *     description: >
 *       Returns a flat list of trivia questions sorted by `starts_at DESC, sort_order ASC`
 *       with parent round metadata and optional `category`, `search`, and `status` filters.
 *       Also available at `GET /admin/trivia/questions`.
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: category
 *         schema:
 *           type: string
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [all, draft, published, closed, archived]
 *     responses:
 *       200:
 *         description: Flat list of historical trivia questions
 */
router.get('/admin/questions', triviaController.listAdminQuestions);

/**
 * @openapi
 * /trivia/admin/rounds/{id}/participants:
 *   get:
 *     summary: List submitted participants for a Weekly Trivia round (Admin)
 *     description: >
 *       Returns participants who submitted answers for the round ordered by points and score descending.
 *       Does not expose email or phone PII. Also available at `GET /admin/trivia/rounds/{id}/participants`.
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Round participants list
 *       404:
 *         description: Trivia round not found
 */
router.get('/admin/rounds/:id/participants', triviaController.listAdminRoundParticipants);

/**
 * @openapi
 * /trivia/admin/rounds/{id}:
 *   get:
 *     summary: Get a single Weekly Trivia round by ID with stats (Admin)
 *     description: >
 *       Returns a single trivia round with all ordered questions, `participantCount`, `draftCount`,
 *       and `averageScore`. Also available at `GET /admin/trivia/rounds/{id}`.
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Trivia round UUID
 *     responses:
 *       200:
 *         description: Single trivia round with questions and participation metrics
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/AdminTriviaRoundResponse'
 *       401:
 *         description: Missing or invalid bearer token
 *       404:
 *         description: Trivia round not found
 */
router.get('/admin/rounds/:id', triviaController.getAdminRoundById);

/**
 * @openapi
 * /trivia/admin/rounds/{id}:
 *   patch:
 *     summary: Update a Weekly Trivia round and optionally replace its questions (Admin)
 *     description: >
 *       Partially updates round metadata, schedule, or status. If `questions` is included,
 *       it replaces all questions for the round. Updating `startsAt` without an explicit `weekLabel`
 *       or `weekNumber` automatically refreshes them using monthly week numbering.
 *       Also available at `PATCH /admin/trivia/rounds/{id}`.
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Trivia round UUID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminUpdateTriviaRoundRequest'
 *     responses:
 *       200:
 *         description: Trivia round updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/AdminTriviaRoundResponse'
 *       400:
 *         description: Validation error (invalid dates, closesAt <= startsAt, invalid status, or invalid questions)
 *       401:
 *         description: Missing or invalid bearer token
 *       404:
 *         description: Trivia round not found
 */
router.patch('/admin/rounds/:id', triviaController.updateAdminRound);

/**
 * @openapi
 * /trivia/admin/rounds/{id}:
 *   delete:
 *     summary: Delete a Weekly Trivia round by ID (Admin)
 *     description: >
 *       Permanently deletes a trivia round (and cascades its questions and submissions).
 *       Also available at `DELETE /admin/trivia/rounds/{id}`.
 *     tags: [Admin Trivia]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Trivia round UUID
 *     responses:
 *       200:
 *         description: Trivia round deleted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                       format: uuid
 *                     deleted:
 *                       type: boolean
 *                       example: true
 *       401:
 *         description: Missing or invalid bearer token
 *       404:
 *         description: Trivia round not found
 */
router.delete('/admin/rounds/:id', triviaController.deleteAdminRound);
router.delete('/admin/rounds/:id/participants/:userId', triviaController.removeAdminRoundParticipant);
router.delete('/admin/participants/:userId', triviaController.removeAdminParticipant);

export default router;
