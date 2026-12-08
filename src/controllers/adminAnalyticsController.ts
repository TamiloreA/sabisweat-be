/**
 * Admin Analytics Controller
 *
 * Serves Admin Web Dashboard overview stat cards, Active Users table,
 * Regional Activity (Steps), and Community Activity Map from the live
 * SabiSweat database.
 */

import { Request, Response, NextFunction } from 'express';
import {
  getAdminAnalyticsOverview,
  getAdminCommunityActivity,
} from '../services/adminAnalyticsService';

export const getAnalyticsOverview = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const hasPageParam = req.query.page !== undefined;
    const hasSizeParam = req.query.size !== undefined;
    const usePagination = hasPageParam || hasSizeParam;

    const rawPage = Number(req.query.page ?? 1);
    const rawSize = Number(req.query.size ?? 20);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const size =
      Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(100, Math.floor(rawSize)) : 20;
    const region = typeof req.query.region === 'string' ? req.query.region : undefined;
    const rawFilter = typeof req.query.filter === 'string' ? req.query.filter.trim().toLowerCase() : '';
    const onlyNew = req.query.isNew === 'true' || rawFilter === 'new';

    const payload = await getAdminAnalyticsOverview({
      page,
      size,
      usePagination,
      region,
      onlyNew,
    });

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getCommunityActivity = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const payload = await getAdminCommunityActivity();
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
