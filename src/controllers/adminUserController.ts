/**
 * Admin User Controller
 *
 * Handles Admin Web Dashboard user details inspection and metric adjustments:
 * - GET  /admin/debug/users/:userId
 * - POST /admin/debug/users/:userId/adjust
 */

import { Request, Response, NextFunction } from 'express';
import {
  adjustAdminUserMetrics,
  getAdminUserDetails,
} from '../services/adminUserService';

export const getAdminUserById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = String(req.params.userId || '').trim();
    if (!userId) {
      res.status(400).json({ success: false, error: 'validation_error', message: 'userId is required' });
      return;
    }

    const details = await getAdminUserDetails(userId);
    if (!details) {
      res.status(404).json({ success: false, error: 'not_found', message: 'User not found' });
      return;
    }

    res.status(200).json(details);
  } catch (error) {
    next(error);
  }
};

export const adjustUserMetrics = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = String(req.params.userId || '').trim();
    if (!userId) {
      res.status(400).json({ success: false, error: 'validation_error', message: 'userId is required' });
      return;
    }

    const { day, stepsAction, steps, coinsAction, coins, reason } = req.body ?? {};
    const result = await adjustAdminUserMetrics(userId, {
      day,
      stepsAction,
      steps,
      coinsAction,
      coins,
      reason,
      adminUserId: req.user?.id || null,
    });

    res.status(200).json(result);
  } catch (error: any) {
    if (error?.status) {
      res.status(error.status).json({
        success: false,
        error: error.status === 404 ? 'not_found' : error.status === 400 ? 'validation_error' : 'update_failed',
        message: error.message,
      });
      return;
    }
    next(error);
  }
};
