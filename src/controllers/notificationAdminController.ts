/**
 * Notification Admin Controller
 * Handlers for internal dispatching, testing, and cron maintenance triggers.
 */

import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import {
  dispatchNotification,
  resolveRichPushImageUrl,
  applyRichPushImage,
} from '../services/notificationDispatcher';
import {
  BroadcastChannel,
  dispatchNotificationToAllUsers,
  fetchAllBroadcastUserIds,
  VALID_NOTIFICATION_CHANNELS,
} from '../services/notificationBroadcastService';
import { sendPushChunked } from '../services/expoPushService';
import { runAllCronTasks } from '../services/notificationCronService';
import { disburseChallengeRewards } from '../services/notificationEventService';
import { checkAndAwardSabiLevelMilestones } from '../services/sabiLevelService';

export const dispatchToUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const {
      userId,
      title,
      body,
      data,
      type,
      imageUrl,
      image,
      image_url,
      mediaUrl,
      richContent,
      fcm_options,
      channel,
      emailSubject,
      emailHtml,
    } = req.body;

    if (!userId || !title || !body) {
      res.status(400).json({ success: false, message: 'userId, title, and body are required' });
      return;
    }

    const resolvedImageUrl = resolveRichPushImageUrl({
      imageUrl,
      image,
      image_url,
      mediaUrl,
      richContent,
      fcm_options,
      data,
    });

    const result = await dispatchNotification({
      userId,
      type: type || data?.type || 'CUSTOM_NOTIFICATION',
      title,
      body,
      imageUrl: resolvedImageUrl ?? imageUrl,
      data: data || {},
      channel: channel || 'all',
      emailSubject,
      emailHtml,
    });

    res.status(200).json({
      ok: true,
      success: true,
      data: result,
      sent: result.pushTicketsCount,
      unreadCount: result.unreadCount,
    });
  } catch (error) {
    next(error);
  }
};

export const dispatchToAllUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const {
      title,
      body,
      data,
      type,
      imageUrl,
      image,
      image_url,
      mediaUrl,
      richContent,
      fcm_options,
      channel,
      emailSubject,
      emailHtml,
      idempotencyKey,
      dryRun,
      async: runAsync,
      concurrency,
    } = req.body ?? {};

    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanBody = typeof body === 'string' ? body.trim() : '';

    if (!cleanTitle || !cleanBody) {
      res.status(400).json({ success: false, message: 'title and body are required' });
      return;
    }

    const resolvedChannel: BroadcastChannel = (channel || 'all') as BroadcastChannel;
    if (!VALID_NOTIFICATION_CHANNELS.includes(resolvedChannel)) {
      res.status(400).json({
        success: false,
        message: `channel must be one of: ${VALID_NOTIFICATION_CHANNELS.join(', ')}`,
      });
      return;
    }

    const resolvedImageUrl = resolveRichPushImageUrl({
      imageUrl,
      image,
      image_url,
      mediaUrl,
      richContent,
      fcm_options,
      data,
    });

    const resolvedType = type || data?.type || 'CUSTOM_NOTIFICATION';
    const userIds = await fetchAllBroadcastUserIds(resolvedChannel);

    if (runAsync && !dryRun) {
      const broadcastId =
        typeof idempotencyKey === 'string' && idempotencyKey.trim()
          ? idempotencyKey.trim()
          : randomUUID();

      dispatchNotificationToAllUsers(
        {
          type: resolvedType,
          title: cleanTitle,
          body: cleanBody,
          imageUrl: resolvedImageUrl ?? (typeof imageUrl === 'string' ? imageUrl : undefined),
          data: data || {},
          channel: resolvedChannel,
          emailSubject,
          emailHtml,
          idempotencyKey: broadcastId,
          concurrency,
        },
        userIds
      ).catch((err) => {
        console.error(`[notificationAdmin] Background broadcast ${broadcastId} failed:`, err);
      });

      res.status(202).json({
        ok: true,
        success: true,
        queued: true,
        broadcastId,
        targetUsers: userIds.length,
      });
      return;
    }

    const result = await dispatchNotificationToAllUsers(
      {
        type: resolvedType,
        title: cleanTitle,
        body: cleanBody,
        imageUrl: resolvedImageUrl ?? (typeof imageUrl === 'string' ? imageUrl : undefined),
        data: data || {},
        channel: resolvedChannel,
        emailSubject,
        emailHtml,
        idempotencyKey,
        dryRun: Boolean(dryRun),
        concurrency,
      },
      userIds
    );

    res.status(200).json({
      ok: true,
      success: true,
      data: result,
      sent: result.pushTicketsSent,
      totalUsers: result.targetUsers,
      inAppCreated: result.inAppCreated,
    });
  } catch (error) {
    next(error);
  }
};

export const sendTestPush = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const {
      token,
      title,
      body,
      data,
      imageUrl,
      image,
      image_url,
      mediaUrl,
      richContent,
      fcm_options,
    } = req.body;

    if (!token || !title || !body) {
      res.status(400).json({ success: false, message: 'token, title, and body are required' });
      return;
    }

    const resolvedImageUrl = resolveRichPushImageUrl({
      imageUrl,
      image,
      image_url,
      mediaUrl,
      richContent,
      fcm_options,
      data,
    });

    const pushMessage = applyRichPushImage(
      {
        to: token,
        title,
        body,
        data: data || {},
        sound: 'default',
        priority: 'high',
      },
      resolvedImageUrl
    );

    const results = await sendPushChunked([pushMessage]);

    const ticket = results[0]?.ticket;
    res.status(200).json({
      ok: ticket?.status === 'ok',
      ticket,
      messageId: ticket?.id,
    });
  } catch (error) {
    next(error);
  }
};

export const runCron = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const results = await runAllCronTasks();
    res.status(200).json({
      ok: true,
      success: true,
      processed: results.schedules.processed + results.receipts.checked,
      data: results,
    });
  } catch (error) {
    next(error);
  }
};

export const disburseRewards = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const challengeId = req.params.challengeId || req.body?.challengeId;
    if (!challengeId) {
      res.status(400).json({ success: false, error: 'challengeId is required' });
      return;
    }
    const result = await disburseChallengeRewards(challengeId);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

export const reconcileSabiLevel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.body?.userId || req.params?.userId;
    if (!userId) {
      res.status(400).json({ success: false, message: 'userId is required' });
      return;
    }
    const result = await checkAndAwardSabiLevelMilestones(userId);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};
