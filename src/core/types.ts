export type TweetSource = "like" | "bookmark" | "both";
export type TweetView = "all" | "untagged" | "likes" | "bookmarks" | "pinned" | "archived";
export type TweetSort = "newest" | "oldest" | "author" | "untagged_first";

export interface TweetMediaItem {
  type: "photo" | "video" | "animated_gif";
  url: string;
  posterUrl?: string;
  localFile?: string;
  altText?: string;
  width?: number;
  height?: number;
  absolutePath?: string;
}

export interface TweetTopicRef {
  id: number;
  slug: string;
  name: string;
  color: string;
  parentId: number | null;
  parentSlug: string | null;
}

export interface Topic {
  id: number;
  slug: string;
  name: string;
  color: string;
  description: string;
  parentId: number | null;
  parentSlug: string | null;
  position: number;
  createdAt: string;
  tweetCount: number;
  directTweetCount: number;
}

export interface TweetRecord {
  id: string;
  url: string;
  authorHandle: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  quotedText: string;
  source: TweetSource;
  createdAt: string;
  displayDate: string;
  syncedAt: string;
  media: TweetMediaItem[];
  note: string;
  pinned: boolean;
  archived: boolean;
  topics: TweetTopicRef[];
}

export interface CompactTweetRecord {
  id: string;
  author: string;
  date: string;
  source: TweetSource;
  pinned: boolean;
  topics: string[];
  text: string;
  note?: string;
  mediaCount: number;
}

export interface ShelfStats {
  total: number;
  likes: number;
  bookmarks: number;
  untagged: number;
  pinned: number;
  archived: number;
  topicCount: number;
  lastSyncAt: string | null;
  lastSyncSource: string | null;
}

export interface UpsertTweetInput {
  id: string;
  url: string;
  authorHandle: string;
  authorName?: string;
  authorAvatar?: string;
  text: string;
  quotedText?: string;
  source: "like" | "bookmark";
  createdAt?: string;
  displayDate?: string;
  media?: TweetMediaItem[];
  rawJson?: string;
}

export interface ListTweetsFilter {
  view?: TweetView;
  topic?: string;
  directOnly?: boolean;
  q?: string;
  sort?: TweetSort;
  limit?: number;
  offset?: number;
}

export interface ShelfConfig {
  screenName: string;
}

export interface TwitterCliStatus {
  installed: boolean;
  authenticated: boolean;
  screenName: string | null;
  hasEnvCredentials: boolean;
  detail: string;
}

export interface SyncResult {
  ok: boolean;
  source: string;
  fetched: number;
  added: number;
  updated: number;
  cachedMedia: number;
  error?: string;
  authHint?: string;
}

export interface ShelfChangeEvent {
  type: "changed";
  reason: string;
  version: number;
  at: string;
}
