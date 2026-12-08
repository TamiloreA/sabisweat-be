/**
 * Admin Club Controller
 *
 * Handles Admin Web Dashboard endpoints under /admin/clubs:
 * - GET /admin/clubs
 * - POST /admin/clubs
 * - GET /admin/clubs/reports
 */

import { Request, Response, NextFunction } from 'express';
import type { ClubLocationScope } from '../models/communityModel';
import * as adminClubService from '../services/adminClubService';
import { validateAndParseBase64Image } from '../utils/imageUpload';

const MAX_CLUB_NAME_LENGTH = 35;
const MAX_CLUB_DESCRIPTION_LENGTH = 250;
const CLUB_ID_SLUG_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,49}$/;
const ISO2_COUNTRY_CODE_REGEX = /^[A-Za-z]{2}$/;

function parseOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export const listAdminClubs = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const size = Math.min(100, Math.max(1, Number(req.query.size) || 20));
    const search = parseOptionalString(req.query.search);
    const rawScope = parseOptionalString(req.query.locationScope)?.toLowerCase();
    const rawStatus = parseOptionalString(req.query.status)?.toLowerCase();
    const rawFeatured = parseOptionalString(req.query.featured)?.toLowerCase();

    let locationScope: ClubLocationScope | undefined;
    if (rawScope && rawScope !== 'all') {
      if (!adminClubService.VALID_CLUB_LOCATION_SCOPES.has(rawScope as ClubLocationScope)) {
        res.status(400).json({
          success: false,
          message: "locationScope must be one of 'single', 'multiple', or 'global'",
        });
        return;
      }
      locationScope = rawScope as ClubLocationScope;
    }

    let status: adminClubService.AdminClubStatus | undefined;
    if (rawStatus && rawStatus !== 'all') {
      if (!adminClubService.VALID_ADMIN_CLUB_STATUSES.has(rawStatus as adminClubService.AdminClubStatus)) {
        res.status(400).json({
          success: false,
          message: "status must be one of 'active', 'pending', or 'declined'",
        });
        return;
      }
      status = rawStatus as adminClubService.AdminClubStatus;
    }

    let featured: boolean | undefined;
    if (rawFeatured && rawFeatured !== 'all') {
      if (rawFeatured === 'true') {
        featured = true;
      } else if (rawFeatured === 'false') {
        featured = false;
      } else {
        res.status(400).json({
          success: false,
          message: "featured must be 'true', 'false', or 'all'",
        });
        return;
      }
    }

    const result = await adminClubService.listAdminClubs({
      search,
      locationScope,
      status,
      featured,
      page,
      size,
    });

    res.status(200).json(result);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const getAdminClubById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseOptionalString(req.params.id);
    if (!id) {
      res.status(400).json({ success: false, message: 'Club id is required' });
      return;
    }

    const club = await adminClubService.getAdminClubById(id);
    if (!club) {
      res.status(404).json({ success: false, message: 'Club not found' });
      return;
    }

    res.status(200).json(club);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const listAdminClubMembers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseOptionalString(req.params.id);
    if (!id) {
      res.status(400).json({ success: false, message: 'Club id is required' });
      return;
    }

    const result = await adminClubService.listAdminClubMembers(id);
    if (!result) {
      res.status(404).json({ success: false, message: 'Club not found' });
      return;
    }

    res.status(200).json({ success: true, total: result.total, data: result.data });
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const updateAdminClubStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseOptionalString(req.params.id);
    if (!id) {
      res.status(400).json({ success: false, message: 'Club id is required' });
      return;
    }

    const rawStatus = parseOptionalString(req.body?.status)?.toLowerCase();
    if (!rawStatus || !adminClubService.VALID_CLUB_MODERATION_STATUSES.has(rawStatus as 'active' | 'declined')) {
      res.status(400).json({
        success: false,
        message: "status must be either 'active' or 'declined'",
      });
      return;
    }

    const rawReason = req.body?.reason ?? req.body?.declineReason;
    let cleanReason: string | undefined;
    if (rawReason !== undefined && rawReason !== null) {
      if (typeof rawReason !== 'string') {
        res.status(400).json({ success: false, message: 'reason must be a string' });
        return;
      }
      const trimmed = rawReason.trim();
      if (trimmed.length > 500) {
        res.status(400).json({ success: false, message: 'reason must be at most 500 characters' });
        return;
      }
      if (trimmed.length > 0) {
        cleanReason = trimmed;
      }
    }

    const updatedClub = await adminClubService.updateAdminClubStatus(id, {
      status: rawStatus as 'active' | 'declined',
      reason: cleanReason,
    });

    res.status(200).json(updatedClub);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const updateAdminClubFeatured = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseOptionalString(req.params.id);
    if (!id) {
      res.status(400).json({ success: false, message: 'Club id is required' });
      return;
    }

    if (typeof req.body?.isFeatured !== 'boolean') {
      res.status(400).json({ success: false, message: 'isFeatured must be a boolean' });
      return;
    }

    const updatedClub = await adminClubService.updateAdminClubFeatured(id, {
      isFeatured: req.body.isFeatured,
    });

    res.status(200).json(updatedClub);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const createAdminClub = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      name,
      clubId,
      description,
      tag,
      locationScope: rawLocationScope,
      locationText,
      country,
      countryCode,
      regions,
      isPrivate,
      isOfficial,
      isFeatured,
      theme,
      profileImageBase64,
      heroImageBase64,
      coverImageBase64,
    } = req.body ?? {};

    // 1. Validate name
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ success: false, message: 'name is required' });
      return;
    }
    const cleanName = name.trim();
    if (cleanName.length > MAX_CLUB_NAME_LENGTH) {
      res.status(400).json({
        success: false,
        message: `name must be at most ${MAX_CLUB_NAME_LENGTH} characters`,
      });
      return;
    }

    // 2. Validate clubId (unique slug)
    if (typeof clubId !== 'string' || !clubId.trim()) {
      res.status(400).json({ success: false, message: 'clubId is required' });
      return;
    }
    const cleanClubId = clubId.trim().replace(/^@/, '');
    if (!CLUB_ID_SLUG_REGEX.test(cleanClubId)) {
      res.status(400).json({
        success: false,
        message: 'clubId must be 2 to 50 characters using letters, numbers, dots, underscores, or hyphens',
      });
      return;
    }

    // 3. Validate description
    if (typeof description !== 'string' || !description.trim()) {
      res.status(400).json({ success: false, message: 'description is required' });
      return;
    }
    const cleanDescription = description.trim();
    if (cleanDescription.length > MAX_CLUB_DESCRIPTION_LENGTH) {
      res.status(400).json({
        success: false,
        message: `description must be at most ${MAX_CLUB_DESCRIPTION_LENGTH} characters`,
      });
      return;
    }

    // 4. Validate locationScope & location fields
    const normalizedScope = parseOptionalString(rawLocationScope)?.toLowerCase() ?? 'global';
    if (!adminClubService.VALID_CLUB_LOCATION_SCOPES.has(normalizedScope as ClubLocationScope)) {
      res.status(400).json({
        success: false,
        message: "locationScope must be one of 'single', 'multiple', or 'global'",
      });
      return;
    }
    const locationScope = normalizedScope as ClubLocationScope;

    const cleanCountry = parseOptionalString(country);
    const cleanCountryCode = parseOptionalString(countryCode)?.toUpperCase();

    if (cleanCountryCode && !ISO2_COUNTRY_CODE_REGEX.test(cleanCountryCode)) {
      res.status(400).json({
        success: false,
        message: 'countryCode must be a 2-letter ISO code (e.g. NG, GB, US)',
      });
      return;
    }

    if (regions !== undefined && !Array.isArray(regions)) {
      res.status(400).json({ success: false, message: 'regions must be an array of strings' });
      return;
    }
    const cleanRegions = Array.isArray(regions)
      ? regions.map((r: unknown) => String(r).trim()).filter(Boolean)
      : [];

    if (locationScope === 'single' && !cleanCountry) {
      res.status(400).json({
        success: false,
        message: "country is required when locationScope is 'single'",
      });
      return;
    }

    const cleanLocationText =
      parseOptionalString(locationText) ??
      (locationScope === 'global'
        ? 'Global'
        : [cleanRegions[0], cleanCountry].filter(Boolean).join(', ') || 'Global');

    // 5. Validate theme & booleans
    const cleanTheme = parseOptionalString(theme)?.toLowerCase() ?? 'green';
    if (!adminClubService.VALID_CLUB_THEMES.has(cleanTheme)) {
      res.status(400).json({
        success: false,
        message: `theme must be one of: ${Array.from(adminClubService.VALID_CLUB_THEMES).join(', ')}`,
      });
      return;
    }

    if (isPrivate !== undefined && typeof isPrivate !== 'boolean') {
      res.status(400).json({ success: false, message: 'isPrivate must be a boolean' });
      return;
    }
    if (isOfficial !== undefined && typeof isOfficial !== 'boolean') {
      res.status(400).json({ success: false, message: 'isOfficial must be a boolean' });
      return;
    }
    if (isFeatured !== undefined && typeof isFeatured !== 'boolean') {
      res.status(400).json({ success: false, message: 'isFeatured must be a boolean' });
      return;
    }

    // 6. Validate optional base64 images
    let cleanProfileImageBase64: string | undefined;
    if (typeof profileImageBase64 === 'string' && profileImageBase64.trim()) {
      validateAndParseBase64Image(profileImageBase64, 'profileImageBase64');
      cleanProfileImageBase64 = profileImageBase64.trim();
    }

    const rawCoverBase64 =
      typeof heroImageBase64 === 'string' && heroImageBase64.trim()
        ? heroImageBase64
        : typeof coverImageBase64 === 'string' && coverImageBase64.trim()
          ? coverImageBase64
          : undefined;
    let cleanHeroImageBase64: string | undefined;
    if (rawCoverBase64) {
      validateAndParseBase64Image(rawCoverBase64, 'heroImageBase64');
      cleanHeroImageBase64 = rawCoverBase64.trim();
    }

    const club = await adminClubService.createAdminClub(
      {
        name: cleanName,
        clubId: cleanClubId,
        description: cleanDescription,
        tag: parseOptionalString(tag),
        locationScope,
        locationText: cleanLocationText,
        country: cleanCountry,
        countryCode: cleanCountryCode,
        regions: cleanRegions,
        isPrivate: isPrivate ?? false,
        isOfficial: isOfficial ?? true,
        isFeatured: isFeatured ?? false,
        theme: cleanTheme,
        profileImageBase64: cleanProfileImageBase64,
        heroImageBase64: cleanHeroImageBase64,
      },
      req.user!
    );

    res.status(201).json({ success: true, data: club });
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

export const listAdminClubReports = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const size = Math.min(100, Math.max(1, Number(req.query.size) || 20));
    const rawStatus = parseOptionalString(req.query.status)?.toLowerCase();

    let status: string | undefined;
    if (rawStatus && rawStatus !== 'all') {
      if (!adminClubService.VALID_CLUB_REPORT_STATUSES.has(rawStatus)) {
        res.status(400).json({
          success: false,
          message: "status must be one of 'pending', 'reviewed', or 'resolved'",
        });
        return;
      }
      status = rawStatus;
    }

    const result = await adminClubService.listAdminClubReports({
      status,
      page,
      size,
    });

    res.status(200).json(result);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};
