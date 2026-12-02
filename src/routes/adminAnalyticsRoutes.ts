/**
 * Admin Analytics Routes
 *
 * Router for Admin Web Dashboard analytics & stat cards:
 * - GET /admin/debug/analytics/overview
 * - GET /admin/debug/analytics/community-activity
 */

import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  getAnalyticsOverview,
  getCommunityActivity,
} from '../controllers/adminAnalyticsController';

const router = Router();

router.use(requireAuth, requireAdmin);

/**
 * @openapi
 * /admin/debug/analytics/overview:
 *   get:
 *     summary: Get Admin Dashboard overview stat cards and Active Users table
 *     description: >
 *       Aggregates platform-wide user counts, 30-day new users, average steps per user,
 *       total logged steps, total Sabi Coins earned, month-over-month deltas, regional user
 *       distribution, and the Active Users table from live Supabase tables (`profiles`,
 *       `daily_steps`, and `points_transactions`).
 *     tags: [Admin Analytics]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: region
 *         schema:
 *           type: string
 *         description: Optional case-insensitive region filter for `table.data`
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *         description: Optional 1-based page number (omit to return all users)
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *         description: Optional page size when paginating `table.data`
 *     responses:
 *       200:
 *         description: Dashboard stat cards, comparative deltas, regional breakdown, and user rows
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 */
router.get('/overview', getAnalyticsOverview);

/**
 * @openapi
 * /admin/debug/analytics/community-activity:
 *   get:
 *     summary: Get regional step totals and daily activity heatmap by region
 *     description: >
 *       Returns per-region user counts, total logged steps, and daily step activity arrays
 *       for the Dashboard's Regional Activity (Steps) and Community Activity Map cards.
 *     tags: [Admin Analytics]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Regional step totals and daily community activity series
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 */
router.get('/community-activity', getCommunityActivity);

export default router;
