/**
 * Admin User Routes
 *
 * Router for Admin Web Dashboard user details & metric adjustments:
 * - GET  /admin/debug/users/:userId
 * - POST /admin/debug/users/:userId/adjust
 */

import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  getAdminUserById,
  adjustUserMetrics,
} from '../controllers/adminUserController';

const router = Router();

router.use(requireAuth, requireAdmin);

/**
 * @openapi
 * /admin/debug/users/{userId}:
 *   get:
 *     summary: Get full user details for Admin Active Users modal
 *     description: >
 *       Returns Supabase Auth metadata, profile details, aggregated step/distance/streak/coin
 *       metrics, challenge performance, reward redemption history, daily step heatmap, and
 *       activity timeline for a single user.
 *     tags: [Admin Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: User UUID
 *     responses:
 *       200:
 *         description: Full user details payload
 *       400:
 *         description: Missing or invalid userId
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: User not found
 */
router.get('/:userId', getAdminUserById);

/**
 * @openapi
 * /admin/debug/users/{userId}/adjust:
 *   post:
 *     summary: Adjust a user's steps and/or coins balance
 *     description: >
 *       Adds or removes steps for a specific date (`daily_steps`) and/or adds or removes
 *       Sabi Coins via the points ledger (`points_transactions` + `profiles.points_balance`),
 *       and invalidates the admin analytics overview cache.
 *     tags: [Admin Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: User UUID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               day:
 *                 type: string
 *                 example: '2026-12-03'
 *               stepsAction:
 *                 type: string
 *                 enum: [add, remove]
 *               steps:
 *                 type: integer
 *                 minimum: 1
 *               coinsAction:
 *                 type: string
 *                 enum: [add, remove]
 *               coins:
 *                 type: integer
 *                 minimum: 1
 *               reason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Applied adjustments and updated balances
 *       400:
 *         description: Invalid payload
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: User not found
 */
router.post('/:userId/adjust', adjustUserMetrics);

export default router;
