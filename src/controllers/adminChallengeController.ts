/**
 * Admin Challenge Controller
 *
 * Handles management of challenges from the Sabi Sweat Admin Web Portal.
 * Automatically marks admin-created challenges as official Sabi Sweat challenges
 * using the existing challengeService ownership mechanism (is_official: true, creator_type: 'sabi_sweat').
 */

import { Request, Response, NextFunction } from 'express';
import { supabase } from '../config/database';
import * as challengeService from '../services/challengeService';
import {
  isBase64ImageDataUrl,
  uploadValidatedBase64Image,
  validateAndParseBase64Image,
} from '../utils/imageUpload';

const VALID_GOAL_TYPES = new Set(['daily_step', 'steps_goal', 'most_steps', 'steps']);
const VALID_REWARD_IDS = new Set([
  'emerald',
  'silver',
  'gold',
  'bronze',
  'sapphire',
  'ruby',
  'amethyst',
]);
const VALID_WHO_CAN_JOIN = new Set(['everyone', 'club_members']);
const VALID_LEADERBOARD_VISIBILITY = new Set(['public', 'private']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HTTP_URL_REGEX = /^https?:\/\//i;

const MAX_TITLE_LENGTH = 35;
const MAX_DESCRIPTION_LENGTH = 250;
const MAX_REWARD_TEXT_LENGTH = 30;
const MAX_RULES_COUNT = 5;

function parseOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
}

function parseStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function resolveCoHostClubId(rawClubId: string): Promise<string> {
  const trimmed = rawClubId.trim();
  let club: { id: string; status: string } | null = null;

  if (UUID_REGEX.test(trimmed)) {
    const { data, error } = await supabase
      .from('clubs')
      .select('id, status')
      .eq('id', trimmed)
      .maybeSingle();
    if (error) throw error;
    club = data;
  } else {
    const sanitizedTag = trimmed.replace(/^@/, '');
    const { data, error } = await supabase
      .from('clubs')
      .select('id, status')
      .ilike('tag', sanitizedTag)
      .maybeSingle();
    if (error) throw error;
    club = data;
  }

  if (!club) {
    throw { status: 404, message: 'Co-host club not found' };
  }
  if (club.status !== 'approved') {
    throw { status: 403, message: 'Co-host club must be approved' };
  }
  return club.id;
}

export const createAdminChallenge = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      title,
      subtitle,
      description,
      rewardText,
      rewardId,
      rules,
      goals,
      sponsorText,
      heroImageUrl,
      heroImageBase64,
      challengeImage,
      challengeImageBase64,
      startAt,
      endAt,
      goalType,
      goalValue,
      maxParticipants,
      cityTag,
      country,
      region,
      hostName,
      hostLogoUrl,
      hostClubId,
      coHostClubId,
      whoCanJoin,
      leaderboardVisibility,
      hasPrizeDraw,
      prizeAmount,
      prizeCurrency,
      isFeatured,
    } = req.body ?? {};

    // 1. Required fields & string length validations
    if (typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ success: false, message: 'title is required' });
      return;
    }
    const cleanTitle = title.trim();
    if (cleanTitle.length > MAX_TITLE_LENGTH) {
      res.status(400).json({
        success: false,
        message: `title must be at most ${MAX_TITLE_LENGTH} characters`,
      });
      return;
    }

    if (typeof startAt !== 'string' || !startAt.trim()) {
      res.status(400).json({ success: false, message: 'startAt is required' });
      return;
    }
    if (typeof endAt !== 'string' || !endAt.trim()) {
      res.status(400).json({ success: false, message: 'endAt is required' });
      return;
    }

    const startDate = new Date(startAt.trim());
    const endDate = new Date(endAt.trim());
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      res.status(400).json({ success: false, message: 'Invalid startAt or endAt date format' });
      return;
    }
    if (endDate <= startDate) {
      res.status(400).json({ success: false, message: 'endAt must be after startAt' });
      return;
    }

    const cleanDescription = parseOptionalString(description);
    if (cleanDescription && cleanDescription.length > MAX_DESCRIPTION_LENGTH) {
      res.status(400).json({
        success: false,
        message: `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`,
      });
      return;
    }

    const cleanRewardText = parseOptionalString(rewardText);
    if (cleanRewardText && cleanRewardText.length > MAX_REWARD_TEXT_LENGTH) {
      res.status(400).json({
        success: false,
        message: `rewardText must be at most ${MAX_REWARD_TEXT_LENGTH} characters`,
      });
      return;
    }

    // 2. Reward badge identifier validation (all 7 mobile badges)
    const rawRewardId = parseOptionalString(rewardId);
    const normalizedRewardId = rawRewardId ? rawRewardId.toLowerCase() : undefined;
    if (normalizedRewardId && !VALID_REWARD_IDS.has(normalizedRewardId)) {
      res.status(400).json({
        success: false,
        message: `rewardId must be one of: ${Array.from(VALID_REWARD_IDS).join(', ')}`,
      });
      return;
    }

    // 3. Goal type & goal value validation
    const rawGoalType = parseOptionalString(goalType);
    const normalizedGoalType = rawGoalType ? rawGoalType.toLowerCase() : 'steps';
    if (!VALID_GOAL_TYPES.has(normalizedGoalType)) {
      res.status(400).json({
        success: false,
        message: "goalType must be one of 'daily_step', 'steps_goal', 'most_steps', or 'steps'",
      });
      return;
    }

    let parsedGoalValue: number | undefined;
    if (goalValue !== undefined && goalValue !== null && goalValue !== '') {
      const num = parseOptionalNumber(goalValue);
      if (num === undefined || !Number.isInteger(num)) {
        res.status(400).json({ success: false, message: 'goalValue must be an integer' });
        return;
      }
      if (normalizedGoalType === 'most_steps') {
        if (num < 0) {
          res.status(400).json({ success: false, message: 'goalValue must be 0 or greater' });
          return;
        }
      } else if (num < 1) {
        res.status(400).json({
          success: false,
          message: `goalValue must be a positive integer for ${normalizedGoalType}`,
        });
        return;
      }
      parsedGoalValue = num;
    }

    // 4. Rules & optional legacy goals validation
    if (rules !== undefined && !Array.isArray(rules)) {
      res.status(400).json({ success: false, message: 'rules must be an array of strings' });
      return;
    }
    const parsedRules = parseStringArray(rules);
    if (parsedRules && parsedRules.length > MAX_RULES_COUNT) {
      res.status(400).json({
        success: false,
        message: `A maximum of ${MAX_RULES_COUNT} rules is allowed`,
      });
      return;
    }

    if (goals !== undefined && !Array.isArray(goals)) {
      res.status(400).json({ success: false, message: 'goals must be an array of strings' });
      return;
    }

    // 5. Participant limit, visibility, and join scope validation
    let parsedMaxParticipants: number | undefined;
    if (maxParticipants !== undefined && maxParticipants !== null && maxParticipants !== '') {
      const num = parseOptionalNumber(maxParticipants);
      if (num === undefined || !Number.isInteger(num) || num < 1) {
        res.status(400).json({
          success: false,
          message: 'maxParticipants must be a positive integer',
        });
        return;
      }
      parsedMaxParticipants = num;
    }

    const parsedWhoCanJoin = parseOptionalString(whoCanJoin);
    if (parsedWhoCanJoin && !VALID_WHO_CAN_JOIN.has(parsedWhoCanJoin)) {
      res.status(400).json({
        success: false,
        message: "whoCanJoin must be 'everyone' or 'club_members'",
      });
      return;
    }

    const parsedLeaderboardVisibility = parseOptionalString(leaderboardVisibility);
    if (parsedLeaderboardVisibility && !VALID_LEADERBOARD_VISIBILITY.has(parsedLeaderboardVisibility)) {
      res.status(400).json({
        success: false,
        message: "leaderboardVisibility must be 'public' or 'private'",
      });
      return;
    }

    // 6. Prize draw & featured validation
    const parsedHasPrizeDraw = parseOptionalBoolean(hasPrizeDraw) ?? false;
    let parsedIsFeatured = false;
    if (isFeatured !== undefined) {
      const parsed = parseOptionalBoolean(isFeatured);
      if (parsed === undefined) {
        res.status(400).json({ success: false, message: 'isFeatured must be a boolean' });
        return;
      }
      if (parsed && endDate.getTime() <= Date.now()) {
        res.status(400).json({
          success: false,
          message: 'Only active or upcoming challenges can be featured',
        });
        return;
      }
      parsedIsFeatured = parsed;
    }
    let parsedPrizeAmount: number | undefined;
    const parsedPrizeCurrency = parseOptionalString(prizeCurrency)?.toUpperCase() ?? 'NGN';

    if (parsedHasPrizeDraw) {
      const num = parseOptionalNumber(prizeAmount);
      if (num === undefined || num <= 0) {
        res.status(400).json({
          success: false,
          message: 'prizeAmount must be a positive number when hasPrizeDraw is enabled',
        });
        return;
      }
      if (!parsedPrizeCurrency || parsedPrizeCurrency.length < 3 || parsedPrizeCurrency.length > 5) {
        res.status(400).json({
          success: false,
          message: 'prizeCurrency must be a valid currency code (e.g. NGN, GBP, USD)',
        });
        return;
      }
      parsedPrizeAmount = num;
    } else if (prizeAmount !== undefined && prizeAmount !== null && prizeAmount !== '') {
      const num = parseOptionalNumber(prizeAmount);
      if (num === undefined || num < 0) {
        res.status(400).json({ success: false, message: 'prizeAmount must be a non-negative number' });
        return;
      }
      parsedPrizeAmount = num;
    }

    // 7. Image validation (heroImageBase64 and optional challengeImage / challengeImageBase64)
    let resolvedHeroImageBase64: string | undefined;
    if (typeof heroImageBase64 === 'string' && heroImageBase64.trim()) {
      validateAndParseBase64Image(heroImageBase64, 'heroImageBase64');
      resolvedHeroImageBase64 = heroImageBase64.trim();
    }

    let resolvedChallengeImageUrl: string | undefined;
    let resolvedChallengeImageBase64: string | undefined;

    if (typeof challengeImageBase64 === 'string' && challengeImageBase64.trim()) {
      validateAndParseBase64Image(challengeImageBase64, 'challengeImageBase64');
      resolvedChallengeImageBase64 = challengeImageBase64.trim();
    } else if (typeof challengeImage === 'string' && challengeImage.trim()) {
      const trimmedChallengeImg = challengeImage.trim();
      if (HTTP_URL_REGEX.test(trimmedChallengeImg)) {
        resolvedChallengeImageUrl = trimmedChallengeImg;
      } else {
        // Admin dashboard sends base64 data URL under `challengeImage` — validate and upload to Storage
        validateAndParseBase64Image(trimmedChallengeImg, 'challengeImage');
        resolvedChallengeImageBase64 = trimmedChallengeImg;
      }
    }

    // 8. Co-host club resolution & validation
    const rawCoHostClubId = parseOptionalString(coHostClubId);
    const resolvedCoHostClubId = rawCoHostClubId
      ? await resolveCoHostClubId(rawCoHostClubId)
      : undefined;

    // 9. Location handling (preserve Global when country/region/cityTag are all omitted)
    const parsedCityTag = parseOptionalString(cityTag);
    const parsedCountry =
      parseOptionalString(country) ??
      (parsedCityTag
        ? parsedCityTag.toLowerCase() === 'london'
          ? 'United Kingdom'
          : 'Nigeria'
        : undefined);
    const parsedRegion = parseOptionalString(region) ?? parsedCityTag;

    const userId = req.user?.id || 'admin-system';

    // Server-enforced official ownership via existing challengeService source of truth
    const challenge = await challengeService.createChallenge(
      {
        title: cleanTitle,
        subtitle: parseOptionalString(subtitle),
        description: cleanDescription,
        rewardText: cleanRewardText,
        rewardId: normalizedRewardId,
        rules: parsedRules,
        goals: parseStringArray(goals),
        sponsorText: parseOptionalString(sponsorText),
        heroImageUrl: parseOptionalString(heroImageUrl),
        heroImageBase64: resolvedHeroImageBase64,
        challengeImage: resolvedChallengeImageUrl,
        challengeImageBase64: resolvedChallengeImageBase64,
        startAt: startDate.toISOString(),
        endAt: endDate.toISOString(),
        goalType: normalizedGoalType,
        goalValue: parsedGoalValue,
        maxParticipants: parsedMaxParticipants,
        cityTag: parsedCityTag,
        country: parsedCountry,
        region: parsedRegion,
        isOfficial: true,
        isFeatured: parsedIsFeatured,
        creatorType: 'sabi_sweat',
        hostName: parseOptionalString(hostName) ?? 'Sabi Sweat',
        hostLogoUrl: parseOptionalString(hostLogoUrl),
        hostClubId: parseOptionalString(hostClubId),
        coHostClubId: resolvedCoHostClubId,
        whoCanJoin: parsedWhoCanJoin ?? 'everyone',
        leaderboardVisibility: parsedLeaderboardVisibility ?? 'public',
        hasPrizeDraw: parsedHasPrizeDraw,
        prizeAmount: parsedPrizeAmount,
        prizeCurrency: parsedPrizeCurrency,
      },
      userId
    );

    // Preserve existing CreateChallengeResponse keys while returning full challenge metadata
    res.status(201).json({
      id: challenge.id,
      title: challenge.title,
      subtitle: challenge.subtitle,
      description: challenge.description ?? null,
      rewardText: challenge.rewardText,
      rewardId: challenge.rewardId ?? null,
      rules: challenge.rules ?? [],
      goals: challenge.goals ?? [],
      sponsorText: challenge.sponsorText ?? null,
      heroImageUrl: challenge.heroImageBase64 ?? null,
      challengeImage: challenge.challengeImage ?? null,
      cityTag: challenge.cityTag ?? null,
      country: challenge.country ?? null,
      region: challenge.region ?? null,
      startAt: challenge.startAt,
      endAt: challenge.endAt,
      goalType: challenge.goalType || 'steps',
      goalValue: challenge.goalValue ?? 0,
      maxParticipants: challenge.maxParticipants ?? null,
      host: challenge.host ?? null,
      coHosts: challenge.coHosts ?? [],
      isOfficial: Boolean(challenge.isOfficial),
      isFeatured: Boolean(challenge.isFeatured),
      featuredAt: challenge.featuredAt ?? null,
      creatorType: challenge.creatorType || 'sabi_sweat',
      hasPrizeDraw: Boolean(challenge.hasPrizeDraw),
      prizeAmount: challenge.prizeAmount ?? 0,
      prizeCurrency: challenge.prizeCurrency ?? 'NGN',
      whoCanJoin: challenge.whoCanJoin ?? 'everyone',
      leaderboardVisibility: challenge.leaderboardVisibility ?? 'public',
      published: true,
      visible: true,
    });
  } catch (error: any) {
    if (error.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const getAdminChallengeOverview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const size = Math.min(100, Math.max(1, Number(req.query.size) || 10));
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
    const region = typeof req.query.region === 'string' ? req.query.region : undefined;
    const goalType = typeof req.query.goalType === 'string' ? req.query.goalType.trim() : undefined;
    const rawFeatured = parseOptionalString(req.query.featured)?.toLowerCase();

    let featuredFilter: boolean | undefined;
    if (rawFeatured && rawFeatured !== 'all') {
      if (rawFeatured === 'true') {
        featuredFilter = true;
      } else if (rawFeatured === 'false') {
        featuredFilter = false;
      } else {
        res.status(400).json({
          success: false,
          message: "featured must be 'true', 'false', or 'all'",
        });
        return;
      }
    }

    let query = supabase.from('challenges').select('*', { count: 'exact' });

    const now = new Date().toISOString();
    if (status === 'active') {
      query = query.lte('start_at', now).gte('end_at', now);
    } else if (status === 'upcoming') {
      query = query.gt('start_at', now);
    } else if (status === 'active_or_upcoming' || status === 'open') {
      query = query.gte('end_at', now);
    } else if (status === 'past' || status === 'ended') {
      query = query.lt('end_at', now);
    }

    if (region && region !== 'all') {
      query = query.or(`region.ilike.%${region}%,city_tag.ilike.%${region}%,country.ilike.%${region}%`);
    }

    if (goalType && goalType !== 'all') {
      query = query.eq('goal_type', goalType);
    }

    if (featuredFilter !== undefined) {
      query = query.eq('is_featured', featuredFilter);
    }

    const start = (page - 1) * size;
    const { data: rows, count, error } = await query
      .order('start_at', { ascending: false })
      .range(start, start + size - 1);

    if (error) throw error;

    const challenges = (rows || []).map((c: any) => ({
      id: c.id,
      title: c.title,
      subtitle: c.subtitle || '',
      description: c.description || '',
      startAt: c.start_at,
      endAt: c.end_at,
      goalType: c.goal_type || 'steps',
      goalValue: c.goal_value ?? 0,
      rewardText: c.reward_text || '',
      rewardId: c.reward_id ?? null,
      rules: Array.isArray(c.rules) ? c.rules : [],
      goals: Array.isArray(c.goals) ? c.goals : [],
      sponsorText: c.sponsor_text || '',
      heroImageUrl: c.hero_image_url || c.hero_image_base64 || null,
      challengeImage: c.challenge_image || null,
      cityTag: c.city_tag || '',
      country: c.country || '',
      region: c.region || '',
      maxParticipants: c.max_participants ?? null,
      hostName: c.host_name || 'Sabi Sweat',
      hostLogoUrl:
        challengeService.resolveChallengeHostLogoUrl({
          hostLogoUrl: c.host_logo_url,
          hostClubId: c.host_club_id,
          isOfficial: c.is_official,
          creatorType: c.creator_type,
        }) || null,
      hostClubId: c.host_club_id || null,
      coHostClubId: c.co_host_club_id || null,
      isOfficial: Boolean(c.is_official),
      isFeatured: Boolean(c.is_featured),
      featuredAt: c.featured_at ?? null,
      creatorType: c.creator_type === 'sabi_sweat' ? 'sabi_sweat' : 'club',
      hasPrizeDraw: Boolean(c.has_prize_draw),
      prizeAmount: c.prize_amount ?? 0,
      prizeCurrency: c.prize_currency || 'NGN',
      whoCanJoin: c.who_can_join || 'everyone',
      leaderboardVisibility: c.leaderboard_visibility || 'public',
      published: true,
      visible: true,
    }));

    res.status(200).json({
      challenges,
      total: count ?? challenges.length,
      page,
      size,
    });
  } catch (error) {
    next(error);
  }
};

export const getAdminChallengeById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id;
    const { data: challenge, error } = await supabase
      .from('challenges')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !challenge) {
      res.status(404).json({ success: false, message: 'Challenge not found' });
      return;
    }

    res.status(200).json({
      ...challenge,
      isFeatured: Boolean(challenge.is_featured),
      featuredAt: challenge.featured_at ?? null,
      host_logo_url:
        challengeService.resolveChallengeHostLogoUrl({
          hostLogoUrl: challenge.host_logo_url,
          hostClubId: challenge.host_club_id,
          isOfficial: challenge.is_official,
          creatorType: challenge.creator_type,
        }) || null,
    });
  } catch (error) {
    next(error);
  }
};

export const updateAdminChallenge = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const body = req.body ?? {};
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };

    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim()) {
        res.status(400).json({ success: false, message: 'title must be a non-empty string' });
        return;
      }
      if (body.title.trim().length > MAX_TITLE_LENGTH) {
        res.status(400).json({
          success: false,
          message: `title must be at most ${MAX_TITLE_LENGTH} characters`,
        });
        return;
      }
      updates.title = body.title.trim();
    }

    if (body.description !== undefined && body.description !== null) {
      if (typeof body.description !== 'string') {
        res.status(400).json({ success: false, message: 'description must be a string' });
        return;
      }
      if (body.description.trim().length > MAX_DESCRIPTION_LENGTH) {
        res.status(400).json({
          success: false,
          message: `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`,
        });
        return;
      }
      updates.description = body.description.trim();
    } else if (body.description === null) {
      updates.description = null;
    }

    if (body.rewardText !== undefined && body.rewardText !== null) {
      if (typeof body.rewardText !== 'string') {
        res.status(400).json({ success: false, message: 'rewardText must be a string' });
        return;
      }
      if (body.rewardText.trim().length > MAX_REWARD_TEXT_LENGTH) {
        res.status(400).json({
          success: false,
          message: `rewardText must be at most ${MAX_REWARD_TEXT_LENGTH} characters`,
        });
        return;
      }
      updates.reward_text = body.rewardText.trim();
    } else if (body.rewardText === null) {
      updates.reward_text = null;
    }

    if (body.rewardId !== undefined) {
      if (body.rewardId === null || body.rewardId === '') {
        updates.reward_id = null;
      } else {
        const val = parseOptionalString(body.rewardId)?.toLowerCase();
        if (!val || !VALID_REWARD_IDS.has(val)) {
          res.status(400).json({
            success: false,
            message: `rewardId must be one of: ${Array.from(VALID_REWARD_IDS).join(', ')}`,
          });
          return;
        }
        updates.reward_id = val;
      }
    }

    if (body.whoCanJoin !== undefined && body.whoCanJoin !== null) {
      const val = parseOptionalString(body.whoCanJoin);
      if (!val || !VALID_WHO_CAN_JOIN.has(val)) {
        res.status(400).json({ success: false, message: "whoCanJoin must be 'everyone' or 'club_members'" });
        return;
      }
      updates.who_can_join = val;
    }

    if (body.leaderboardVisibility !== undefined && body.leaderboardVisibility !== null) {
      const val = parseOptionalString(body.leaderboardVisibility);
      if (!val || !VALID_LEADERBOARD_VISIBILITY.has(val)) {
        res.status(400).json({ success: false, message: "leaderboardVisibility must be 'public' or 'private'" });
        return;
      }
      updates.leaderboard_visibility = val;
    }

    if (body.rules !== undefined) {
      if (body.rules !== null && !Array.isArray(body.rules)) {
        res.status(400).json({ success: false, message: 'rules must be an array of strings or null' });
        return;
      }
      const parsedRules = body.rules === null ? null : parseStringArray(body.rules);
      if (parsedRules && parsedRules.length > MAX_RULES_COUNT) {
        res.status(400).json({
          success: false,
          message: `A maximum of ${MAX_RULES_COUNT} rules is allowed`,
        });
        return;
      }
      updates.rules = parsedRules;
    }

    if (body.goals !== undefined) {
      if (body.goals !== null && !Array.isArray(body.goals)) {
        res.status(400).json({ success: false, message: 'goals must be an array of strings or null' });
        return;
      }
      updates.goals = body.goals === null ? null : parseStringArray(body.goals);
    }

    if (body.startAt !== undefined && body.endAt !== undefined) {
      const start = new Date(body.startAt);
      const end = new Date(body.endAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        res.status(400).json({ success: false, message: 'Invalid startAt or endAt date format' });
        return;
      }
      if (end <= start) {
        res.status(400).json({ success: false, message: 'endAt must be after startAt' });
        return;
      }
    }

    if (body.coHostClubId !== undefined) {
      if (body.coHostClubId === null || body.coHostClubId === '') {
        updates.co_host_club_id = null;
      } else if (typeof body.coHostClubId === 'string') {
        updates.co_host_club_id = await resolveCoHostClubId(body.coHostClubId);
      }
    }

    const directAllowed = [
      'subtitle',
      'sponsorText',
      'heroImageUrl',
      'cityTag',
      'country',
      'region',
      'startAt',
      'endAt',
      'hostName',
      'hostLogoUrl',
      'hostClubId',
      'prizeCurrency',
    ];

    for (const key of directAllowed) {
      if (body[key] !== undefined) {
        const dbKey = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
        updates[dbKey] = body[key];
      }
    }

    if (body.goalType !== undefined) {
      const rawType = parseOptionalString(body.goalType)?.toLowerCase();
      if (!rawType || !VALID_GOAL_TYPES.has(rawType)) {
        res.status(400).json({
          success: false,
          message: "goalType must be one of 'daily_step', 'steps_goal', 'most_steps', or 'steps'",
        });
        return;
      }
      updates.goal_type = challengeService.normalizeGoalType(rawType, body.title, body.subtitle);
    }

    if (body.goalValue !== undefined) {
      if (body.goalValue === null) {
        updates.goal_value = null;
      } else {
        const parsed = parseOptionalNumber(body.goalValue);
        if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) {
          res.status(400).json({ success: false, message: 'goalValue must be a non-negative integer' });
          return;
        }
        updates.goal_value = parsed;
      }
    }

    if (body.maxParticipants !== undefined) {
      if (body.maxParticipants === null || body.maxParticipants === '') {
        updates.max_participants = null;
      } else {
        const parsed = parseOptionalNumber(body.maxParticipants);
        if (parsed === undefined || !Number.isInteger(parsed) || parsed < 1) {
          res.status(400).json({ success: false, message: 'maxParticipants must be a positive integer' });
          return;
        }
        updates.max_participants = parsed;
      }
    }

    if (body.prizeAmount !== undefined) {
      if (body.prizeAmount === null || body.prizeAmount === '') {
        updates.prize_amount = 0;
      } else {
        const parsed = parseOptionalNumber(body.prizeAmount);
        if (parsed === undefined || parsed < 0) {
          res.status(400).json({ success: false, message: 'prizeAmount must be a non-negative number' });
          return;
        }
        updates.prize_amount = parsed;
      }
    }

    if (body.hasPrizeDraw !== undefined) {
      const parsed = parseOptionalBoolean(body.hasPrizeDraw);
      if (parsed !== undefined) updates.has_prize_draw = parsed;
    }

    if (body.isFeatured !== undefined) {
      const parsedFeatured = parseOptionalBoolean(body.isFeatured);
      if (parsedFeatured === undefined) {
        res.status(400).json({ success: false, message: 'isFeatured must be a boolean' });
        return;
      }
      if (parsedFeatured) {
        let effectiveEndAt: string | undefined =
          typeof body.endAt === 'string' && body.endAt.trim() ? body.endAt.trim() : undefined;
        if (!effectiveEndAt) {
          const { data: existingChallenge, error: fetchErr } = await supabase
            .from('challenges')
            .select('id, end_at')
            .eq('id', id)
            .maybeSingle();
          if (fetchErr) throw fetchErr;
          if (!existingChallenge) {
            res.status(404).json({ success: false, message: 'Challenge not found' });
            return;
          }
          effectiveEndAt = existingChallenge.end_at;
        }
        if (!effectiveEndAt || new Date(effectiveEndAt).getTime() <= Date.now()) {
          res.status(400).json({
            success: false,
            message: 'Only active or upcoming challenges can be featured',
          });
          return;
        }
      }
      updates.is_featured = parsedFeatured;
      updates.featured_at = parsedFeatured ? new Date().toISOString() : null;
    }

    if (typeof body.heroImageBase64 === 'string' && body.heroImageBase64.trim()) {
      const uploadedHeroUrl = await uploadValidatedBase64Image(
        `challenges/${id}`,
        'hero',
        body.heroImageBase64,
        'heroImageBase64'
      );
      updates.hero_image_url = uploadedHeroUrl;
      updates.hero_image_base64 = body.heroImageBase64.trim();
    }

    if (typeof body.challengeImageBase64 === 'string' && body.challengeImageBase64.trim()) {
      const uploadedChallengeUrl = await uploadValidatedBase64Image(
        `challenges/${id}`,
        'challenge',
        body.challengeImageBase64,
        'challengeImageBase64'
      );
      updates.challenge_image = uploadedChallengeUrl;
    } else if (body.challengeImage !== undefined) {
      if (body.challengeImage === null || body.challengeImage === '') {
        updates.challenge_image = null;
      } else if (typeof body.challengeImage === 'string') {
        const trimmedImg = body.challengeImage.trim();
        if (HTTP_URL_REGEX.test(trimmedImg)) {
          updates.challenge_image = trimmedImg;
        } else if (isBase64ImageDataUrl(trimmedImg) || trimmedImg.length > 0) {
          const uploadedChallengeUrl = await uploadValidatedBase64Image(
            `challenges/${id}`,
            'challenge',
            trimmedImg,
            'challengeImage'
          );
          updates.challenge_image = uploadedChallengeUrl;
        }
      }
    }

    let { data, error } = await supabase
      .from('challenges')
      .update(updates)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (
      error &&
      (error.message?.includes('hero_image_base64') ||
        error.message?.includes('reward_id') ||
        error.message?.includes('creator_type') ||
        error.message?.includes('is_featured') ||
        error.message?.includes('featured_at'))
    ) {
      if (error.message?.includes('hero_image_base64')) delete updates.hero_image_base64;
      if (error.message?.includes('reward_id')) delete updates.reward_id;
      if (error.message?.includes('creator_type')) delete updates.creator_type;
      if (error.message?.includes('is_featured') || error.message?.includes('featured_at')) {
        delete updates.is_featured;
        delete updates.featured_at;
      }

      const retry = await supabase
        .from('challenges')
        .update(updates)
        .eq('id', id)
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    if (!data) {
      res.status(404).json({ success: false, message: 'Challenge not found' });
      return;
    }

    res.status(200).json(data);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const updateAdminChallengeFeatured = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = parseOptionalString(req.params.id);
    if (!id) {
      res.status(400).json({ success: false, message: 'Challenge id is required' });
      return;
    }

    if (typeof req.body?.isFeatured !== 'boolean') {
      res.status(400).json({ success: false, message: 'isFeatured must be a boolean' });
      return;
    }
    const isFeatured: boolean = req.body.isFeatured;

    const { data: existing, error: fetchError } = await supabase
      .from('challenges')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!existing) {
      res.status(404).json({ success: false, message: 'Challenge not found' });
      return;
    }

    if (isFeatured && new Date(existing.end_at).getTime() <= Date.now()) {
      res.status(400).json({
        success: false,
        message: 'Only active or upcoming challenges can be featured',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateError } = await supabase
      .from('challenges')
      .update({
        is_featured: isFeatured,
        featured_at: isFeatured ? nowIso : null,
        updated_at: nowIso,
      })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (updateError) throw updateError;
    if (!updated) {
      res.status(404).json({ success: false, message: 'Challenge not found' });
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        id: updated.id,
        title: updated.title,
        startAt: updated.start_at,
        endAt: updated.end_at,
        isFeatured: Boolean(updated.is_featured),
        featuredAt: updated.featured_at ?? null,
      },
    });
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const deleteAdminChallenge = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id;
    const { data, error } = await supabase
      .from('challenges')
      .delete()
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      res.status(404).json({ success: false, message: 'Challenge not found' });
      return;
    }
    res.status(200).json({ success: true, message: 'Challenge deleted successfully' });
  } catch (error) {
    next(error);
  }
};

