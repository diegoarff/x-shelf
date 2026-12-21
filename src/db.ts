import { Database } from "bun:sqlite";
import { getDbPath } from "./paths.ts";
import type {
  ListTweetsFilter,
  ShelfStats,
  Topic,
  TweetMediaItem,
  TweetRecord,
  TweetSource,
  UpsertTweetInput,
} from "./types.ts";

const DEFAULT_COLORS = [
  "#2563EB",
  "#0D9488",
  "#D97706",
  "#7C3AED",
  "#E11D48",
  "#059669",
  "#EA580C",
  "#4F46E5",
];

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "topic";
}

function normalizeHandle(handle: string): string {
  const cleaned = handle.trim().replace(/^@+/, "");
  return cleaned ? `@${cleaned}` : "@unknown";
}

function mergeSources(existing: TweetSource, incoming: "like" | "bookmark"): TweetSource {
  if (existing === "both" || existing === incoming) return existing;
  return "both";
}

function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["*^():]/g, "").trim())
    .filter(Boolean);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t}"*`).join(" AND ");
}

export class ShelfDB {
  readonly db: Database;

  constructor(dbPath: string = getDbPath()) {
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.initSchema();
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tweets (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        author_handle TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '',
        author_avatar TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        quoted_text TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'like' CHECK(source IN ('like', 'bookmark', 'both')),
        created_at TEXT NOT NULL DEFAULT '',
        display_date TEXT NOT NULL DEFAULT '',
        synced_at TEXT NOT NULL,
        media_json TEXT NOT NULL DEFAULT '[]',
        raw_json TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_tweets_created_at ON tweets(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_tweets_source ON tweets(source);
      CREATE INDEX IF NOT EXISTS idx_tweets_archived ON tweets(archived);

      CREATE TABLE IF NOT EXISTS topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#2563EB',
        description TEXT NOT NULL DEFAULT '',
        parent_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tweet_topics (
        tweet_id TEXT NOT NULL REFERENCES tweets(id) ON DELETE CASCADE,
        topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
        assigned_at TEXT NOT NULL,
        assigned_by TEXT NOT NULL DEFAULT 'user',
        PRIMARY KEY (tweet_id, topic_id)
      );

      CREATE INDEX IF NOT EXISTS idx_tweet_topics_topic ON tweet_topics(topic_id);

      CREATE TABLE IF NOT EXISTS sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        fetched_count INTEGER NOT NULL DEFAULT 0,
        added_count INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS tweets_fts USING fts5(
        tweet_id UNINDEXED,
        author_handle,
        author_name,
        text,
        quoted_text,
        note
      );
    `);

    // Migrate existing topics table to add parent_id if absent
    const cols = this.db.query(`PRAGMA table_info(topics)`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "parent_id")) {
      this.db.exec(`ALTER TABLE topics ADD COLUMN parent_id INTEGER REFERENCES topics(id) ON DELETE SET NULL;`);
    }
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_topics_parent ON topics(parent_id);`);
  }

  private syncFtsRow(tweetId: string): void {
    const row = this.db
      .query(
        `SELECT id, author_handle, author_name, text, quoted_text, note FROM tweets WHERE id = ?`
      )
      .get(tweetId) as
      | {
          id: string;
          author_handle: string;
          author_name: string;
          text: string;
          quoted_text: string;
          note: string;
        }
      | null;

    this.db.query(`DELETE FROM tweets_fts WHERE tweet_id = ?`).run(tweetId);
    if (row) {
      this.db
        .query(
          `INSERT INTO tweets_fts (tweet_id, author_handle, author_name, text, quoted_text, note)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          row.id,
          row.author_handle,
          row.author_name,
          row.text,
          row.quoted_text,
          row.note
        );
    }
  }

  upsertTweets(inputs: UpsertTweetInput[]): { added: number; updated: number } {
    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;

    const getExisting = this.db.query(
      `SELECT id, source, text, author_name, author_avatar, quoted_text, created_at, display_date, media_json
       FROM tweets WHERE id = ?`
    );

    const insertStmt = this.db.query(`
      INSERT INTO tweets (
        id, url, author_handle, author_name, author_avatar, text, quoted_text,
        source, created_at, display_date, synced_at, media_json, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateStmt = this.db.query(`
      UPDATE tweets
      SET url = ?, author_handle = ?, author_name = ?, author_avatar = ?,
          text = ?, quoted_text = ?, source = ?, created_at = ?, display_date = ?,
          synced_at = ?, media_json = ?, raw_json = CASE WHEN ? != '' THEN ? ELSE raw_json END
      WHERE id = ?
    `);

    const tx = this.db.transaction((rows: UpsertTweetInput[]) => {
      for (const item of rows) {
        if (!item.id) continue;
        const handle = normalizeHandle(item.authorHandle);
        const existing = getExisting.get(item.id) as {
          id: string;
          source: TweetSource;
          text: string;
          author_name: string;
          author_avatar: string;
          quoted_text: string;
          created_at: string;
          display_date: string;
          media_json: string;
        } | null;

        if (!existing) {
          insertStmt.run(
            item.id,
            item.url,
            handle,
            item.authorName ?? "",
            item.authorAvatar ?? "",
            item.text,
            item.quotedText ?? "",
            item.source,
            item.createdAt ?? "",
            item.displayDate ?? "",
            now,
            JSON.stringify(item.media ?? []),
            item.rawJson ?? ""
          );
          this.syncFtsRow(item.id);
          added++;
        } else {
          const mergedSource = mergeSources(existing.source, item.source);
          const prevMedia = JSON.parse(existing.media_json || "[]") as TweetMediaItem[];
          const mergedMedia = mergeMediaLists(prevMedia, item.media ?? []);
          const nextText = item.text.length >= existing.text.length ? item.text : existing.text;
          const nextName = item.authorName || existing.author_name;
          const nextAvatar = item.authorAvatar || existing.author_avatar;
          const nextQuoted = item.quotedText || existing.quoted_text;
          const nextCreatedAt = item.createdAt || existing.created_at;
          const nextDisplayDate = item.displayDate || existing.display_date;

          updateStmt.run(
            item.url,
            handle,
            nextName,
            nextAvatar,
            nextText,
            nextQuoted,
            mergedSource,
            nextCreatedAt,
            nextDisplayDate,
            now,
            JSON.stringify(mergedMedia),
            item.rawJson ?? "",
            item.rawJson ?? "",
            item.id
          );
          this.syncFtsRow(item.id);
          updated++;
        }
      }
    });

    tx(inputs);
    this.backfillAvatarsByHandle();
    return { added, updated };
  }

  backfillAvatarsByHandle(): number {
    const res = this.db
      .query(
        `UPDATE tweets
         SET author_avatar = (
           SELECT t2.author_avatar
           FROM tweets t2
           WHERE LOWER(t2.author_handle) = LOWER(tweets.author_handle)
             AND t2.author_avatar != ''
           ORDER BY CAST(t2.id AS INTEGER) DESC
           LIMIT 1
         )
         WHERE author_avatar = ''
           AND EXISTS (
             SELECT 1 FROM tweets t2
             WHERE LOWER(t2.author_handle) = LOWER(tweets.author_handle)
               AND t2.author_avatar != ''
           )`
      )
      .run();
    return res.changes;
  }

  getAvatarUrlForHandle(handle: string): string | null {
    const normalized = normalizeHandle(handle);
    const row = this.db
      .query(
        `SELECT author_avatar FROM tweets
         WHERE LOWER(author_handle) = LOWER(?) AND author_avatar != ''
         ORDER BY CAST(id AS INTEGER) DESC LIMIT 1`
      )
      .get(normalized) as { author_avatar: string } | null;
    return row?.author_avatar ?? null;
  }

  removeTweetSource(
    tweetId: string,
    kind: "like" | "bookmark"
  ): { removed: boolean; tweet: TweetRecord | null } {
    const existing = this.getTweet(tweetId);
    if (!existing) return { removed: false, tweet: null };

    if (existing.source === "both") {
      const nextSource: TweetSource = kind === "like" ? "bookmark" : "like";
      this.db
        .query(`UPDATE tweets SET source = ? WHERE id = ?`)
        .run(nextSource, tweetId);
      return { removed: false, tweet: this.getTweet(tweetId) };
    }

    if (existing.source === kind) {
      this.db.query(`DELETE FROM tweets_fts WHERE tweet_id = ?`).run(tweetId);
      this.db.query(`DELETE FROM tweets WHERE id = ?`).run(tweetId);
      return { removed: true, tweet: null };
    }

    return { removed: false, tweet: existing };
  }

  updateTweetMedia(tweetId: string, media: TweetMediaItem[]): void {
    this.db
      .query(`UPDATE tweets SET media_json = ? WHERE id = ?`)
      .run(JSON.stringify(media), tweetId);
  }

  recordSyncRun(params: {
    source: string;
    status: "ok" | "error";
    fetchedCount: number;
    addedCount: number;
    message?: string;
    startedAt: string;
    finishedAt?: string;
  }): void {
    this.db
      .query(
        `INSERT INTO sync_runs (source, status, fetched_count, added_count, message, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.source,
        params.status,
        params.fetchedCount,
        params.addedCount,
        params.message ?? "",
        params.startedAt,
        params.finishedAt ?? new Date().toISOString()
      );
  }

  getStats(): ShelfStats {
    const counts = this.db
      .query(
        `SELECT
          SUM(CASE WHEN archived = 0 THEN 1 ELSE 0 END) AS total,
          SUM(CASE WHEN archived = 0 AND source IN ('like', 'both') THEN 1 ELSE 0 END) AS likes,
          SUM(CASE WHEN archived = 0 AND source IN ('bookmark', 'both') THEN 1 ELSE 0 END) AS bookmarks,
          SUM(CASE WHEN archived = 0 AND NOT EXISTS (SELECT 1 FROM tweet_topics tt WHERE tt.tweet_id = tweets.id) THEN 1 ELSE 0 END) AS untagged,
          SUM(CASE WHEN archived = 0 AND pinned = 1 THEN 1 ELSE 0 END) AS pinned,
          SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END) AS archived
        FROM tweets`
      )
      .get() as Record<string, number | null>;

    const topicRow = this.db.query(`SELECT COUNT(*) AS c FROM topics`).get() as { c: number };
    const syncRow = this.db
      .query(
        `SELECT finished_at, source FROM sync_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1`
      )
      .get() as { finished_at: string; source: string } | null;

    return {
      total: counts.total ?? 0,
      likes: counts.likes ?? 0,
      bookmarks: counts.bookmarks ?? 0,
      untagged: counts.untagged ?? 0,
      pinned: counts.pinned ?? 0,
      archived: counts.archived ?? 0,
      topicCount: topicRow.c ?? 0,
      lastSyncAt: syncRow?.finished_at ?? null,
      lastSyncSource: syncRow?.source ?? null,
    };
  }

  private getDescendantTopicIds(rootId: number): number[] {
    const rows = this.db
      .query(`SELECT id, parent_id FROM topics`)
      .all() as Array<{ id: number; parent_id: number | null }>;
    const childrenByParent = new Map<number, number[]>();
    for (const r of rows) {
      if (r.parent_id !== null) {
        const list = childrenByParent.get(r.parent_id) ?? [];
        list.push(r.id);
        childrenByParent.set(r.parent_id, list);
      }
    }
    const visited = new Set<number>([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const childId of childrenByParent.get(current) ?? []) {
        if (!visited.has(childId)) {
          visited.add(childId);
          queue.push(childId);
        }
      }
    }
    return Array.from(visited);
  }

  listTopics(): Topic[] {
    const rows = this.db
      .query(
        `SELECT id, slug, name, color, description, parent_id, position, created_at
         FROM topics
         ORDER BY position ASC, name COLLATE NOCASE ASC`
      )
      .all() as Array<{
      id: number;
      slug: string;
      name: string;
      color: string;
      description: string;
      parent_id: number | null;
      position: number;
      created_at: string;
    }>;

    const byId = new Map(rows.map((r) => [r.id, r]));
    const childrenByParent = new Map<number, number[]>();
    for (const r of rows) {
      if (r.parent_id !== null && byId.has(r.parent_id)) {
        const list = childrenByParent.get(r.parent_id) ?? [];
        list.push(r.id);
        childrenByParent.set(r.parent_id, list);
      }
    }

    const linkRows = this.db
      .query(
        `SELECT tt.topic_id, tt.tweet_id
         FROM tweet_topics tt
         JOIN tweets tw ON tw.id = tt.tweet_id
         WHERE tw.archived = 0`
      )
      .all() as Array<{ topic_id: number; tweet_id: string }>;

    const directByTopic = new Map<number, Set<string>>();
    for (const l of linkRows) {
      const set = directByTopic.get(l.topic_id) ?? new Set<string>();
      set.add(l.tweet_id);
      directByTopic.set(l.topic_id, set);
    }

    const rolledUpCount = (rootId: number): number => {
      const uniqueTweets = new Set<string>();
      const visited = new Set<number>([rootId]);
      const queue = [rootId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const tid of directByTopic.get(cur) ?? []) {
          uniqueTweets.add(tid);
        }
        for (const childId of childrenByParent.get(cur) ?? []) {
          if (!visited.has(childId)) {
            visited.add(childId);
            queue.push(childId);
          }
        }
      }
      return uniqueTweets.size;
    };

    return rows.map((r) => {
      const parent = r.parent_id !== null ? byId.get(r.parent_id) ?? null : null;
      const directTweetCount = directByTopic.get(r.id)?.size ?? 0;
      return {
        id: r.id,
        slug: r.slug,
        name: r.name,
        color: r.color,
        description: r.description,
        parentId: parent ? parent.id : null,
        parentSlug: parent ? parent.slug : null,
        position: r.position,
        createdAt: r.created_at,
        tweetCount: rolledUpCount(r.id),
        directTweetCount,
      };
    });
  }

  getTopicBySlugOrId(slugOrId: string | number): Topic | null {
    const topics = this.listTopics();
    const key = String(slugOrId).trim().toLowerCase();
    return (
      topics.find(
        (t) =>
          t.slug.toLowerCase() === key ||
          String(t.id) === key ||
          t.name.toLowerCase() === key
      ) ?? null
    );
  }

  createTopic(params: {
    name: string;
    color?: string;
    description?: string;
    slug?: string;
    parent?: string | number | null;
  }): Topic {
    const name = params.name.trim();
    if (!name) throw new Error("Topic name is required");
    const baseSlug = slugify(params.slug || name);
    const existing = this.getTopicBySlugOrId(baseSlug);

    let parentTopic: Topic | null = null;
    if (params.parent !== undefined && params.parent !== null && String(params.parent).trim() !== "" && String(params.parent).trim().toLowerCase() !== "none") {
      parentTopic = this.getTopicBySlugOrId(params.parent);
      if (!parentTopic) throw new Error(`Parent topic not found: ${params.parent}`);
    }

    if (existing) {
      if (parentTopic && existing.parentId !== parentTopic.id) {
        return this.updateTopic(existing.id, { parent: parentTopic.id });
      }
      return existing;
    }

    const countRow = this.db.query(`SELECT COUNT(*) AS c FROM topics`).get() as { c: number };
    const color =
      params.color?.trim() ||
      parentTopic?.color ||
      DEFAULT_COLORS[countRow.c % DEFAULT_COLORS.length]!;
    const now = new Date().toISOString();

    const result = this.db
      .query(
        `INSERT INTO topics (slug, name, color, description, parent_id, position, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        baseSlug,
        name,
        color,
        params.description?.trim() ?? "",
        parentTopic ? parentTopic.id : null,
        countRow.c,
        now
      );

    return this.getTopicBySlugOrId(Number(result.lastInsertRowid))!;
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
    const topic = this.getTopicBySlugOrId(slugOrId);
    if (!topic) throw new Error(`Topic not found: ${slugOrId}`);

    const nextName = patch.name !== undefined ? patch.name.trim() : topic.name;
    if (!nextName) throw new Error("Topic name cannot be empty");
    const nextColor = patch.color !== undefined ? patch.color.trim() : topic.color;
    const nextDesc = patch.description !== undefined ? patch.description.trim() : topic.description;
    const nextPos = patch.position !== undefined ? patch.position : topic.position;

    let nextParentId: number | null = topic.parentId;
    if (patch.parent !== undefined) {
      if (
        patch.parent === null ||
        String(patch.parent).trim() === "" ||
        String(patch.parent).trim().toLowerCase() === "none"
      ) {
        nextParentId = null;
      } else {
        const parentTopic = this.getTopicBySlugOrId(patch.parent);
        if (!parentTopic) throw new Error(`Parent topic not found: ${patch.parent}`);
        if (parentTopic.id === topic.id) {
          throw new Error("A topic cannot be its own parent");
        }
        const descendants = this.getDescendantTopicIds(topic.id);
        if (descendants.includes(parentTopic.id)) {
          throw new Error("Cannot move a topic under one of its own subtopics");
        }
        nextParentId = parentTopic.id;
      }
    }

    this.db
      .query(
        `UPDATE topics SET name = ?, color = ?, description = ?, parent_id = ?, position = ? WHERE id = ?`
      )
      .run(nextName, nextColor, nextDesc, nextParentId, nextPos, topic.id);

    return this.getTopicBySlugOrId(topic.id)!;
  }

  deleteTopic(slugOrId: string | number): boolean {
    const topic = this.getTopicBySlugOrId(slugOrId);
    if (!topic) return false;
    this.db.query(`DELETE FROM topics WHERE id = ?`).run(topic.id);
    return true;
  }

  mergeTopics(fromSlugOrId: string | number, intoSlugOrId: string | number): {
    moved: number;
    target: Topic;
  } {
    const from = this.getTopicBySlugOrId(fromSlugOrId);
    const into = this.getTopicBySlugOrId(intoSlugOrId);
    if (!from) throw new Error(`Source topic not found: ${fromSlugOrId}`);
    if (!into) throw new Error(`Target topic not found: ${intoSlugOrId}`);
    if (from.id === into.id) throw new Error("Cannot merge a topic into itself");

    let moved = 0;
    const tx = this.db.transaction(() => {
      const rows = this.db
        .query(`SELECT tweet_id, assigned_at, assigned_by FROM tweet_topics WHERE topic_id = ?`)
        .all(from.id) as Array<{ tweet_id: string; assigned_at: string; assigned_by: string }>;

      const ins = this.db.query(
        `INSERT OR IGNORE INTO tweet_topics (tweet_id, topic_id, assigned_at, assigned_by)
         VALUES (?, ?, ?, ?)`
      );
      for (const r of rows) {
        const res = ins.run(r.tweet_id, into.id, r.assigned_at, r.assigned_by);
        if (res.changes > 0) moved++;
      }
      this.db
        .query(`UPDATE topics SET parent_id = ? WHERE parent_id = ? AND id != ?`)
        .run(into.id, from.id, into.id);
      this.db.query(`DELETE FROM topics WHERE id = ?`).run(from.id);
    });
    tx();
    return { moved, target: this.getTopicBySlugOrId(into.id)! };
  }

  tagTweets(
    tweetIds: string[],
    topicSlugsOrIds: Array<string | number>,
    assignedBy = "user"
  ): { linked: number } {
    const now = new Date().toISOString();
    const resolvedTopics = topicSlugsOrIds.map((t) => {
      const found = this.getTopicBySlugOrId(t);
      if (!found) throw new Error(`Topic not found: ${t}`);
      return found;
    });

    let linked = 0;
    const ins = this.db.query(
      `INSERT OR IGNORE INTO tweet_topics (tweet_id, topic_id, assigned_at, assigned_by)
       VALUES (?, ?, ?, ?)`
    );
    const existsTweet = this.db.query(`SELECT 1 FROM tweets WHERE id = ?`);

    const tx = this.db.transaction(() => {
      for (const tid of tweetIds) {
        if (!existsTweet.get(tid)) continue;
        for (const topic of resolvedTopics) {
          const res = ins.run(tid, topic.id, now, assignedBy);
          if (res.changes > 0) linked++;
        }
      }
    });
    tx();
    return { linked };
  }

  untagTweets(tweetIds: string[], topicSlugsOrIds: Array<string | number>): { removed: number } {
    const resolvedTopics = topicSlugsOrIds
      .map((t) => this.getTopicBySlugOrId(t))
      .filter((t): t is Topic => t !== null);
    let removed = 0;
    const del = this.db.query(`DELETE FROM tweet_topics WHERE tweet_id = ? AND topic_id = ?`);
    const tx = this.db.transaction(() => {
      for (const tid of tweetIds) {
        for (const topic of resolvedTopics) {
          const res = del.run(tid, topic.id);
          removed += res.changes;
        }
      }
    });
    tx();
    return { removed };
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
    let topicsCreated = 0;
    let linksAdded = 0;
    let processed = 0;
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      for (const item of assignments) {
        const exists = this.db.query(`SELECT 1 FROM tweets WHERE id = ?`).get(item.tweetId);
        if (!exists) continue;
        processed++;

        if (item.replace) {
          this.db.query(`DELETE FROM tweet_topics WHERE tweet_id = ?`).run(item.tweetId);
        }

        for (const topicName of item.topics) {
          const clean = topicName.trim();
          if (!clean) continue;
          let topic = this.getTopicBySlugOrId(clean);
          if (!topic) {
            topic = this.createTopic({ name: clean });
            topicsCreated++;
          }
          const res = this.db
            .query(
              `INSERT OR IGNORE INTO tweet_topics (tweet_id, topic_id, assigned_at, assigned_by)
               VALUES (?, ?, ?, ?)`
            )
            .run(item.tweetId, topic.id, now, assignedBy);
          if (res.changes > 0) linksAdded++;
        }

        if (item.note !== undefined) {
          this.db.query(`UPDATE tweets SET note = ? WHERE id = ?`).run(item.note, item.tweetId);
          this.syncFtsRow(item.tweetId);
        }
      }
    });
    tx();
    return { processed, topicsCreated, linksAdded };
  }

  updateTweet(
    tweetId: string,
    patch: { note?: string; pinned?: boolean; archived?: boolean }
  ): TweetRecord | null {
    const existing = this.getTweet(tweetId);
    if (!existing) return null;

    const note = patch.note !== undefined ? patch.note : existing.note;
    const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned ? 1 : 0;
    const archived =
      patch.archived !== undefined ? (patch.archived ? 1 : 0) : existing.archived ? 1 : 0;

    this.db
      .query(`UPDATE tweets SET note = ?, pinned = ?, archived = ? WHERE id = ?`)
      .run(note, pinned, archived, tweetId);

    if (patch.note !== undefined) {
      this.syncFtsRow(tweetId);
    }
    return this.getTweet(tweetId);
  }

  getTweet(tweetId: string): TweetRecord | null {
    const row = this.db.query(`SELECT * FROM tweets WHERE id = ?`).get(tweetId) as RawTweetRow | null;
    if (!row) return null;
    const topicMap = this.fetchTopicsForTweets([row.id]);
    return hydrateTweetRow(row, topicMap.get(row.id) ?? []);
  }

  listTweets(filter: ListTweetsFilter = {}): { tweets: TweetRecord[]; total: number } {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    const view = filter.view ?? "all";
    if (view === "archived") {
      conditions.push(`t.archived = 1`);
    } else {
      conditions.push(`t.archived = 0`);
    }

    if (view === "likes") {
      conditions.push(`t.source IN ('like', 'both')`);
    } else if (view === "bookmarks") {
      conditions.push(`t.source IN ('bookmark', 'both')`);
    } else if (view === "pinned") {
      conditions.push(`t.pinned = 1`);
    } else if (view === "untagged") {
      conditions.push(`NOT EXISTS (SELECT 1 FROM tweet_topics tt WHERE tt.tweet_id = t.id)`);
    }

    if (filter.topic) {
      const topic = this.getTopicBySlugOrId(filter.topic);
      if (!topic) {
        return { tweets: [], total: 0 };
      }
      const topicIds = filter.directOnly ? [topic.id] : this.getDescendantTopicIds(topic.id);
      const placeholders = topicIds.map(() => "?").join(",");
      conditions.push(
        `EXISTS (SELECT 1 FROM tweet_topics tt WHERE tt.tweet_id = t.id AND tt.topic_id IN (${placeholders}))`
      );
      params.push(...topicIds);
    }

    if (filter.q && filter.q.trim()) {
      const fts = sanitizeFtsQuery(filter.q);
      if (fts) {
        conditions.push(
          `(t.id IN (SELECT tweet_id FROM tweets_fts WHERE tweets_fts MATCH ?) OR LOWER(t.author_handle) LIKE ?)`
        );
        params.push(fts, `%${filter.q.trim().toLowerCase()}%`);
      }
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const totalRow = this.db
      .query(`SELECT COUNT(*) AS c FROM tweets t ${where}`)
      .get(...params) as { c: number };

    let orderBy = `t.pinned DESC, CAST(t.id AS INTEGER) DESC`;
    if (filter.sort === "oldest") {
      orderBy = `CAST(t.id AS INTEGER) ASC`;
    } else if (filter.sort === "author") {
      orderBy = `t.author_handle COLLATE NOCASE ASC, CAST(t.id AS INTEGER) DESC`;
    } else if (filter.sort === "untagged_first") {
      orderBy = `(SELECT COUNT(*) FROM tweet_topics tt WHERE tt.tweet_id = t.id) ASC, CAST(t.id AS INTEGER) DESC`;
    }

    const limit = Math.min(Math.max(filter.limit ?? 60, 1), 500);
    const offset = Math.max(filter.offset ?? 0, 0);

    const rows = this.db
      .query(`SELECT t.* FROM tweets t ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as RawTweetRow[];

    const topicMap = this.fetchTopicsForTweets(rows.map((r) => r.id));
    const tweets = rows.map((r) => hydrateTweetRow(r, topicMap.get(r.id) ?? []));
    return { tweets, total: totalRow.c };
  }

  private fetchTopicsForTweets(
    tweetIds: string[]
  ): Map<
    string,
    Array<{
      id: number;
      slug: string;
      name: string;
      color: string;
      parentId: number | null;
      parentSlug: string | null;
    }>
  > {
    const map = new Map<
      string,
      Array<{
        id: number;
        slug: string;
        name: string;
        color: string;
        parentId: number | null;
        parentSlug: string | null;
      }>
    >();
    if (tweetIds.length === 0) return map;

    const placeholders = tweetIds.map(() => "?").join(",");
    const rows = this.db
      .query(
        `SELECT tt.tweet_id, t.id, t.slug, t.name, t.color, t.parent_id, p.slug AS parent_slug
         FROM tweet_topics tt
         JOIN topics t ON t.id = tt.topic_id
         LEFT JOIN topics p ON p.id = t.parent_id
         WHERE tt.tweet_id IN (${placeholders})
         ORDER BY t.parent_id IS NOT NULL ASC, t.position ASC, t.name COLLATE NOCASE ASC`
      )
      .all(...tweetIds) as Array<{
      tweet_id: string;
      id: number;
      slug: string;
      name: string;
      color: string;
      parent_id: number | null;
      parent_slug: string | null;
    }>;

    for (const r of rows) {
      const list = map.get(r.tweet_id) ?? [];
      list.push({
        id: r.id,
        slug: r.slug,
        name: r.name,
        color: r.color,
        parentId: r.parent_id,
        parentSlug: r.parent_slug,
      });
      map.set(r.tweet_id, list);
    }
    return map;
  }
}

interface RawTweetRow {
  id: string;
  url: string;
  author_handle: string;
  author_name: string;
  author_avatar: string;
  text: string;
  quoted_text: string;
  source: TweetSource;
  created_at: string;
  display_date: string;
  synced_at: string;
  media_json: string;
  note: string;
  pinned: number;
  archived: number;
}

function hydrateTweetRow(
  row: RawTweetRow,
  topics: Array<{
    id: number;
    slug: string;
    name: string;
    color: string;
    parentId: number | null;
    parentSlug: string | null;
  }>
): TweetRecord {
  let media: TweetMediaItem[] = [];
  try {
    media = JSON.parse(row.media_json || "[]") as TweetMediaItem[];
  } catch {
    media = [];
  }
  return {
    id: row.id,
    url: row.url,
    authorHandle: row.author_handle,
    authorName: row.author_name,
    authorAvatar: row.author_avatar,
    text: row.text,
    quotedText: row.quoted_text,
    source: row.source,
    createdAt: row.created_at,
    displayDate: row.display_date,
    syncedAt: row.synced_at,
    media,
    note: row.note,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    topics,
  };
}

function mergeMediaLists(
  existing: TweetMediaItem[],
  incoming: TweetMediaItem[]
): TweetMediaItem[] {
  const byUrl = new Map<string, TweetMediaItem>();
  for (const m of existing) {
    byUrl.set(m.url, { ...m });
  }
  for (const m of incoming) {
    const prev = byUrl.get(m.url);
    if (prev) {
      byUrl.set(m.url, {
        ...prev,
        ...m,
        localFile: prev.localFile || m.localFile,
      });
    } else {
      byUrl.set(m.url, { ...m });
    }
  }
  return Array.from(byUrl.values());
}
