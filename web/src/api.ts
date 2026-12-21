import type { ShelfConfig, ShelfStats, Topic, TweetRecord } from "../../src/types.ts";

export interface SyncStatusResponse {
  twitterCli: {
    installed: boolean;
    authenticated: boolean;
    screenName: string | null;
    hasEnvCredentials: boolean;
    detail: string;
  };
  config: ShelfConfig;
}

export interface SyncRunResponse {
  ok: boolean;
  source: string;
  fetched: number;
  added: number;
  updated: number;
  cachedMedia: number;
  error?: string;
  authHint?: string;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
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
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.offset) qs.set("offset", String(params.offset));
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
