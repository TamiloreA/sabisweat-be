import { Request, Response, NextFunction } from 'express';
import * as newsService from '../services/newsService';

function handleKnownError(error: any, res: Response, next: NextFunction) {
  if (error?.status) {
    res.status(error.status).json({ success: false, message: error.message });
    return;
  }
  next(error);
}

export const listPublicPolls = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const result = await newsService.listPublicOfficialPolls({ status, search });
    res.status(200).json({ success: true, total: result.total, data: result.data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const createPublicPoll = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { title, description, pollOptions, closesAt, pollEndsAt, authorName } = req.body ?? {};
    const data = await newsService.createPublicOfficialPoll({
      title,
      description,
      pollOptions,
      closesAt: closesAt || pollEndsAt,
      authorName: typeof authorName === 'string' && authorName.trim() ? authorName.trim() : undefined,
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const closePublicPoll = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await newsService.closePublicOfficialPoll(req.params.id);
    if (!data) {
      res.status(404).json({ success: false, message: 'Official poll not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const deletePublicPoll = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const deleted = await newsService.deletePublicOfficialPoll(req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: 'Official poll not found' });
      return;
    }
    res.status(200).json({ success: true });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};
