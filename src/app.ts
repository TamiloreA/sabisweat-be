import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { setupSwagger } from './config/swagger';
import exampleRoutes from './routes/exampleRoutes';
import authRoutes from './routes/authRoutes';
import onboardingRoutes from './routes/onboardingRoutes';
import healthRoutes from './routes/healthRoutes';
import homeRoutes from './routes/homeRoutes';
import pointsRoutes from './routes/pointsRoutes';
import pushRoutes from './routes/pushRoutes';
import communityRoutes, { clubRouter } from './routes/communityRoutes';
import newsRoutes from './routes/newsRoutes';
import triviaRoutes from './routes/triviaRoutes';
import triviaStudioRoutes from './routes/triviaStudioRoutes';
import triviaPublicRoutes from './routes/triviaPublicRoutes';
import publicPollsRoutes from './routes/publicPollsRoutes';
import streaksRoutes from './routes/streaksRoutes';
import challengeRoutes from './routes/challengeRoutes';
import versionRoutes from './routes/versionRoutes';
import achievementRoutes from './routes/achievementRoutes';
import emailNotificationRoutes from './routes/emailNotificationRoutes';
import notificationRoutes from './routes/notificationRoutes';
import adminPushRoutes from './routes/adminPushRoutes';
import adminChallengeRoutes from './routes/adminChallengeRoutes';
import adminClubRoutes from './routes/adminClubRoutes';
import adminTriviaRoutes from './routes/adminTriviaRoutes';
import adminAnalyticsRoutes from './routes/adminAnalyticsRoutes';
import adminUserRoutes from './routes/adminUserRoutes';
import searchRoutes from './routes/searchRoutes';
import supportRoutes from './routes/supportRoutes';
import userRoutes from './routes/userRoutes';
import weeklyReportRoutes from './routes/weeklyReportRoutes';
import rewardRoutes from './routes/rewardRoutes';
import partnerRoutes from './routes/partnerRoutes';
import partnerPortalRoutes from './routes/partnerPortalRoutes';
import publicRoutes from './routes/publicRoutes';
import { errorHandler } from './middleware/errorHandler';
import { apiRateLimiter } from './middleware/rateLimiter';

dotenv.config();

const app: Application = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10mb' })); // Increased for base64 avatar uploads
app.use(express.urlencoded({ extended: true }));

// Trust proxy to fix express-rate-limit warnings on Render
app.set('trust proxy', 1);

// Global rate limiter
app.use('/api/v1', apiRateLimiter);

setupSwagger(app);

// Routes
app.use('/api/v1/examples', exampleRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/onboarding', onboardingRoutes);
app.use('/api/v1/onboarding', onboardingRoutes);
app.use('/health', healthRoutes);
app.use('/api/v1/health', healthRoutes);
app.use('/home', homeRoutes);
app.use('/api/v1/home', homeRoutes);
app.use('/points', pointsRoutes);
app.use('/api/v1/points', pointsRoutes);

// Push — mounted both at root and /api/v1
app.use('/push', pushRoutes);
app.use('/api/v1/push', pushRoutes);

// In-App Notifications — mounted both at root and /api/v1
app.use('/notifications', notificationRoutes);
app.use('/api/v1/notifications', notificationRoutes);

// Email Notifications — mounted both at root and /api/v1
app.use('/email-notifications', emailNotificationRoutes);
app.use('/api/v1/email-notifications', emailNotificationRoutes);

// Admin Push / Testing / Cron
app.use('/admin/push', adminPushRoutes);
app.use('/api/v1/admin/push', adminPushRoutes);

// Community — also at root to match the mobile app's existing paths
app.use('/community', communityRoutes);
app.use('/api/v1/community', communityRoutes);

// Clubs — canonical /clubs alias for deep links and direct club routes
app.use('/clubs', clubRouter);
app.use('/api/v1/clubs', clubRouter);

// News — also at root to match the mobile app's existing paths
app.use('/news', newsRoutes);
app.use('/api/v1/news', newsRoutes);

// Public Content Studio Trivia & Official Polls (no JWT required) — MUST be mounted before /trivia
app.use('/trivia/public', triviaPublicRoutes);
app.use('/api/v1/trivia/public', triviaPublicRoutes);
app.use('/polls/public', publicPollsRoutes);
app.use('/api/v1/polls/public', publicPollsRoutes);

// Standalone Trivia Studio (passcode-protected, no login required) — MUST be mounted before /trivia
app.use('/trivia/studio', triviaStudioRoutes);
app.use('/api/v1/trivia/studio', triviaStudioRoutes);

// Weekly Trivia (News tab) — mounted at root and /api/v1
app.use('/trivia', triviaRoutes);
app.use('/api/v1/trivia', triviaRoutes);

// Streaks — also at root to match the mobile app's existing paths
app.use('/streaks', streaksRoutes);
app.use('/api/v1/streaks', streaksRoutes);

// Challenges — also at root to match the mobile app's existing paths
app.use('/challenges', challengeRoutes);
app.use('/api/v1/challenges', challengeRoutes);

// App Version — public endpoint mounted both at root and /api/v1
app.use('/app-version', versionRoutes);
app.use('/api/v1/app-version', versionRoutes);

// Achievements — mounted both at root and /api/v1
app.use('/achievements', achievementRoutes);
app.use('/api/v1/achievements', achievementRoutes);

// Search — mounted at root, /v1, and /api/v1
app.use('/search', searchRoutes);
app.use('/v1/search', searchRoutes);
app.use('/api/v1/search', searchRoutes);

// Support — mounted at root, /v1, and /api/v1
app.use('/support', supportRoutes);
app.use('/v1/support', supportRoutes);
app.use('/api/v1/support', supportRoutes);

// Users — mounted at root, /v1, and /api/v1
app.use('/users', userRoutes);
app.use('/v1/users', userRoutes);
app.use('/api/v1/users', userRoutes);

// Weekly Report — mounted at root, /v1, and /api/v1
app.use('/weekly-report', weeklyReportRoutes);
app.use('/v1/weekly-report', weeklyReportRoutes);
app.use('/api/v1/weekly-report', weeklyReportRoutes);

// Rewards — mounted at root, /v1, and /api/v1
app.use('/rewards', rewardRoutes);
app.use('/v1/rewards', rewardRoutes);
app.use('/api/v1/rewards', rewardRoutes);

// Partners — mounted at root, /v1, and /api/v1
app.use('/partners', partnerRoutes);
app.use('/v1/partners', partnerRoutes);
app.use('/api/v1/partners', partnerRoutes);

// Partner Portal — mounted at root, /v1, and /api/v1
app.use('/partner-portal', partnerPortalRoutes);
app.use('/v1/partner-portal', partnerPortalRoutes);
app.use('/api/v1/partner-portal', partnerPortalRoutes);

// Admin Challenges — mounted at root /admin/challenges, /v1, and /api/v1
app.use('/admin/challenges', adminChallengeRoutes);
app.use('/v1/admin/challenges', adminChallengeRoutes);
app.use('/api/v1/admin/challenges', adminChallengeRoutes);

// Admin Clubs — mounted at root /admin/clubs, /v1, and /api/v1
app.use('/admin/clubs', adminClubRoutes);
app.use('/v1/admin/clubs', adminClubRoutes);
app.use('/api/v1/admin/clubs', adminClubRoutes);

// Admin Trivia — alias mounted at /admin/trivia, /v1/admin/trivia, and /api/v1/admin/trivia
app.use('/admin/trivia', adminTriviaRoutes);
app.use('/v1/admin/trivia', adminTriviaRoutes);
app.use('/api/v1/admin/trivia', adminTriviaRoutes);

// Admin Analytics — mounted at /admin/debug/analytics, /v1, and /api/v1
app.use('/admin/debug/analytics', adminAnalyticsRoutes);
app.use('/v1/admin/debug/analytics', adminAnalyticsRoutes);
app.use('/api/v1/admin/debug/analytics', adminAnalyticsRoutes);

// Admin Users — mounted at /admin/debug/users (and /admin/users alias), /v1, and /api/v1
app.use('/admin/debug/users', adminUserRoutes);
app.use('/v1/admin/debug/users', adminUserRoutes);
app.use('/api/v1/admin/debug/users', adminUserRoutes);
app.use('/admin/users', adminUserRoutes);
app.use('/v1/admin/users', adminUserRoutes);
app.use('/api/v1/admin/users', adminUserRoutes);

// Public read-only endpoints (Open Graph / deep-link previews)
app.use('/api/v1/public', publicRoutes);

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', message: 'SabiSweat API is running' });
});

app.use(errorHandler);

export default app;
