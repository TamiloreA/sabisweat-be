/**
 * Admin Club Routes
 *
 * Router for Admin Web Dashboard Clubs Management endpoints:
 * - GET /admin/clubs
 * - POST /admin/clubs
 * - GET /admin/clubs/reports
 */

import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  listAdminClubs,
  createAdminClub,
  listAdminClubReports,
} from '../controllers/adminClubController';

const router = Router();

router.use(requireAuth, requireAdmin);

/**
 * @openapi
 * /admin/clubs:
 *   get:
 *     summary: List clubs for Admin Clubs Management table (paginated)
 *     description: >
 *       Returns paginated clubs with server-side search, optional `locationScope` filtering
 *       (preserving `single`, `multiple`, and `global`), accurate member counts, profile/cover image URLs,
 *       and dataset-wide summary statistics (`totalClubs`, `officialClubs`, `reportedClubs`).
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Optional case-insensitive search by club name, clubId, or handle
 *       - in: query
 *         name: locationScope
 *         schema:
 *           type: string
 *           enum: [single, multiple, global]
 *         description: Optional filter by club location scope
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: 1-based page number
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *         description: Page size
 *     responses:
 *       200:
 *         description: Paginated list of clubs with overall summary
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminClubsListResponse'
 *       400:
 *         description: Invalid locationScope query parameter
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 */
router.get('/', listAdminClubs);

/**
 * @openapi
 * /admin/clubs:
 *   post:
 *     summary: Create a club from the Admin Dashboard
 *     description: >
 *       Creates a club reusing the existing mobile club creation pipeline (`clubs`, `club_members`,
 *       and Supabase Storage). Admin-created clubs are approved immediately so they appear right away
 *       in the mobile app, support `isOfficial` (`clubs.is_official`), validate unique `clubId`, and
 *       automatically upload optional `profileImageBase64` and `heroImageBase64` images to Supabase Storage.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminCreateClubRequest'
 *     responses:
 *       201:
 *         description: Club created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/AdminClubItem'
 *       400:
 *         description: Validation error (name/description length, invalid clubId/theme/location/base64 image)
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       409:
 *         description: A club with this clubId already exists
 */
router.post('/', createAdminClub);

/**
 * @openapi
 * /admin/clubs/reports:
 *   get:
 *     summary: List user-submitted club reports (paginated, latest first)
 *     description: >
 *       Retrieves existing reports submitted through mobile `POST /community/clubs/:id/report`,
 *       including associated club details and reporting user details, with optional status filtering
 *       and server-side pagination.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [pending, reviewed, resolved]
 *         description: Optional filter by report status
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: 1-based page number
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *         description: Page size
 *     responses:
 *       200:
 *         description: Paginated list of club reports
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminClubReportsResponse'
 *       400:
 *         description: Invalid status query parameter
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 */
router.get('/reports', listAdminClubReports);

export default router;
