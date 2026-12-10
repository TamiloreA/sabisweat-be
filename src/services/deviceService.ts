/**
 * Device Registry Service
 * Manages Expo push tokens, active devices, and token deactivation.
 */

import { supabase } from '../config/database';
import {
  RegisterDeviceInput,
  UserDeviceRow,
  PushPlatform,
  Environment,
} from '../models/notificationModel';

const TABLE_USER_DEVICES = 'user_devices';

/**
 * Validates if a token matches the Expo push token pattern
 */
export function isExpoPushToken(token: string): boolean {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  return (
    (trimmed.startsWith('ExponentPushToken[') || trimmed.startsWith('ExpoPushToken[')) &&
    trimmed.endsWith(']')
  );
}

/**
 * Register or update a user device with push token
 * Idempotent upsert ensuring active state and refreshed metadata.
 */
export async function registerDevice(
  userId: string,
  input: RegisterDeviceInput
): Promise<UserDeviceRow> {
  const token = (input.token || '').trim();
  if (!token) {
    throw { status: 400, message: 'Push token is required' };
  }

  // Allow standard Expo push tokens or clean alphanumeric tokens
  if (!isExpoPushToken(token) && token.length < 10) {
    throw { status: 400, message: 'Invalid push token format' };
  }

  const platform: PushPlatform =
    input.platform === 'ios' || input.platform === 'android' || input.platform === 'web'
      ? input.platform
      : 'ios';

  const environment: Environment = input.environment || 'production';
  const cleanDeviceId = typeof input.deviceId === 'string' && input.deviceId.trim() ? input.deviceId.trim() : null;
  const now = new Date().toISOString();

  // 1. If this token was registered by another user previously, deactivate it for that user
  try {
    await supabase
      .from(TABLE_USER_DEVICES)
      .update({
        is_active: false,
        invalidated_at: now,
        invalidation_reason: 'rebound_to_new_user',
        updated_at: now,
      })
      .eq('expo_push_token', token)
      .neq('user_id', userId);
  } catch (err) {
    console.warn('[deviceService] Token rebinding cleanup warning:', err);
  }

  // 2. If the same user re-registered on the same physical device_id with a rotated/new push token
  //    (e.g. app reinstall or switching Dev/TestFlight/Prod builds), deactivate stale active rows
  //    for that (user_id, device_id) so the device never receives duplicate pushes.
  if (cleanDeviceId) {
    try {
      await supabase
        .from(TABLE_USER_DEVICES)
        .update({
          is_active: false,
          invalidated_at: now,
          invalidation_reason: 'rotated_token_on_same_device',
          updated_at: now,
        })
        .eq('user_id', userId)
        .eq('device_id', cleanDeviceId)
        .eq('is_active', true)
        .neq('expo_push_token', token);
    } catch (err) {
      console.warn('[deviceService] Same-device stale token cleanup warning:', err);
    }
  }

  // 3. Upsert the device for the current user without violating either
  //    (user_id, device_id) or (user_id, expo_push_token) unique constraints.
  //    Multi-device accounts remain unaffected because each physical device has its own device_id.
  const payload = {
    user_id: userId,
    expo_push_token: token,
    platform,
    device_id: cleanDeviceId,
    device_name: input.deviceName || null,
    app_id: input.appId || null,
    app_version: input.appVersion || null,
    expo_project_id: input.expoProjectId || null,
    environment,
    timezone: input.timezone || 'Africa/Lagos',
    locale: input.locale || 'en',
    notifications_enabled: input.notificationsEnabled !== false,
    is_active: true,
    invalidated_at: null,
    invalidation_reason: null,
    last_seen_at: now,
    updated_at: now,
  };

  if (cleanDeviceId) {
    const tableRef: any = supabase.from(TABLE_USER_DEVICES);
    if (tableRef && typeof tableRef.select === 'function') {
      const [byDeviceRes, byTokenRes] = await Promise.all([
        supabase
          .from(TABLE_USER_DEVICES)
          .select('id, expo_push_token, device_id')
          .eq('user_id', userId)
          .eq('device_id', cleanDeviceId)
          .maybeSingle(),
        supabase
          .from(TABLE_USER_DEVICES)
          .select('id, expo_push_token, device_id')
          .eq('user_id', userId)
          .eq('expo_push_token', token)
          .maybeSingle(),
      ]);

      const existingByDevice = !byDeviceRes.error ? byDeviceRes.data : null;
      const existingByToken = !byTokenRes.error ? byTokenRes.data : null;

      if (existingByDevice && existingByToken && existingByDevice.id !== existingByToken.id) {
        // Release (user_id, device_id) on the older row before attaching device_id to existingByToken
        await supabase
          .from(TABLE_USER_DEVICES)
          .update({
            device_id: null,
            is_active: false,
            invalidated_at: now,
            invalidation_reason: 'rotated_token_on_same_device',
            updated_at: now,
          })
          .eq('id', existingByDevice.id);

        const { data: updatedTokenRow, error: updateTokenErr } = await supabase
          .from(TABLE_USER_DEVICES)
          .update(payload)
          .eq('id', existingByToken.id)
          .select()
          .single();

        if (!updateTokenErr && updatedTokenRow) {
          return updatedTokenRow as UserDeviceRow;
        }
        if (updateTokenErr) {
          console.error('[deviceService] Failed to update existing token device row:', updateTokenErr);
          throw { status: 500, message: updateTokenErr.message || 'Failed to register device' };
        }
      } else if (existingByDevice) {
        // Same physical phone with same or rotated token: update the existing row in place
        const { data: updatedDeviceRow, error: updateDeviceErr } = await supabase
          .from(TABLE_USER_DEVICES)
          .update(payload)
          .eq('id', existingByDevice.id)
          .select()
          .single();

        if (!updateDeviceErr && updatedDeviceRow) {
          return updatedDeviceRow as UserDeviceRow;
        }
        if (updateDeviceErr) {
          console.error('[deviceService] Failed to update existing device row:', updateDeviceErr);
          throw { status: 500, message: updateDeviceErr.message || 'Failed to register device' };
        }
      } else if (existingByToken) {
        const { data: updatedTokenRow, error: updateTokenErr } = await supabase
          .from(TABLE_USER_DEVICES)
          .update(payload)
          .eq('id', existingByToken.id)
          .select()
          .single();

        if (!updateTokenErr && updatedTokenRow) {
          return updatedTokenRow as UserDeviceRow;
        }
        if (updateTokenErr) {
          console.error('[deviceService] Failed to update existing token row:', updateTokenErr);
          throw { status: 500, message: updateTokenErr.message || 'Failed to register device' };
        }
      }
    }
  }

  const { data, error } = await supabase
    .from(TABLE_USER_DEVICES)
    .upsert(payload, { onConflict: 'user_id,expo_push_token' })
    .select()
    .single();

  if (error) {
    const isDeviceUniqueRace =
      cleanDeviceId &&
      (error.code === '23505' ||
        String(error.message || '').includes('user_devices_user_id_device_id_key'));

    if (isDeviceUniqueRace) {
      const { data: recovered, error: recoveryErr } = await supabase
        .from(TABLE_USER_DEVICES)
        .update(payload)
        .eq('user_id', userId)
        .eq('device_id', cleanDeviceId)
        .select()
        .single();

      if (!recoveryErr && recovered) {
        return recovered as UserDeviceRow;
      }
    }

    console.error('[deviceService] Failed to upsert device:', error);
    throw { status: 500, message: error.message || 'Failed to register device' };
  }

  if (!data) {
    throw { status: 500, message: 'Failed to register device' };
  }

  return data as UserDeviceRow;
}

/**
 * Unregister or deactivate a push token
 */
export async function unregisterDevice(
  userId: string,
  token: string
): Promise<{ success: boolean }> {
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    throw { status: 400, message: 'Push token is required' };
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from(TABLE_USER_DEVICES)
    .update({
      is_active: false,
      invalidated_at: now,
      invalidation_reason: 'unregistered_by_user',
      updated_at: now,
    })
    .eq('user_id', userId)
    .eq('expo_push_token', cleanToken);

  if (error) {
    console.error('[deviceService] Failed to unregister device:', error);
    throw { status: 500, message: error.message || 'Failed to unregister device' };
  }

  return { success: true };
}

/**
 * Deactivate a token across all records (e.g. when Expo reports DeviceNotRegistered)
 */
export async function deactivateInvalidToken(
  token: string,
  reason = 'DeviceNotRegistered'
): Promise<void> {
  const cleanToken = (token || '').trim();
  if (!cleanToken) return;

  const now = new Date().toISOString();
  try {
    await supabase
      .from(TABLE_USER_DEVICES)
      .update({
        is_active: false,
        invalidated_at: now,
        invalidation_reason: reason,
        updated_at: now,
      })
      .eq('expo_push_token', cleanToken);
  } catch (err) {
    console.error('[deviceService] Error deactivating invalid token:', err);
  }
}

/**
 * Deduplicates active device rows so a user never receives duplicate pushes
 * for the same Expo push token or multiple stale tokens on the same physical device_id.
 * Assumes rows are ordered newest-first (`last_seen_at DESC`).
 */
export function deduplicateActiveDevices(devices: UserDeviceRow[]): UserDeviceRow[] {
  if (!Array.isArray(devices) || devices.length <= 1) {
    return Array.isArray(devices) ? devices : [];
  }

  const sorted = [...devices].sort((a, b) => {
    const aTime = new Date(a.last_seen_at || a.updated_at || a.created_at || 0).getTime();
    const bTime = new Date(b.last_seen_at || b.updated_at || b.created_at || 0).getTime();
    return bTime - aTime;
  });

  const seenTokens = new Set<string>();
  const seenDeviceIds = new Set<string>();
  const deduped: UserDeviceRow[] = [];

  for (const device of sorted) {
    const token = (device.expo_push_token || '').trim();
    if (!token || seenTokens.has(token)) continue;

    const deviceId = typeof device.device_id === 'string' && device.device_id.trim()
      ? device.device_id.trim()
      : null;
    if (deviceId && seenDeviceIds.has(deviceId)) continue;

    seenTokens.add(token);
    if (deviceId) seenDeviceIds.add(deviceId);
    deduped.push(device);
  }

  return deduped;
}

/**
 * Fetch all active devices for a user (deduplicated by expo_push_token and physical device_id)
 */
export async function getActiveDevicesForUser(
  userId: string,
  environment?: Environment
): Promise<UserDeviceRow[]> {
  let query = supabase
    .from(TABLE_USER_DEVICES)
    .select('*')
    .eq('user_id', userId)
    .eq('is_active', true)
    .eq('notifications_enabled', true);

  if (environment) {
    query = query.eq('environment', environment);
  }

  const orderedQuery = typeof (query as any).order === 'function'
    ? (query as any).order('last_seen_at', { ascending: false })
    : query;

  const { data, error } = await orderedQuery;
  if (error) {
    console.error('[deviceService] Error fetching user devices:', error);
    return [];
  }

  return deduplicateActiveDevices((data || []) as UserDeviceRow[]);
}

/**
 * Fetch all registered devices for user (both active and inactive)
 */
export async function getUserDevices(userId: string): Promise<UserDeviceRow[]> {
  const { data, error } = await supabase
    .from(TABLE_USER_DEVICES)
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[deviceService] Error fetching all user devices:', error);
    throw { status: 500, message: error.message || 'Failed to fetch user devices' };
  }

  return (data || []) as UserDeviceRow[];
}
