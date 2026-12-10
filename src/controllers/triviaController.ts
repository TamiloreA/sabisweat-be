import { Request, Response, NextFunction } from 'express';
import * as triviaService from '../services/triviaService';

function handleKnownError(error: any, res: Response, next: NextFunction) {
  if (error?.status) {
    res.status(error.status).json({ success: false, message: error.message });
    return;
  }
  next(error);
}

export const getOverview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.getTriviaOverview(req.user?.sub || req.user?.id);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const getRoundDetail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.getTriviaRoundDetail(req.params.id, req.user?.sub || req.user?.id);
    if (!data) {
      res.status(404).json({ success: false, message: 'Trivia round not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const saveDraft = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { answers } = req.body ?? {};
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      res.status(400).json({ success: false, message: 'answers object is required' });
      return;
    }
    const data = await triviaService.saveTriviaDraft(req.params.id, req.user!.id, answers);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const submitAnswers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { answers } = req.body ?? {};
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      res.status(400).json({ success: false, message: 'answers object is required' });
      return;
    }
    const data = await triviaService.submitTriviaAnswers(req.params.id, req.user!.id, answers);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const toggleNotify = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { notifyOnResults } = req.body ?? {};
    if (typeof notifyOnResults !== 'boolean') {
      res.status(400).json({ success: false, message: 'notifyOnResults boolean is required' });
      return;
    }
    const data = await triviaService.setTriviaNotifyPreference(
      req.params.id,
      req.user!.id,
      notifyOnResults
    );
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const getResults = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.getTriviaResults(req.params.id, req.user!.id);
    if (!data) {
      res.status(404).json({ success: false, message: 'Trivia round not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const getLeaderboard = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawScope = req.query.scope;
    const scope: 'week' | 'month' | 'all_time' =
      rawScope === 'all_time' ? 'all_time' : rawScope === 'month' ? 'month' : 'week';
    const roundId = typeof req.query.roundId === 'string' && req.query.roundId.trim()
      ? req.query.roundId.trim()
      : undefined;
    const monthRaw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const month = /^\d{4}-\d{2}$/.test(monthRaw) ? monthRaw : undefined;
    const data = await triviaService.getTriviaLeaderboard(
      scope,
      req.user?.sub || req.user?.id,
      roundId,
      month
    );
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const createAdminRound = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.createAdminTriviaRound(req.body ?? {}, req.user?.id);
    res.status(201).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const listAdminRounds = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : undefined;
    const data = await triviaService.listAdminTriviaRounds({ status, month, category });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const listAdminQuestions = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
    const result = await triviaService.listAdminTriviaQuestions({ category, search, status });
    res.status(200).json({ success: true, total: result.total, data: result.data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const listAdminRoundParticipants = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await triviaService.listAdminTriviaRoundParticipants(req.params.id);
    if (!result) {
      res.status(404).json({ success: false, message: 'Trivia round not found' });
      return;
    }
    res.status(200).json({ success: true, total: result.total, data: result.data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const getAdminRoundById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.getAdminTriviaRoundById(req.params.id);
    if (!data) {
      res.status(404).json({ success: false, message: 'Trivia round not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const updateAdminRound = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.updateAdminTriviaRound(req.params.id, req.body ?? {});
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const deleteAdminRound = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await triviaService.deleteAdminTriviaRound(req.params.id);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const removeAdminRoundParticipant = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = await triviaService.removeAdminTriviaRoundParticipant(
      req.params.id,
      req.params.userId
    );
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};

export const removeAdminParticipant = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = await triviaService.removeAdminTriviaParticipantAllRounds(req.params.userId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleKnownError(error, res, next);
  }
};
