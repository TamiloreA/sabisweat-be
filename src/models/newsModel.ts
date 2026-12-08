export interface NewsPollOption {
  id: string;
  text: string;
  votesCount: number;
  percent: number;
  votedByMe: boolean;
}

export interface NewsPoll {
  question: string;
  totalVotes: number;
  endsAt: string | null;
  options: NewsPollOption[];
}

export interface NewsItem {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  imageUrl: string | null;
  authorName?: string | null;
  date: string;
  time: string;
  createdAt: string;
  likesCount: number;
  commentsCount: number;
  likedByMe: boolean;
  tag?: string;
  poll?: NewsPoll | null;
}

export interface NewsCommentItem {
  id: string;
  text: string;
  createdAt: string;
  author: {
    id: string;
    username?: string;
    displayName?: string;
    photoUrl?: string;
  };
}

export interface NewsDetail extends NewsItem {
  comments: NewsCommentItem[];
}

export interface NewsLikeResult {
  liked: boolean;
  likesCount: number;
}

export interface CreateNewsCommentResult {
  id: string;
  createdAt: string;
}

export interface PollVoteResult {
  poll: NewsPoll;
}

export interface PollVoter {
  id: string;
  username?: string;
  displayName?: string;
  photoUrl?: string;
  avatarId?: string;
  votedAt: string;
}

export interface PollResultOption {
  id: string;
  text: string;
  votesCount: number;
  voters: PollVoter[];
}

export interface PollResult {
  question: string;
  totalVotes: number;
  totalMembers: number;
  options: PollResultOption[];
}

export interface CreateNewsInput {
  title: string;
  subtitle?: string;
  description?: string;
  imageUrl?: string;
  authorName?: string;
  createdBy?: string;
  tag?: string;
  kind?: 'article' | 'poll';
  pollOptions?: string[];
  pollEndsAt?: string;
}

export interface PublicPollOption {
  id: string;
  text: string;
  votesCount: number;
  percentage: number;
}

export interface PublicPollItem {
  id: string;
  title: string;
  description: string;
  status: 'active' | 'closed';
  isOfficial: true;
  totalVotes: number;
  options: PublicPollOption[];
  createdAt: string;
  closesAt: string | null;
}

export interface CreatePublicPollInput {
  title: string;
  description?: string;
  pollOptions: string[];
  closesAt?: string;
  authorName?: string;
}
