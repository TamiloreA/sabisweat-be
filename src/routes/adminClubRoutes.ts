/**
 * Admin Club Routes
 *
 * Router for Admin Web Dashboard Clubs Management endpoints:
 * - GET /admin/clubs
 * - POST /admin/clubs
 * - GET /admin/clubs/reports
 * - GET /admin/clubs/:id
 * - PATCH /admin/clubs/:id
 * - GET /admin/clubs/:id/members
 * - PATCH /admin/clubs/:id/status
 * - PATCH /admin/clubs/:id/featured
 */

import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  listAdminClubs,
  createAdminClub,
  listAdminClubReports,
  getAdminClubById,
  updateAdminClub,
  listAdminClubMembers,
  updateAdminClubStatus,
  updateAdminClubFeatured,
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
 *       (preserving `single`, `multiple`, and `global`), optional `status` filtering
 *       (`active`, `pending`, `declined`), accurate member counts, profile/cover image URLs,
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
 *         name: status
 *         schema:
 *           type: string
 *           enum: [active, pending, declined]
 *         description: Optional filter by club approval status (`active` maps to DB `approved`, `declined` maps to DB `rejected`)
 *       - in: query
 *         name: featured
 *         schema:
 *           type: string
 *           enum: [all, true, false]
 *           default: all
 *         description: Optional filter by admin-featured flag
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
 *         description: Invalid locationScope or status query parameter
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
 *       and Supabase Storage). Admin-created clubs default to `status: "active"` (DB `approved`) so they appear
 *       immediately in the mobile app, support `isOfficial` (`clubs.is_official`), validate unique `clubId`, and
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

/**
 * @openapi
 * /admin/clubs/{id}:
 *   get:
 *     summary: Get full club details for Admin preview
 *     description: >
 *       Retrieves full details for a single club by UUID (or handle), including accurate `memberCount`,
 *       `status` (`active | pending | declined`), `declineReason`, and `createdBy` profile details.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Club UUID (or handle)
 *     responses:
 *       200:
 *         description: Full club details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminClubDetail'
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: Club not found
 */
/**
 * @openapi
 * /admin/clubs/{id}/members:
 *   get:
 *     summary: List members of a club (Admin)
 *     description: >
 *       Returns club members ordered with admins first and newest joins first.
 *       Excludes email/phone PII in accordance with Sabi Team personalDataAccess rules.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Club UUID (or handle)
 *     responses:
 *       200:
 *         description: Club members list
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: Club not found
 */
router.get('/:id/members', listAdminClubMembers);

router.get('/:id', getAdminClubById);

/**
 * @openapi
 * /admin/clubs/{id}:
 *   patch:
 *     summary: Update an existing club (Admin)
 *     description: >
 *       Partially updates editable club fields (`name`, `clubId`, `description`, `tag`,
 *       `locationScope`, `locationText`, `country`, `countryCode`, `regions`, `isPrivate`,
 *       `isOfficial`, `theme`, `profileImageBase64`, `heroImageBase64`) and returns updated details.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Club UUID (or handle)
 *     responses:
 *       200:
 *         description: Updated club details
 *       400:
 *         description: Validation error
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: Club not found
 *       409:
 *         description: A club with this clubId already exists
 */
router.patch('/:id', updateAdminClub);

/**
 * @openapi
 * /admin/clubs/{id}/status:
 *   patch:
 *     summary: Approve or decline a club
 *     description: >
 *       Updates a club's approval status to `active` (persisted as DB `approved`, making it immediately visible
 *       in mobile `GET /community/clubs`) or `declined` (persisted as DB `rejected`, hiding it from mobile discovery),
 *       and persists the optional `reason` in `clubs.decline_reason` when declining.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Club UUID (or handle)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminUpdateClubStatusRequest'
 *     responses:
 *       200:
 *         description: Updated club details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminClubDetail'
 *       400:
 *         description: Invalid status (must be `active` or `declined`) or invalid reason
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: Club not found
 */
router.patch('/:id/status', updateAdminClubStatus);

/**
 * @openapi
 * /admin/clubs/{id}/featured:
 *   patch:
 *     summary: Toggle featured state for a club (Admin)
 *     description: >
 *       Marks or unmarks a club as featured on the mobile Discover tab.
 *       Only active (approved) clubs can be set to `isFeatured: true`.
 *       Unfeaturing (`isFeatured: false`) is allowed for any club.
 *     tags: [Admin Clubs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Club UUID (or handle)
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
 *         description: Updated club details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AdminClubDetail'
 *       400:
 *         description: Invalid payload or attempt to feature a non-active club
 *       401:
 *         description: Missing or invalid bearer token
 *       403:
 *         description: Administrator access required
 *       404:
 *         description: Club not found
 */
router.patch('/:id/featured', updateAdminClubFeatured);

export default router;
