import type {
  ShelfConfig,
  ShelfStats,
  Topic,
  TweetRecord,
  TwitterCliStatus,
  SyncResult,
} from "../../src/core/types.ts";

export interface SyncStatusResponse {
  twitterCli: TwitterCliStatus;
  config: ShelfConfig;
}

export type SyncRunResponse = SyncResult;

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(url, {
    ...init,
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getStats: () => req<{ stats: ShelfStats; config: ShelfConfig }>("/api/stats"),
  getTopics: () => req<{ topics: Topic[] }>("/api/topics"),
  createTopic: (body: { name: string; color?: string; description?: string; parent?: string | null }) =>
    req<Topic>("/api/topics", { method: "POST", body: JSON.stringify(body) }),
  updateTopic: (
    slug: string,
    body: { name?: string; color?: string; description?: string; parent?: string | null }
  ) =>
    req<Topic>(`/api/topics/${encodeURIComponent(slug)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteTopic: (slug: string) =>
    req<{ ok: boolean }>(`/api/topics/${encodeURIComponent(slug)}`, {
      method: "DELETE",
    }),
  listTweets: (params: {
    view?: string;
    topic?: string;
    directOnly?: boolean;
    q?: string;
    sort?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.view) qs.set("view", params.view);
    if (params.topic) qs.set("topic", params.topic);
    if (params.directOnly) qs.set("direct", "true");
    if (params.q) qs.set("q", params.q);
    if (params.sort) qs.set("sort", params.sort);
    if (params.limit !== undefined) qs.set("limit", String(params.limit));
    if (params.offset !== undefined && params.offset > 0) qs.set("offset", String(params.offset));
    return req<{ tweets: TweetRecord[]; total: number }>(`/api/tweets?${qs.toString()}`);
  },
  updateTweet: (
    id: string,
    body: { note?: string; pinned?: boolean; archived?: boolean }
  ) =>
    req<TweetRecord>(`/api/tweets/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  updateTweetTopics: (id: string, body: { add?: string[]; remove?: string[] }) =>
    req<TweetRecord>(`/api/tweets/${encodeURIComponent(id)}/topics`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  batchTagTweets: (body: { tweetIds: string[]; add?: string[]; remove?: string[] }) =>
    req<{ ok: boolean; linked: number; removed: number }>("/api/tweets/batch-tag", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  unlikeTweet: (id: string) =>
    req<{ ok: boolean; action: "unlike"; removed: boolean; tweet: TweetRecord | null }>(
      `/api/tweets/${encodeURIComponent(id)}/unlike`,
      { method: "POST" }
    ),
  unbookmarkTweet: (id: string) =>
    req<{ ok: boolean; action: "unbookmark"; removed: boolean; tweet: TweetRecord | null }>(
      `/api/tweets/${encodeURIComponent(id)}/unbookmark`,
      { method: "POST" }
    ),
  batchRemoveFromX: (body: { tweetIds: string[]; action?: "unlike" | "unbookmark" | "both" }) =>
    req<{
      ok: boolean;
      processed: number;
      removed: number;
      downgraded: number;
      errors: Array<{ id: string; error: string }>;
    }>("/api/tweets/batch-remove", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getSyncStatus: () => req<SyncStatusResponse>("/api/sync/status"),
  runSync: (body: { source?: "all" | "likes" | "bookmarks"; max?: number; screenName?: string }) =>
    req<SyncRunResponse>("/api/sync", { method: "POST", body: JSON.stringify(body) }),
  saveAuth: (body: { screenName?: string; authToken?: string; ct0?: string }) =>
    req<{ ok: boolean } & SyncStatusResponse>("/api/auth", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
