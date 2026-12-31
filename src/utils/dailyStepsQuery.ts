/**
 * Paginated & chunked query helper for `daily_steps`.
 *
 * PostgREST enforces a default 1,000-row cap per response (`max_rows = 1000`).
 * Any multi-user `daily_steps` query (challenge leaderboards, winner selection,
 * club leaderboards, most-steps leader stats) can silently truncate rows once
 * `participants × days > 1,000`. This helper chunks `user_id` filters to keep
 * URL lengths safe and paginates deterministically with `.order().range()` until
 * every matching row is fetched.
 */

import { supabase } from '../config/database';

const DAILY_STEPS_TABLE = 'daily_steps';

export const DEFAULT_DAILY_STEPS_USER_CHUNK_SIZE = 100;
export const DEFAULT_DAILY_STEPS_PAGE_SIZE = 1000;

export interface DailyStepRecord {
  user_id: string;
  steps: number;
  date: string;
}

export interface FetchDailyStepsOptions {
  userChunkSize?: number;
  pageSize?: number;
}

export async function fetchDailyStepsForUsers(
  userIds: string[],
  startDate: string,
  endDate: string,
  options?: FetchDailyStepsOptions
): Promise<DailyStepRecord[]> {
  if (!userIds || userIds.length === 0) {
    return [];
  }

  const uniqueUserIds = Array.from(new Set(userIds));
  const userChunkSize = Math.max(1, options?.userChunkSize ?? DEFAULT_DAILY_STEPS_USER_CHUNK_SIZE);
  const pageSize = Math.max(1, options?.pageSize ?? DEFAULT_DAILY_STEPS_PAGE_SIZE);
  const allRows: DailyStepRecord[] = [];

  for (let i = 0; i < uniqueUserIds.length; i += userChunkSize) {
    const batchIds = uniqueUserIds.slice(i, i + userChunkSize);
    let offset = 0;

    while (true) {
      const baseQuery: any = supabase
        .from(DAILY_STEPS_TABLE)
        .select('user_id, steps, date')
        .in('user_id', batchIds)
        .gte('date', startDate)
        .lte('date', endDate);

      const supportsPagination =
        baseQuery != null &&
        typeof baseQuery.order === 'function' &&
        typeof baseQuery.range === 'function';

      const result = supportsPagination
        ? await baseQuery
            .order('user_id', { ascending: true })
            .order('date', { ascending: true })
            .range(offset, offset + pageSize - 1)
        : await baseQuery;

      const { data, error } = result ?? {};
      if (error) {
        throw error;
      }

      const rows = (data ?? []) as DailyStepRecord[];
      allRows.push(...rows);

      if (!supportsPagination || rows.length < pageSize) {
        break;
      }

      offset += pageSize;
    }
  }

  return allRows;
}
