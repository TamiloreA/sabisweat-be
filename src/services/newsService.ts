import { supabase } from '../config/database';
import {
  NewsItem,
  NewsDetail,
  NewsLikeResult,
  CreateNewsCommentResult,
  NewsCommentItem,
  NewsPoll,
  PollVoteResult,
  CreateNewsInput,
  PollResult,
  PublicPollItem,
  CreatePublicPollInput,
} from '../models/newsModel';

const NEWS_TABLE = 'news';
const LIKES_TABLE = 'news_likes';
const COMMENTS_TABLE = 'news_comments';
const OPTIONS_TABLE = 'news_poll_options';
const VOTES_TABLE = 'news_poll_votes';
const PROFILES_TABLE = 'profiles';

function formatNewsDate(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  return { date, time };
}

function mapAuthor(profile: any, fallbackId: string) {
  const profileData = Array.isArray(profile) ? profile[0] : profile;
  const displayName = [profileData?.first_name, profileData?.last_name].filter(Boolean).join(' ') || undefined;
  return profileData
    ? {
        id: profileData.id,
        username: profileData.username ?? undefined,
        displayName,
        photoUrl: profileData.photo_url || profileData.photo_base64 || undefined,
        avatarId: profileData.avatar_id ?? undefined,
      }
    : { id: fallbackId };
}

async function getPollForNews(newsId: string, userId?: string): Promise<NewsPoll | null> {
  const { data: options, error } = await supabase
    .from(OPTIONS_TABLE)
    .select('id, text')
    .eq('news_id', newsId)
    .order('sort_order', { ascending: true });

  if (error) throw error;
  if (!options?.length) return null;

  const optionIds = options.map((o) => o.id);
  const { data: votes, error: votesError } = await supabase
    .from(VOTES_TABLE)
    .select('option_id, user_id')
    .in('option_id', optionIds);

  if (votesError) throw votesError;

  const counts = new Map<string, number>();
  let myVote: string | null = null;
  for (const vote of votes ?? []) {
    counts.set(vote.option_id, (counts.get(vote.option_id) ?? 0) + 1);
    if (userId && vote.user_id === userId) myVote = vote.option_id;
  }

  const totalVotes = votes?.length ?? 0;

  return {
    question: '',
    totalVotes,
    endsAt: null,
    options: options.map((o) => {
      const votesCount = counts.get(o.id) ?? 0;
      return {
        id: o.id,
        text: o.text,
        votesCount,
        percent: totalVotes > 0 ? Math.round((votesCount / totalVotes) * 100) : 0,
        votedByMe: myVote === o.id,
      };
    }),
  };
}

async function getCounts(newsIds: string[], userId?: string) {
  if (!newsIds.length) return { likes: new Map<string, number>(), comments: new Map<string, number>(), likedByMe: new Set<string>() };

  const [likesRes, commentsRes] = await Promise.all([
    supabase.from(LIKES_TABLE).select('news_id, user_id').in('news_id', newsIds),
    supabase.from(COMMENTS_TABLE).select('news_id').in('news_id', newsIds),
  ]);

  const likes = new Map<string, number>();
  const likedByMe = new Set<string>();
  for (const like of likesRes.data ?? []) {
    likes.set(like.news_id, (likes.get(like.news_id) ?? 0) + 1);
    if (userId && like.user_id === userId) likedByMe.add(like.news_id);
  }

  const comments = new Map<string, number>();
  for (const comment of commentsRes.data ?? []) {
    comments.set(comment.news_id, (comments.get(comment.news_id) ?? 0) + 1);
  }

  return { likes, comments, likedByMe };
}

async function resolveAuthorNames(rows: any[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const creatorIds = new Set<string>();

  for (const row of rows) {
    const explicit = typeof row.author_name === 'string' ? row.author_name.trim() : '';
    if (explicit) {
      result.set(row.id, explicit);
    } else if (typeof row.created_by === 'string' && row.created_by.trim()) {
      creatorIds.add(row.created_by.trim());
    }
  }

  if (creatorIds.size > 0) {
    const { data: profiles } = await supabase
      .from(PROFILES_TABLE)
      .select('id, first_name, last_name, username')
      .in('id', Array.from(creatorIds));

    const nameByUserId = new Map<string, string>();
    for (const p of profiles ?? []) {
      const first = typeof p.first_name === 'string' ? p.first_name.trim() : '';
      const full = [p.first_name, p.last_name].filter(Boolean).join(' ').trim();
      const chosen = first || full || (typeof p.username === 'string' ? p.username.trim() : '');
      if (chosen) nameByUserId.set(p.id, chosen);
    }

    for (const row of rows) {
      if (!result.has(row.id) && typeof row.created_by === 'string') {
        const resolved = nameByUserId.get(row.created_by.trim());
        if (resolved) result.set(row.id, resolved);
      }
    }
  }

  return result;
}

function resolvePollClosedState(row: any): {
  status: 'active' | 'closed';
  closesAt: string | null;
  mobileEndsAt: string | null;
} {
  const rawEndsAt =
    typeof row?.poll_ends_at === 'string' && row.poll_ends_at.trim()
      ? row.poll_ends_at.trim()
      : null;
  const endsMs = rawEndsAt ? new Date(rawEndsAt).getTime() : NaN;
  const pastEnd = !Number.isNaN(endsMs) && endsMs <= Date.now();
  const explicitClosed =
    String(row?.status ?? '').toLowerCase() === 'closed' ||
    String(row?.tag ?? '').toLowerCase() === 'poll_closed' ||
    String(row?.subtitle ?? '').trim().toLowerCase() === '[closed]';

  if (explicitClosed || pastEnd) {
    const closedIso = rawEndsAt || new Date(0).toISOString();
    return {
      status: 'closed',
      closesAt: rawEndsAt,
      mobileEndsAt: closedIso,
    };
  }

  return {
    status: 'active',
    closesAt: rawEndsAt,
    mobileEndsAt: rawEndsAt,
  };
}

function isMissingColumnError(error: any): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    /author_name|created_by|poll_ends_at|status/i.test(error.message ?? '')
  );
}

function toNewsItem(
  row: any,
  counts: { likes: Map<string, number>; comments: Map<string, number>; likedByMe: Set<string> },
  poll: NewsPoll | null,
  authorName?: string | null
): NewsItem {
  const { date, time } = formatNewsDate(row.created_at);
  const defaultOfficialAuthor = row.kind === 'poll' ? 'Precious from Sabi Sweat' : 'Sabi Sweat';
  const resolvedAuthor =
    (typeof authorName === 'string' && authorName.trim()) ||
    (typeof row.author_name === 'string' && row.author_name.trim()) ||
    defaultOfficialAuthor;
  const pollClosedMeta = poll ? resolvePollClosedState(row) : null;
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle ?? '',
    description: row.description ?? '',
    imageUrl: row.image_url ?? null,
    authorName: resolvedAuthor,
    date,
    time,
    createdAt: row.created_at,
    likesCount: counts.likes.get(row.id) ?? 0,
    commentsCount: counts.comments.get(row.id) ?? 0,
    likedByMe: counts.likedByMe.has(row.id),
    tag: row.tag ?? 'general',
    poll: poll
      ? {
          ...poll,
          question: row.title,
          endsAt: poll.endsAt ?? pollClosedMeta?.mobileEndsAt ?? null,
        }
      : null,
  };
}

export async function getNews(userId?: string): Promise<NewsItem[]> {
  const { data: rows, error } = await supabase
    .from(NEWS_TABLE)
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;
  if (!rows?.length) return [];

  const ids = rows.map((r) => r.id);
  const [counts, polls, authorNames] = await Promise.all([
    getCounts(ids, userId),
    Promise.all(
      rows.map((row) => (row.kind === 'poll' ? getPollForNews(row.id, userId) : Promise.resolve(null)))
    ),
    resolveAuthorNames(rows),
  ]);

  return rows.map((row, index) => toNewsItem(row, counts, polls[index], authorNames.get(row.id)));
}

export async function getNewsById(id: string, userId?: string): Promise<NewsDetail | null> {
  const [newsRes, likesRes, commentsRes] = await Promise.all([
    supabase
      .from(NEWS_TABLE)
      .select('*')
      .eq('id', id)
      .single(),
    supabase
      .from(LIKES_TABLE)
      .select('news_id, user_id')
      .eq('news_id', id),
    supabase
      .from(COMMENTS_TABLE)
      .select('id, text, created_at, user_id, author:profiles!news_comments_user_id_fkey(id, username, first_name, last_name, photo_url, photo_base64, avatar_id)')
      .eq('news_id', id)
      .order('created_at', { ascending: false }),
  ]);

  const { data: row, error } = newsRes;
  if (error || !row) return null;
  if (commentsRes.error) throw commentsRes.error;

  const commentRows = commentsRes.data ?? [];
  const likesRows = likesRes.data ?? [];

  const likes = new Map<string, number>([[id, likesRows.length]]);
  const commentsCountMap = new Map<string, number>([[id, commentRows.length]]);
  const likedByMe = new Set<string>();
  if (userId && likesRows.some((like) => like.user_id === userId)) {
    likedByMe.add(id);
  }

  const [poll, authorNames] = await Promise.all([
    row.kind === 'poll' ? getPollForNews(id, userId) : Promise.resolve(null),
    resolveAuthorNames([row]),
  ]);
  const item = toNewsItem(row, { likes, comments: commentsCountMap, likedByMe }, poll, authorNames.get(row.id));

  const comments: NewsCommentItem[] = commentRows.map((c: any) => ({
    id: c.id,
    text: c.text,
    createdAt: c.created_at,
    author: mapAuthor(c.author, c.user_id),
  }));

  return { ...item, comments };
}

async function getLikesCount(newsId: string): Promise<number> {
  const { count, error } = await supabase
    .from(LIKES_TABLE)
    .select('*', { count: 'exact', head: true })
    .eq('news_id', newsId);
  if (error) throw error;
  return count ?? 0;
}

export async function likeNews(newsId: string, userId: string): Promise<NewsLikeResult> {
  const { error } = await supabase.from(LIKES_TABLE).insert({ news_id: newsId, user_id: userId });
  if (error && error.code !== '23505') throw error;
  return { liked: true, likesCount: await getLikesCount(newsId) };
}

export async function unlikeNews(newsId: string, userId: string): Promise<NewsLikeResult> {
  const { error } = await supabase
    .from(LIKES_TABLE)
    .delete()
    .eq('news_id', newsId)
    .eq('user_id', userId);
  if (error) throw error;
  return { liked: false, likesCount: await getLikesCount(newsId) };
}

export async function addNewsComment(newsId: string, text: string, userId: string): Promise<CreateNewsCommentResult> {
  await supabase.from(PROFILES_TABLE).upsert({ id: userId }, { onConflict: 'id', ignoreDuplicates: true });

  const { data, error } = await supabase
    .from(COMMENTS_TABLE)
    .insert({ news_id: newsId, user_id: userId, text })
    .select('id, created_at')
    .single();

  if (error) throw error;
  return { id: data.id, createdAt: data.created_at };
}

export async function voteOnPoll(optionId: string, userId: string): Promise<PollVoteResult> {
  // Find the poll this option belongs to
  const { data: option, error: optionError } = await supabase
    .from(OPTIONS_TABLE)
    .select('id, news_id')
    .eq('id', optionId)
    .single();

  if (optionError || !option) throw new Error('Poll option not found');

  // Block votes on closed official polls
  const { data: parentNews } = await supabase
    .from(NEWS_TABLE)
    .select('*')
    .eq('id', option.news_id)
    .maybeSingle();

  if (parentNews && resolvePollClosedState(parentNews).status === 'closed') {
    throw Object.assign(new Error('This poll is closed'), { status: 400 });
  }

  // One vote per user per poll: remove any existing vote in this poll first
  const { data: siblingOptions } = await supabase
    .from(OPTIONS_TABLE)
    .select('id')
    .eq('news_id', option.news_id);

  const siblingIds = (siblingOptions ?? []).map((o) => o.id);

  if (siblingIds.length) {
    await supabase
      .from(VOTES_TABLE)
      .delete()
      .eq('user_id', userId)
      .in('option_id', siblingIds);
  }

  const { error: insertError } = await supabase
    .from(VOTES_TABLE)
    .insert({ option_id: optionId, user_id: userId });

  if (insertError) throw insertError;

  const poll = await getPollForNews(option.news_id, userId);
  return { poll: poll! };
}

export async function createNews(input: CreateNewsInput): Promise<NewsItem> {
  const kind = input.kind === 'poll' ? 'poll' : 'article';

  const basePayload: Record<string, any> = {
    title: input.title,
    subtitle: input.subtitle ?? '',
    description: input.description ?? '',
    image_url: input.imageUrl ?? null,
    kind,
  };

  let resolvedAuthorName = input.authorName?.trim() || undefined;
  if (!resolvedAuthorName && input.createdBy) {
    const { data: profile } = await supabase
      .from(PROFILES_TABLE)
      .select('first_name, last_name, username')
      .eq('id', input.createdBy)
      .maybeSingle();
    if (profile) {
      resolvedAuthorName =
        (typeof profile.first_name === 'string' && profile.first_name.trim()) ||
        [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
        (typeof profile.username === 'string' && profile.username.trim()) ||
        undefined;
    }
  }

  const extendedPayload: Record<string, any> = {
    ...basePayload,
    ...(resolvedAuthorName ? { author_name: resolvedAuthorName } : {}),
    ...(input.createdBy ? { created_by: input.createdBy } : {}),
    ...(kind === 'poll' && input.pollEndsAt ? { poll_ends_at: input.pollEndsAt } : {}),
    ...(kind === 'poll' ? { status: 'active' } : {}),
  };

  let { data: row, error } = await supabase
    .from(NEWS_TABLE)
    .insert(extendedPayload)
    .select()
    .single();

  if (isMissingColumnError(error)) {
    const retry = await supabase
      .from(NEWS_TABLE)
      .insert(basePayload)
      .select()
      .single();
    row = retry.data;
    error = retry.error;
  }

  if (error) throw error;

  if (kind === 'poll') {
    const options = (input.pollOptions ?? []).map((text) => text.trim()).filter(Boolean);
    if (options.length < 2) {
      // Roll back the news row so we never leave a broken poll
      await supabase.from(NEWS_TABLE).delete().eq('id', row.id);
      throw new Error('A poll needs at least 2 options');
    }

    const { error: optionsError } = await supabase.from(OPTIONS_TABLE).insert(
      options.map((text, index) => ({ news_id: row.id, text, sort_order: index }))
    );
    if (optionsError) {
      await supabase.from(NEWS_TABLE).delete().eq('id', row.id);
      throw optionsError;
    }
  }

  const counts = { likes: new Map<string, number>(), comments: new Map<string, number>(), likedByMe: new Set<string>() };
  const poll = kind === 'poll' ? await getPollForNews(row.id) : null;
  const item = toNewsItem(row, counts, poll, resolvedAuthorName);
  if (poll && input.pollEndsAt) {
    poll.endsAt = input.pollEndsAt;
    item.poll = poll;
  }
  return item;
}

export async function getPollResult(newsId: string): Promise<PollResult | null> {
  const { data: news, error: newsError } = await supabase
    .from(NEWS_TABLE)
    .select('id, title')
    .eq('id', newsId)
    .single();

  if (newsError || !news) return null;

  const { data: options, error: optionsError } = await supabase
    .from(OPTIONS_TABLE)
    .select('id, text')
    .eq('news_id', newsId)
    .order('sort_order', { ascending: true });

  if (optionsError) throw optionsError;
  if (!options?.length) return null;

  const optionIds = options.map((o) => o.id);
  const { data: votes, error: votesError } = await supabase
    .from(VOTES_TABLE)
    .select('option_id, created_at, author:profiles(id, username, first_name, last_name, photo_url, photo_base64, avatar_id)')
    .in('option_id', optionIds)
    .order('created_at', { ascending: true });

  if (votesError) throw votesError;

  const byOption = new Map<string, any[]>();
  for (const vote of votes ?? []) {
    const list = byOption.get(vote.option_id) ?? [];
    list.push(vote);
    byOption.set(vote.option_id, list);
  }

  const { count: totalMembers } = await supabase
    .from(PROFILES_TABLE)
    .select('*', { count: 'exact', head: true });

  return {
    question: news.title,
    totalVotes: votes?.length ?? 0,
    totalMembers: totalMembers ?? 0,
    options: options.map((o) => ({
      id: o.id,
      text: o.text,
      votesCount: byOption.get(o.id)?.length ?? 0,
      voters: (byOption.get(o.id) ?? []).map((v: any) => ({
        id: v.author?.id ?? '',
        username: v.author?.username ?? undefined,
        displayName: [v.author?.first_name, v.author?.last_name].filter(Boolean).join(' ') || undefined,
        photoUrl: v.author?.photo_url || v.author?.photo_base64 || undefined,
        avatarId: v.author?.avatar_id ?? undefined,
        votedAt: v.created_at,
      })),
    })),
  };
}

// ─── Public Content Studio: Official Community Polls (/polls/public*) ────────

function toPublicPollItem(
  row: any,
  options: Array<{ id: string; text: string }>,
  voteCountsByOption: Map<string, number>
): PublicPollItem {
  const totalVotes = options.reduce((sum, opt) => sum + (voteCountsByOption.get(opt.id) ?? 0), 0);
  const { status, closesAt } = resolvePollClosedState(row);

  return {
    id: row.id,
    title: row.title,
    description: row.description?.trim() || 'Poll',
    status,
    isOfficial: true,
    totalVotes,
    options: options.map((opt) => {
      const votesCount = voteCountsByOption.get(opt.id) ?? 0;
      const percentage = totalVotes > 0 ? Math.round((votesCount / totalVotes) * 100) : 0;
      return {
        id: opt.id,
        text: opt.text,
        votesCount,
        percentage,
      };
    }),
    createdAt: row.created_at,
    closesAt,
  };
}

export async function listPublicOfficialPolls(filters?: {
  status?: string;
  search?: string;
}): Promise<{ total: number; data: PublicPollItem[] }> {
  const { data: rows, error } = await supabase
    .from(NEWS_TABLE)
    .select('*')
    .eq('kind', 'poll')
    .order('created_at', { ascending: false });

  if (error) throw error;
  if (!rows?.length) return { total: 0, data: [] };

  const newsIds = rows.map((r) => r.id);
  const { data: optionRows, error: optionsError } = await supabase
    .from(OPTIONS_TABLE)
    .select('id, news_id, text, sort_order')
    .in('news_id', newsIds)
    .order('sort_order', { ascending: true });

  if (optionsError) throw optionsError;

  const optionIds = (optionRows ?? []).map((o) => o.id);
  const voteCountsByOption = new Map<string, number>();

  if (optionIds.length > 0) {
    const { data: voteRows, error: votesError } = await supabase
      .from(VOTES_TABLE)
      .select('option_id')
      .in('option_id', optionIds);

    if (votesError) throw votesError;
    for (const v of voteRows ?? []) {
      voteCountsByOption.set(v.option_id, (voteCountsByOption.get(v.option_id) ?? 0) + 1);
    }
  }

  const optionsByNewsId = new Map<string, Array<{ id: string; text: string }>>();
  for (const opt of optionRows ?? []) {
    const list = optionsByNewsId.get(opt.news_id) ?? [];
    list.push({ id: opt.id, text: opt.text });
    optionsByNewsId.set(opt.news_id, list);
  }

  let items = rows.map((row) =>
    toPublicPollItem(row, optionsByNewsId.get(row.id) ?? [], voteCountsByOption)
  );

  const normalizedStatus = filters?.status?.trim().toLowerCase();
  if (normalizedStatus === 'active' || normalizedStatus === 'closed') {
    items = items.filter((item) => item.status === normalizedStatus);
  }

  const normalizedSearch = filters?.search?.trim().toLowerCase();
  if (normalizedSearch) {
    items = items.filter((item) => {
      const inTitle = item.title.toLowerCase().includes(normalizedSearch);
      const inDesc = item.description.toLowerCase().includes(normalizedSearch);
      const inOpts = item.options.some((opt) => opt.text.toLowerCase().includes(normalizedSearch));
      return inTitle || inDesc || inOpts;
    });
  }

  return { total: items.length, data: items };
}

export async function createPublicOfficialPoll(
  input: CreatePublicPollInput
): Promise<PublicPollItem> {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) {
    throw Object.assign(new Error('title is required'), { status: 400 });
  }

  const rawOptions = Array.isArray(input.pollOptions) ? input.pollOptions : [];
  const options = rawOptions
    .filter((o): o is string => typeof o === 'string')
    .map((o) => o.trim())
    .filter(Boolean);

  if (options.length < 2 || options.length > 6) {
    throw Object.assign(new Error('pollOptions must contain between 2 and 6 non-empty options'), {
      status: 400,
    });
  }

  let closesAtIso: string | undefined;
  if (input.closesAt) {
    const d = new Date(input.closesAt);
    if (Number.isNaN(d.getTime())) {
      throw Object.assign(new Error('closesAt must be a valid ISO timestamp'), { status: 400 });
    }
    closesAtIso = d.toISOString();
  }

  const resolvedAuthorName =
    typeof input.authorName === 'string' && input.authorName.trim()
      ? input.authorName.trim()
      : 'Precious from Sabi Sweat';

  const created = await createNews({
    title,
    subtitle: '',
    description: typeof input.description === 'string' && input.description.trim() ? input.description.trim() : 'Poll',
    tag: 'poll',
    kind: 'poll',
    pollOptions: options,
    pollEndsAt: closesAtIso,
    authorName: resolvedAuthorName,
  });

  const pollOptions = (created.poll?.options ?? []).map((opt) => ({
    id: opt.id,
    text: opt.text,
    votesCount: opt.votesCount ?? 0,
    percentage: opt.percent ?? 0,
  }));

  return {
    id: created.id,
    title: created.title,
    description: created.description || 'Poll',
    status: 'active',
    isOfficial: true,
    totalVotes: created.poll?.totalVotes ?? 0,
    options: pollOptions,
    createdAt: created.createdAt,
    closesAt: closesAtIso ?? created.poll?.endsAt ?? null,
  };
}

export async function closePublicOfficialPoll(id: string): Promise<PublicPollItem | null> {
  const { data: existing, error: fetchError } = await supabase
    .from(NEWS_TABLE)
    .select('*')
    .eq('id', id)
    .eq('kind', 'poll')
    .maybeSingle();

  if (fetchError) throw fetchError;
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  let { data: updated, error: updateError } = await supabase
    .from(NEWS_TABLE)
    .update({ status: 'closed', poll_ends_at: nowIso })
    .eq('id', id)
    .select('*')
    .single();

  if (isMissingColumnError(updateError)) {
    const fallback = await supabase
      .from(NEWS_TABLE)
      .update({ subtitle: '[closed]' })
      .eq('id', id)
      .select('*')
      .single();
    updated = fallback.data;
    updateError = fallback.error;
  }

  if (updateError) throw updateError;

  const { data: optionRows, error: optionsError } = await supabase
    .from(OPTIONS_TABLE)
    .select('id, text')
    .eq('news_id', id)
    .order('sort_order', { ascending: true });

  if (optionsError) throw optionsError;

  const optionIds = (optionRows ?? []).map((o) => o.id);
  const voteCountsByOption = new Map<string, number>();

  if (optionIds.length > 0) {
    const { data: voteRows, error: votesError } = await supabase
      .from(VOTES_TABLE)
      .select('option_id')
      .in('option_id', optionIds);

    if (votesError) throw votesError;
    for (const v of voteRows ?? []) {
      voteCountsByOption.set(v.option_id, (voteCountsByOption.get(v.option_id) ?? 0) + 1);
    }
  }

  return toPublicPollItem(updated ?? { ...existing, status: 'closed', poll_ends_at: nowIso }, optionRows ?? [], voteCountsByOption);
}

export async function deletePublicOfficialPoll(id: string): Promise<boolean> {
  const { data: existing, error: fetchError } = await supabase
    .from(NEWS_TABLE)
    .select('id')
    .eq('id', id)
    .eq('kind', 'poll')
    .maybeSingle();

  if (fetchError) throw fetchError;
  if (!existing) return false;

  const { error: deleteError } = await supabase
    .from(NEWS_TABLE)
    .delete()
    .eq('id', id)
    .eq('kind', 'poll');

  if (deleteError) throw deleteError;
  return true;
}
