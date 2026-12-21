import { randomUUID, randomBytes, timingSafeEqual } from 'crypto';
import { supabase } from '../config/database';
import { AuthClaims } from '../middleware/auth';
import {
  CreatePostInput,
  CreatePostResult,
  FeedPost,
  FeedResult,
  LikeResult,
  PostComment,
  CreateCommentResult,
  ClubDetail,
  CreateClubInput,
  CreateEventInput,
  ClubEvent,
  CommunityPollResult,
  PollResultOption,
  ClubAnnouncement,
  CreateAnnouncementInput,
  ReportClubInput,
  MyPostsResult,
  PaginatedClubsResponse,
  CancelJoinRequestResult,
  ClubSettings,
  JoinClubResult,
  ClubLeaderboardEntry,
  ClubLeaderboardResponse,
} from '../models/communityModel';
import {
  handleClubAnnouncementEvent,
  handleClubPostEvent,
  handleJoinClubRequestEvent,
  handleJoinClubApprovedEvent,
  handleClubPendingApprovalEvent,
  handleClubEventCreatedEvent,
  handlePostLikeEvent,
  handlePostCommentEvent,
} from './notificationEventService';
import { getGeoPriority } from '../utils/geoHierarchy';
import { uploadBase64Image } from '../utils/imageUpload';
import { resolveAvatarIdToUrl, SUPABASE_MEDIA_URL } from '../utils/avatarResolver';
import { resolveOfficialAuthorMeta } from '../utils/officialAuthors';
import {
  isInvalidUuidDbError,
  resolveClubIdOrThrow,
  tryResolveClubId,
} from '../utils/shortIdResolver';

const POSTS_TABLE = 'posts';
const LIKES_TABLE = 'community_likes';
const COMMENTS_TABLE = 'community_comments';
const PROFILES_TABLE = 'profiles';
const CLUBS_TABLE = 'clubs';
const CLUB_MEMBERS_TABLE = 'club_members';
const POLL_OPTIONS_TABLE = 'community_poll_options';
const POLL_VOTES_TABLE = 'community_poll_votes';
const CLUB_EVENTS_TABLE = 'club_events';
const CLUB_EVENT_RSVPS_TABLE = 'club_event_rsvps';
const CLUB_ANNOUNCEMENTS_TABLE = 'club_announcements';
const CLUB_ANNOUNCEMENT_READS_TABLE = 'club_announcement_reads';
const CLUB_REPORTS_TABLE = 'club_reports';
const DAILY_STEPS_TABLE = 'daily_steps';
const IMAGES_BUCKET = 'community-images';

const DATA_URL_PREFIX = /^data:(image\/[\w+.-]+);base64,/;

function notFoundClubError(): Error & { status: number; statusCode: number } {
  const err: any = new Error('Club not found');
  err.status = 404;
  err.statusCode = 404;
  return err;
}

interface ProfileRow {
  id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  photo_url: string | null;
  photo_base64: string | null;
  avatar_id: string | null;
  email?: string | null;
}

/**
 * Fetches profiles by id in a dedicated query and returns them as a map.
 * We deliberately avoid PostgREST embedded joins (author:profiles(...)):
 * they depend on the schema cache, which has proven unreliable and caused
 * authors to randomly come back null. Two plain queries are deterministic.
 */
async function fetchProfilesMap(ids: string[]): Promise<Map<string, ProfileRow>> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (!uniqueIds.length) return new Map();

  const { data, error } = await supabase
    .from(PROFILES_TABLE)
    .select('id, username, first_name, last_name, photo_url, photo_base64, avatar_id, email')
    .in('id', uniqueIds);

  if (error) throw error;
  return new Map((data ?? []).map((p) => [p.id, p as ProfileRow]));
}

function mapAuthor(profile: ProfileRow | undefined, fallbackId: string) {
  if (!profile) return { id: fallbackId };
  const displayName = [profile.first_name, profile.last_name].filter(Boolean).join(' ') || undefined;
  const official = resolveOfficialAuthorMeta(profile.email);
  return {
    id: profile.id,
    username: profile.username ?? undefined,
    displayName,
    photoUrl: profile.photo_url || profile.photo_base64 || undefined,
    avatarId: profile.avatar_id ?? undefined,
    ...(official.isOfficial
      ? {
          isOfficial: true,
          officialDisplayName: official.officialDisplayName,
        }
      : {}),
  };
}

/**
 * Best-effort profile upsert from JWT claims so a post's author row
 * always exists (satisfies the FK) even on a fresh database.
 */
async function ensureProfile(claims: AuthClaims): Promise<void> {
  const meta = claims.user_metadata ?? {};

  const { error } = await supabase.from(PROFILES_TABLE).upsert(
    {
      id: claims.sub,
      email: claims.email ?? null,
      username: meta.username ?? (claims.email ? claims.email.split('@')[0] : null),
      photo_url: meta.avatar_url ?? meta.picture ?? null,
    },
    { onConflict: 'id', ignoreDuplicates: true }
  );

  if (error) {
    console.warn('ensureProfile upsert failed:', error.message);
  }
}

function parseBase64Image(input: string): { buffer: Buffer; contentType: string; extension: string } | null {
  if (!input || typeof input !== 'string') return null;

  const match = input.match(DATA_URL_PREFIX);
  const contentType = match?.[1] ?? 'image/jpeg';
  const raw = match ? input.slice(match[0].length) : input;
  const buffer = Buffer.from(raw, 'base64');

  if (buffer.length === 0) return null;

  const extension = contentType === 'image/png' ? 'png' : 'jpg';
  return { buffer, contentType, extension };
}

async function uploadImages(postId: string, imagesBase64: string[]): Promise<string[]> {
  const urls: string[] = [];

  for (const image of imagesBase64) {
    const parsed = parseBase64Image(image);
    if (!parsed) continue;

    const path = `posts/${postId}/${randomUUID()}.${parsed.extension}`;
    const { error } = await supabase.storage
      .from(IMAGES_BUCKET)
      .upload(path, parsed.buffer, { contentType: parsed.contentType });

    if (error) {
      throw new Error(`Image upload failed: ${error.message}`);
    }

    const { data } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
    urls.push(data.publicUrl);
  }

  return urls;
}

function extractNormalizedTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  return [];
}

function normalizeCreatePostTags(tagInput: unknown, tagsInput: unknown): string[] {
  const fromTags = extractNormalizedTags(tagsInput);
  if (fromTags.length > 0) return fromTags;
  return extractNormalizedTags(tagInput);
}

function resolvePostTags(post: any): { tag?: string; tags?: string[] } {
  let tags: string[] = [];
  if (Array.isArray(post.tags)) {
    tags = post.tags
      .filter((t: unknown): t is string => typeof t === 'string')
      .map((t: string) => t.trim())
      .filter(Boolean);
  }
  if (tags.length === 0 && typeof post.tag === 'string' && post.tag.trim()) {
    tags = post.tag.split(',').map((t: string) => t.trim()).filter(Boolean);
  }
  return {
    tag: tags[0] || undefined,
    tags: tags.length > 0 ? tags : undefined,
  };
}

export async function createPost(input: CreatePostInput, author: AuthClaims): Promise<CreatePostResult> {
  await ensureProfile(author);

  let resolvedClubId: string | null = null;
  if (input.clubId && input.clubId.trim() !== '') {
    resolvedClubId = await resolveClubIdOrThrow(input.clubId);
    const { data: membership, error: memberErr } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('role')
      .eq('club_id', resolvedClubId)
      .eq('user_id', author.sub)
      .single();
    if (memberErr && isInvalidUuidDbError(memberErr)) {
      throw notFoundClubError();
    }
    if (!membership) {
      throw new Error('You must be a member of this club to post.');
    }

    // Check if members are allowed to post (admins/owners always can)
    if (membership.role === 'member') {
      const { data: clubRow } = await supabase
        .from(CLUBS_TABLE)
        .select('members_can_post')
        .eq('id', resolvedClubId)
        .single();

      if (clubRow && clubRow.members_can_post === false) {
        throw { status: 403, message: 'Only admins and owners can post in this club' };
      }

      // Members cannot create polls — only admins/owners
      if (input.pollOptions && input.pollOptions.length > 0) {
        throw { status: 403, message: 'Only club admins can create polls' };
      }
    }
  }

  const postId = randomUUID();
  const uploadedUrls = input.imagesBase64?.length
    ? await uploadImages(postId, input.imagesBase64)
    : [];

  const imagesUrl = [...(input.imagesUrl ?? []).filter(Boolean), ...uploadedUrls];

  const tagsList = normalizeCreatePostTags(input.tag, input.tags);
  const primaryTag: string | null = tagsList[0] ?? null;

  const basePayload: Record<string, any> = {
    id: postId,
    title: input.title?.trim() || '',
    description: input.description,
    tag: primaryTag,
    images_url: imagesUrl,
    author_id: author.sub,
    user_id: author.sub,
    club_id: resolvedClubId,
  };

  let includeTagsColumn = true;
  let insertRes = await supabase
    .from(POSTS_TABLE)
    .insert({ ...basePayload, tags: tagsList })
    .select()
    .single();

  if (insertRes.error && insertRes.error.message?.includes('tags')) {
    includeTagsColumn = false;
    insertRes = await supabase
      .from(POSTS_TABLE)
      .insert(basePayload)
      .select()
      .single();
  }

  if (insertRes.error && (insertRes.error.message?.includes('author_id') || insertRes.error.message?.includes('user_id'))) {
    const fallbackPayload = { ...basePayload };
    if (insertRes.error.message?.includes('author_id')) delete fallbackPayload.author_id;
    if (insertRes.error.message?.includes('user_id')) delete fallbackPayload.user_id;
    insertRes = await supabase
      .from(POSTS_TABLE)
      .insert(includeTagsColumn ? { ...fallbackPayload, tags: tagsList } : fallbackPayload)
      .select()
      .single();
  }

  if (
    insertRes.error &&
    insertRes.error.code === '23502' &&
    primaryTag === null &&
    insertRes.error.message?.includes('tag')
  ) {
    // Legacy schema fallback if NOT NULL on tag has not yet been dropped via migration 037
    const emptyTagPayload: Record<string, any> = {
      ...basePayload,
      tag: '',
      ...(includeTagsColumn ? { tags: tagsList } : {}),
    };
    insertRes = await supabase
      .from(POSTS_TABLE)
      .insert(emptyTagPayload)
      .select()
      .single();
  }

  if (insertRes.error && insertRes.error.code === 'PGRST205') {
    const commPayload = {
      id: postId,
      title: input.title?.trim() || '',
      description: input.description,
      tag: primaryTag,
      tags: tagsList,
      images_url: imagesUrl,
      author_id: author.sub,
      club_id: resolvedClubId,
    };
    insertRes = await supabase
      .from('community_posts')
      .insert(commPayload)
      .select()
      .single();

    if (
      insertRes.error &&
      insertRes.error.code === '23502' &&
      primaryTag === null &&
      insertRes.error.message?.includes('tag')
    ) {
      insertRes = await supabase
        .from('community_posts')
        .insert({ ...commPayload, tag: '' })
        .select()
        .single();
    }
  }

  if (insertRes.error) throw insertRes.error;
  const data = insertRes.data;

  if (input.pollOptions && input.pollOptions.length > 0) {
    const optionsToInsert = input.pollOptions.map((text) => ({
      post_id: postId,
      text,
    }));
    const { error: pollError } = await supabase.from(POLL_OPTIONS_TABLE).insert(optionsToInsert);
    if (pollError) throw pollError;
  }

  const resolved = resolvePostTags(data);

  if (data.club_id) {
    handleClubPostEvent(data.id).catch((err) =>
      console.warn('[communityService] Error handling club post event:', err)
    );
  }

  return {
    id: data.id,
    title: data.title?.trim() || undefined,
    description: data.description,
    tag: resolved.tag,
    tags: resolved.tags,
    imagesUrl: data.images_url ?? [],
    clubId: data.club_id,
    createdAt: data.created_at,
  };
}

export async function getFeed(page: number, size: number, userId?: string): Promise<FeedResult> {
  const from = (page - 1) * size;
  const to = from + size - 1;

  let { data: posts, error } = await supabase
    .from(POSTS_TABLE)
    .select('*')
    .is('club_id', null)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error && error.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('*')
      .is('club_id', null)
      .order('created_at', { ascending: false })
      .range(from, to);
    posts = fb.data;
    error = fb.error;
  }

  if (error) throw error;
  if (!posts?.length) return { data: [], page, size };

  const postIds = posts.map((post) => post.id);
  const [profileMap, likesRes, commentsRes] = await Promise.all([
    fetchProfilesMap(posts.map((post) => post.author_id || post.user_id)),
    supabase.from(LIKES_TABLE).select('post_id, user_id').in('post_id', postIds),
    supabase.from(COMMENTS_TABLE).select('post_id').in('post_id', postIds),
  ]);

  const likeCounts = new Map<string, number>();
  const likedPostIds = new Set<string>();
  for (const like of likesRes.data ?? []) {
    likeCounts.set(like.post_id, (likeCounts.get(like.post_id) ?? 0) + 1);
    if (userId && like.user_id === userId) likedPostIds.add(like.post_id);
  }

  const commentCounts = new Map<string, number>();
  for (const comment of commentsRes.data ?? []) {
    commentCounts.set(comment.post_id, (commentCounts.get(comment.post_id) ?? 0) + 1);
  }

  const feed: FeedPost[] = posts.map((post: any) => {
    const postAuthorId = post.author_id || post.user_id;
    const authorProfile = profileMap.get(postAuthorId);
    const resolved = resolvePostTags(post);
    return {
      id: post.id,
      title: post.title || undefined,
      description: post.description,
      tag: resolved.tag,
      tags: resolved.tags,
      imagesUrl: post.images_url ?? [],
      counts: {
        likes: likeCounts.get(post.id) ?? 0,
        comments: commentCounts.get(post.id) ?? 0,
        shares: post.shares_count ?? 0,
      },
      likedByMe: userId ? likedPostIds.has(post.id) : false,
      author: mapAuthor(authorProfile, postAuthorId),
      clubId: post.club_id,
      createdAt: post.created_at,
    };
  });

  return { data: feed, page, size };
}

export async function getClubPosts(rawClubId: string, page: number, size: number, userId?: string): Promise<FeedResult> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  if (userId) {
    const { data: membership, error: memberErr } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', userId)
      .single();
    if (memberErr && isInvalidUuidDbError(memberErr)) {
      throw notFoundClubError();
    }
    if (!membership) {
      throw new Error('Access Denied: You must be a member of this club to view its posts.');
    }
  }

  const from = (page - 1) * size;
  const to = from + size - 1;

  let { data: posts, error } = await supabase
    .from(POSTS_TABLE)
    .select('*')
    .eq('club_id', clubId)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error && error.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('*')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false })
      .range(from, to);
    posts = fb.data;
    error = fb.error;
  }

  if (error) {
    if (isInvalidUuidDbError(error)) throw notFoundClubError();
    throw error;
  }
  if (!posts?.length) return { data: [], page, size };

  const postIds = posts.map((post) => post.id);
  const [profileMap, likesRes, commentsRes, pollOptionsRes, pollVotesRes] = await Promise.all([
    fetchProfilesMap(posts.map((post) => post.author_id || post.user_id)),
    supabase.from(LIKES_TABLE).select('post_id, user_id').in('post_id', postIds),
    supabase.from(COMMENTS_TABLE).select('post_id').in('post_id', postIds),
    supabase.from(POLL_OPTIONS_TABLE).select('*').in('post_id', postIds),
    userId ? supabase.from(POLL_VOTES_TABLE).select('option_id').eq('user_id', userId) : Promise.resolve({ data: [] }),
  ]);

  const likeCounts = new Map<string, number>();
  const likedPostIds = new Set<string>();
  for (const like of likesRes.data ?? []) {
    likeCounts.set(like.post_id, (likeCounts.get(like.post_id) ?? 0) + 1);
    if (userId && like.user_id === userId) likedPostIds.add(like.post_id);
  }

  const commentCounts = new Map<string, number>();
  for (const comment of commentsRes.data ?? []) {
    commentCounts.set(comment.post_id, (commentCounts.get(comment.post_id) ?? 0) + 1);
  }

  const myVotedOptionIds = new Set((pollVotesRes.data ?? []).map((v) => v.option_id));

  // Get vote counts for all options in these posts
  const optionIds = (pollOptionsRes.data ?? []).map((o) => o.id);
  let allVotesData: any[] = [];
  if (optionIds.length > 0) {
    const { data } = await supabase.from(POLL_VOTES_TABLE).select('option_id').in('option_id', optionIds);
    allVotesData = data ?? [];
  }
  const voteCounts = new Map<string, number>();
  for (const v of allVotesData) {
    voteCounts.set(v.option_id, (voteCounts.get(v.option_id) ?? 0) + 1);
  }

  const feed: FeedPost[] = posts.map((post: any) => {
    const postAuthorId = post.author_id || post.user_id;
    const authorProfile = profileMap.get(postAuthorId);
    const postOptions = (pollOptionsRes.data ?? []).filter((o) => o.post_id === post.id);
    const totalVotes = postOptions.reduce((acc, o) => acc + (voteCounts.get(o.id) ?? 0), 0);
    const options = postOptions.map((o) => {
      const votesCount = voteCounts.get(o.id) ?? 0;
      return {
        id: o.id,
        text: o.text,
        votesCount,
        percent: totalVotes > 0 ? Math.round((votesCount / totalVotes) * 100) : 0,
        votedByMe: myVotedOptionIds.has(o.id),
      };
    });

    const resolved = resolvePostTags(post);
    return {
      id: post.id,
      title: post.title || undefined,
      description: post.description,
      tag: resolved.tag,
      tags: resolved.tags,
      imagesUrl: post.images_url ?? [],
      counts: {
        likes: likeCounts.get(post.id) ?? 0,
        comments: commentCounts.get(post.id) ?? 0,
        shares: post.shares_count ?? 0,
      },
      likedByMe: userId ? likedPostIds.has(post.id) : false,
      author: mapAuthor(authorProfile, postAuthorId),
      clubId: post.club_id,
      pollOptions: options.length > 0 ? options : undefined,
      createdAt: post.created_at,
    };
  });

  return { data: feed, page, size };
}

export async function likePost(postId: string, userId: string): Promise<LikeResult> {
  const { error } = await supabase
    .from(LIKES_TABLE)
    .insert({ post_id: postId, user_id: userId });

  // Unique violation = already liked; treat as success (idempotent)
  if (error && error.code !== '23505') throw error;

  if (!error) {
    handlePostLikeEvent(postId, userId).catch((err) =>
      console.warn('[communityService] Error handling post like event:', err)
    );
  }

  return { liked: true, likesCount: await getLikesCount(postId) };
}

export async function unlikePost(postId: string, userId: string): Promise<LikeResult> {
  const { error } = await supabase
    .from(LIKES_TABLE)
    .delete()
    .eq('post_id', postId)
    .eq('user_id', userId);

  if (error) throw error;

  return { liked: false, likesCount: await getLikesCount(postId) };
}

export async function voteOnPoll(optionId: string, userId: string): Promise<void> {
  // Find the poll this option belongs to
  const { data: option, error: optionError } = await supabase
    .from(POLL_OPTIONS_TABLE)
    .select('id, post_id')
    .eq('id', optionId)
    .single();

  if (optionError || !option) throw new Error('Poll option not found');

  // One vote per user per poll: remove any existing vote in this poll first
  const { data: siblingOptions } = await supabase
    .from(POLL_OPTIONS_TABLE)
    .select('id')
    .eq('post_id', option.post_id);

  const siblingIds = (siblingOptions ?? []).map((o) => o.id);

  if (siblingIds.length) {
    await supabase
      .from(POLL_VOTES_TABLE)
      .delete()
      .eq('user_id', userId)
      .in('option_id', siblingIds);
  }

  const { error: insertError } = await supabase
    .from(POLL_VOTES_TABLE)
    .insert({ option_id: optionId, user_id: userId });

  if (insertError && insertError.code !== '23505') throw insertError;
}

export async function getCommunityPollResult(postId: string): Promise<CommunityPollResult | null> {
  let { data: post, error: postError } = await supabase
    .from(POSTS_TABLE)
    .select('id, title, club_id')
    .eq('id', postId)
    .maybeSingle();

  if (postError && postError.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('id, title, club_id')
      .eq('id', postId)
      .maybeSingle();
    post = fb.data;
    postError = fb.error;
  }

  if (postError || !post) return null;

  const { data: options, error: optionsError } = await supabase
    .from(POLL_OPTIONS_TABLE)
    .select('id, text')
    .eq('post_id', postId)
    .order('created_at', { ascending: true });

  if (optionsError) throw optionsError;
  if (!options?.length) return null;

  const optionIds = options.map((o) => o.id);
  const { data: votes, error: votesError } = await supabase
    .from(POLL_VOTES_TABLE)
    .select('option_id, created_at, author:profiles(id, username, first_name, last_name, photo_url, photo_base64, avatar_id)')
    .in('option_id', optionIds)
    .order('created_at', { ascending: false });

  if (votesError) throw votesError;

  let totalMembers = 0;
  if (post.club_id) {
    const { count } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('club_id', post.club_id);
    totalMembers = count ?? 0;
  }

  const resultOptions: PollResultOption[] = options.map((opt) => {
    const optionVotes = (votes || []).filter((v) => v.option_id === opt.id);
    return {
      id: opt.id,
      text: opt.text,
      votesCount: optionVotes.length,
      voters: optionVotes.map((v) => {
        const p = Array.isArray(v.author) ? v.author[0] : v.author;
        return {
          id: p?.id ?? 'unknown',
          username: p?.username ?? undefined,
          firstName: p?.first_name ?? undefined,
          lastName: p?.last_name ?? undefined,
          photoUrl: p?.photo_url ?? (p?.photo_base64 ? `data:image/jpeg;base64,${p.photo_base64}` : undefined),
          avatarId: p?.avatar_id ?? undefined,
          votedAt: v.created_at,
        };
      }),
    };
  });

  return {
    question: post.title || 'Poll',
    totalVotes: votes?.length || 0,
    totalMembers,
    options: resultOptions,
  };
}

async function updateClubMembersCount(clubId: string) {
  const { count, error: countError } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('*', { count: 'exact', head: true })
    .eq('club_id', clubId);

  if (!countError && count !== null) {
    await supabase.from(CLUBS_TABLE).update({ members_count: count }).eq('id', clubId);
  }
}

export async function updateClubNotificationPreference(
  rawClubId: string,
  userId: string,
  preference: string
): Promise<{ success: boolean; clubId: string; notificationPreference: string }> {
  const allowed = ['all_posts', 'announcements', 'admin_posts', 'off'];
  if (!allowed.includes(preference)) {
    const err: any = new Error(`Invalid notification preference. Must be one of: ${allowed.join(', ')}`);
    err.status = 400;
    throw err;
  }

  const clubId = await resolveClubIdOrThrow(rawClubId);

  // Verify that the user is an active member of this club
  const { data: member, error: mErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('user_id, role')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (mErr) {
    if (isInvalidUuidDbError(mErr)) throw notFoundClubError();
    throw mErr;
  }
  if (!member) {
    const err: any = new Error('User is not a member of this club');
    err.status = 404;
    throw err;
  }

  const { error: updateErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .update({ notification_preference: preference })
    .eq('club_id', clubId)
    .eq('user_id', userId);

  if (updateErr) throw updateErr;

  return {
    success: true,
    clubId,
    notificationPreference: preference,
  };
}

export async function updateClubDescription(rawClubId: string, description: string, userId: string) {
  const clubId = await resolveClubIdOrThrow(rawClubId);

  // First verify user is admin
  const { data: member, error: memberErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .single();

  if (memberErr && isInvalidUuidDbError(memberErr)) {
    throw notFoundClubError();
  }

  if (!member || member.role !== 'admin') {
    throw new Error('Only club admins can update the description');
  }

  const { data, error } = await supabase
    .from(CLUBS_TABLE)
    .update({ description })
    .eq('id', clubId)
    .select()
    .single();

  if (error) {
    if (isInvalidUuidDbError(error)) throw notFoundClubError();
    throw error;
  }
  return data;
}

export async function getClubMembers(rawClubId: string, page: number, size: number) {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  const from = (page - 1) * size;
  const to = from + size - 1;

  const { data: members, error, count } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select(`
      role,
      joined_at,
      profiles (
        id,
        first_name,
        last_name,
        username,
        photo_url,
        avatar_id,
        city,
        country
      )
    `, { count: 'exact' })
    .eq('club_id', clubId)
    .order('role', { ascending: true })
    .order('joined_at', { ascending: false })
    .range(from, to);

  if (error) {
    if (isInvalidUuidDbError(error)) throw notFoundClubError();
    throw error;
  }

  return {
    data: (members ?? []).map((m: any) => ({
      role: m.role,
      joinedAt: m.joined_at,
      user: m.profiles ? {
        id: m.profiles.id,
        firstName: m.profiles.first_name,
        lastName: m.profiles.last_name,
        username: m.profiles.username,
        photoUrl: m.profiles.photo_url,
        avatarId: m.profiles.avatar_id,
        displayName: [m.profiles.first_name, m.profiles.last_name].filter(Boolean).join(' ') || undefined,
        location: [m.profiles.city, m.profiles.country].filter(Boolean).join(', ') || undefined,
      } : null,
    })),
    page,
    size,
    total: count ?? 0,
  };
}

async function getLikesCount(postId: string): Promise<number> {
  const { count, error } = await supabase
    .from(LIKES_TABLE)
    .select('*', { count: 'exact', head: true })
    .eq('post_id', postId);

  if (error) throw error;
  return count ?? 0;
}

export async function addComment(
  postId: string,
  text: string,
  userId: string,
  parentCommentId?: string
): Promise<CreateCommentResult> {
  await ensureProfileExists(userId);

  const { data, error } = await supabase
    .from(COMMENTS_TABLE)
    .insert({
      post_id: postId,
      user_id: userId,
      text,
      parent_id: parentCommentId ?? null,
    })
    .select('id, created_at')
    .single();

  if (error) throw error;

  if (data?.id) {
    handlePostCommentEvent(data.id).catch((err) =>
      console.warn('[communityService] Error handling post comment event:', err)
    );
  }

  return { id: data.id, createdAt: data.created_at };
}

async function ensureProfileExists(userId: string): Promise<void> {
  const { error } = await supabase
    .from(PROFILES_TABLE)
    .upsert({ id: userId }, { onConflict: 'id', ignoreDuplicates: true });

  if (error) {
    console.warn('ensureProfileExists failed:', error.message);
  }
}

export async function getComments(postId: string): Promise<PostComment[]> {
  const { data: rows, error } = await supabase
    .from(COMMENTS_TABLE)
    .select('id, text, parent_id, created_at, user_id')
    .eq('post_id', postId)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const profileMap = await fetchProfilesMap((rows ?? []).map((row) => row.user_id));

  const nodes = new Map<string, PostComment>();
  for (const row of rows ?? []) {
    nodes.set(row.id, {
      id: row.id,
      text: row.text,
      parentId: row.parent_id ?? null,
      author: mapAuthor(profileMap.get(row.user_id), row.user_id),
      createdAt: row.created_at,
      children: [],
      commentsCount: 0,
    });
  }

  const roots: PostComment[] = [];
  for (const node of nodes.values()) {
    if (node.parentId && nodes.has(node.parentId)) {
      nodes.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const countTree = (node: PostComment): number => {
    const total = node.children.reduce((sum, child) => sum + countTree(child), 0);
    node.commentsCount = total;
    return total + 1;
  };
  roots.forEach(countTree);

  // Newest top-level comments first; replies oldest-first within a thread
  return roots.reverse();
}

async function fetchPostMetaForModeration(
  postId: string
): Promise<{ id: string; author_id: string | null; club_id: string | null } | null> {
  let { data: post, error } = await supabase
    .from(POSTS_TABLE)
    .select('id, author_id, club_id')
    .eq('id', postId)
    .maybeSingle();

  if (error && error.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('id, author_id, club_id')
      .eq('id', postId)
      .maybeSingle();
    post = fb.data;
    error = fb.error;
  }

  if (error) throw error;
  return post ?? null;
}

export async function deleteComment(
  postId: string,
  commentId: string,
  userId: string
): Promise<{ id: string; deleted: true }> {
  // Fast path: 1 round-trip atomic delete when the requester owns the comment.
  // Nested replies cascade automatically via ON DELETE CASCADE on parent_id.
  const { data: ownDeleted, error: ownDeleteError } = await supabase
    .from(COMMENTS_TABLE)
    .delete()
    .eq('id', commentId)
    .eq('post_id', postId)
    .eq('user_id', userId)
    .select('id');

  if (ownDeleteError) throw ownDeleteError;
  if (ownDeleted && ownDeleted.length > 0) {
    return { id: commentId, deleted: true };
  }

  // Slow path: check existence + moderation permissions (post author or club admin/owner).
  const [commentRes, post] = await Promise.all([
    supabase
      .from(COMMENTS_TABLE)
      .select('id, user_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle(),
    fetchPostMetaForModeration(postId),
  ]);

  if (commentRes.error) throw commentRes.error;
  if (!commentRes.data) {
    const err: any = new Error('Comment not found');
    err.status = 404;
    throw err;
  }

  let isAuthorized = post?.author_id === userId;

  if (!isAuthorized && post?.club_id) {
    const [memberRes, clubRes] = await Promise.all([
      supabase
        .from(CLUB_MEMBERS_TABLE)
        .select('role')
        .eq('club_id', post.club_id)
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from(CLUBS_TABLE)
        .select('created_by')
        .eq('id', post.club_id)
        .maybeSingle(),
    ]);

    const role = memberRes.data?.role;
    isAuthorized =
      role === 'admin' ||
      role === 'owner' ||
      clubRes.data?.created_by === userId;
  }

  if (!isAuthorized) {
    const err: any = new Error('You are not authorized to delete this comment');
    err.status = 403;
    throw err;
  }

  const { error: adminDeleteError } = await supabase
    .from(COMMENTS_TABLE)
    .delete()
    .eq('id', commentId)
    .eq('post_id', postId);

  if (adminDeleteError) throw adminDeleteError;

  return { id: commentId, deleted: true };
}

export async function getPostById(postId: string, userId?: string): Promise<FeedPost | null> {
  let { data: post, error } = await supabase
    .from(POSTS_TABLE)
    .select('*')
    .eq('id', postId)
    .maybeSingle();

  if (error && error.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('*')
      .eq('id', postId)
      .maybeSingle();
    post = fb.data;
    error = fb.error;
  }

  if (error || !post) return null;

  const postAuthorId = post.author_id || post.user_id;

  const [profileMap, likesRes, commentsRes, pollOptionsRes, pollVotesRes] = await Promise.all([
    fetchProfilesMap([postAuthorId]),
    supabase.from(LIKES_TABLE).select('user_id').eq('post_id', postId),
    supabase.from(COMMENTS_TABLE).select('id').eq('post_id', postId),
    supabase.from(POLL_OPTIONS_TABLE).select('*').eq('post_id', postId).order('created_at', { ascending: true }),
    userId
      ? supabase.from(POLL_VOTES_TABLE).select('option_id').eq('user_id', userId)
      : Promise.resolve({ data: [] }),
  ]);

  const likes = likesRes.data ?? [];
  const postOptions = pollOptionsRes.data ?? [];
  const myVotedOptionIds = new Set((pollVotesRes.data ?? []).map((v: any) => v.option_id));

  let pollOptions: FeedPost['pollOptions'] = undefined;
  if (postOptions.length > 0) {
    const optionIds = postOptions.map((o: any) => o.id);
    const { data: allVotesData } = await supabase
      .from(POLL_VOTES_TABLE)
      .select('option_id')
      .in('option_id', optionIds);

    const voteCounts = new Map<string, number>();
    for (const v of allVotesData ?? []) {
      voteCounts.set(v.option_id, (voteCounts.get(v.option_id) ?? 0) + 1);
    }

    const totalVotes = postOptions.reduce((acc: number, o: any) => acc + (voteCounts.get(o.id) ?? 0), 0);
    pollOptions = postOptions.map((o: any) => {
      const votesCount = voteCounts.get(o.id) ?? 0;
      return {
        id: o.id,
        text: o.text,
        votesCount,
        percent: totalVotes > 0 ? Math.round((votesCount / totalVotes) * 100) : 0,
        votedByMe: myVotedOptionIds.has(o.id),
      };
    });
  }

  const resolved = resolvePostTags(post);
  return {
    id: post.id,
    title: post.title || undefined,
    description: post.description,
    tag: resolved.tag,
    tags: resolved.tags,
    imagesUrl: post.images_url ?? [],
    counts: {
      likes: likes.length,
      comments: commentsRes.data?.length ?? 0,
      shares: post.shares_count ?? 0,
    },
    likedByMe: userId ? likes.some((like) => like.user_id === userId) : false,
    author: mapAuthor(profileMap.get(postAuthorId), postAuthorId),
    clubId: post.club_id,
    pollOptions,
    createdAt: post.created_at,
  };
}

export interface CreateClubOptions {
  approveImmediately?: boolean;
  allowOfficial?: boolean;
  allowFeatured?: boolean;
}

export async function createClub(
  input: CreateClubInput,
  author: AuthClaims,
  options: CreateClubOptions = {}
): Promise<ClubDetail> {
  await ensureProfileExists(author.sub);

  const clubId = randomUUID();

  let profileImageUrl = input.profileImageUrl ?? '';
  if (input.profileImageBase64) {
    const parsed = parseBase64Image(input.profileImageBase64);
    if (parsed) {
      const path = `clubs/${clubId}/profile_${randomUUID()}.${parsed.extension}`;
      const { error: uploadError } = await supabase.storage
        .from(IMAGES_BUCKET)
        .upload(path, parsed.buffer, { contentType: parsed.contentType });

      if (!uploadError) {
        const { data: urlData } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
        profileImageUrl = urlData.publicUrl;
      } else {
        console.warn('Club profile image upload failed:', uploadError.message);
      }
    }
  }

  let coverImageUrl = input.coverImageUrl ?? '';
  const coverBase64 = input.heroImageBase64 || input.coverImageBase64;
  if (coverBase64) {
    const parsed = parseBase64Image(coverBase64);
    if (parsed) {
      const path = `clubs/${clubId}/cover_${randomUUID()}.${parsed.extension}`;
      const { error: uploadError } = await supabase.storage
        .from(IMAGES_BUCKET)
        .upload(path, parsed.buffer, { contentType: parsed.contentType });

      if (!uploadError) {
        const { data: urlData } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
        coverImageUrl = urlData.publicUrl;
      } else {
        console.warn('Club cover image upload failed:', uploadError.message);
      }
    }
  }

  const tagValue = (input.clubId ? input.clubId.trim().replace(/^@/, '') : input.tag) ?? 'General';

  const locationScope = input.locationScope ?? (
    input.countries && input.countries.length > 0
      ? 'multiple'
      : (input.country ? 'single' : 'global')
  );

  const isApprovedImmediately = Boolean(options.approveImmediately);
  const isOfficial = options.allowOfficial ? Boolean(input.isOfficial) : false;
  const isFeatured =
    options.allowFeatured && isApprovedImmediately ? Boolean(input.isFeatured) : false;

  const rowToInsert: Record<string, any> = {
    id: clubId,
    name: input.name,
    description: input.description ?? '',
    tag: tagValue,
    location_scope: locationScope,
    location_text: input.locationText ?? '',
    country: input.country ?? null,
    country_code: input.countryCode ?? null,
    regions: input.regions ?? [],
    countries: input.countries ?? null,
    cover_image_url: coverImageUrl,
    profile_image_url: profileImageUrl,
    theme: input.theme ?? 'green',
    status: isApprovedImmediately ? 'approved' : 'pending',
    ...(isApprovedImmediately ? { approved_at: new Date().toISOString() } : {}),
    is_official: isOfficial,
    is_featured: isFeatured,
    featured_at: isFeatured ? new Date().toISOString() : null,
    created_by: author.sub,
    is_private: input.isPrivate ?? true,
  };

  // Create club
  let { data: clubData, error: clubError } = await supabase
    .from(CLUBS_TABLE)
    .insert(rowToInsert)
    .select()
    .single();

  if (
    clubError &&
    (clubError.message?.includes('location_scope') ||
      clubError.message?.includes('is_official') ||
      clubError.message?.includes('is_featured') ||
      clubError.message?.includes('featured_at'))
  ) {
    if (clubError.message?.includes('location_scope')) {
      delete rowToInsert.location_scope;
      delete rowToInsert.country;
      delete rowToInsert.country_code;
      delete rowToInsert.regions;
      delete rowToInsert.countries;
    }
    if (clubError.message?.includes('is_official')) {
      delete rowToInsert.is_official;
    }
    if (clubError.message?.includes('is_featured') || clubError.message?.includes('featured_at')) {
      delete rowToInsert.is_featured;
      delete rowToInsert.featured_at;
    }
    const retry = await supabase
      .from(CLUBS_TABLE)
      .insert(rowToInsert)
      .select()
      .single();
    clubData = retry.data;
    clubError = retry.error;
  }

  if (clubError) throw clubError;

  // Add creator as admin
  const { error: memberError } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .insert({
      club_id: clubId,
      user_id: author.sub,
      role: 'admin',
    });

  if (memberError) throw memberError;

  if (!isApprovedImmediately) {
    handleClubPendingApprovalEvent(clubId, author.sub).catch((err) =>
      console.warn('[communityService] Failed to notify admins of pending club:', err)
    );
  }

  return {
    id: clubData.id,
    clubId: clubData.tag || clubData.id,
    name: clubData.name,
    description: clubData.description,
    tag: clubData.tag,
    locationScope: clubData.location_scope || locationScope,
    locationText: clubData.location_text || input.locationText || '',
    country: clubData.country ?? input.country ?? null,
    countryCode: clubData.country_code ?? input.countryCode ?? null,
    regions: Array.isArray(clubData.regions) ? clubData.regions : (input.regions ?? []),
    countries: clubData.countries ?? input.countries ?? null,
    coverImageUrl: clubData.cover_image_url,
    profileImageUrl: clubData.profile_image_url,
    theme: clubData.theme,
    isOfficial: Boolean(clubData.is_official ?? isOfficial),
    isFeatured: Boolean(clubData.is_featured ?? isFeatured),
    featuredAt: clubData.featured_at ?? null,
    status: clubData.status,
    membersCount: 1,
    joinStatus: 'joined',
    isAdmin: true,
    isPrivate: clubData.is_private ?? true,
    membersCanPost: clubData.members_can_post ?? false,
    showLeaderboard: clubData.show_leaderboard ?? true,
    isInviteOnly: clubData.is_invite_only ?? false,
    requiresApproval: clubData.requires_approval ?? true,
    hasJoinCode: Boolean(clubData.join_code),
    joinCode: clubData.join_code ?? null,
    createdAt: clubData.created_at,
  };
}

export async function getClubs(
  userId?: string,
  page: number = 1,
  size: number = 10
): Promise<PaginatedClubsResponse> {
  const currentPage = Math.max(1, page);
  const pageSize = Math.max(1, size);

  let query = supabase.from(CLUBS_TABLE).select('*');
  if (userId) {
    query = query.or(`status.eq.approved,and(status.eq.pending,created_by.eq.${userId})`);
  } else {
    query = query.eq('status', 'approved');
  }
  
  const { data: clubs, error } = await query.order('created_at', { ascending: false });

  if (error) throw error;
  if (!clubs?.length) {
    return { page: currentPage, size: pageSize, total: 0, hasMore: false, data: [] };
  }

  // Fetch user profile location if available for 4-tier relevance ranking
  let userCountry: string | undefined;
  let userRegion: string | undefined;
  if (userId) {
    const { data: userProfile } = await supabase
      .from('profiles')
      .select('country, region')
      .eq('id', userId)
      .maybeSingle();
    if (userProfile) {
      userCountry = userProfile.country || undefined;
      userRegion = userProfile.region || undefined;
    }
  }

  // Sort clubs: admin-featured first, then official content (Tier 0), exact region (Tier 1), same country (Tier 2), neighbouring (Tier 3), global (Tier 4)
  clubs.sort((a: any, b: any) => {
    const aFeatured = Boolean(a.is_featured);
    const bFeatured = Boolean(b.is_featured);
    if (aFeatured !== bFeatured) return aFeatured ? -1 : 1;
    if (aFeatured && bFeatured) {
      const aFeaturedAt = a.featured_at ? new Date(a.featured_at).getTime() : 0;
      const bFeaturedAt = b.featured_at ? new Date(b.featured_at).getTime() : 0;
      if (aFeaturedAt !== bFeaturedAt) return bFeaturedAt - aFeaturedAt;
    }

    const pA = getGeoPriority(userCountry, userRegion, {
      isOfficial: a.is_official,
      country: a.country_code || a.country,
      region: Array.isArray(a.regions) ? a.regions[0] : undefined,
      countries: a.countries,
      locationScope: a.location_scope,
    });
    const pB = getGeoPriority(userCountry, userRegion, {
      isOfficial: b.is_official,
      country: b.country_code || b.country,
      region: Array.isArray(b.regions) ? b.regions[0] : undefined,
      countries: b.countries,
      locationScope: b.location_scope,
    });
    if (pA !== pB) return pA - pB;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const total = clubs.length;
  const start = (currentPage - 1) * pageSize;
  const pageClubs = clubs.slice(start, start + pageSize);
  const hasMore = currentPage * pageSize < total;

  if (pageClubs.length === 0) {
    return { page: currentPage, size: pageSize, total, hasMore: false, data: [] };
  }

  const pageClubIds = pageClubs.map((c: any) => c.id);

  // 1. Resolve exact member count for each club on the current page in parallel
  const [memberCountEntries, myMembershipsRes, myRequestsRes] = await Promise.all([
    Promise.all(
      pageClubs.map(async (club: any) => {
        try {
          const { count, error } = await supabase
            .from(CLUB_MEMBERS_TABLE)
            .select('*', { count: 'exact', head: true })
            .eq('club_id', club.id);
          if (!error && typeof count === 'number') {
            return [club.id, count] as const;
          }
        } catch {
          // fallback to club.members_count
        }
        const fallback = typeof club.members_count === 'number' ? club.members_count : 0;
        return [club.id, fallback] as const;
      })
    ),
    userId && pageClubIds.length > 0
      ? supabase
          .from(CLUB_MEMBERS_TABLE)
          .select('club_id, role')
          .eq('user_id', userId)
          .in('club_id', pageClubIds)
      : Promise.resolve({ data: [] }),
    userId && pageClubIds.length > 0
      ? supabase
          .from('club_join_requests')
          .select('club_id')
          .eq('user_id', userId)
          .eq('status', 'pending')
          .in('club_id', pageClubIds)
      : Promise.resolve({ data: [] }),
  ]);

  const memberCounts = new Map<string, number>(memberCountEntries);
  const myJoinedClubs = new Set<string>();
  const myAdminClubs = new Set<string>();

  for (const member of myMembershipsRes.data ?? []) {
    myJoinedClubs.add(member.club_id);
    if (member.role === 'admin') {
      myAdminClubs.add(member.club_id);
    }
  }

  const myPendingRequests = new Set<string>(
    (myRequestsRes.data ?? []).map((req: any) => req.club_id)
  );

  const data = pageClubs.map((club: any) => ({
    id: club.id,
    clubId: club.tag || club.id,
    name: club.name,
    description: club.description,
    tag: club.tag,
    locationScope: club.location_scope || 'global',
    locationText: club.location_text || '',
    country: club.country ?? null,
    countryCode: club.country_code ?? null,
    regions: Array.isArray(club.regions) ? club.regions : [],
    countries: club.countries ?? null,
    coverImageUrl: club.cover_image_url,
    profileImageUrl: club.profile_image_url,
    theme: club.theme,
    isOfficial: Boolean(club.is_official),
    isFeatured: Boolean(club.is_featured),
    featuredAt: club.featured_at ?? null,
    status: club.status,
    membersCount: memberCounts.get(club.id) ?? (typeof club.members_count === 'number' ? club.members_count : 0),
    joinStatus: (userId ? (myJoinedClubs.has(club.id) ? 'joined' : (myPendingRequests.has(club.id) ? 'pending' : 'none')) : 'none') as 'joined' | 'pending' | 'none',
    isAdmin: userId ? myAdminClubs.has(club.id) : false,
    isPrivate: club.is_private ?? true,
    membersCanPost: club.members_can_post ?? false,
    showLeaderboard: club.show_leaderboard ?? true,
    isInviteOnly: club.is_invite_only ?? false,
    requiresApproval: club.requires_approval ?? true,
    hasJoinCode: Boolean(club.join_code),
    ...(userId && myAdminClubs.has(club.id) ? { joinCode: club.join_code ?? null } : {}),
    createdAt: club.created_at,
  }));

  return {
    page: currentPage,
    size: pageSize,
    total,
    hasMore,
    data,
  };
}

export async function getClubById(rawClubId: string, userId?: string): Promise<ClubDetail | null> {
  const clubId = await tryResolveClubId(rawClubId);
  if (!clubId) return null;

  const { data: club, error } = await supabase
    .from(CLUBS_TABLE)
    .select('*')
    .eq('id', clubId)
    .single();

  if (error || !club) return null;

  const [countRes, membershipRes, pendingRes] = await Promise.all([
    supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('club_id', clubId),
    userId
      ? supabase
          .from(CLUB_MEMBERS_TABLE)
          .select('role')
          .eq('club_id', clubId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    userId
      ? supabase
          .from('club_join_requests')
          .select('status')
          .eq('club_id', clubId)
          .eq('user_id', userId)
          .eq('status', 'pending')
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const exactCount = typeof countRes.count === 'number'
    ? countRes.count
    : (typeof club.members_count === 'number' ? club.members_count : 0);

  const membership = membershipRes.data;
  const isMember = !!membership;
  const isAdmin = membership?.role === 'admin';
  const isPending = !isMember && !!pendingRes.data;

  return {
    id: club.id,
    clubId: club.tag || club.id,
    name: club.name,
    description: club.description,
    tag: club.tag,
    locationScope: club.location_scope || 'global',
    locationText: club.location_text || '',
    country: club.country ?? null,
    countryCode: club.country_code ?? null,
    regions: Array.isArray(club.regions) ? club.regions : [],
    countries: club.countries ?? null,
    coverImageUrl: club.cover_image_url,
    profileImageUrl: club.profile_image_url,
    theme: club.theme,
    isOfficial: Boolean(club.is_official),
    isFeatured: Boolean(club.is_featured),
    featuredAt: club.featured_at ?? null,
    status: club.status,
    membersCount: exactCount,
    joinStatus: userId ? (isMember ? 'joined' : (isPending ? 'pending' : 'none')) : 'none',
    isAdmin: userId ? isAdmin : false,
    isPrivate: club.is_private ?? true,
    membersCanPost: club.members_can_post ?? false,
    showLeaderboard: club.show_leaderboard ?? true,
    isInviteOnly: club.is_invite_only ?? false,
    requiresApproval: club.requires_approval ?? true,
    hasJoinCode: Boolean(club.join_code),
    ...(userId && isAdmin ? { joinCode: club.join_code ?? null } : {}),
    createdAt: club.created_at,
  };
}

export async function createClubEvent(rawClubId: string, input: CreateEventInput, author: AuthClaims): Promise<ClubEvent> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  await ensureProfileExists(author.sub);

  const { data: membership, error: memberErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', author.sub)
    .single();

  if (memberErr && isInvalidUuidDbError(memberErr)) {
    throw notFoundClubError();
  }

  if (!membership || membership.role !== 'admin') {
    throw new Error('Only club admins can create events.');
  }

  const { data, error } = await supabase
    .from(CLUB_EVENTS_TABLE)
    .insert({
      club_id: clubId,
      title: input.title,
      description: input.description ?? '',
      location_text: input.locationText ?? '',
      start_at: input.startAt,
      cover_image_url: input.coverImageUrl ?? null,
      created_by: author.sub,
    })
    .select()
    .single();

  if (error) {
    if (isInvalidUuidDbError(error)) throw notFoundClubError();
    throw error;
  }

  if (data?.id) {
    handleClubEventCreatedEvent(data.id).catch((err) =>
      console.warn('[communityService] Error handling club event event:', err)
    );
  }

  return {
    id: data.id,
    clubId: data.club_id,
    title: data.title,
    description: data.description,
    locationText: data.location_text,
    startAt: data.start_at,
    coverImageUrl: data.cover_image_url ?? '',
    createdBy: data.created_by,
    rsvpsCount: 0,
    rsvpedByMe: false,
    createdAt: data.created_at,
  };
}

export async function getClubEvents(rawClubId: string, userId?: string): Promise<ClubEvent[]> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  const { data: events, error } = await supabase
    .from(CLUB_EVENTS_TABLE)
    .select('*')
    .eq('club_id', clubId)
    .order('start_at', { ascending: true });

  if (error) {
    if (isInvalidUuidDbError(error)) throw notFoundClubError();
    throw error;
  }
  if (!events?.length) return [];

  const eventIds = events.map(e => e.id);
  const { data: rsvpsRes } = await supabase
    .from(CLUB_EVENT_RSVPS_TABLE)
    .select('event_id, user_id')
    .in('event_id', eventIds);

  const rsvpCounts = new Map<string, number>();
  const myRsvps = new Set<string>();

  for (const rsvp of rsvpsRes ?? []) {
    rsvpCounts.set(rsvp.event_id, (rsvpCounts.get(rsvp.event_id) ?? 0) + 1);
    if (userId && rsvp.user_id === userId) {
      myRsvps.add(rsvp.event_id);
    }
  }

  return events.map((e: any) => ({
    id: e.id,
    clubId: e.club_id,
    title: e.title,
    description: e.description,
    locationText: e.location_text,
    startAt: e.start_at,
    coverImageUrl: e.cover_image_url ?? '',
    createdBy: e.created_by,
    rsvpsCount: rsvpCounts.get(e.id) ?? 0,
    rsvpedByMe: userId ? myRsvps.has(e.id) : false,
    createdAt: e.created_at,
  }));
}

export async function rsvpClubEvent(eventId: string, userId: string, rsvp: boolean): Promise<void> {
  if (rsvp) {
    const { error } = await supabase
      .from(CLUB_EVENT_RSVPS_TABLE)
      .insert({ event_id: eventId, user_id: userId });
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await supabase
      .from(CLUB_EVENT_RSVPS_TABLE)
      .delete()
      .eq('event_id', eventId)
      .eq('user_id', userId);
    if (error) throw error;
  }
}

const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const JOIN_CODE_REGEX = /^[A-Z0-9][A-Z0-9-]{2,14}[A-Z0-9]$/;

export function normalizeClubJoinCode(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function validateClubJoinCode(raw: string): string {
  const normalized = normalizeClubJoinCode(raw);
  if (!normalized || normalized.length < 4 || normalized.length > 16 || !JOIN_CODE_REGEX.test(normalized)) {
    throw {
      status: 400,
      message: 'Club code must be 4–16 characters using letters, numbers, or hyphens',
    };
  }
  return normalized;
}

export function generateClubJoinCode(clubName?: string): string {
  const cleanPrefix = (clubName || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  const bytes = randomBytes(6);
  let suffix = '';
  for (let i = 0; i < (cleanPrefix.length >= 2 ? 4 : 6); i++) {
    suffix += JOIN_CODE_ALPHABET[bytes[i] % JOIN_CODE_ALPHABET.length];
  }
  return cleanPrefix.length >= 2 ? `${cleanPrefix}-${suffix}` : suffix;
}

function constantTimeCodeMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected.toUpperCase(), 'utf8');
  const b = Buffer.from(provided.toUpperCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function mapRpcJoinError(errorCode: string, message: string): never {
  switch (errorCode) {
    case 'CLUB_NOT_FOUND':
      throw { status: 404, message: message || 'Club not found' };
    case 'CLUB_NOT_APPROVED':
      throw { status: 403, message: message || 'This club is not open for joining yet' };
    case 'INVALID_CODE':
      throw { status: 400, message: message || 'Invalid club code' };
    case 'ALREADY_MEMBER':
      throw { status: 409, message: "You're already a member of this club" };
    case 'REQUEST_PENDING':
      throw { status: 409, message: message || 'Join request is already pending' };
    case 'REQUEST_APPROVED':
      throw { status: 409, message: message || 'Join request is already approved' };
    default:
      throw { status: 400, message: message || 'Could not join club' };
  }
}

export async function requestJoinClub(
  rawClubId: string,
  userId: string,
  joinCode?: string
): Promise<JoinClubResult> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  const normalizedCode = normalizeClubJoinCode(joinCode);

  // Fast path: single-round-trip atomic Postgres RPC
  if (typeof (supabase as any).rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('join_club_atomic', {
      p_club_id: clubId,
      p_user_id: userId,
      p_join_code: normalizedCode,
    });

    if (!rpcErr && rpcData && typeof rpcData === 'object') {
      if (rpcData.ok === false) {
        mapRpcJoinError(rpcData.error_code, rpcData.message);
      }
      const joined = Boolean(rpcData.joined);
      if (!joined) {
        handleJoinClubRequestEvent(clubId, userId).catch((err) =>
          console.warn('[communityService] Error handling join club request event:', err)
        );
      }
      return {
        joined,
        bypassedApproval: Boolean(rpcData.bypassed_approval),
        clubId: rpcData.club_id ?? clubId,
        clubName: rpcData.club_name,
        clubTheme: rpcData.club_theme,
        membersCount: typeof rpcData.members_count === 'number' ? rpcData.members_count : 0,
      };
    }

    // If error is not "missing RPC function", surface it cleanly
    const isMissingRpc =
      rpcErr?.code === '42883' ||
      rpcErr?.code === 'PGRST202' ||
      (typeof rpcErr?.message === 'string' && rpcErr.message.includes('join_club_atomic'));
    if (rpcErr && !isMissingRpc) {
      if (isInvalidUuidDbError(rpcErr)) throw notFoundClubError();
      throw rpcErr;
    }
  }

  // Fallback path (when RPC migration 036 is not yet applied): parallelized lookups
  const [clubRes, memberRes] = await Promise.all([
    supabase
      .from(CLUBS_TABLE)
      .select('id, is_private, name, status, join_code, theme')
      .eq('id', clubId)
      .single(),
    supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('user_id')
      .eq('club_id', clubId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  const club = clubRes.data;
  if (clubRes.error || !club) throw { status: 404, message: 'Club not found' };
  if (club.status && club.status !== 'approved') {
    throw { status: 403, message: 'This club is not open for joining yet' };
  }
  if (memberRes.data) {
    throw { status: 409, message: "You're already a member of this club" };
  }

  // Code bypass path
  if (normalizedCode) {
    const storedCode = normalizeClubJoinCode(club.join_code);
    if (!storedCode || !constantTimeCodeMatch(storedCode, normalizedCode)) {
      throw { status: 400, message: 'Invalid club code' };
    }

    const { error: memberError } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .insert({ club_id: clubId, user_id: userId, role: 'member' });
    if (memberError && memberError.code !== '23505') throw memberError;

    // Resolve any prior pending join request + count members in parallel
    const [, countRes] = await Promise.all([
      supabase
        .from('club_join_requests')
        .update({ status: 'approved', updated_at: new Date().toISOString() })
        .eq('club_id', clubId)
        .eq('user_id', userId)
        .eq('status', 'pending'),
      supabase
        .from(CLUB_MEMBERS_TABLE)
        .select('*', { count: 'exact', head: true })
        .eq('club_id', clubId),
    ]);

    const membersCount = countRes.count ?? 1;
    supabase.from(CLUBS_TABLE).update({ members_count: membersCount }).eq('id', clubId).then(() => {});

    return {
      joined: true,
      bypassedApproval: true,
      clubId: club.id,
      clubName: club.name,
      clubTheme: club.theme || 'green',
      membersCount,
    };
  }

  const isPublic = club.is_private === false;

  if (isPublic) {
    const { error: memberError } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .insert({
        club_id: clubId,
        user_id: userId,
        role: 'member',
      });
    if (memberError && memberError.code !== '23505') throw memberError;

    const { count } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('club_id', clubId);

    const membersCount = count ?? 1;
    supabase.from(CLUBS_TABLE).update({ members_count: membersCount }).eq('id', clubId).then(() => {});

    return {
      joined: true,
      bypassedApproval: false,
      clubId: club.id,
      clubName: club.name,
      clubTheme: club.theme || 'green',
      membersCount,
    };
  }

  // Private club without code: go through join request flow
  const { data: existingRequest } = await supabase
    .from('club_join_requests')
    .select('status')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (existingRequest) {
    if (existingRequest.status === 'pending') throw { status: 409, message: 'Join request is already pending' };
    if (existingRequest.status === 'approved') throw { status: 409, message: 'Join request is already approved' };
    const { error } = await supabase
      .from('club_join_requests')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('club_id', clubId)
      .eq('user_id', userId);
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('club_join_requests')
      .insert({
        club_id: clubId,
        user_id: userId,
        status: 'pending',
      });
    if (error) throw error;
  }

  handleJoinClubRequestEvent(clubId, userId).catch((err) =>
    console.warn('[communityService] Error handling join club request event:', err)
  );

  const { count } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('*', { count: 'exact', head: true })
    .eq('club_id', clubId);

  return {
    joined: false,
    bypassedApproval: false,
    clubId: club.id,
    clubName: club.name,
    clubTheme: club.theme || 'green',
    membersCount: count ?? 0,
  };
}

export async function joinClubByCode(
  joinCode: string,
  userId: string
): Promise<JoinClubResult> {
  const normalizedCode = normalizeClubJoinCode(joinCode);
  if (!normalizedCode) {
    throw { status: 400, message: 'Club code is required' };
  }

  // Fast path: single-round-trip RPC using the unique partial index on UPPER(join_code)
  if (typeof (supabase as any).rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('join_club_atomic', {
      p_club_id: null,
      p_user_id: userId,
      p_join_code: normalizedCode,
    });

    if (!rpcErr && rpcData && typeof rpcData === 'object') {
      if (rpcData.ok === false) {
        mapRpcJoinError(rpcData.error_code, rpcData.message);
      }
      return {
        joined: true,
        bypassedApproval: true,
        clubId: rpcData.club_id,
        clubName: rpcData.club_name,
        clubTheme: rpcData.club_theme,
        membersCount: typeof rpcData.members_count === 'number' ? rpcData.members_count : 1,
      };
    }

    const isMissingRpc =
      rpcErr?.code === '42883' ||
      rpcErr?.code === 'PGRST202' ||
      (typeof rpcErr?.message === 'string' && rpcErr.message.includes('join_club_atomic'));
    if (rpcErr && !isMissingRpc) {
      if (isInvalidUuidDbError(rpcErr)) throw notFoundClubError();
      throw rpcErr;
    }
  }

  // Fallback path: lookup by normalized uppercase code, then delegate to requestJoinClub
  const { data: club, error: clubErr } = await supabase
    .from(CLUBS_TABLE)
    .select('id, status')
    .ilike('join_code', normalizedCode)
    .maybeSingle();

  if (clubErr || !club) {
    throw { status: 400, message: 'Invalid club code' };
  }

  return requestJoinClub(club.id, userId, normalizedCode);
}

export async function updateClubJoinCode(
  rawClubId: string,
  userId: string,
  input: { joinCode?: string | null; generate?: boolean }
): Promise<{ joinCode: string | null; hasJoinCode: boolean }> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  // Parallel club + admin verification
  const [clubRes, memberRes] = await Promise.all([
    supabase
      .from(CLUBS_TABLE)
      .select('id, name, created_by, is_private')
      .eq('id', clubId)
      .single(),
    supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  const club = clubRes.data;
  if (clubRes.error || !club) {
    throw { status: 404, message: 'Club not found' };
  }

  const isAdminOrOwner =
    club.created_by === userId ||
    memberRes.data?.role === 'admin' ||
    memberRes.data?.role === 'owner';

  if (!isAdminOrOwner) {
    throw { status: 403, message: 'Only club admins or owners can manage the club code' };
  }

  const nowIso = new Date().toISOString();

  // Disable / clear code
  if (!input.generate && (input.joinCode === null || input.joinCode === '')) {
    const { error: clearErr } = await supabase
      .from(CLUBS_TABLE)
      .update({ join_code: null, join_code_updated_at: nowIso })
      .eq('id', clubId);

    if (clearErr) throw clearErr;
    return { joinCode: null, hasJoinCode: false };
  }

  // Auto-generate with up to 3 collision retries
  if (input.generate) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = generateClubJoinCode(club.name);
      const { error: genErr } = await supabase
        .from(CLUBS_TABLE)
        .update({ join_code: candidate, join_code_updated_at: nowIso })
        .eq('id', clubId);

      if (!genErr) {
        return { joinCode: candidate, hasJoinCode: true };
      }
      if (genErr.code !== '23505') throw genErr;
    }
    throw { status: 409, message: 'Could not generate a unique code. Please try again.' };
  }

  if (typeof input.joinCode !== 'string') {
    throw { status: 400, message: 'joinCode or generate flag is required' };
  }

  const validatedCode = validateClubJoinCode(input.joinCode);
  const { error: updateErr } = await supabase
    .from(CLUBS_TABLE)
    .update({ join_code: validatedCode, join_code_updated_at: nowIso })
    .eq('id', clubId);

  if (updateErr) {
    if (updateErr.code === '23505') {
      throw { status: 409, message: 'That club code is already taken. Try another one.' };
    }
    throw updateErr;
  }

  return { joinCode: validatedCode, hasJoinCode: true };
}

export async function leaveClub(rawClubId: string, userId: string): Promise<JoinClubResult> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  // 1. Fetch club to check existence and ownership
  const { data: club, error: clubErr } = await supabase
    .from(CLUBS_TABLE)
    .select('id, name, created_by')
    .eq('id', clubId)
    .maybeSingle();

  if (clubErr) {
    if (isInvalidUuidDbError(clubErr)) throw notFoundClubError();
    throw clubErr;
  }
  if (!club) {
    const err: any = new Error('Club not found');
    err.statusCode = 404;
    throw err;
  }

  // 2. Prevent club creator from leaving without transferring ownership
  if (club.created_by === userId) {
    const err: any = new Error('Club owners cannot leave their own club');
    err.statusCode = 400;
    throw err;
  }

  // 3. Verify user is currently an active member
  const { data: member, error: memberErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (memberErr) throw memberErr;
  if (!member) {
    const err: any = new Error('You are not a member of this club');
    err.statusCode = 400;
    throw err;
  }

  // 4. Remove member record
  const { error: deleteErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .delete()
    .eq('club_id', clubId)
    .eq('user_id', userId);

  if (deleteErr) throw deleteErr;

  // 5. Clean up any lingering join requests
  await supabase
    .from('club_join_requests')
    .delete()
    .eq('club_id', clubId)
    .eq('user_id', userId);

  // 6. Get updated member count
  const { count } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('*', { count: 'exact', head: true })
    .eq('club_id', clubId);

  return { joined: false, membersCount: count ?? 0 };
}

export async function cancelJoinRequest(
  rawClubId: string,
  userId: string
): Promise<CancelJoinRequestResult> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  // 1. Verify if user is already an active member of this club
  const { data: existingMember, error: memberErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('user_id')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (memberErr && isInvalidUuidDbError(memberErr)) {
    throw notFoundClubError();
  }

  if (existingMember) {
    const error: any = new Error('User is already an active member of this club');
    error.statusCode = 400;
    throw error;
  }

  // 2. Check if join request exists
  const { data: existingRequest, error: fetchError } = await supabase
    .from('club_join_requests')
    .select('status')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchError) {
    if (isInvalidUuidDbError(fetchError)) throw notFoundClubError();
    throw fetchError;
  }

  if (!existingRequest) {
    const error: any = new Error('No active or pending join request exists for this user in this club');
    error.statusCode = 404;
    throw error;
  }

  if (existingRequest.status !== 'pending') {
    const error: any = new Error(`Join request has already been ${existingRequest.status}`);
    error.statusCode = 400;
    throw error;
  }

  // 3. Delete the pending request record
  const { error: deleteError } = await supabase
    .from('club_join_requests')
    .delete()
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .eq('status', 'pending');

  if (deleteError) throw deleteError;

  return {
    clubId,
    joinStatus: 'none',
  };
}

export async function getClubJoinRequests(rawClubId: string, adminUserId: string) {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  // Check if admin
  await verifyClubAdmin(clubId, adminUserId);

  const { data: requests, error } = await supabase
    .from('club_join_requests')
    .select(`
      user_id,
      status,
      created_at,
      profiles (
        id,
        first_name,
        last_name,
        username,
        photo_url,
        avatar_id,
        region,
        country
      )
    `)
    .eq('club_id', clubId)
    .eq('status', 'pending');

  if (error) throw error;

  return (requests ?? []).map((req: any) => ({
    userId: req.user_id,
    status: req.status,
    createdAt: req.created_at,
    user: req.profiles ? {
      id: req.profiles.id,
      firstName: req.profiles.first_name,
      lastName: req.profiles.last_name,
      username: req.profiles.username,
      photoUrl: req.profiles.photo_url,
      avatarId: req.profiles.avatar_id,
      displayName: [req.profiles.first_name, req.profiles.last_name].filter(Boolean).join(' ') || undefined,
      region: req.profiles.region ?? null,
      country: req.profiles.country ?? null,
      location: [req.profiles.region, req.profiles.country].filter(Boolean).join(', ') || null,
    } : null,
  }));
}

export async function resolveJoinRequest(rawClubId: string, adminUserId: string, targetUserId: string, status: 'approved' | 'rejected') {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  // Check if admin
  await verifyClubAdmin(clubId, adminUserId);

  const { error: updateError } = await supabase
    .from('club_join_requests')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('club_id', clubId)
    .eq('user_id', targetUserId)
    .eq('status', 'pending');

  if (updateError) throw updateError;

  if (status === 'approved') {
    const { error: insertError } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .upsert({
        club_id: clubId,
        user_id: targetUserId,
        role: 'member',
      }, { onConflict: 'club_id,user_id', ignoreDuplicates: true });
    if (insertError) throw insertError;

    handleJoinClubApprovedEvent(clubId, targetUserId).catch((err) =>
      console.warn('[communityService] Error handling join club approved event:', err)
    );
  }
}

export async function resolveBulkJoinRequests(
  rawClubId: string,
  adminUserId: string,
  status: 'approved' | 'rejected',
  userIds?: string[]
): Promise<{ success: boolean; message: string; count: number }> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  await verifyClubAdmin(clubId, adminUserId);

  let query = supabase
    .from('club_join_requests')
    .select('user_id')
    .eq('club_id', clubId)
    .eq('status', 'pending');

  if (Array.isArray(userIds) && userIds.length > 0) {
    query = query.in('user_id', userIds);
  }

  const { data: pendingRequests, error: fetchError } = await query;
  if (fetchError) throw fetchError;

  if (!pendingRequests || pendingRequests.length === 0) {
    return { success: true, message: 'No pending requests to resolve', count: 0 };
  }

  const targetUserIds = pendingRequests.map((r: any) => r.user_id);

  const { error: updateError } = await supabase
    .from('club_join_requests')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('club_id', clubId)
    .in('user_id', targetUserIds)
    .eq('status', 'pending');

  if (updateError) throw updateError;

  if (status === 'approved') {
    const memberRows = targetUserIds.map((uid) => ({
      club_id: clubId,
      user_id: uid,
      role: 'member' as const,
    }));

    const { error: insertError } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .upsert(memberRows, { onConflict: 'club_id,user_id', ignoreDuplicates: true });

    if (insertError) throw insertError;

    for (const uid of targetUserIds) {
      handleJoinClubApprovedEvent(clubId, uid).catch((err) =>
        console.warn('[communityService] Error handling bulk join approved event:', err)
      );
    }
  }

  const actionText = status === 'approved' ? 'approved' : 'rejected';
  return {
    success: true,
    message: `Successfully ${actionText} ${targetUserIds.length} join request(s)`,
    count: targetUserIds.length,
  };
}

async function verifyClubAdmin(clubId: string, userId: string): Promise<void> {
  const { data: member, error: memberErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (memberErr && isInvalidUuidDbError(memberErr)) {
    throw notFoundClubError();
  }

  if (member && member.role === 'admin') {
    return;
  }

  const { data: club, error: clubErr } = await supabase
    .from(CLUBS_TABLE)
    .select('created_by')
    .eq('id', clubId)
    .maybeSingle();

  if (clubErr && isInvalidUuidDbError(clubErr)) {
    throw notFoundClubError();
  }

  if (club && club.created_by === userId) {
    return;
  }

  const err: any = new Error('Forbidden: Only club admins or creators can perform this action');
  err.status = 403;
  throw err;
}

export async function updateClubCoverImage(
  rawClubId: string,
  coverImageBase64: string,
  userId: string
): Promise<{ success: boolean; message: string }> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  await verifyClubAdmin(clubId, userId);

  const parsed = parseBase64Image(coverImageBase64);
  if (!parsed) {
    const err: any = new Error('Invalid image format. Base64 data URI required.');
    err.status = 400;
    throw err;
  }

  const path = `clubs/${clubId}/cover_${randomUUID()}.${parsed.extension}`;
  const { error: uploadError } = await supabase.storage
    .from(IMAGES_BUCKET)
    .upload(path, parsed.buffer, { contentType: parsed.contentType });

  if (uploadError) {
    throw new Error(`Cover image upload failed: ${uploadError.message}`);
  }

  const { data: urlData } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
  const coverImageUrl = urlData.publicUrl;

  const { error: updateError } = await supabase
    .from(CLUBS_TABLE)
    .update({ cover_image_url: coverImageUrl })
    .eq('id', clubId);

  if (updateError) throw updateError;

  return { success: true, message: 'Club cover image updated' };
}

export async function createClubAnnouncement(
  rawClubId: string,
  input: CreateAnnouncementInput,
  userId: string
): Promise<{ success: boolean; message: string }> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  await verifyClubAdmin(clubId, userId);

  const content = input.content?.trim();
  if (!content) {
    const err: any = new Error('Announcement content is required');
    err.status = 400;
    throw err;
  }

  const announcementId = randomUUID();
  const uploadedImages: string[] = [];

  if (input.images && Array.isArray(input.images) && input.images.length > 0) {
    for (const img of input.images) {
      const parsed = parseBase64Image(img);
      if (!parsed) continue;

      const path = `announcements/${announcementId}/${randomUUID()}.${parsed.extension}`;
      const { error: uploadErr } = await supabase.storage
        .from(IMAGES_BUCKET)
        .upload(path, parsed.buffer, { contentType: parsed.contentType });

      if (!uploadErr) {
        const { data: urlData } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
        uploadedImages.push(urlData.publicUrl);
      }
    }
  }

  const primaryImageUrl = uploadedImages.length > 0 ? uploadedImages[0] : null;

  const { error: insertError } = await supabase
    .from(CLUB_ANNOUNCEMENTS_TABLE)
    .insert({
      id: announcementId,
      club_id: clubId,
      title: input.title?.trim() || null,
      content,
      image_url: primaryImageUrl,
      images: uploadedImages,
      created_by: userId,
    });

  if (insertError) throw insertError;

  handleClubAnnouncementEvent(announcementId).catch((err) =>
    console.warn('[communityService] Error handling club announcement event:', err)
  );

  // Mark as read for the creating admin
  try {
    await supabase.from(CLUB_ANNOUNCEMENT_READS_TABLE).insert({
      announcement_id: announcementId,
      user_id: userId,
    });
  } catch {
    // Ignore read mark failure if table does not exist or already read
  }

  return { success: true, message: 'Announcement published successfully' };
}

export async function getClubAnnouncements(
  rawClubId: string,
  userId: string,
  page: number = 1,
  size: number = 20
): Promise<ClubAnnouncement[]> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  const from = (page - 1) * size;
  const to = from + size - 1;

  const { data: announcements, error } = await supabase
    .from(CLUB_ANNOUNCEMENTS_TABLE)
    .select('id, club_id, title, content, image_url, images, created_at')
    .eq('club_id', clubId)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error) {
    if (error.code === '42P01') return [];
    if (isInvalidUuidDbError(error)) throw notFoundClubError();
    throw error;
  }

  if (!announcements || announcements.length === 0) {
    return [];
  }

  const announcementIds = announcements.map((a: any) => a.id);

  const { data: readRecords } = await supabase
    .from(CLUB_ANNOUNCEMENT_READS_TABLE)
    .select('announcement_id')
    .eq('user_id', userId)
    .in('announcement_id', announcementIds);

  const readSet = new Set((readRecords ?? []).map((r: any) => r.announcement_id));

  return announcements.map((a: any) => ({
    id: a.id,
    clubId: a.club_id,
    title: a.title ?? null,
    content: a.content,
    imageUrl: a.image_url ?? (Array.isArray(a.images) && a.images.length > 0 ? a.images[0] : null),
    isRead: readSet.has(a.id),
    createdAt: a.created_at,
  }));
}

export async function reportClub(
  rawClubId: string,
  input: ReportClubInput,
  reporterId: string
): Promise<{ success: boolean; message: string }> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  const { data: club, error: clubError } = await supabase
    .from(CLUBS_TABLE)
    .select('id')
    .eq('id', clubId)
    .maybeSingle();

  if (clubError) {
    if (isInvalidUuidDbError(clubError)) throw notFoundClubError();
    throw clubError;
  }
  if (!club) {
    const err: any = new Error('Club not found');
    err.status = 404;
    throw err;
  }

  const reason = input.reason?.trim();
  if (!reason) {
    const err: any = new Error('reason is required');
    err.status = 400;
    throw err;
  }

  const reportedSections = Array.isArray(input.reportedSections)
    ? input.reportedSections.map((s: any) => String(s).trim()).filter(Boolean)
    : [];

  const details = typeof input.details === 'string' && input.details.trim()
    ? input.details.trim()
    : null;

  const { error: insertError } = await supabase
    .from(CLUB_REPORTS_TABLE)
    .insert({
      club_id: clubId,
      reporter_id: reporterId,
      reason,
      reported_sections: reportedSections,
      details,
    });

  if (insertError) throw insertError;

  return { success: true, message: 'Report submitted successfully' };
}

export async function getMyPosts(
  userId: string,
  page: number = 1,
  size: number = 10
): Promise<MyPostsResult> {
  const from = (page - 1) * size;
  const to = from + size - 1;

  let { data: posts, count, error } = await supabase
    .from(POSTS_TABLE)
    .select('*', { count: 'exact' })
    .or(`author_id.eq.${userId},user_id.eq.${userId}`)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error && error.code === 'PGRST205') {
    const fb = await supabase
      .from('community_posts')
      .select('*', { count: 'exact' })
      .eq('author_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to);
    posts = fb.data;
    count = fb.count;
    error = fb.error;
  } else if (error && (error.message?.includes('author_id') || error.message?.includes('user_id'))) {
    let retry = await supabase
      .from(POSTS_TABLE)
      .select('*', { count: 'exact' })
      .eq('author_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (retry.error) {
      retry = await supabase
        .from(POSTS_TABLE)
        .select('*', { count: 'exact' })
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .range(from, to);
    }
    posts = retry.data;
    count = retry.count;
    error = retry.error;
  }

  if (error) throw error;
  if (!posts?.length) {
    return { data: [], page, size, total: count ?? 0 };
  }

  const postIds = posts.map((post) => post.id);

  const [profileMap, likesRes, commentsRes, pollOptionsRes, pollVotesRes] = await Promise.all([
    fetchProfilesMap([userId]),
    supabase.from(LIKES_TABLE).select('post_id, user_id').in('post_id', postIds),
    supabase.from(COMMENTS_TABLE).select('post_id').in('post_id', postIds),
    supabase.from(POLL_OPTIONS_TABLE).select('*').in('post_id', postIds),
    supabase.from(POLL_VOTES_TABLE).select('option_id').eq('user_id', userId),
  ]);

  const likeCounts = new Map<string, number>();
  const likedPostIds = new Set<string>();
  for (const like of likesRes.data ?? []) {
    likeCounts.set(like.post_id, (likeCounts.get(like.post_id) ?? 0) + 1);
    if (like.user_id === userId) likedPostIds.add(like.post_id);
  }

  const commentCounts = new Map<string, number>();
  for (const comment of commentsRes.data ?? []) {
    commentCounts.set(comment.post_id, (commentCounts.get(comment.post_id) ?? 0) + 1);
  }

  const myVotedOptionIds = new Set((pollVotesRes.data ?? []).map((v) => v.option_id));

  const optionIds = (pollOptionsRes.data ?? []).map((o) => o.id);
  let allVotesData: any[] = [];
  if (optionIds.length > 0) {
    const { data } = await supabase.from(POLL_VOTES_TABLE).select('option_id').in('option_id', optionIds);
    allVotesData = data ?? [];
  }
  const voteCounts = new Map<string, number>();
  for (const v of allVotesData) {
    voteCounts.set(v.option_id, (voteCounts.get(v.option_id) ?? 0) + 1);
  }

  const authorProfile = profileMap.get(userId);
  const displayName = authorProfile
    ? [authorProfile.first_name, authorProfile.last_name].filter(Boolean).join(' ') || null
    : null;
  const author = {
    id: userId,
    username: authorProfile?.username ?? null,
    displayName,
    photoUrl: authorProfile?.photo_url || authorProfile?.photo_base64 || null,
    avatarId: authorProfile?.avatar_id ?? null,
  };

  // Resolve club names for posts that belong to a club
  const clubIds = [...new Set(posts.filter((p: any) => p.club_id).map((p: any) => p.club_id))];
  const clubNameMap = new Map<string, string>();
  if (clubIds.length > 0) {
    const { data: clubRows } = await supabase
      .from(CLUBS_TABLE)
      .select('id, name')
      .in('id', clubIds);
    for (const club of clubRows ?? []) {
      clubNameMap.set(club.id, club.name);
    }
  }

  const data: FeedPost[] = posts.map((post: any) => {
    const postOptions = (pollOptionsRes.data ?? []).filter((o) => o.post_id === post.id);
    let pollOptions = null;
    if (postOptions.length > 0) {
      const totalVotes = postOptions.reduce((acc, o) => acc + (voteCounts.get(o.id) ?? 0), 0);
      pollOptions = postOptions.map((o) => {
        const votesCount = voteCounts.get(o.id) ?? 0;
        return {
          id: o.id,
          text: o.text,
          votesCount,
          percent: totalVotes > 0 ? Math.round((votesCount / totalVotes) * 100) : 0,
          votedByMe: myVotedOptionIds.has(o.id),
        };
      });
    }

    const resolved = resolvePostTags(post);
    return {
      id: post.id,
      title: post.title || undefined,
      description: post.description,
      tag: resolved.tag,
      tags: resolved.tags,
      imagesUrl: post.images_url ?? [],
      counts: {
        likes: likeCounts.get(post.id) ?? 0,
        comments: commentCounts.get(post.id) ?? 0,
        shares: 0,
      },
      likedByMe: likedPostIds.has(post.id),
      author,
      clubId: post.club_id ?? null,
      clubName: post.club_id ? (clubNameMap.get(post.club_id) ?? null) : null,
      createdAt: post.created_at,
      pollOptions,
    };
  });

  return {
    data,
    page,
    size,
    total: count ?? 0,
  };
}

function formatDateInTimezone(dateInput: string | Date, timezone: string = 'Africa/Lagos'): string {
  try {
    const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return new Date(dateInput).toISOString().split('T')[0];
  }
}

function resolveHttpPhotoUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/storage/')) {
    return `${SUPABASE_MEDIA_URL.replace(/\/+$/, '')}${trimmed}`;
  }
  if (!trimmed.startsWith('data:') && /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(trimmed)) {
    const cleanPath = trimmed.replace(/^\/+/, '');
    const { data } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(cleanPath);
    if (data?.publicUrl) return data.publicUrl;
  }
  return undefined;
}

async function resolveLeaderboardProfilePhotos(profileMap: Map<string, ProfileRow>): Promise<void> {
  await Promise.all(
    Array.from(profileMap.values()).map(async (profile) => {
      // 1. Existing HTTP or relative Storage URL
      const existingHttpUrl =
        resolveHttpPhotoUrl(profile.photo_url) ?? resolveHttpPhotoUrl(profile.photo_base64);
      if (existingHttpUrl) {
        profile.photo_url = existingHttpUrl;
        return;
      }

      // 2. Migrate legacy base64 photo (from photo_base64 or photo_url) to Storage
      const rawBase64 =
        (profile.photo_url && !resolveHttpPhotoUrl(profile.photo_url) ? profile.photo_url : null) ||
        profile.photo_base64;

      if (rawBase64) {
        try {
          const uploadedUrl = await uploadBase64Image(`avatars/${profile.id}`, rawBase64);
          if (uploadedUrl) {
            profile.photo_url = uploadedUrl;
            try {
              await supabase
                .from(PROFILES_TABLE)
                .update({ photo_url: uploadedUrl })
                .eq('id', profile.id);
            } catch (err) {
              console.warn('[clubLeaderboard] Failed to persist migrated photo_url:', err);
            }
            return;
          }
        } catch (err) {
          console.warn('[clubLeaderboard] Base64 photo upload failed:', err);
        }
      }

      // 3. Fall back to predefined avatar Storage URL in avatar2 bucket
      const avatarStorageUrl = resolveAvatarIdToUrl(profile.avatar_id);
      if (avatarStorageUrl) {
        profile.photo_url = avatarStorageUrl;
      }
    })
  );
}

function mapLeaderboardUser(profile: ProfileRow | undefined, userId: string) {
  const displayName = profile
    ? [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.username || 'Member'
    : 'Member';
  const resolvedPhotoUrl =
    resolveHttpPhotoUrl(profile?.photo_url) ??
    resolveAvatarIdToUrl(profile?.avatar_id) ??
    profile?.photo_url ??
    profile?.photo_base64 ??
    undefined;
  return {
    id: userId,
    username: profile?.username || undefined,
    displayName,
    photoUrl: resolvedPhotoUrl,
    avatarId: profile?.avatar_id || undefined,
  };
}

export async function updateClubSettings(
  rawClubId: string,
  settings: ClubSettings,
  userId: string
): Promise<ClubDetail> {
  const clubId = await resolveClubIdOrThrow(rawClubId);
  const { data: club, error: cErr } = await supabase
    .from(CLUBS_TABLE)
    .select('*')
    .eq('id', clubId)
    .single();

  if (cErr || !club) {
    throw { status: 404, message: 'Club not found' };
  }

  const { data: member } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  const isCreator = club.created_by === userId;
  const isAdminOrOwner = member?.role === 'admin' || member?.role === 'owner' || isCreator;

  if (!isAdminOrOwner) {
    throw { status: 403, message: 'Only club admins or owners can update club settings' };
  }

  const updates: Record<string, any> = {};

  if (typeof settings.membersCanPost === 'boolean') {
    updates.members_can_post = settings.membersCanPost;
  }
  if (typeof settings.showLeaderboard === 'boolean') {
    updates.show_leaderboard = settings.showLeaderboard;
  }

  // For public clubs (is_private === false), is_invite_only and requires_approval are not applicable
  const isPublic = club.is_private === false;
  if (!isPublic) {
    if (typeof settings.isInviteOnly === 'boolean') {
      updates.is_invite_only = settings.isInviteOnly;
    }
    if (typeof settings.requiresApproval === 'boolean') {
      updates.requires_approval = settings.requiresApproval;
    }
  }

  if (Object.keys(updates).length > 0) {
    const { error: uErr } = await supabase
      .from(CLUBS_TABLE)
      .update(updates)
      .eq('id', clubId);

    if (uErr) throw uErr;
  }

  const updatedClub = await getClubById(clubId, userId);
  if (!updatedClub) {
    throw { status: 404, message: 'Club not found after update' };
  }
  return updatedClub;
}

export async function getClubLeaderboard(
  rawClubId: string,
  monthStr?: string,
  page: number = 0,
  size: number = 20,
  currentUserId?: string
): Promise<ClubLeaderboardResponse> {
  const clubId = await resolveClubIdOrThrow(rawClubId);

  const { data: club, error: cErr } = await supabase
    .from(CLUBS_TABLE)
    .select('id, is_private, show_leaderboard, created_by')
    .eq('id', clubId)
    .single();

  if (cErr || !club) {
    throw { status: 404, message: 'Club not found' };
  }

  let isMember = false;
  let isAdminOrOwner = false;

  if (currentUserId) {
    const { data: member } = await supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', currentUserId)
      .maybeSingle();

    const isCreator = club.created_by === currentUserId;
    isAdminOrOwner = member?.role === 'admin' || member?.role === 'owner' || isCreator;
    isMember = !!member;
  }

  // Private club authorization
  if (club.is_private === true && !isMember && !isAdminOrOwner) {
    throw { status: 403, message: 'You must be a member of this club to view the leaderboard' };
  }

  // Show leaderboard preference enforcement
  if (club.show_leaderboard === false && !isAdminOrOwner) {
    throw { status: 403, message: 'Leaderboard is disabled for this club' };
  }

  // Parse target month (YYYY-MM)
  const now = new Date();
  const currentMonthStr = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const targetMonth = monthStr && /^\d{4}-\d{2}$/.test(monthStr) ? monthStr : currentMonthStr;

  const [yearStr, monthNumStr] = targetMonth.split('-');
  const year = parseInt(yearStr, 10);
  const monthNum = parseInt(monthNumStr, 10);
  const monthStartDate = `${targetMonth}-01`;
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const monthEndDate = `${targetMonth}-${String(lastDay).padStart(2, '0')}`;

  // Fetch active club members
  const { data: members, error: mErr } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('user_id, joined_at')
    .eq('club_id', clubId);

  if (mErr) throw mErr;

  const memberList = members ?? [];
  if (memberList.length === 0) {
    return {
      page,
      size,
      total: 0,
      month: targetMonth,
      currentUser: null,
      data: [],
    };
  }

  const memberIds = memberList.map((m: any) => m.user_id);
  const memberEligibleStartMap = new Map<string, string>();
  for (const m of memberList) {
    const joinedDateStr = m.joined_at ? formatDateInTimezone(m.joined_at, 'Africa/Lagos') : monthStartDate;
    // Strict requirement: steps.date >= MAX(month_start, member.joined_at)
    // Ensures late-arriving health sync data cannot backfill steps prior to joining
    const eligibleStart = joinedDateStr > monthStartDate ? joinedDateStr : monthStartDate;
    memberEligibleStartMap.set(m.user_id, eligibleStart);
  }

  // Fetch daily_steps for all members within the month
  const { data: stepsRows, error: sErr } = await supabase
    .from(DAILY_STEPS_TABLE)
    .select('user_id, steps, date')
    .in('user_id', memberIds)
    .gte('date', monthStartDate)
    .lte('date', monthEndDate);

  if (sErr) throw sErr;

  const stepsMap = new Map<string, number>();
  for (const uid of memberIds) {
    stepsMap.set(uid, 0);
  }

  for (const row of stepsRows ?? []) {
    const eligibleStart = memberEligibleStartMap.get(row.user_id);
    if (eligibleStart && row.date >= eligibleStart && row.date <= monthEndDate) {
      stepsMap.set(row.user_id, (stepsMap.get(row.user_id) || 0) + (row.steps || 0));
    }
  }

  // Sort deterministically: steps DESC, then userId ASC
  const ranked = memberIds
    .map((uid) => ({ userId: uid, steps: stepsMap.get(uid) || 0 }))
    .sort((a, b) => (b.steps !== a.steps ? b.steps - a.steps : a.userId.localeCompare(b.userId)));

  const total = ranked.length;
  const start = Math.max(0, page) * size;
  const pageData = ranked.slice(start, start + size);

  // Fetch profile details
  const profileIdsToFetch = [...pageData.map((r) => r.userId)];
  if (currentUserId && !profileIdsToFetch.includes(currentUserId) && memberIds.includes(currentUserId)) {
    profileIdsToFetch.push(currentUserId);
  }

  const profileMap = await fetchProfilesMap(profileIdsToFetch);
  await resolveLeaderboardProfilePhotos(profileMap);

  let currentUser: ClubLeaderboardEntry | null = null;
  if (currentUserId && memberIds.includes(currentUserId)) {
    const userIndex = ranked.findIndex((r) => r.userId === currentUserId);
    if (userIndex !== -1) {
      currentUser = {
        rank: userIndex + 1,
        user: mapLeaderboardUser(profileMap.get(currentUserId), currentUserId),
        steps: ranked[userIndex].steps,
      };
    }
  }

  const data: ClubLeaderboardEntry[] = pageData.map((r, i) => ({
    rank: start + i + 1,
    user: mapLeaderboardUser(profileMap.get(r.userId), r.userId),
    steps: r.steps,
  }));

  return {
    page,
    size,
    total,
    month: targetMonth,
    currentUser,
    data,
  };
}




