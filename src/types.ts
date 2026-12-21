export type TweetSource = "like" | "bookmark" | "both";

export interface TweetMediaItem {
  type: "photo" | "video" | "animated_gif";
  url: string;
  posterUrl?: string;
  localFile?: string;
  altText?: string;
  width?: number;
  height?: number;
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
  topics: Array<{
    id: number;
    slug: string;
    name: string;
    color: string;
    parentId: number | null;
    parentSlug: string | null;
  }>;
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
  view?: "all" | "untagged" | "likes" | "bookmarks" | "pinned" | "archived";
  topic?: string;
  directOnly?: boolean;
  q?: string;
  sort?: "newest" | "oldest" | "author" | "untagged_first";
  limit?: number;
  offset?: number;
}

export interface ShelfConfig {
  screenName: string;
}
