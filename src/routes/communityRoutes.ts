import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  getFeed,
  createPost,
  likePost,
  unlikePost,
  addComment,
  getComments,
  deleteComment,
  getPostById,
  createClub,
  getClubs,
  getClubById,
  getClubPosts,
  voteOnPoll,
  getCommunityPollResult,
  createClubEvent,
  getClubEvents,
  rsvpClubEvent,
  requestJoinClub,
  joinClubByCode,
  updateClubJoinCode,
  deleteClubJoinCode,
  leaveClub,
  cancelJoinRequest,
  getClubJoinRequests,
  resolveJoinRequest,
  getClubMembers,
  updateClubDescription,
  updateClubNotificationPreference,
  updateClubCoverImage,
  getClubAnnouncements,
  createClubAnnouncement,
  reportClub,
  getMyPosts,
  resolveBulkJoinRequests,
  updateClubSettings,
  getClubLeaderboard,
} from '../controllers/communityController';
import { getClubChallenges, createChallenge } from '../controllers/challengeController';
import { requireAuth } from '../middleware/auth';

const router = Router();
export const clubRouter = Router();

const joinCodeRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `club-code:${(req as any).user?.id || req.ip}`,
  message: { success: false, message: 'Too many club code attempts. Please try again later.' },
});

const optionalJoinCodeRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !req.body?.joinCode && !req.body?.code,
  keyGenerator: (req) => `club-code:${(req as any).user?.id || req.ip}`,
  message: { success: false, message: 'Too many club code attempts. Please try again later.' },
});

/**
 * @openapi
 * /community/feeds:
 *   get:
 *     summary: Get the community feed (paginated, newest first)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           default: 10
 *     responses:
 *       200:
 *         description: Paginated list of posts with author details, counts, and likedByMe
 *       401:
 *         description: Missing or invalid token
 */
router.get('/feeds', requireAuth, getFeed);

/**
 * @openapi
 * /community/posts:
 *   post:
 *     summary: Create a community post (accepts base64 images, uploaded to storage)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [description]
 *             properties:
 *               title:
 *                 type: string
 *                 description: "Optional post title"
 *                 example: "Morning Run"
 *               description:
 *                 type: string
 *                 example: "Great 5km run this morning!"
 *               tag:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: "Optional list of tags (e.g. ['fitness', 'running']) or single string. Omit or leave empty for untagged posts."
 *                 example: ["fitness", "running"]
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: "Optional list of tags (alias for tag). Omit or leave empty for untagged posts."
 *                 example: ["fitness", "running"]
 *               imagesUrl:
 *                 type: array
 *                 items:
 *                   type: string
 *               imagesBase64:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: "Base64 strings or data URLs (data:image/jpeg;base64,...)"
 *               clubId:
 *                 type: string
 *               pollOptions:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       201:
 *         description: Post created
 *       400:
 *         description: Validation error
 *       401:
 *         description: Missing or invalid token
 */
router.post('/posts', requireAuth, createPost);

/**
 * @openapi
 * /community/posts/{id}/like:
 *   post:
 *     summary: Like a post
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Like state and updated count
 */
router.post('/posts/:id/like', requireAuth, likePost);

/**
 * @openapi
 * /community/posts/{id}/like:
 *   delete:
 *     summary: Unlike a post
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Like state and updated count
 */
router.delete('/posts/:id/like', requireAuth, unlikePost);

/**
 * @openapi
 * /community/posts/{id}/comment:
 *   post:
 *     summary: Add a comment (or reply via parentCommentId)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text:
 *                 type: string
 *               parentCommentId:
 *                 type: string
 *                 description: Set to reply to an existing comment
 *     responses:
 *       201:
 *         description: Comment created
 */
router.post('/posts/:id/comment', requireAuth, addComment);

/**
 * @openapi
 * /community/posts/{id}/comments:
 *   post:
 *     summary: Add a top-level comment
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text:
 *                 type: string
 *     responses:
 *       201:
 *         description: Comment created
 */
router.post('/posts/:id/comments', requireAuth, addComment);

/**
 * @openapi
 * /community/posts/{id}/comments:
 *   get:
 *     summary: Get comments for a post (nested replies included)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of top-level comments, each with a children array
 */
router.get('/posts/:id/comments', requireAuth, getComments);

/**
 * @openapi
 * /community/posts/{id}/comments/{commentId}:
 *   delete:
 *     summary: Delete a comment (author, post owner, or club admin)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: commentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Comment deleted
 *       403:
 *         description: Not authorized to delete this comment
 *       404:
 *         description: Comment not found
 */
router.delete('/posts/:id/comments/:commentId', requireAuth, deleteComment);

/**
 * @openapi
 * /community/posts/me:
 *   get:
 *     summary: Fetch my posts list
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           default: 10
 *     responses:
 *       200:
 *         description: Paginated list of my posts
 */
router.get('/posts/me', requireAuth, getMyPosts);


/**
 * @openapi
 * /community/posts/{id}:
 *   get:
 *     summary: Get a single post by ID
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Post details with author, counts, and likedByMe
 *       404:
 *         description: Post not found
 */
router.get('/posts/:id', requireAuth, getPostById);


/**
 * @openapi
 * /community/clubs:
 *   post:
 *     summary: Create a club (pending approval)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, clubId, description, locationText]
 *             properties:
 *               name:
 *                 type: string
 *                 description: Club name
 *                 example: The Movers
 *               clubId:
 *                 type: string
 *                 description: Club handle / ID entered in Step 2 (e.g. @the_movers)
 *                 example: "@the_movers"
 *               description:
 *                 type: string
 *                 description: Club overview and goals
 *                 example: A community for weekend runners and fitness enthusiasts.
 *               tag:
 *                 type: string
 *                 enum: [brand, team, employee, friends]
 *                 description: Club category/type
 *                 example: brand
 *               locationScope:
 *                 type: string
 *                 enum: [single, multiple, global]
 *                 description: Location scope ('single' | 'multiple' | 'global')
 *                 example: single
 *               locationText:
 *                 type: string
 *                 description: Combined location text for display (e.g. "Lagos, Nigeria" or "Nigeria, United Kingdom" or "Global")
 *                 example: Lagos, Nigeria
 *               country:
 *                 type: string
 *                 nullable: true
 *                 description: Name of the country (for 'single' scope)
 *                 example: Nigeria
 *               countryCode:
 *                 type: string
 *                 nullable: true
 *                 description: 2-letter ISO code e.g. "NG" (for 'single' scope)
 *                 example: NG
 *               regions:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Array of region/state names (for 'single' scope)
 *                 example: ["Lagos", "Abuja, FCT"]
 *               countries:
 *                 type: array
 *                 items:
 *                   $ref: '#/components/schemas/ClubCountry'
 *                 description: Array of country objects (for 'multiple' scope)
 *               profileImageBase64:
 *                 type: string
 *                 description: Base64 string or data URL (data:image/jpeg;base64,...) for club profile photo
 *               profileImageUrl:
 *                 type: string
 *                 description: Direct URL for club profile photo (optional)
 *               isPrivate:
 *                 type: boolean
 *                 description: Whether the club is private (join by request) or public
 *                 default: false
 *               coverImageUrl:
 *                 type: string
 *                 description: Direct URL for club cover banner image (optional)
 *               theme:
 *                 type: string
 *                 description: Color theme for the club
 *                 default: green
 *                 example: green
 *     responses:
 *       201:
 *         description: Club created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Club'
 *   get:
 *     summary: Get all approved clubs (paginated)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: "Page number (1-based, default: 1)"
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           default: 10
 *         description: "Items per page (default: 10)"
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Optional alias for size
 *     responses:
 *       200:
 *         description: Paginated list of clubs
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/PaginatedClubsResponse'
 *             example:
 *               page: 1
 *               size: 10
 *               total: 85
 *               hasMore: true
 *               data:
 *                 - id: "43bf4206-8d65-4f35-985e-5bb49dfa68c0"
 *                   clubId: "@the_movers"
 *                   name: "The Movers"
 *                   description: "A community for weekend runners"
 *                   tag: "brand"
 *                   locationScope: "single"
 *                   locationText: "Lagos, Nigeria"
 *                   country: "Nigeria"
 *                   countryCode: "NG"
 *                   regions: ["Lagos", "Abuja, FCT"]
 *                   countries: null
 *                   coverImageUrl: null
 *                   profileImageUrl: null
 *                   theme: "green"
 *                   status: "approved"
 *                   membersCount: 12
 *                   joinStatus: "joined"
 *                   isAdmin: false
 *                   createdAt: "2026-10-10T00:00:00.000Z"
 */
clubRouter.post('/', requireAuth, createClub);
clubRouter.get('/', requireAuth, getClubs);
clubRouter.post('/join-by-code', requireAuth, joinCodeRateLimiter, joinClubByCode);

/**
 * @openapi
 * /community/clubs/{id}:
 *   get:
 *     summary: Get club details by ID
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Club details with current user's join status and admin flag
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Club'
 */
clubRouter.get('/:id', requireAuth, getClubById);

/**
 * @openapi
 * /community/clubs/{id}/description:
 *   patch:
 *     summary: Update club description (admin only)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               description:
 *                 type: string
 *     responses:
 *       200:
 *         description: Successfully updated description
 */
clubRouter.patch('/:id/description', requireAuth, updateClubDescription);

/**
 * @openapi
 * /community/clubs/{id}/notification-preference:
 *   patch:
 *     summary: Update member club notification preference
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [notificationPreference]
 *             properties:
 *               notificationPreference:
 *                 type: string
 *                 enum: [all_posts, announcements, admin_posts, off]
 *                 example: all_posts
 *     responses:
 *       200:
 *         description: Notification preference updated successfully
 *       400:
 *         description: Invalid notification preference
 *       404:
 *         description: User is not a member of this club
 */
clubRouter.patch('/:id/notification-preference', requireAuth, updateClubNotificationPreference);

/**
 * @openapi
 * /community/clubs/{id}/cover-image:
 *   patch:
 *     summary: Update club cover image (admin only)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [coverImageBase64]
 *             properties:
 *               coverImageBase64:
 *                 type: string
 *                 description: Base64-encoded image string with data URI prefix
 *     responses:
 *       200:
 *         description: Club cover image updated
 *       400:
 *         description: Invalid image or missing field
 *       403:
 *         description: Forbidden - admin or creator only
 */
clubRouter.patch('/:id/cover-image', requireAuth, updateClubCoverImage);

/**
 * @openapi
 * /community/clubs/{id}/settings:
 *   patch:
 *     summary: Update club administrative settings (admin/owner only)
 *     description: Updates membersCanPost, showLeaderboard, isInviteOnly, requiresApproval. Regular members are forbidden (403). For public clubs, invite-only and requires-approval are ignored.
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               membersCanPost:
 *                 type: boolean
 *               showLeaderboard:
 *                 type: boolean
 *               isInviteOnly:
 *                 type: boolean
 *               requiresApproval:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Club settings updated successfully
 *       403:
 *         description: Forbidden - admin or owner only
 *       404:
 *         description: Club not found
 */
clubRouter.patch('/:id/settings', requireAuth, updateClubSettings);

/**
 * @openapi
 * /community/clubs/{id}/leaderboard:
 *   get:
 *     summary: Get club monthly step leaderboard
 *     description: Aggregates member steps starting from MAX(monthStart, joinedAt). Only active members can view. Enforces showLeaderboard and private club access.
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: month
 *         schema:
 *           type: string
 *           example: "2026-11"
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 0
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           default: 20
 *     responses:
 *       200:
 *         description: Club leaderboard retrieved successfully
 *       403:
 *         description: Forbidden - leaderboard disabled or not a member of private club
 *       404:
 *         description: Club not found
 */
clubRouter.get('/:id/leaderboard', requireAuth, getClubLeaderboard);

/**
 * @openapi
 * /community/clubs/{id}/announcements:
 *   get:
 *     summary: Fetch club announcements list
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: size
 *         schema:
 *           type: integer
 *           default: 20
 *     responses:
 *       200:
 *         description: List of club announcements
 */
clubRouter.get('/:id/announcements', requireAuth, getClubAnnouncements);

/**
 * @openapi
 * /community/clubs/{id}/announcements:
 *   post:
 *     summary: Publish a club announcement (admin only)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content]
 *             properties:
 *               title:
 *                 type: string
 *                 nullable: true
 *               content:
 *                 type: string
 *               images:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Announcement published successfully
 *       400:
 *         description: Content is required
 *       403:
 *         description: Forbidden - admin or creator only
 */
clubRouter.post('/:id/announcements', requireAuth, createClubAnnouncement);

/**
 * @openapi
 * /community/clubs/{id}/report:
 *   post:
 *     summary: Report a club
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             properties:
 *               reason:
 *                 type: string
 *                 example: spam_scams_promotions
 *               reportedSections:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["club_name", "club_description", "club_cover_image"]
 *               details:
 *                 type: string
 *                 example: User is advertising unauthorized commercial products and spamming links.
 *     responses:
 *       200:
 *         description: Report submitted successfully
 *       400:
 *         description: Missing required fields
 *       404:
 *         description: Club not found
 */
clubRouter.post('/:id/report', requireAuth, reportClub);



/**
 * @openapi
 * /community/clubs/{id}/members:
 *   get:
 *     summary: Get paginated list of club members
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Paginated members list
 */
clubRouter.get('/:id/members', requireAuth, getClubMembers);

/**
 * @openapi
 * /community/clubs/{id}/posts:
 *   get:
 *     summary: Get paginated list of posts in a club
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Paginated posts list
 */
clubRouter.get('/:id/posts', requireAuth, getClubPosts);

/**
 * @openapi
 * /community/clubs/{id}/events:
 *   post:
 *     summary: Create an event in a club
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       201:
 *         description: Event created
 *   get:
 *     summary: Get events in a club
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of events
 */
clubRouter.post('/:id/events', requireAuth, createClubEvent);
clubRouter.get('/:id/events', requireAuth, getClubEvents);

/**
 * @openapi
 * /community/clubs/{id}/challenges:
 *   get:
 *     summary: Get all challenges owned by a club
 *     description: Returns all challenges created and hosted by the specified club. If authenticated, includes the user's participation status and step progress.
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Unique identifier of the club (UUID) or club handle/tag (e.g. "@the_movers" or "the_movers")
 *         example: "43bf4206-8d65-4f35-985e-5bb49dfa68c0"
 *       - in: query
 *         name: status
 *         required: false
 *         schema:
 *           type: string
 *           enum: [all, active, upcoming, past]
 *           default: all
 *         description: Filter challenges by status
 *     responses:
 *       200:
 *         description: List of challenges owned by the club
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
 *                     $ref: '#/components/schemas/Challenge'
 *       400:
 *         description: Missing or invalid club ID
 *       401:
 *         description: Missing or invalid token
 *       404:
 *         description: Club not found
 */
clubRouter.get('/:id/challenges', requireAuth, getClubChallenges);

/**
 * @openapi
 * /community/clubs/{id}/challenges:
 *   post:
 *     summary: Create a challenge hosted by a club (admin only)
 *     description: Creates a new challenge associated with the specified club. Only club admins are permitted. Base64 images are uploaded automatically.
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Unique identifier of the club (UUID) or club handle/tag (e.g. "@the_movers" or "the_movers")
 *         example: "43bf4206-8d65-4f35-985e-5bb49dfa68c0"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, startAt, endAt]
 *             properties:
 *               title:
 *                 type: string
 *                 example: "Weekend 10K Step Challenge"
 *               subtitle:
 *                 type: string
 *                 example: "Push your limits with the club"
 *               description:
 *                 type: string
 *                 example: "Hit 10,000 steps this weekend."
 *               rewardText:
 *                 type: string
 *                 example: "500 Sabi Coins"
 *               rewardId:
 *                 type: string
 *                 description: Reward or badge identifier
 *                 example: "badge_01"
 *               heroImageUrl:
 *                 type: string
 *               heroImageBase64:
 *                 type: string
 *                 description: Base64 data URL (e.g. data:image/jpeg;base64,...)
 *               challengeImage:
 *                 type: string
 *               challengeImageBase64:
 *                 type: string
 *                 description: Base64 data URL (e.g. data:image/jpeg;base64,...)
 *               rules:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["Must record steps on Saturday or Sunday"]
 *               goals:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["Complete 10,000 steps over the weekend"]
 *               goalType:
 *                 type: string
 *                 default: steps
 *                 example: steps
 *               goalValue:
 *                 type: integer
 *                 example: 10000
 *               maxParticipants:
 *                 type: integer
 *                 example: 200
 *               cityTag:
 *                 type: string
 *                 example: Lagos
 *               country:
 *                 type: string
 *                 example: Nigeria
 *               region:
 *                 type: string
 *                 example: Lagos
 *               startAt:
 *                 type: string
 *                 format: date-time
 *                 example: "2026-10-20T00:00:00.000Z"
 *               endAt:
 *                 type: string
 *                 format: date-time
 *                 example: "2026-10-22T23:59:59.000Z"
 *     responses:
 *       201:
 *         description: Challenge created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Challenge'
 *       400:
 *         description: Validation error or invalid dates
 *       401:
 *         description: Missing or invalid token
 *       403:
 *         description: Only club admins can create challenges for this club
 *       404:
 *         description: Club not found
 */
clubRouter.post('/:id/challenges', requireAuth, createChallenge);

/**
 * @openapi
 * /community/events/{eventId}/rsvp:
 *   post:
 *     summary: RSVP to a club event
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [attending, maybe, declined]
 *     responses:
 *       200:
 *         description: RSVP successful
 */
router.post('/events/:eventId/rsvp', requireAuth, rsvpClubEvent);

/**
 * @openapi
 * /community/polls/vote:
 *   post:
 *     summary: Vote on a poll
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               pollId:
 *                 type: string
 *               optionId:
 *                 type: string
 *     responses:
 *       200:
 *         description: Vote recorded
 */
router.post('/polls/vote', requireAuth, voteOnPoll);

/**
 * @openapi
 * /community/posts/{id}/poll/results:
 *   get:
 *     summary: Get poll results
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Poll results
 */
router.get('/posts/:id/poll/results', requireAuth, getCommunityPollResult);

/**
 * @openapi
 * /community/clubs/{id}/join:
 *   post:
 *     summary: Request to join a club
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Join request submitted or accepted
 */
clubRouter.post('/:id/join', requireAuth, optionalJoinCodeRateLimiter, requestJoinClub);
clubRouter.put('/:id/join-code', requireAuth, updateClubJoinCode);
clubRouter.delete('/:id/join-code', requireAuth, deleteClubJoinCode);
clubRouter.post('/:id/leave', requireAuth, leaveClub);
clubRouter.delete('/:id/join', requireAuth, leaveClub);

/**
 * @openapi
 * /community/clubs/{clubId}/cancel-request:
 *   post:
 *     summary: Cancel a pending club join request
 *     description: "Allows an authenticated user to cancel their pending join request to a club before an admin acts on it."
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: clubId
 *         required: true
 *         schema:
 *           type: string
 *         description: "Club UUID"
 *     responses:
 *       200:
 *         description: "Club join request cancelled successfully"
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
 *                   example: "Club join request cancelled successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     clubId:
 *                       type: string
 *                       example: "2a4ceadb-ba5b-4dd7-a47d-ffd094a8b632"
 *                     joinStatus:
 *                       type: string
 *                       example: "none"
 *       400:
 *         description: "Request already resolved or user is already an active member"
 *       401:
 *         description: "Missing or invalid token"
 *       404:
 *         description: "No active or pending join request exists for this user in this club"
 */
clubRouter.post('/:clubId/cancel-request', requireAuth, cancelJoinRequest);
clubRouter.post('/:id/cancel-request', requireAuth, cancelJoinRequest);

/**
 * @openapi
 * /community/clubs/{id}/requests:
 *   get:
 *     summary: Get pending join requests for a club (admin only)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of pending join requests including user profile, region, and country
 */
clubRouter.get('/:id/requests', requireAuth, getClubJoinRequests);

/**
 * @openapi
 * /community/clubs/{id}/requests/bulk:
 *   post:
 *     summary: Bulk approve or reject join requests (admin only)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [approved, rejected]
 *               userIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Optional list of user IDs to resolve. If omitted, all pending requests are resolved.
 *     responses:
 *       200:
 *         description: Requests resolved successfully
 */
clubRouter.post('/:id/requests/bulk', requireAuth, resolveBulkJoinRequests);
clubRouter.post('/:id/requests/resolve', requireAuth, resolveBulkJoinRequests);
clubRouter.post('/:id/requests/bulk-reject', requireAuth, resolveBulkJoinRequests);
clubRouter.post('/:id/requests/bulk-approve', requireAuth, resolveBulkJoinRequests);


/**
 * @openapi
 * /community/clubs/{id}/requests/{userId}/resolve:
 *   post:
 *     summary: Resolve a join request (approve/reject)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [approved, rejected]
 *     responses:
 *       200:
 *         description: Request resolved
 */
clubRouter.post('/:id/requests/:userId/resolve', requireAuth, resolveJoinRequest);

router.use('/clubs', clubRouter);

export default router;
