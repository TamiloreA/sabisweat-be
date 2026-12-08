export interface PostAuthor {
  id: string;
  username?: string | null;
  displayName?: string | null;
  photoUrl?: string | null;
  avatarId?: string | null;
  isOfficial?: boolean;
  officialDisplayName?: string;
}

export interface PostCounts {
  likes: number;
  comments: number;
  shares: number;
}

export interface PollOption {
  id: string;
  text: string;
  votesCount: number;
  percent: number;
  votedByMe: boolean;
}

export interface PollVoter {
  id: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  photoUrl?: string;
  avatarId?: string;
}

export interface PollResultOption {
  id: string;
  text: string;
  votesCount: number;
  voters: PollVoter[];
}

export interface CommunityPollResult {
  question: string;
  totalVotes: number;
  totalMembers: number;
  options: PollResultOption[];
}

export interface FeedPost {
  id: string;
  title?: string;
  description: string;
  tag?: string;
  tags?: string[];
  imagesUrl: string[];
  counts: PostCounts;
  likedByMe: boolean;
  author: PostAuthor;
  clubId: string | null;
  clubName?: string | null;
  pollOptions?: PollOption[] | null;
  createdAt: string;
}

export interface FeedResult {
  data: FeedPost[];
  page: number;
  size: number;
}

export interface MyPostsResult {
  data: FeedPost[];
  page: number;
  size: number;
  total: number;
}


export interface CreatePostInput {
  title?: string;
  description: string;
  tag?: string | string[];
  tags?: string[];
  imagesUrl?: string[];
  imagesBase64?: string[];
  clubId?: string;
  pollOptions?: string[];
}

export interface CreatePostResult {
  id: string;
  title?: string;
  description: string;
  tag?: string;
  tags?: string[];
  imagesUrl: string[];
  clubId: string | null;
  createdAt: string;
}

export interface LikeResult {
  liked: boolean;
  likesCount: number;
}

export interface CommentAuthor {
  id: string;
  username?: string;
  displayName?: string;
  photoUrl?: string;
  avatarId?: string;
}

export interface PostComment {
  id: string;
  text: string;
  parentId: string | null;
  author: CommentAuthor;
  createdAt: string;
  children: PostComment[];
  commentsCount: number;
}

export interface CreateCommentResult {
  id: string;
  createdAt: string;
}

export interface ClubCountry {
  country: string;
  countryCode: string;
  regions: string[];
}

export type ClubLocationScope = 'single' | 'multiple' | 'global';

export interface ClubDetail {
  id: string;
  clubId?: string;
  name: string;
  description: string;
  tag: string;
  locationScope: ClubLocationScope;
  locationText: string;
  country: string | null;
  countryCode: string | null;
  regions: string[];
  countries: ClubCountry[] | null;
  coverImageUrl: string;
  profileImageUrl: string;
  theme: string;
  isOfficial?: boolean;
  isFeatured?: boolean;
  featuredAt?: string | null;
  status: string;
  membersCount: number;
  joinStatus: 'joined' | 'pending' | 'none';
  isAdmin: boolean;
  isPrivate: boolean;
  membersCanPost: boolean;
  showLeaderboard: boolean;
  isInviteOnly: boolean;
  requiresApproval: boolean;
  hasJoinCode?: boolean;
  joinCode?: string | null;
  createdAt: string;
}

export interface ClubSettings {
  membersCanPost?: boolean;
  showLeaderboard?: boolean;
  isInviteOnly?: boolean;
  requiresApproval?: boolean;
  joinCode?: string | null;
  generateJoinCode?: boolean;
}

export interface JoinClubResult {
  joined: boolean;
  membersCount: number;
  bypassedApproval?: boolean;
  clubId?: string;
  clubName?: string;
  clubTheme?: string;
}

export interface ClubLeaderboardEntry {
  rank: number;
  user: {
    id: string;
    username?: string;
    displayName?: string;
    photoUrl?: string;
    avatarId?: string;
  };
  steps: number;
}

export interface ClubLeaderboardResponse {
  page: number;
  size: number;
  total: number;
  month: string;
  currentUser: ClubLeaderboardEntry | null;
  data: ClubLeaderboardEntry[];
}

export interface PaginatedClubsResponse {
  page: number;
  size: number;
  total: number;
  hasMore: boolean;
  data: ClubDetail[];
}

export interface CreateClubInput {
  name: string;
  clubId?: string;
  description: string;
  tag?: string;
  locationScope?: ClubLocationScope;
  locationText?: string;
  country?: string;
  countryCode?: string;
  regions?: string[];
  countries?: ClubCountry[];
  coverImageUrl?: string;
  coverImageBase64?: string;
  heroImageBase64?: string;
  profileImageUrl?: string;
  profileImageBase64?: string;
  isPrivate?: boolean;
  isOfficial?: boolean;
  isFeatured?: boolean;
  theme?: string;
}

export interface CreateEventInput {
  title: string;
  description?: string;
  locationText?: string;
  startAt: string;
  coverImageUrl?: string;
}

export interface ClubEvent {
  id: string;
  clubId: string;
  title: string;
  description: string;
  locationText: string;
  startAt: string;
  coverImageUrl: string;
  createdBy: string;
  rsvpsCount: number;
  rsvpedByMe: boolean;
  createdAt: string;
}

export interface ClubAnnouncement {
  id: string;
  clubId: string;
  title: string | null;
  content: string;
  imageUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface CreateAnnouncementInput {
  title?: string | null;
  content: string;
  images?: string[];
}

export interface UpdateClubCoverImageInput {
  coverImageBase64: string;
}

export interface ReportClubInput {
  reason: string;
  reportedSections?: string[];
  details?: string;
}

export interface ClubReport {
  id: string;
  clubId: string;
  reporterId: string;
  reason: string;
  reportedSections: string[];
  details: string | null;
  status: string;
  createdAt: string;
}

export interface ClubJoinRequestUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  photoUrl?: string | null;
  avatarId?: string | null;
  displayName?: string | null;
  region?: string | null;
  country?: string | null;
  location?: string | null;
}

export interface ClubJoinRequestItem {
  userId: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  user: ClubJoinRequestUser | null;
}

export interface ResolveBulkJoinRequestsInput {
  status: 'approved' | 'rejected';
  userIds?: string[];
}

export interface CancelJoinRequestResult {
  clubId: string;
  joinStatus: 'none';
}


