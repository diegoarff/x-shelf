import { join } from "node:path";
import type { ShelfDB } from "./db.ts";
import { toCompactTweet } from "./db.ts";
import { ShelfError } from "./errors.ts";
import { getMediaDir, loadConfig, saveAuthEnv, saveConfig } from "./paths.ts";
import {
  cachePendingMedia,
  checkTwitterCliStatus,
  importFromJsonFile,
  syncFromTwitterCli,
  unbookmarkTweetOnX,
  unlikeTweetOnX,
} from "./sync.ts";
import type {
  CompactTweetRecord,
  ListTweetsFilter,
  ShelfChangeEvent,
  ShelfConfig,
  ShelfStats,
  SyncResult,
  Topic,
  TweetRecord,
  TwitterCliStatus,
} from "./types.ts";

export type ChangeListener = (event: ShelfChangeEvent) => void;

export interface RemoteActions {
  unlike(tweetId: string): Promise<{ ok: boolean; error?: string }>;
  unbookmark(tweetId: string): Promise<{ ok: boolean; error?: string }>;
}

const DEFAULT_REMOTE_ACTIONS: RemoteActions = {
  unlike: unlikeTweetOnX,
  unbookmark: unbookmarkTweetOnX,
};

/**
 * Single domain service shared by HTTP, CLI, MCP, and Code Mode.
 * Owns mutations, X write-through orchestration, and local change notifications.
 */
export class ShelfService {
  readonly db: ShelfDB;
  private readonly remote: RemoteActions;
  private readonly listeners = new Set<ChangeListener>();
  private version = 1;

  constructor(db: ShelfDB, remote: RemoteActions = DEFAULT_REMOTE_ACTIONS) {
    this.db = db;
    this.remote = remote;
  }

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emitChange(reason: string): ShelfChangeEvent {
    this.version++;
    const event: ShelfChangeEvent = {
      type: "changed",
      reason,
      version: this.version,
      at: new Date().toISOString(),
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Ignore individual subscriber errors.
      }
    }
    return event;
  }

  getStats(): { stats: ShelfStats; config: ShelfConfig } {
    return { stats: this.db.getStats(), config: loadConfig() };
  }

  listTopics(): Topic[] {
    return this.db.listTopics();
  }

  getTopic(slugOrId: string | number): Topic {
    const topic = this.db.getTopicBySlugOrId(slugOrId);
    if (!topic) throw new ShelfError("NOT_FOUND", `Topic not found: ${slugOrId}`);
    return topic;
  }

  createTopic(input: {
    name: string;
    color?: string;
    description?: string;
    slug?: string;
    parent?: string | number | null;
  }): Topic {
    const topic = this.db.createTopic(input);
    this.emitChange("topic:create");
    return topic;
  }

  updateTopic(
    slugOrId: string | number,
    patch: {
      name?: string;
      color?: string;
      description?: string;
      position?: number;
      parent?: string | number | null;
    }
  ): Topic {
    const topic = this.db.updateTopic(slugOrId, patch);
    this.emitChange("topic:update");
    return topic;
  }

  deleteTopic(slugOrId: string | number): boolean {
    const deleted = this.db.deleteTopic(slugOrId);
    if (deleted) this.emitChange("topic:delete");
    return deleted;
  }

  mergeTopics(from: string | number, into: string | number): { moved: number; target: Topic } {
    const result = this.db.mergeTopics(from, into);
    this.emitChange("topic:merge");
    return result;
  }

  listTweets(
    filter: ListTweetsFilter & { compact?: boolean } = {}
  ): { tweets: TweetRecord[] | CompactTweetRecord[]; total: number } {
    const res = this.db.listTweets(filter);
    if (filter.compact) {
      return { tweets: res.tweets.map(toCompactTweet), total: res.total };
    }
    return res;
  }

  getTweet(id: string, opts: { withAbsolutePaths?: boolean } = {}): TweetRecord {
    const tweet = this.db.getTweet(id);
    if (!tweet) {
      throw new ShelfError("NOT_FOUND", `Tweet not found: ${id}`);
    }
    if (!opts.withAbsolutePaths) return tweet;
    const mediaDir = getMediaDir();
    return {
      ...tweet,
      media: tweet.media.map((m) => ({
        ...m,
        absolutePath: m.localFile ? join(mediaDir, m.localFile) : undefined,
      })),
    };
  }

  updateTweet(
    id: string,
    patch: { note?: string; pinned?: boolean; archived?: boolean }
  ): TweetRecord {
    const updated = this.db.updateTweet(id, patch);
    if (!updated) throw new ShelfError("NOT_FOUND", `Tweet not found: ${id}`);
    this.emitChange("tweet:update");
    return updated;
  }

  updateTweetTopics(
    id: string,
    input: { add?: string[]; remove?: string[] },
    assignedBy = "user"
  ): TweetRecord {
    const existing = this.db.getTweet(id);
    if (!existing) throw new ShelfError("NOT_FOUND", `Tweet not found: ${id}`);
    if (input.add?.length) this.db.tagTweets([id], input.add, assignedBy);
    if (input.remove?.length) this.db.untagTweets([id], input.remove);
    this.emitChange("tweet:topics");
    return this.db.getTweet(id)!;
  }

  tagTweets(
    tweetIds: string[],
    topics: Array<string | number>,
    assignedBy = "agent"
  ): { linked: number } {
    const res = this.db.tagTweets(tweetIds, topics, assignedBy);
    if (res.linked > 0) this.emitChange("tweet:tag");
    return res;
  }

  untagTweets(tweetIds: string[], topics: Array<string | number>): { removed: number } {
    const res = this.db.untagTweets(tweetIds, topics);
    if (res.removed > 0) this.emitChange("tweet:untag");
    return res;
  }

  assignBatch(
    assignments: Array<{
      tweetId: string;
      topics: string[];
      note?: string;
      replace?: boolean;
    }>,
    assignedBy = "agent"
  ): { processed: number; topicsCreated: number; linksAdded: number } {
    const res = this.db.assignBatch(assignments, assignedBy);
    if (res.processed > 0) this.emitChange("tweet:batch-assign");
    return res;
  }

  async unlikeTweet(id: string): Promise<{ ok: true; action: "unlike"; removed: boolean; tweet: TweetRecord | null }> {
    const existing = this.db.getTweet(id);
    if (!existing) throw new ShelfError("NOT_FOUND", `Tweet not found: ${id}`);
    const remoteRes = await this.remote.unlike(id);
    if (!remoteRes.ok) {
      throw new ShelfError("UPSTREAM_ERROR", remoteRes.error || "Failed to unlike on X");
    }
    const local = this.db.removeTweetSource(id, "like");
    this.emitChange("tweet:unlike");
    return { ok: true, action: "unlike", ...local };
  }

  async unbookmarkTweet(
    id: string
  ): Promise<{ ok: true; action: "unbookmark"; removed: boolean; tweet: TweetRecord | null }> {
    const existing = this.db.getTweet(id);
    if (!existing) throw new ShelfError("NOT_FOUND", `Tweet not found: ${id}`);
    const remoteRes = await this.remote.unbookmark(id);
    if (!remoteRes.ok) {
      throw new ShelfError("UPSTREAM_ERROR", remoteRes.error || "Failed to unbookmark on X");
    }
    const local = this.db.removeTweetSource(id, "bookmark");
    this.emitChange("tweet:unbookmark");
    return { ok: true, action: "unbookmark", ...local };
  }

  async batchRemoveFromX(
    tweetIds: string[],
    action: "unlike" | "unbookmark" | "both" = "both"
  ): Promise<{
    ok: boolean;
    processed: number;
    removed: number;
    downgraded: number;
    errors: Array<{ id: string; error: string }>;
  }> {
    let processed = 0;
    let removed = 0;
    let downgraded = 0;
    const errors: Array<{ id: string; error: string }> = [];

    for (const id of tweetIds) {
      const tweet = this.db.getTweet(id);
      if (!tweet) continue;
      const doUnlike =
        (action === "unlike" || action === "both") &&
        (tweet.source === "like" || tweet.source === "both");
      const doUnbookmark =
        (action === "unbookmark" || action === "both") &&
        (tweet.source === "bookmark" || tweet.source === "both");

      let hadError = false;
      if (doUnlike) {
        const r = await this.remote.unlike(id);
        if (!r.ok) {
          errors.push({ id, error: r.error || "Failed to unlike" });
          hadError = true;
        } else {
          const lr = this.db.removeTweetSource(id, "like");
          if (lr.removed) removed++;
          else downgraded++;
        }
      }
      if (doUnbookmark) {
        const r = await this.remote.unbookmark(id);
        if (!r.ok) {
          errors.push({ id, error: r.error || "Failed to unbookmark" });
          hadError = true;
        } else {
          const lr = this.db.removeTweetSource(id, "bookmark");
          if (lr.removed) removed++;
          else downgraded++;
        }
      }
      if (!hadError && (doUnlike || doUnbookmark)) processed++;
    }

    if (processed > 0) this.emitChange("tweet:batch-remove");
    return { ok: errors.length === 0, processed, removed, downgraded, errors };
  }

  async getSyncStatus(): Promise<{ twitterCli: TwitterCliStatus; config: ShelfConfig }> {
    const twitterCli = await checkTwitterCliStatus();
    return { twitterCli, config: loadConfig() };
  }

  async saveAuth(input: {
    screenName?: string;
    authToken?: string;
    ct0?: string;
    cookieString?: string;
  }): Promise<{ ok: true; twitterCli: TwitterCliStatus; config: ShelfConfig }> {
    if (input.screenName?.trim()) {
      saveConfig({ screenName: input.screenName.trim().replace(/^@+/, "") });
    }
    if (input.authToken?.trim() || input.ct0?.trim() || input.cookieString?.trim()) {
      saveAuthEnv({
        TWITTER_AUTH_TOKEN: input.authToken,
        TWITTER_CT0: input.ct0,
        TWITTER_COOKIE_STRING: input.cookieString,
      });
    }
    const status = await this.getSyncStatus();
    this.emitChange("auth:update");
    return { ok: true, ...status };
  }

  async runSync(opts: {
    source?: "all" | "likes" | "bookmarks";
    max?: number;
    screenName?: string;
    cacheMedia?: boolean;
  }): Promise<SyncResult> {
    if (opts.screenName?.trim()) {
      saveConfig({ screenName: opts.screenName.trim().replace(/^@+/, "") });
    }
    const result = await syncFromTwitterCli(this.db, opts);
    if (result.ok) this.emitChange("sync:complete");
    return result;
  }

  async importJson(
    filePath: string,
    opts: { source?: "like" | "bookmark"; cacheMedia?: boolean; mediaLimit?: number }
  ): Promise<SyncResult> {
    const result = await importFromJsonFile(this.db, filePath, opts);
    if (result.ok) this.emitChange("import:complete");
    return result;
  }

  async cacheMedia(limit = 50): Promise<{ downloaded: number }> {
    const downloaded = await cachePendingMedia(this.db, limit);
    if (downloaded > 0) this.emitChange("media:cached");
    return { downloaded };
  }
}
