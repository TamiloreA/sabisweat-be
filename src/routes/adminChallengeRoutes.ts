/**
 * Admin Challenge Routes
 *
 * Router for Admin Web Portal challenge endpoints:
 * - POST /admin/challenges
 * - GET /admin/challenges/overview
 * - GET /admin/challenges/:id
 * - PATCH /admin/challenges/:id/featured
 * - PATCH /admin/challenges/:id
 * - DELETE /admin/challenges/:id
 */

import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  createAdminChallenge,
  getAdminChallengeOverview,
  getAdminChallengeById,
  updateAdminChallenge,
  updateAdminChallengeFeatured,
  deleteAdminChallenge,
  drawAdminChallengeWinner,
} from '../controllers/adminChallengeController';

const router = Router();

router.use(requireAuth, requireAdmin);

/**
 * @openapi
 * /admin/challenges:
 *   post:
 *     summary: Create an official admin challenge
 *     description: >
 *       Creates a new challenge from the Admin Web Portal. Supports all challenge formats
 *       (`daily_step`, `steps_goal`, `most_steps`, or legacy `steps`), prize draw metadata,
 *       rules and goals arrays, reward/badge IDs, capacity limits, visibility settings,
 *       optional co-host clubs, and automatic Supabase Storage uploads for base64 hero/card images.
 *       Defaults to `isOfficial: true`, `creatorType: "sabi_sweat"`, and `hostName: "Sabi Sweat"`.
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminCreateChallengeRequest'
 *           examples:
 *             dailyStepWithPrizeDraw:
 *               summary: Daily step streak challenge with prize draw
 *               value:
 *                 title: "Lagos 10K Daily Streak"
 *                 subtitle: "Hit 10,000 steps every day for 7 days"
 *                 description: "Complete 10,000 steps daily for 7 consecutive days to qualify for the prize draw."
 *                 goalType: "daily_step"
 *                 goalValue: 10000
 *                 startAt: "2026-12-01T00:00:00.000Z"
 *                 endAt: "2026-12-07T23:59:59.000Z"
 *                 rewardText: "₦100,000 Prize Draw + Exclusive Badge"
 *                 rewardId: "badge_lagos_december"
 *                 rules:
 *                   - "Record at least 10,000 steps every day"
 *                   - "Steps must sync through the Sabi Sweat app"
 *                 goals:
 *                   - "10,000 steps daily for 7 days"
 *                 sponsorText: "Sponsored by Sabi Sweat"
 *                 cityTag: "Lagos"
 *                 country: "Nigeria"
 *                 region: "Lagos"
 *                 maxParticipants: 500
 *                 whoCanJoin: "everyone"
 *                 leaderboardVisibility: "public"
 *                 isOfficial: true
 *                 creatorType: "sabi_sweat"
 *                 hostName: "Sabi Sweat"
 *                 hasPrizeDraw: true
 *                 prizeAmount: 100000
 *                 prizeCurrency: "NGN"
 *             mostStepsRace:
 *               summary: Most-steps leaderboard race (goalValue optional / 0)
 *               value:
 *                 title: "December Step Showdown"
 *                 subtitle: "Log the highest step count by month end"
 *                 goalType: "most_steps"
 *                 goalValue: 0
 *                 startAt: "2026-12-01T00:00:00.000Z"
 *                 endAt: "2026-12-31T23:59:59.000Z"
 *                 rewardText: "Top 3 Win Sabi Sweat Merch"
 *                 cityTag: "London"
 *                 country: "United Kingdom"
 *                 region: "London"
 *                 hasPrizeDraw: false
 *     responses:
 *       201:
 *         description: Challenge created successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminChallengeItem'
 *       400:
 *         description: Validation error (missing required fields, invalid dates, or invalid enum values)
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Specified host or co-host club is not approved
 *       404:
 *         description: Specified host or co-host club not found
 */
router.post('/', requireAuth, createAdminChallenge);

/**
 * @openapi
 * /admin/challenges/overview:
 *   get:
 *     summary: List challenges for Admin Portal overview (paginated)
 *     description: Returns paginated challenges ordered by `start_at` descending, with optional filtering by lifecycle status, region/city/country, and goal type.
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: 1-based page index
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 10
 *         description: Number of challenges per page
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [all, active, upcoming, active_or_upcoming, open, past, ended]
 *           default: all
 *         description: Filter by challenge schedule status (`active_or_upcoming` returns all challenges eligible to be featured)
 *       - in: query
 *         name: featured
 *         schema:
 *           type: string
 *           enum: [all, true, false]
 *           default: all
 *         description: Optional filter by admin-featured flag
 *       - in: query
 *         name: region
 *         schema:
 *           type: string
 *           example: Lagos
 *         description: Case-insensitive filter matching region, cityTag, or country (pass `all` to disable)
 *       - in: query
 *         name: goalType
 *         schema:
 *           type: string
 *           enum: [all, daily_step, steps_goal, most_steps, steps]
 *           default: all
 *         description: Optional filter by challenge goal type
 *     responses:
 *       200:
 *         description: Paginated admin challenges list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminChallengeOverviewResponse'
 *       401:
 *         description: Missing or invalid bearer token
 */
router.get('/overview', requireAuth, getAdminChallengeOverview);

/**
 * @openapi
 * /admin/challenges/{id}:
 *   get:
 *     summary: Get a single challenge by ID (Admin)
 *     description: Returns the full database challenge record by UUID for editing in the Admin Web Portal.
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Challenge UUID
 *     responses:
 *       200:
 *         description: Full challenge record
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       401:
 *         description: Missing or invalid bearer token
 *       404:
 *         description: Challenge not found
 */
router.get('/:id', requireAuth, getAdminChallengeById);

/**
 * @openapi
 * /admin/challenges/{id}/featured:
 *   patch:
 *     summary: Toggle featured state for a challenge (Admin)
 *     description: >
 *       Marks or unmarks a challenge as featured on the mobile Discover tab.
 *       Only active or upcoming challenges (`endAt > now`) can be set to `isFeatured: true`.
 *       Unfeaturing (`isFeatured: false`) is allowed for any challenge.
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Challenge UUID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [isFeatured]
 *             properties:
 *               isFeatured:
 *                 type: boolean
 *                 example: true
 *     responses:
 *       200:
 *         description: Featured state updated
 *       400:
 *         description: Invalid payload or attempt to feature an ended challenge
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: Challenge not found
 */
router.patch('/:id/featured', requireAuth, updateAdminChallengeFeatured);

/**
 * @openapi
 * /admin/challenges/{id}:
 *   patch:
 *     summary: Update an existing challenge (Admin)
 *     description: >
 *       Partially updates a challenge by UUID. Supports updating any challenge field including
 *       `goalType`, `goalValue`, `rewardId`, `rules`, `goals`, `sponsorText`, `country`, `region`,
 *       `maxParticipants`, `whoCanJoin`, `leaderboardVisibility`, `hostName`, `coHostClubId`,
 *       prize draw settings, and base64 or URL hero/card images.
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Challenge UUID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminUpdateChallengeRequest'
 *     responses:
 *       200:
 *         description: Updated challenge record
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       400:
 *         description: Validation error (invalid enum, array, or date range)
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Specified co-host club is not approved
 *       404:
 *         description: Challenge or co-host club not found
 */
router.patch('/:id', requireAuth, updateAdminChallenge);

/**
 * @openapi
 * /admin/challenges/{id}:
 *   delete:
 *     summary: Delete a challenge by ID (Admin)
 *     description: Permanently deletes a challenge record by UUID.
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Challenge UUID
 *     responses:
 *       200:
 *         description: Challenge deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Challenge deleted successfully
 *       401:
 *         description: Missing or invalid bearer token
 *       404:
 *         description: Challenge not found
 */
router.delete('/:id', requireAuth, deleteAdminChallenge);

/**
 * @openapi
 * /admin/challenges/{id}/draw-winner:
 *   post:
 *     summary: Trigger or verify winner draw for a completed prize-draw challenge (Admin)
 *     tags: [Admin Challenges]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Challenge UUID or 8-character shortId
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               allowDuringVerification:
 *                 type: boolean
 *                 default: false
 *     responses:
 *       200:
 *         description: Winner selected (or previously locked winner returned idempotently)
 *       400:
 *         description: Challenge ineligible or still active / verifying without override
 *       404:
 *         description: Challenge not found
 */
router.post('/:id/draw-winner', requireAuth, drawAdminChallengeWinner);

export default router;

