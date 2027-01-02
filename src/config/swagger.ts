import path from 'path';
import swaggerJsdoc from 'swagger-jsdoc';
import { Application, NextFunction, Request, RequestHandler, Response } from 'express';
import swaggerUi from 'swagger-ui-express';

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'SabiSweat API',
      version: '1.0.0',
      description: 'API documentation for the SabiSweat backend',
    },
    servers: [
      {
        url: 'https://sabisweat-be.onrender.com/api/v1',
        description: 'Production Server (/api/v1)',
      },
      {
        url: 'http://localhost:4000/api/v1',
        description: 'Local Development Server (/api/v1)',
      },
      {
        url: 'https://sabisweat-be.onrender.com',
        description: 'Production Server (Root)',
      },
      {
        url: 'http://localhost:4000',
        description: 'Local Development Server (Root)',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter the accessToken from /auth/login response',
        },
      },
      schemas: {
        ChallengeProgress: {
          type: 'object',
          properties: {
            steps: { type: 'integer', example: 45000 },
            distanceMeters: { type: 'integer', example: 36000 },
            percent: { type: 'number', example: 45 },
            todaySteps: { type: 'integer', example: 8500 },
            daysCompleted: { type: 'integer', example: 5 },
            daysCompletedRaw: { type: 'integer', example: 5 },
            bonusDaysAdded: { type: 'integer', example: 0 },
            challengeTotalDays: { type: 'integer', example: 30 },
            evaluatedDays: { type: 'integer', example: 10 },
            daysRemaining: { type: 'integer', example: 20 },
          },
        },
        ChallengeHost: {
          type: 'object',
          properties: {
            name: { type: 'string', example: 'The MOvers' },
            logoUrl: { type: 'string', nullable: true, example: 'https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b' },
            clubId: { type: 'string', nullable: true, example: '611c89b9-5b6e-44fe-94b8-ac70dd31c2b0' },
            theme: {
              type: 'string',
              enum: ['green', 'orange', 'purple', 'blue', 'dark', 'pink', 'white'],
              example: 'green',
              description: "Club's brand theme color",
            },
          },
        },
        Challenge: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', example: 'd3b07384-d113-4a0b-a63e-6d9b3a3d2427' },
            title: { type: 'string', example: 'ERC 5K Daily Run' },
            subtitle: { type: 'string', example: 'Keep moving and log your 5K daily' },
            description: { type: 'string', example: 'Complete a 5K run daily for a week hosted by Ekò Runners Club.' },
            rewardText: { type: 'string', example: '500 Sabi Coins' },
            rewardId: { type: 'string', nullable: true, example: 'badge_01' },
            heroImageBase64: { type: 'string', nullable: true, example: 'https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b', description: 'Hero image URL' },
            challengeImage: { type: 'string', nullable: true },
            rules: {
              type: 'array',
              items: { type: 'string' },
              example: ['Must complete at least 5,000 steps per day', 'Steps tracked via the app only'],
            },
            goals: {
              type: 'array',
              items: { type: 'string' },
              example: ['Complete 5,000 steps every day for 7 consecutive days'],
            },
            host: { $ref: '#/components/schemas/ChallengeHost' },
            sponsorText: { type: 'string', nullable: true },
            cityTag: { type: 'string', nullable: true, example: 'Lagos' },
            country: { type: 'string', nullable: true, example: 'Nigeria' },
            region: { type: 'string', nullable: true, example: 'Lagos' },
            startAt: { type: 'string', format: 'date-time', example: '2026-10-10T00:00:00.000Z' },
            endAt: { type: 'string', format: 'date-time', example: '2026-10-17T23:59:59.000Z' },
            goalType: { type: 'string', example: 'steps' },
            goalValue: { type: 'integer', example: 5000 },
            participantsCount: { type: 'integer', example: 42 },
            maxParticipants: { type: 'integer', nullable: true, example: 500 },
            joined: { type: 'boolean', example: false },
            joinedAt: { type: 'string', format: 'date-time', nullable: true },
            eligible: { type: 'boolean', example: false },
            canClaim: { type: 'boolean', example: false },
            claimedAt: { type: 'string', format: 'date-time', nullable: true },
            progress: { $ref: '#/components/schemas/ChallengeProgress' },
            whoCanJoin: { type: 'string', enum: ['everyone', 'club_members'], example: 'everyone' },
            leaderboardVisibility: { type: 'string', enum: ['public', 'private'], example: 'public' },
          },
        },
        LeaderboardEntry: {
          type: 'object',
          properties: {
            rank: { type: 'integer', example: 1 },
            user: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid', example: 'e99f51d5-0025-4298-95c8-d66f55b7a496' },
                username: { type: 'string', example: 'Tammy' },
                displayName: { type: 'string', example: 'Tammy Akin' },
                photoUrl: { type: 'string', nullable: true },
                avatarId: { type: 'string', example: 'male-40sto50s-straightsize-coral-shortwavyhairandmoustache-activeweartop' },
              },
            },
            steps: { type: 'integer', example: 28400 },
            score: { type: 'string', example: '28400' },
          },
        },
        LeaderboardResponse: {
          type: 'object',
          properties: {
            page: { type: 'integer', example: 0 },
            size: { type: 'integer', example: 20 },
            total: { type: 'integer', example: 1420 },
            currentUser: {
              $ref: '#/components/schemas/LeaderboardEntry',
              nullable: true,
            },
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/LeaderboardEntry' },
            },
          },
        },
        PaginatedChallengesResponse: {
          type: 'object',
          properties: {
            page: { type: 'integer', example: 1 },
            size: { type: 'integer', example: 10 },
            total: { type: 'integer', example: 24 },
            hasMore: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/Challenge' },
            },
          },
        },
        ClubCountry: {
          type: 'object',
          properties: {
            country: { type: 'string', example: 'Nigeria' },
            countryCode: { type: 'string', example: 'NG' },
            regions: {
              type: 'array',
              items: { type: 'string' },
              example: ['Lagos', 'Abuja, FCT'],
            },
          },
        },
        Club: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', example: 'd3b07384-d113-4a0b-a63e-6d9b3a3d2427' },
            clubId: { type: 'string', example: '@the_movers' },
            name: { type: 'string', example: 'The Movers' },
            description: { type: 'string', example: 'A community for weekend runners and fitness enthusiasts.' },
            tag: { type: 'string', example: 'brand' },
            locationScope: { type: 'string', enum: ['single', 'multiple', 'global'], example: 'single' },
            locationText: { type: 'string', example: 'Lagos, Nigeria' },
            country: { type: 'string', nullable: true, example: 'Nigeria' },
            countryCode: { type: 'string', nullable: true, example: 'NG' },
            regions: {
              type: 'array',
              items: { type: 'string' },
              example: ['Lagos', 'Abuja, FCT'],
            },
            countries: {
              type: 'array',
              nullable: true,
              items: { $ref: '#/components/schemas/ClubCountry' },
            },
            coverImageUrl: { type: 'string', nullable: true },
            profileImageUrl: { type: 'string', nullable: true },
            theme: { type: 'string', example: 'green' },
            status: { type: 'string', example: 'approved' },
            membersCount: { type: 'integer', example: 12 },
            joinStatus: { type: 'string', enum: ['joined', 'pending', 'none'], example: 'joined' },
            isAdmin: { type: 'boolean', example: false },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        PaginatedClubsResponse: {
          type: 'object',
          properties: {
            page: { type: 'integer', example: 1 },
            size: { type: 'integer', example: 10 },
            total: { type: 'integer', example: 85 },
            hasMore: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/Club' },
            },
          },
        },
        WeeklyReportReportingPeriod: {
          type: 'object',
          properties: {
            weekStartDate: { type: 'string', example: '2026-10-18' },
            weekEndDate: { type: 'string', example: '2026-10-24' },
            isCurrentWeek: { type: 'boolean', example: false },
            daysElapsed: { type: 'integer', example: 7 },
          },
        },
        WeeklyReportSummary: {
          type: 'object',
          properties: {
            totalSteps: { type: 'integer', example: 68420 },
            totalDistanceKm: { type: 'number', example: 48.2 },
            totalActiveCalories: { type: 'number', example: 2450 },
            dailyGoalSteps: { type: 'integer', example: 8000 },
            daysGoalAchieved: { type: 'integer', example: 5 },
          },
        },
        WeeklyReportComparison: {
          type: 'object',
          properties: {
            stepsChangePercent: { type: 'number', example: 12.5 },
            distanceChangePercent: { type: 'number', example: 8.3 },
            caloriesChangePercent: { type: 'number', example: 15.0 },
            hasPriorWeekBaseline: { type: 'boolean', example: true },
          },
        },
        WeeklyReportCommunityRank: {
          type: 'object',
          properties: {
            topPercentage: { type: 'integer', nullable: true, example: 28 },
            totalEligibleUsers: { type: 'integer', example: 142 },
          },
        },
        WeeklyReportDailyBreakdown: {
          type: 'object',
          properties: {
            date: { type: 'string', example: '2026-10-18' },
            dayOfWeek: { type: 'string', example: 'Sun' },
            steps: { type: 'integer', example: 9200 },
            distanceKm: { type: 'number', example: 6.5 },
            activeCalories: { type: 'number', example: 340 },
            isGoalMet: { type: 'boolean', example: true },
          },
        },
        WeeklyReportHighlights: {
          type: 'object',
          properties: {
            bestDay: {
              type: 'object',
              properties: {
                date: { type: 'string', example: '2026-10-20' },
                dayOfWeek: { type: 'string', example: 'Tue' },
                steps: { type: 'integer', example: 12400 },
              },
            },
            dailyAverageSteps: { type: 'integer', example: 9774 },
          },
        },
        WeeklyReportDistanceEquivalent: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string', example: 'dubai_marina_walk' },
            name: { type: 'string', example: 'Dubai Marina Walk' },
            phrase: { type: 'string', example: 'the full Dubai Marina Walk' },
            city: { type: 'string', example: 'Dubai' },
            countryCodes: { type: 'array', items: { type: 'string' }, example: ['AE'] },
            placeLabel: { type: 'string', example: 'Dubai, United Arab Emirates' },
            flagEmoji: { type: 'string', example: '🇦🇪' },
            region: { type: 'string', example: 'Middle East' },
            distanceM: { type: 'number', example: 7000 },
            unitDistanceLabel: { type: 'string', example: '7 km each' },
            card: { type: 'string', enum: ['photo', 'compact'], example: 'photo' },
            imageUrl: { type: 'string', nullable: true, example: null },
            multiplier: { type: 'number', example: 8.657 },
            displayMultiplier: { type: 'string', example: '8.6×' },
            displayNumericMultiplier: { type: 'number', example: 8.6 },
            sentence: { type: 'string', example: "You've covered the full Dubai Marina Walk more than 8 times this week." },
          },
        },
        WeeklyReportResponse: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'success' },
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                reportingPeriod: { $ref: '#/components/schemas/WeeklyReportReportingPeriod' },
                summary: { $ref: '#/components/schemas/WeeklyReportSummary' },
                comparison: { $ref: '#/components/schemas/WeeklyReportComparison' },
                communityRank: { $ref: '#/components/schemas/WeeklyReportCommunityRank' },
                dailyBreakdown: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/WeeklyReportDailyBreakdown' },
                },
                highlights: { $ref: '#/components/schemas/WeeklyReportHighlights' },
                distanceEquivalent: { $ref: '#/components/schemas/WeeklyReportDistanceEquivalent' },
              },
            },
          },
        },
        HomeSummaryResponse: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'success' },
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid', example: 'c4e40277-2b74-4bca-8f3a-969427b5e406' },
                email: { type: 'string', example: 'mover@sabisweat.com' },
                username: { type: 'string', nullable: true, example: 'sabimover' },
                firstName: { type: 'string', nullable: true, example: 'Tami' },
                lastName: { type: 'string', nullable: true, example: 'Akin' },
                stepsToday: { type: 'integer', example: 5420 },
                distanceTodayKm: { type: 'number', example: 4.1 },
                stepGoal: { type: 'integer', example: 10000 },
                progressPercent: { type: 'integer', example: 54 },
                dailyAvgSteps: { type: 'integer', example: 8120 },
                todayFeedPreview: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      title: { type: 'string' },
                      category: { type: 'string' },
                      start_at: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
        PointsBalanceResponse: {
          type: 'object',
          properties: {
            pointsBalance: { type: 'integer', example: 1250 },
          },
        },
        NotificationInboxItem: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', example: '9a8b7c6d-5e4f-3a2b-1c0d-e9f8a7b6c5d4' },
            type: { type: 'string', example: 'STREAK_ALERT' },
            title: { type: 'string', example: "Don't break the chain" },
            body: { type: 'string', example: 'Complete your daily steps before midnight to keep your 7-day streak alive' },
            imageUrl: { type: 'string', nullable: true, example: 'https://cdn.sabisweat.com/flame.png' },
            screen: { type: 'string', nullable: true, example: 'StreakDetails' },
            params: { type: 'object', nullable: true },
            isRead: { type: 'boolean', example: false },
            createdAt: { type: 'string', format: 'date-time', example: '2026-11-09T18:30:00.000Z' },
          },
        },
        PushDeviceRegistration: {
          type: 'object',
          required: ['token', 'platform'],
          properties: {
            token: { type: 'string', example: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]' },
            platform: { type: 'string', enum: ['ios', 'android', 'web'], example: 'ios' },
            deviceId: { type: 'string', example: 'device_abc123' },
            deviceName: { type: 'string', example: 'iPhone 15 Pro' },
            appId: { type: 'string', example: 'com.sabisweat.app' },
            appVersion: { type: 'string', example: '1.0.0' },
            timezone: { type: 'string', example: 'Africa/Lagos' },
          },
        },
        AdminCreateChallengeRequest: {
          type: 'object',
          required: ['title', 'startAt', 'endAt'],
          properties: {
            title: { type: 'string', maxLength: 35, example: 'Lagos 10K Daily Streak' },
            subtitle: { type: 'string', example: 'Hit 10,000 steps every day for 7 days' },
            description: {
              type: 'string',
              maxLength: 250,
              example: 'Walk or run 10,000 steps every day for a full week to enter the prize draw and earn an exclusive badge.',
            },
            goalType: {
              type: 'string',
              enum: ['daily_step', 'steps_goal', 'most_steps', 'steps'],
              default: 'steps',
              description:
                "Challenge format: 'daily_step' (hit goalValue steps every day), 'steps_goal' (cumulative steps total over the window), 'most_steps' (leaderboard race with no fixed step cap; goalValue defaults to 0), or legacy 'steps'.",
              example: 'daily_step',
            },
            goalValue: {
              type: 'integer',
              minimum: 0,
              description:
                "Step target. Optional for 'most_steps' (defaults to 0). Defaults to 10000 for 'daily_step' and 50000 for 'steps_goal' if omitted.",
              example: 10000,
            },
            startAt: { type: 'string', format: 'date-time', example: '2026-12-01T00:00:00.000Z' },
            endAt: { type: 'string', format: 'date-time', example: '2026-12-08T23:59:59.000Z' },
            rewardText: { type: 'string', maxLength: 30, example: '₦100K Draw + Badge' },
            rewardId: {
              type: 'string',
              enum: ['emerald', 'silver', 'gold', 'bronze', 'sapphire', 'ruby', 'amethyst'],
              nullable: true,
              description: 'One of the 7 mobile challenge badge identifiers.',
              example: 'emerald',
            },
            rules: {
              type: 'array',
              maxItems: 5,
              items: { type: 'string' },
              description: 'Up to 5 bullet-point challenge rules shown on the challenge detail screen.',
              example: ['Complete at least 10,000 steps daily', 'Steps must be synced via the Sabi Sweat app'],
            },
            sponsorText: { type: 'string', nullable: true, example: 'Sponsored by Sabi Sweat' },
            heroImageUrl: {
              type: 'string',
              nullable: true,
              description: 'Direct public URL for the hero banner image (alternative to heroImageBase64).',
              example: 'https://cdn.sabisweat.com/challenges/lagos-10k-hero.jpg',
            },
            heroImageBase64: {
              type: 'string',
              nullable: true,
              description: 'Base64 data URL (jpeg, png, webp, gif; max 5MB). Uploaded automatically to Supabase Storage.',
            },
            challengeImage: {
              type: 'string',
              nullable: true,
              description: 'Optional base64 data URL (uploaded automatically to Supabase Storage) or public URL for the secondary challenge image.',
            },
            challengeImageBase64: {
              type: 'string',
              nullable: true,
              description: 'Optional alias for base64 secondary challenge image. Uploaded automatically to Supabase Storage.',
            },
            country: {
              type: 'string',
              nullable: true,
              description: 'Optional country name. Omit both country and region for Global challenges.',
              example: 'Nigeria',
            },
            region: {
              type: 'string',
              nullable: true,
              description: 'Optional region/state name. Omit for Global challenges.',
              example: 'Lagos',
            },
            maxParticipants: {
              type: 'integer',
              minimum: 1,
              nullable: true,
              description: 'Optional cap on total participants. Omit or set null for unlimited.',
              example: 500,
            },
            whoCanJoin: {
              type: 'string',
              enum: ['everyone', 'club_members'],
              default: 'everyone',
              example: 'everyone',
            },
            leaderboardVisibility: {
              type: 'string',
              enum: ['public', 'private'],
              default: 'public',
              example: 'public',
            },
            isOfficial: {
              type: 'boolean',
              default: true,
              description: 'Enforced server-side as true for admin-created challenges.',
              example: true,
            },
            creatorType: {
              type: 'string',
              enum: ['sabi_sweat'],
              default: 'sabi_sweat',
              description: "Enforced server-side as 'sabi_sweat' for admin-created challenges.",
              example: 'sabi_sweat',
            },
            hostName: { type: 'string', default: 'Sabi Sweat', example: 'Sabi Sweat' },
            hostLogoUrl: { type: 'string', nullable: true, example: 'https://cdn.sabisweat.com/logo.png' },
            hostClubId: {
              type: 'string',
              nullable: true,
              description: 'Optional host club UUID or handle if hosting on behalf of a club.',
            },
            coHostClubId: {
              type: 'string',
              nullable: true,
              description: 'Optional approved club UUID or handle to list as a co-host on the challenge.',
            },
            hasPrizeDraw: { type: 'boolean', default: false, example: true },
            prizeAmount: { type: 'number', minimum: 0, description: 'Required and must be > 0 when hasPrizeDraw is true.', example: 100000 },
            prizeCurrency: { type: 'string', default: 'NGN', example: 'NGN' },
          },
        },
        AdminUpdateChallengeRequest: {
          type: 'object',
          description: 'Partial update payload. Include only the fields you want to change.',
          properties: {
            title: { type: 'string', example: 'Lagos 10K Daily Streak (Updated)' },
            subtitle: { type: 'string' },
            description: { type: 'string' },
            goalType: {
              type: 'string',
              enum: ['daily_step', 'steps_goal', 'most_steps', 'steps'],
            },
            goalValue: { type: 'integer', minimum: 0, nullable: true },
            startAt: { type: 'string', format: 'date-time' },
            endAt: { type: 'string', format: 'date-time' },
            rewardText: { type: 'string' },
            rewardId: { type: 'string', nullable: true },
            rules: { type: 'array', items: { type: 'string' }, nullable: true },
            goals: { type: 'array', items: { type: 'string' }, nullable: true },
            sponsorText: { type: 'string', nullable: true },
            heroImageUrl: { type: 'string', nullable: true },
            heroImageBase64: { type: 'string', nullable: true, description: 'Base64 data URL; uploaded to storage automatically.' },
            challengeImage: { type: 'string', nullable: true },
            challengeImageBase64: { type: 'string', nullable: true, description: 'Base64 data URL; uploaded to storage automatically.' },
            cityTag: { type: 'string', nullable: true },
            country: { type: 'string', nullable: true },
            region: { type: 'string', nullable: true },
            maxParticipants: { type: 'integer', minimum: 1, nullable: true, description: 'Pass null to remove participant cap.' },
            whoCanJoin: { type: 'string', enum: ['everyone', 'club_members'] },
            leaderboardVisibility: { type: 'string', enum: ['public', 'private'] },
            isOfficial: { type: 'boolean' },
            creatorType: { type: 'string', enum: ['sabi_sweat', 'club'] },
            hostName: { type: 'string' },
            hostLogoUrl: { type: 'string', nullable: true },
            hostClubId: { type: 'string', nullable: true },
            coHostClubId: { type: 'string', format: 'uuid', nullable: true, description: 'Pass null to remove the co-host club.' },
            hasPrizeDraw: { type: 'boolean' },
            prizeAmount: { type: 'number', minimum: 0, nullable: true },
            prizeCurrency: { type: 'string', example: 'NGN' },
          },
        },
        AdminChallengeItem: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', example: 'd3b07384-d113-4a0b-a63e-6d9b3a3d2427' },
            title: { type: 'string', example: 'Lagos 10K Daily Streak' },
            subtitle: { type: 'string', example: 'Hit 10,000 steps every day for 7 days' },
            description: { type: 'string', nullable: true },
            rewardText: { type: 'string', example: '₦100,000 Prize Draw + Exclusive Badge' },
            rewardId: { type: 'string', nullable: true, example: 'badge_lagos_december' },
            rules: { type: 'array', items: { type: 'string' } },
            goals: { type: 'array', items: { type: 'string' } },
            sponsorText: { type: 'string', nullable: true },
            heroImageUrl: { type: 'string', nullable: true },
            challengeImage: { type: 'string', nullable: true },
            cityTag: { type: 'string', nullable: true, example: 'Lagos' },
            country: { type: 'string', nullable: true, example: 'Nigeria' },
            region: { type: 'string', nullable: true, example: 'Lagos' },
            startAt: { type: 'string', format: 'date-time' },
            endAt: { type: 'string', format: 'date-time' },
            goalType: { type: 'string', enum: ['daily_step', 'steps_goal', 'most_steps', 'steps'], example: 'daily_step' },
            goalValue: { type: 'integer', example: 10000 },
            maxParticipants: { type: 'integer', nullable: true, example: 500 },
            hostName: { type: 'string', example: 'Sabi Sweat' },
            hostLogoUrl: { type: 'string', nullable: true },
            hostClubId: { type: 'string', nullable: true },
            coHostClubId: { type: 'string', nullable: true },
            isOfficial: { type: 'boolean', example: true },
            creatorType: { type: 'string', enum: ['sabi_sweat', 'club'], example: 'sabi_sweat' },
            hasPrizeDraw: { type: 'boolean', example: true },
            prizeAmount: { type: 'number', example: 100000 },
            prizeCurrency: { type: 'string', example: 'NGN' },
            whoCanJoin: { type: 'string', enum: ['everyone', 'club_members'], example: 'everyone' },
            leaderboardVisibility: { type: 'string', enum: ['public', 'private'], example: 'public' },
            published: { type: 'boolean', example: true },
            visible: { type: 'boolean', example: true },
          },
        },
        AdminChallengeOverviewResponse: {
          type: 'object',
          properties: {
            challenges: {
              type: 'array',
              items: { $ref: '#/components/schemas/AdminChallengeItem' },
            },
            total: { type: 'integer', example: 24 },
            page: { type: 'integer', example: 1 },
            size: { type: 'integer', example: 10 },
          },
        },
        AdminClubItem: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', example: '43bf4206-8d65-4f35-985e-5bb49dfa68c0' },
            clubId: { type: 'string', example: 'sabisweat-lagos' },
            name: { type: 'string', example: 'Sabi Sweat Lagos' },
            tag: { type: 'string', example: 'sabisweat-lagos' },
            description: { type: 'string', example: 'Official Sabi Sweat running and walking club in Lagos.' },
            locationScope: { type: 'string', enum: ['single', 'multiple', 'global'], example: 'single' },
            locationText: { type: 'string', example: 'Lagos, Nigeria' },
            country: { type: 'string', nullable: true, example: 'Nigeria' },
            countryCode: { type: 'string', nullable: true, example: 'NG' },
            regions: { type: 'array', items: { type: 'string' }, example: ['Lagos'] },
            theme: { type: 'string', enum: ['green', 'orange', 'purple', 'blue', 'pink', 'yellow', 'dark', 'white'], example: 'green' },
            isPrivate: { type: 'boolean', example: false },
            isOfficial: { type: 'boolean', example: true },
            memberCount: { type: 'integer', example: 128 },
            profileImageUrl: { type: 'string', nullable: true, example: 'https://cdn.sabisweat.com/clubs/profile.jpg' },
            coverImageUrl: { type: 'string', nullable: true, example: 'https://cdn.sabisweat.com/clubs/cover.jpg' },
            status: { type: 'string', enum: ['active', 'pending', 'declined'], example: 'active' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        AdminClubDetail: {
          allOf: [
            { $ref: '#/components/schemas/AdminClubItem' },
            {
              type: 'object',
              properties: {
                declineReason: { type: 'string', nullable: true, example: null },
                createdBy: {
                  type: 'object',
                  nullable: true,
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    displayName: { type: 'string', example: 'Ada Okafor' },
                    username: { type: 'string', example: 'ada_moves' },
                    email: { type: 'string', example: 'ada@example.com' },
                  },
                },
              },
            },
          ],
        },
        AdminUpdateClubStatusRequest: {
          type: 'object',
          required: ['status'],
          properties: {
            status: {
              type: 'string',
              enum: ['active', 'declined'],
              description: "Set to 'active' to approve or 'declined' to reject the club.",
              example: 'active',
            },
            reason: {
              type: 'string',
              nullable: true,
              maxLength: 500,
              description: 'Optional decline reason persisted when status is declined.',
              example: 'Club description violates community guidelines.',
            },
          },
        },
        AdminClubsSummary: {
          type: 'object',
          properties: {
            totalClubs: { type: 'integer', example: 42 },
            officialClubs: { type: 'integer', example: 5 },
            reportedClubs: { type: 'integer', example: 2 },
          },
        },
        AdminClubsListResponse: {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/AdminClubItem' },
            },
            total: { type: 'integer', example: 42 },
            page: { type: 'integer', example: 1 },
            size: { type: 'integer', example: 20 },
            summary: { $ref: '#/components/schemas/AdminClubsSummary' },
          },
        },
        AdminCreateClubRequest: {
          type: 'object',
          required: ['name', 'clubId', 'description'],
          properties: {
            name: { type: 'string', maxLength: 35, example: 'Sabi Sweat Lagos' },
            clubId: { type: 'string', description: 'Unique club slug/handle', example: 'sabisweat-lagos' },
            description: { type: 'string', maxLength: 250, example: 'Official Sabi Sweat running and walking club in Lagos.' },
            tag: { type: 'string', example: 'brand' },
            locationScope: { type: 'string', enum: ['single', 'multiple', 'global'], default: 'global', example: 'single' },
            locationText: { type: 'string', example: 'Lagos, Nigeria' },
            country: { type: 'string', nullable: true, description: 'Required when locationScope is single; omitted for global.', example: 'Nigeria' },
            countryCode: { type: 'string', nullable: true, description: '2-letter ISO code (e.g. NG)', example: 'NG' },
            regions: { type: 'array', items: { type: 'string' }, example: ['Lagos'] },
            isPrivate: { type: 'boolean', default: false, example: false },
            isOfficial: { type: 'boolean', default: true, example: true },
            theme: { type: 'string', enum: ['green', 'orange', 'purple', 'blue', 'pink', 'yellow'], default: 'green', example: 'green' },
            profileImageBase64: { type: 'string', nullable: true, description: 'Optional base64 data URL (jpeg, png, webp, gif; max 5MB).' },
            heroImageBase64: { type: 'string', nullable: true, description: 'Optional base64 data URL for cover/hero image (jpeg, png, webp, gif; max 5MB).' },
          },
        },
        AdminClubReportItem: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            clubId: { type: 'string', format: 'uuid' },
            clubName: { type: 'string', example: 'The Movers' },
            clubTag: { type: 'string', example: 'the_movers' },
            clubImageUrl: { type: 'string', nullable: true },
            reason: { type: 'string', example: 'spam_scams_promotions' },
            reportedSections: { type: 'array', items: { type: 'string' }, example: ['club_name', 'club_description'] },
            details: { type: 'string', nullable: true, example: 'Spam links posted in description.' },
            status: { type: 'string', enum: ['pending', 'reviewed', 'resolved'], example: 'pending' },
            createdAt: { type: 'string', format: 'date-time' },
            reportedBy: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                displayName: { type: 'string', example: 'Ada Okafor' },
                username: { type: 'string', example: 'ada_moves' },
                email: { type: 'string', example: 'ada@example.com' },
              },
            },
          },
        },
        AdminClubReportsResponse: {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/AdminClubReportItem' },
            },
            total: { type: 'integer', example: 3 },
            page: { type: 'integer', example: 1 },
            size: { type: 'integer', example: 20 },
          },
        },
        AdminTriviaOptionInput: {
          type: 'object',
          required: ['text'],
          properties: {
            id: { type: 'string', example: 'A', description: 'Option ID (defaults to A, B, C, D... if omitted)' },
            label: { type: 'string', example: 'A', description: 'Display letter label (defaults to id)' },
            text: { type: 'string', example: '150 minutes of moderate aerobic activity' },
          },
        },
        AdminTriviaQuestionInput: {
          type: 'object',
          required: ['prompt', 'options', 'correctOptionId'],
          properties: {
            category: {
              type: 'string',
              default: 'MOVEMENT',
              example: 'MOVEMENT',
              description: 'Uppercase category tag shown on the question card (e.g. MOVEMENT, NUTRITION, RECOVERY, WELLNESS)',
            },
            prompt: {
              type: 'string',
              example: 'How many minutes of moderate aerobic activity per week does the WHO recommend for adults?',
            },
            options: {
              type: 'array',
              minItems: 2,
              items: { $ref: '#/components/schemas/AdminTriviaOptionInput' },
              description: 'At least 2 answer choices (objects with id/label/text or plain strings).',
            },
            correctOptionId: {
              type: 'string',
              example: 'B',
              description: 'Must match one of the option IDs in the options array.',
            },
            explanation: {
              type: 'string',
              example: 'The WHO recommends at least 150 to 300 minutes of moderate-intensity aerobic physical activity weekly.',
              description: 'Short explanation revealed after the round closes.',
            },
          },
        },
        AdminCreateTriviaRoundRequest: {
          type: 'object',
          required: ['title', 'closesAt', 'questions'],
          properties: {
            title: { type: 'string', example: 'Move your mind.' },
            subtitle: { type: 'string', example: 'A little knowledge. A stronger community.' },
            weekLabel: {
              type: 'string',
              description: 'Optional display label. Auto-computed from startsAt using monthly week numbering (e.g. "Week 1 · Thur 3 Dec") if omitted.',
              example: 'Week 1 · Thur 3 Dec',
            },
            weekNumber: {
              type: 'integer',
              nullable: true,
              description: 'Optional week-of-month number (1–5). Auto-computed from startsAt if omitted.',
              example: 1,
            },
            startsAt: {
              type: 'string',
              format: 'date-time',
              description: 'ISO-8601 UTC timestamp when trivia opens (typically Thursday 00:00Z). Defaults to current time if omitted.',
              example: '2026-12-03T00:00:00.000Z',
            },
            closesAt: {
              type: 'string',
              format: 'date-time',
              description: 'ISO-8601 UTC timestamp when submissions close and answers unlock (must be after startsAt; typically 24 hours later).',
              example: '2026-12-04T00:00:00.000Z',
            },
            durationHours: {
              type: 'integer',
              minimum: 1,
              description: 'Optional display duration in hours. Auto-calculated from closesAt - startsAt if omitted.',
              example: 24,
            },
            pointsPerQuestion: {
              type: 'integer',
              minimum: 1,
              default: 20,
              example: 20,
            },
            status: {
              type: 'string',
              enum: ['draft', 'published', 'closed', 'archived'],
              default: 'published',
              description: 'Use "draft" to save without showing to users, or "published" to schedule/go live.',
              example: 'published',
            },
            questions: {
              type: 'array',
              minItems: 1,
              items: { $ref: '#/components/schemas/AdminTriviaQuestionInput' },
            },
          },
        },
        AdminUpdateTriviaRoundRequest: {
          type: 'object',
          description: 'Partial update payload. Include only fields to modify. Passing `questions` replaces all questions in this round.',
          properties: {
            title: { type: 'string' },
            subtitle: { type: 'string' },
            weekLabel: { type: 'string' },
            weekNumber: { type: 'integer', nullable: true },
            startsAt: { type: 'string', format: 'date-time' },
            closesAt: { type: 'string', format: 'date-time' },
            durationHours: { type: 'integer', minimum: 1 },
            pointsPerQuestion: { type: 'integer', minimum: 1 },
            status: { type: 'string', enum: ['draft', 'published', 'closed', 'archived'] },
            questions: {
              type: 'array',
              minItems: 1,
              items: { $ref: '#/components/schemas/AdminTriviaQuestionInput' },
            },
          },
        },
        AdminTriviaRoundResponse: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            week_label: { type: 'string', example: 'Week 1 · Thur 3 Dec' },
            week_number: { type: 'integer', nullable: true, example: 1 },
            title: { type: 'string', example: 'Move your mind.' },
            subtitle: { type: 'string', example: 'A little knowledge. A stronger community.' },
            duration_hours: { type: 'integer', example: 24 },
            points_per_question: { type: 'integer', example: 20 },
            starts_at: { type: 'string', format: 'date-time' },
            closes_at: { type: 'string', format: 'date-time' },
            status: { type: 'string', enum: ['draft', 'published', 'closed', 'archived'] },
            participantCount: { type: 'integer', example: 42 },
            draftCount: { type: 'integer', example: 5 },
            averageScore: { type: 'number', example: 3.8 },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  round_id: { type: 'string', format: 'uuid' },
                  sort_order: { type: 'integer', example: 0 },
                  category: { type: 'string', example: 'MOVEMENT' },
                  prompt: { type: 'string' },
                  options: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/AdminTriviaOptionInput' },
                  },
                  correct_option_id: { type: 'string', example: 'B' },
                  explanation: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  },
  apis: [
    path.join(__dirname, '../routes/*.ts'),
    path.join(__dirname, '../routes/*.js'),
    './src/routes/*.ts',
    './dist/routes/*.js',
  ],
};

let cachedSwaggerSetupHandler: RequestHandler | null = null;

function getSwaggerSetupHandler(): RequestHandler {
  if (!cachedSwaggerSetupHandler) {
    const specs = swaggerJsdoc(options);
    cachedSwaggerSetupHandler = swaggerUi.setup(specs);
  }
  return cachedSwaggerSetupHandler;
}

export const setupSwagger = (app: Application): void => {
  app.use('/api-docs', swaggerUi.serve, (req: Request, res: Response, next: NextFunction) => {
    return getSwaggerSetupHandler()(req, res, next);
  });
};

export default setupSwagger;
