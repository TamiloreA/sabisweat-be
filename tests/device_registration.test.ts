import { supabase } from '../src/config/database';
import * as deviceService from '../src/services/deviceService';

describe('deviceService.registerDevice unique constraint handling', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('updates the existing (user_id, device_id) row in place when a phone rotates its push token', async () => {
    const updatedRows: Array<{ idFilter?: string; payload: any }> = [];
    const upsertSpy = jest.fn();

    jest.spyOn(supabase, 'from').mockImplementation(() => {
      return {
        select: jest.fn(() => {
          const filters: Record<string, any> = {};
          const chain: any = {
            eq: jest.fn((col: string, val: any) => {
              filters[col] = val;
              return chain;
            }),
            maybeSingle: jest.fn().mockImplementation(async () => {
              if (filters.device_id === 'pixel-8') {
                return {
                  data: {
                    id: 'row-existing-device',
                    expo_push_token: 'ExponentPushToken[old-token-11111]',
                    device_id: 'pixel-8',
                  },
                  error: null,
                };
              }
              return { data: null, error: null };
            }),
          };
          return chain;
        }),
        update: jest.fn((payload: any) => {
          const filters: Record<string, any> = {};
          const chain: any = {
            eq: jest.fn((col: string, val: any) => {
              filters[col] = val;
              return chain;
            }),
            neq: jest.fn(() => chain),
            select: jest.fn(() => ({
              single: jest.fn().mockImplementation(async () => {
                updatedRows.push({ idFilter: filters.id, payload });
                return {
                  data: { id: filters.id, ...payload },
                  error: null,
                };
              }),
            })),
            then: (resolve: any) => Promise.resolve({ error: null }).then(resolve),
          };
          return chain;
        }),
        upsert: upsertSpy,
      } as any;
    });

    const result = await deviceService.registerDevice('user-1', {
      token: 'ExponentPushToken[new-rotated-token-22222]',
      platform: 'android',
      deviceId: 'pixel-8',
    });

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(result.id).toBe('row-existing-device');
    expect(result.expo_push_token).toBe('ExponentPushToken[new-rotated-token-22222]');
    expect(result.is_active).toBe(true);
    expect(updatedRows).toHaveLength(1);
    expect(updatedRows[0].idFilter).toBe('row-existing-device');
  });

  it('recovers cleanly if a concurrent upsert hits Postgres 23505 on user_devices_user_id_device_id_key', async () => {
    jest.spyOn(supabase, 'from').mockImplementation(() => {
      return {
        select: jest.fn(() => {
          const chain: any = {
            eq: jest.fn(() => chain),
            maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
          };
          return chain;
        }),
        upsert: jest.fn(() => ({
          select: jest.fn(() => ({
            single: jest.fn().mockResolvedValue({
              data: null,
              error: {
                code: '23505',
                message: 'duplicate key value violates unique constraint "user_devices_user_id_device_id_key"',
              },
            }),
          })),
        })),
        update: jest.fn((payload: any) => {
          const chain: any = {
            eq: jest.fn(() => chain),
            neq: jest.fn(() => chain),
            select: jest.fn(() => ({
              single: jest.fn().mockResolvedValue({
                data: { id: 'row-recovered', ...payload },
                error: null,
              }),
            })),
            then: (resolve: any) => Promise.resolve({ error: null }).then(resolve),
          };
          return chain;
        }),
      } as any;
    });

    const result = await deviceService.registerDevice('user-1', {
      token: 'ExponentPushToken[race-token-33333]',
      platform: 'android',
      deviceId: 'samsung-s24',
    });

    expect(result.id).toBe('row-recovered');
    expect(result.expo_push_token).toBe('ExponentPushToken[race-token-33333]');
    expect(result.device_id).toBe('samsung-s24');
  });

  it('allows a second physical device for the same user to register independently', async () => {
    const upsertPayloads: any[] = [];

    jest.spyOn(supabase, 'from').mockImplementation(() => {
      return {
        select: jest.fn(() => {
          const chain: any = {
            eq: jest.fn(() => chain),
            maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
          };
          return chain;
        }),
        update: jest.fn(() => {
          const chain: any = {
            eq: jest.fn(() => chain),
            neq: jest.fn(() => chain),
            then: (resolve: any) => Promise.resolve({ error: null }).then(resolve),
          };
          return chain;
        }),
        upsert: jest.fn((payload: any) => {
          upsertPayloads.push(payload);
          return {
            select: jest.fn(() => ({
              single: jest.fn().mockResolvedValue({
                data: { id: 'row-second-device', ...payload },
                error: null,
              }),
            })),
          };
        }),
      } as any;
    });

    const result = await deviceService.registerDevice('user-1', {
      token: 'ExponentPushToken[iphone-token-44444]',
      platform: 'ios',
      deviceId: 'iphone-16',
    });

    expect(result.id).toBe('row-second-device');
    expect(upsertPayloads).toHaveLength(1);
    expect(upsertPayloads[0].device_id).toBe('iphone-16');
  });
});
