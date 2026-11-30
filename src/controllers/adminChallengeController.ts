/**
 * Admin Challenge Controller
 *
 * Handles management of challenges from the Sabi Sweat Admin Web Portal.
 * Automatically marks admin-created challenges as official Sabi Sweat challenges (is_official: true).
 */

import { randomUUID } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { supabase } from '../config/database';
import * as challengeService from '../services/challengeService';
import type { ChallengeCreatorType } from '../models/challengeModel';

const IMAGES_BUCKET = 'community-images';
const DATA_URL_PREFIX = /^data:(image\/[\w+.-]+);base64,/;
const VALID_WHO_CAN_JOIN = new Set(['everyone', 'club_members']);
const VALID_LEADERBOARD_VISIBILITY = new Set(['public', 'private']);
const VALID_CREATOR_TYPES = new Set<ChallengeCreatorType>(['sabi_sweat', 'club']);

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

function parseBase64Image(input: string): { buffer: Buffer; contentType: string; extension: string } | null {
  if (!input || typeof input !== 'string') return null;
  const match = input.match(DATA_URL_PREFIX);
  const base64Data = match ? input.replace(DATA_URL_PREFIX, '') : input;
  const contentType = match ? match[1] : 'image/jpeg';
  const extension = contentType.split('/')[1]?.replace('+xml', '') || 'jpg';

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length === 0) return null;
    return { buffer, contentType, extension };
  } catch {
    return null;
  }
}

async function uploadAdminChallengeImage(
  challengeId: string,
  prefix: 'hero' | 'challenge',
  base64Input: string
): Promise<string | null> {
  const parsed = parseBase64Image(base64Input);
  if (!parsed) return null;

  const storagePath = `challenges/${challengeId}/${prefix}_${randomUUID()}.${parsed.extension}`;
  const { error: uploadErr } = await supabase.storage
    .from(IMAGES_BUCKET)
    .upload(storagePath, parsed.buffer, { contentType: parsed.contentType });

  if (uploadErr) {
    console.warn(`[adminChallengeController] ${prefix} image upload failed:`, uploadErr.message);
    return null;
  }

  const { data: urlData } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(storagePath);
  return urlData.publicUrl;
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
      isOfficial,
      creatorType,
      whoCanJoin,
      leaderboardVisibility,
      hasPrizeDraw,
      prizeAmount,
      prizeCurrency,
    } = req.body ?? {};

    if (typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ success: false, message: 'title is required' });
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

    const parsedWhoCanJoin = parseOptionalString(whoCanJoin);
    if (parsedWhoCanJoin && !VALID_WHO_CAN_JOIN.has(parsedWhoCanJoin)) {
      res.status(400).json({ success: false, message: "whoCanJoin must be 'everyone' or 'club_members'" });
      return;
    }

    const parsedLeaderboardVisibility = parseOptionalString(leaderboardVisibility);
    if (parsedLeaderboardVisibility && !VALID_LEADERBOARD_VISIBILITY.has(parsedLeaderboardVisibility)) {
      res.status(400).json({ success: false, message: "leaderboardVisibility must be 'public' or 'private'" });
      return;
    }

    const parsedCreatorType = parseOptionalString(creatorType) as ChallengeCreatorType | undefined;
    if (parsedCreatorType && !VALID_CREATOR_TYPES.has(parsedCreatorType)) {
      res.status(400).json({ success: false, message: "creatorType must be 'sabi_sweat' or 'club'" });
      return;
    }

    if (rules !== undefined && !Array.isArray(rules)) {
      res.status(400).json({ success: false, message: 'rules must be an array of strings' });
      return;
    }
    if (goals !== undefined && !Array.isArray(goals)) {
      res.status(400).json({ success: false, message: 'goals must be an array of strings' });
      return;
    }

    const parsedCityTag = parseOptionalString(cityTag);
    const parsedCountry =
      parseOptionalString(country) ?? (parsedCityTag?.toLowerCase() === 'london' ? 'United Kingdom' : 'Nigeria');
    const parsedRegion = parseOptionalString(region) ?? parsedCityTag;
    const parsedGoalValue = parseOptionalNumber(goalValue);
    const parsedMaxParticipants = parseOptionalNumber(maxParticipants);
    const parsedPrizeAmount = parseOptionalNumber(prizeAmount);
    const parsedIsOfficial = parseOptionalBoolean(isOfficial);
    const parsedHasPrizeDraw = parseOptionalBoolean(hasPrizeDraw);

    const userId = req.user?.id || 'admin-system';

    const challenge = await challengeService.createChallenge(
      {
        title: title.trim(),
        subtitle: parseOptionalString(subtitle),
        description: parseOptionalString(description),
        rewardText: parseOptionalString(rewardText),
        rewardId: parseOptionalString(rewardId),
        rules: parseStringArray(rules),
        goals: parseStringArray(goals),
        sponsorText: parseOptionalString(sponsorText),
        heroImageUrl: parseOptionalString(heroImageUrl),
        heroImageBase64: typeof heroImageBase64 === 'string' && heroImageBase64.trim() ? heroImageBase64 : undefined,
        challengeImage: parseOptionalString(challengeImage),
        challengeImageBase64:
          typeof challengeImageBase64 === 'string' && challengeImageBase64.trim() ? challengeImageBase64 : undefined,
        startAt: startAt.trim(),
        endAt: endAt.trim(),
        goalType: parseOptionalString(goalType) ?? 'steps',
        goalValue: parsedGoalValue,
        maxParticipants: parsedMaxParticipants !== undefined ? Math.max(1, Math.floor(parsedMaxParticipants)) : undefined,
        cityTag: parsedCityTag,
        country: parsedCountry,
        region: parsedRegion,
        isOfficial: parsedIsOfficial ?? true,
        creatorType: parsedCreatorType ?? 'sabi_sweat',
        hostName: parseOptionalString(hostName) ?? 'Sabi Sweat',
        hostLogoUrl: parseOptionalString(hostLogoUrl),
        hostClubId: parseOptionalString(hostClubId),
        coHostClubId: parseOptionalString(coHostClubId),
        whoCanJoin: parsedWhoCanJoin ?? 'everyone',
        leaderboardVisibility: parsedLeaderboardVisibility ?? 'public',
        hasPrizeDraw: parsedHasPrizeDraw ?? false,
        prizeAmount: parsedPrizeAmount,
        prizeCurrency: parseOptionalString(prizeCurrency) ?? 'NGN',
      },
      userId
    );

    // Preserve all existing CreateChallengeResponse keys while exposing the full updated challenge metadata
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
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const region = typeof req.query.region === 'string' ? req.query.region : undefined;
    const goalType = typeof req.query.goalType === 'string' ? req.query.goalType.trim() : undefined;

    let query = supabase.from('challenges').select('*', { count: 'exact' });

    const now = new Date().toISOString();
    if (status === 'active') {
      query = query.lte('start_at', now).gte('end_at', now);
    } else if (status === 'upcoming') {
      query = query.gt('start_at', now);
    } else if (status === 'past' || status === 'ended') {
      query = query.lt('end_at', now);
    }

    if (region && region !== 'all') {
      query = query.or(`region.ilike.%${region}%,city_tag.ilike.%${region}%,country.ilike.%${region}%`);
    }

    if (goalType && goalType !== 'all') {
      query = query.eq('goal_type', goalType);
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
      hostLogoUrl: c.host_logo_url || null,
      hostClubId: c.host_club_id || null,
      coHostClubId: c.co_host_club_id || null,
      isOfficial: Boolean(c.is_official),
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

    res.status(200).json(challenge);
  } catch (error) {
    next(error);
  }
};

export const updateAdminChallenge = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const body = req.body ?? {};
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };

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

    if (body.creatorType !== undefined && body.creatorType !== null) {
      const val = parseOptionalString(body.creatorType) as ChallengeCreatorType | undefined;
      if (!val || !VALID_CREATOR_TYPES.has(val)) {
        res.status(400).json({ success: false, message: "creatorType must be 'sabi_sweat' or 'club'" });
        return;
      }
      updates.creator_type = val;
    }

    if (body.rules !== undefined) {
      if (body.rules !== null && !Array.isArray(body.rules)) {
        res.status(400).json({ success: false, message: 'rules must be an array of strings or null' });
        return;
      }
      updates.rules = body.rules === null ? null : parseStringArray(body.rules);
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
        const { data: coClub } = await supabase
          .from('clubs')
          .select('id, status')
          .eq('id', body.coHostClubId.trim())
          .maybeSingle();

        if (!coClub) {
          res.status(404).json({ success: false, message: 'Co-host club not found' });
          return;
        }
        if (coClub.status !== 'approved') {
          res.status(403).json({ success: false, message: 'Co-host club must be approved' });
          return;
        }
        updates.co_host_club_id = coClub.id;
      }
    }

    const directAllowed = [
      'title',
      'subtitle',
      'description',
      'rewardText',
      'rewardId',
      'sponsorText',
      'heroImageUrl',
      'challengeImage',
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

    if (body.goalValue !== undefined) {
      if (body.goalValue === null) {
        updates.goal_value = null;
      } else {
        const parsed = parseOptionalNumber(body.goalValue);
        if (parsed !== undefined) updates.goal_value = parsed;
      }
    }

    if (body.maxParticipants !== undefined) {
      if (body.maxParticipants === null || body.maxParticipants === '') {
        updates.max_participants = null;
      } else {
        const parsed = parseOptionalNumber(body.maxParticipants);
        if (parsed !== undefined) updates.max_participants = Math.max(1, Math.floor(parsed));
      }
    }

    if (body.prizeAmount !== undefined) {
      if (body.prizeAmount === null || body.prizeAmount === '') {
        updates.prize_amount = 0;
      } else {
        const parsed = parseOptionalNumber(body.prizeAmount);
        if (parsed !== undefined) updates.prize_amount = parsed;
      }
    }

    if (body.hasPrizeDraw !== undefined) {
      const parsed = parseOptionalBoolean(body.hasPrizeDraw);
      if (parsed !== undefined) updates.has_prize_draw = parsed;
    }

    if (body.isOfficial !== undefined) {
      const parsed = parseOptionalBoolean(body.isOfficial);
      if (parsed !== undefined) updates.is_official = parsed;
    }

    if (body.goalType !== undefined) {
      updates.goal_type = challengeService.normalizeGoalType(body.goalType, body.title, body.subtitle);
    }

    if (typeof body.heroImageBase64 === 'string' && body.heroImageBase64.trim()) {
      const uploadedHeroUrl = await uploadAdminChallengeImage(id, 'hero', body.heroImageBase64);
      if (uploadedHeroUrl) {
        updates.hero_image_url = uploadedHeroUrl;
      }
      updates.hero_image_base64 = body.heroImageBase64;
    }

    if (typeof body.challengeImageBase64 === 'string' && body.challengeImageBase64.trim()) {
      const uploadedChallengeUrl = await uploadAdminChallengeImage(id, 'challenge', body.challengeImageBase64);
      if (uploadedChallengeUrl) {
        updates.challenge_image = uploadedChallengeUrl;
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
        error.message?.includes('creator_type'))
    ) {
      if (error.message?.includes('hero_image_base64')) delete updates.hero_image_base64;
      if (error.message?.includes('reward_id')) delete updates.reward_id;
      if (error.message?.includes('creator_type')) delete updates.creator_type;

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
  } catch (error) {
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

