import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHttpServer } from "../src/adapters/http.ts";
import { handleMcpRequest } from "../src/adapters/mcp.ts";
import { executeShelfScript } from "../src/core/codemode.ts";
import { ShelfDB } from "../src/core/db.ts";
import { LATEST_SCHEMA_VERSION } from "../src/core/migrations.ts";
import { ShelfService } from "../src/core/service.ts";
import { normalizeTwitterCliTweet } from "../src/core/sync.ts";

const tempDirs: string[] = [];

function createTempShelf(): { db: ShelfDB; service: ShelfService; dir: string; dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "xshelf-test-"));
  tempDirs.push(dir);
  const dbPath = join(dir, "xshelf.db");
  const db = new ShelfDB(dbPath);
  const service = new ShelfService(db, {
    unlike: async () => ({ ok: true }),
    unbookmark: async () => ({ ok: true }),
  });
  return { db, service, dir, dbPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ShelfDB & Migrations", () => {
  test("upserts tweets, merges like + bookmark into both, and maintains FTS5 via triggers", () => {
    const { db } = createTempShelf();
    expect(db.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(db.quickCheck()).toBe("ok");

    const res1 = db.upsertTweets([
      {
        id: "1001",
        url: "https://x.com/ivanboroja/status/1001",
        authorHandle: "@ivanboroja",
        authorName: "Ivan",
        text: "Daily briefing dashboard for agentic workflows",
        source: "like",
        displayDate: "Sep 19",
      },
      {
        id: "1002",
        url: "https://x.com/rhyshanak/status/1002",
        authorHandle: "rhyshanak",
        text: "Introducing yoji minimal agentic workspace",
        source: "bookmark",
        displayDate: "Nov 30",
      },
    ]);
    expect(res1.added).toBe(2);

    const res2 = db.upsertTweets([
      {
        id: "1001",
        url: "https://x.com/ivanboroja/status/1001",
        authorHandle: "@ivanboroja",
        text: "Daily briefing dashboard for agentic workflows",
        source: "bookmark",
      },
    ]);
    expect(res2.added).toBe(0);
    expect(res2.updated).toBe(1);
    expect(db.getTweet("1001")?.source).toBe("both");

    // FTS5 trigger indexed initial insert and reflects note updates + deletions automatically
    expect(db.listTweets({ q: "briefing" }).total).toBe(1);
    db.updateTweet("1002", { note: "obsidian-killer workspace" });
    expect(db.listTweets({ q: "obsidian" }).total).toBe(1);

    db.removeTweetSource("1002", "bookmark");
    expect(db.listTweets({ q: "obsidian" }).total).toBe(0);

    const stats = db.getStats();
    expect(stats.total).toBe(1);
    expect(stats.likes).toBe(1);
    expect(stats.bookmarks).toBe(1);
    db.close();
  });

  test("migrates a legacy v0 database to latest schema without losing rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "xshelf-legacy-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "legacy.db");

    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE tweets (
        id TEXT PRIMARY KEY, url TEXT NOT NULL, author_handle TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '', author_avatar TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '', quoted_text TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'like', created_at TEXT NOT NULL DEFAULT '',
        display_date TEXT NOT NULL DEFAULT '', synced_at TEXT NOT NULL,
        media_json TEXT NOT NULL DEFAULT '[]', raw_json TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#2563EB',
        description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE tweet_topics (
        tweet_id TEXT NOT NULL, topic_id INTEGER NOT NULL,
        assigned_at TEXT NOT NULL, assigned_by TEXT NOT NULL DEFAULT 'user',
        PRIMARY KEY (tweet_id, topic_id)
      );
      CREATE TABLE sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, status TEXT NOT NULL,
        fetched_count INTEGER NOT NULL DEFAULT 0, added_count INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, finished_at TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE tweets_fts USING fts5(tweet_id UNINDEXED, author_handle, author_name, text, quoted_text, note);
      INSERT INTO tweets (id, url, author_handle, text, synced_at)
      VALUES ('9001', 'https://x.com/a/status/9001', '@a', 'Legacy dithering post', '2026-01-01T00:00:00Z');
      INSERT INTO topics (slug, name, created_at) VALUES ('design', 'Design', '2026-01-01T00:00:00Z');
    `);
    raw.close();

    const db = new ShelfDB(dbPath);
    expect(db.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(db.listTweets({ q: "dithering" }).total).toBe(1);
    const child = db.createTopic({ name: "Dithering", parent: "design" });
    expect(child.parentSlug).toBe("design");
    db.close();
  });

  test("manages nested subtopics with rolled-up counts, cycle protection, and merging", () => {
    const { db } = createTempShelf();
    db.upsertTweets([
      { id: "4001", url: "https://x.com/a/status/4001", authorHandle: "@a", text: "Material 3 Expressive blur", source: "like" },
      { id: "4002", url: "https://x.com/b/status/4002", authorHandle: "@b", text: "Ordered dithering shader", source: "like" },
      { id: "4003", url: "https://x.com/c/status/4003", authorHandle: "@c", text: "General typography notes", source: "like" },
    ]);

    const design = db.createTopic({ name: "Design", color: "#E11D48" });
    const m3 = db.createTopic({ name: "Material 3 Expressive", parent: design.slug });
    const dither = db.createTopic({ name: "Dithering", parent: design.slug });

    expect(m3.parentSlug).toBe("design");
    expect(m3.color).toBe("#E11D48");

    db.tagTweets(["4001"], [m3.slug]);
    db.tagTweets(["4002"], [dither.slug, design.slug]);
    db.tagTweets(["4003"], [design.slug]);

    expect(db.getTopicBySlugOrId("design")?.tweetCount).toBe(3);
    expect(db.getTopicBySlugOrId("design")?.directTweetCount).toBe(2);
    expect(db.listTweets({ topic: "design" }).total).toBe(3);
    expect(db.listTweets({ topic: "design", directOnly: true }).total).toBe(2);
    expect(db.listTweets({ topic: "material-3-expressive" }).total).toBe(1);

    expect(() => db.updateTopic("design", { parent: "dithering" })).toThrow();
    expect(() => db.updateTopic("design", { parent: "design" })).toThrow();

    const merged = db.mergeTopics("dithering", "material-3-expressive");
    expect(merged.moved).toBe(1);
    expect(db.listTweets({ topic: "material-3-expressive" }).total).toBe(2);
    db.close();
  });

  test("backfills avatars by handle and downgrades/deletes sources cleanly", () => {
    const { db } = createTempShelf();
    db.upsertTweets([
      { id: "5001", url: "https://x.com/alice/status/5001", authorHandle: "@alice", authorAvatar: "", text: "Old", source: "like" },
      { id: "5002", url: "https://x.com/alice/status/5002", authorHandle: "@alice", authorAvatar: "https://pbs.twimg.com/profile_images/1/pic_bigger.jpg", text: "New", source: "like" },
    ]);
    expect(db.getTweet("5001")?.authorAvatar).toBe("https://pbs.twimg.com/profile_images/1/pic_bigger.jpg");

    db.upsertTweets([
      { id: "5002", url: "https://x.com/alice/status/5002", authorHandle: "@alice", text: "New", source: "bookmark" },
    ]);
    const r1 = db.removeTweetSource("5002", "like");
    expect(r1.removed).toBe(false);
    expect(r1.tweet?.source).toBe("bookmark");

    const r2 = db.removeTweetSource("5002", "bookmark");
    expect(r2.removed).toBe(true);
    expect(db.getTweet("5002")).toBeNull();
    db.close();
  });
});

describe("Code Mode Sandbox", () => {
  test("executes multi-step scripts, isolates host globals, supports SAVEPOINT dryRun, and enforces output budget", async () => {
    const { db, service } = createTempShelf();
    db.upsertTweets([
      { id: "6001", url: "https://x.com/a/status/6001", authorHandle: "@a", text: "Material 3 Expressive cards", source: "like" },
      { id: "6002", url: "https://x.com/b/status/6002", authorHandle: "@b", text: "Ordered dithering WebGL", source: "like" },
    ]);

    // 1. Host globals are isolated
    const iso = await executeShelfScript(service, {
      code: `return {
        hasProcess: typeof process,
        hasBun: typeof Bun,
        hasFetch: typeof fetch,
        hasRequire: typeof require,
      };`,
    });
    expect(iso.result).toEqual({
      hasProcess: "undefined",
      hasBun: "undefined",
      hasFetch: "undefined",
      hasRequire: "undefined",
    });

    // 2. dryRun runs inside SAVEPOINT and rolls back cleanly
    const dry = await executeShelfScript(service, {
      dryRun: true,
      code: `
        const d = shelf.topics.create({ name: "Design" });
        const { tweets } = shelf.tweets.list({ view: "untagged", compact: true });
        shelf.tweets.tag(tweets.map(t => t.id), [d.slug]);
        return { taggedInDryRun: shelf.stats().stats.untagged };
      `,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.result).toEqual({ taggedInDryRun: 0 });
    // Rolled back — DB still has 0 topics and 2 untagged tweets
    expect(db.listTopics().length).toBe(0);
    expect(db.getStats().untagged).toBe(2);

    // 3. Real execution commits cleanly
    const live = await executeShelfScript(service, {
      code: `
        const d = shelf.topics.create({ name: "Design" });
        const { tweets } = shelf.tweets.list({ view: "untagged", compact: true });
        return shelf.tweets.tag(tweets.map(t => t.id), [d.slug]);
      `,
    });
    expect(live.result).toEqual({ linked: 2 });
    expect(db.getStats().untagged).toBe(0);

    // 4. dryRun blocks external X mutations
    await expect(
      executeShelfScript(service, {
        dryRun: true,
        code: `return await shelf.tweets.unlike(["6001"]);`,
      })
    ).rejects.toThrow(/blocked in dryRun/);

    // 5. Output budget truncates oversized payloads safely
    const capped = await executeShelfScript(service, {
      maxOutputChars: 500,
      code: `return { big: "x".repeat(5000) };`,
    });
    expect(capped.truncated).toBe(true);
    db.close();
  });
});

describe("MCP 2025-11-25 (Code Mode & Resources)", () => {
  test("advertises 3-tool Code Mode pack by default, full pack with --full, structuredContent, and resources", async () => {
    const { db, service } = createTempShelf();
    db.upsertTweets([
      { id: "7001", url: "https://x.com/test/status/7001", authorHandle: "@test", text: "MCP Code Mode test", source: "like" },
    ]);

    const init = await handleMcpRequest(service, { id: 1, method: "initialize" });
    const initRes = init?.result as { instructions: string; capabilities: Record<string, unknown> };
    expect(initRes.instructions).toContain("shelf_execute");

    // Default Code Mode lists only 3 packed tools with annotations + outputSchema
    const listDefault = await handleMcpRequest(service, { id: 2, method: "tools/list" });
    const defaultTools =
      (listDefault?.result as { tools: Array<{ name: string; annotations: unknown; outputSchema: unknown }> } | undefined)
        ?.tools ?? [];
    expect(defaultTools.map((t) => t.name)).toEqual(["shelf_info", "shelf_execute", "shelf_describe"]);
    expect(defaultTools[0]?.annotations).toBeDefined();
    expect(defaultTools[0]?.outputSchema).toBeDefined();

    // Full mode exposes all tools
    const listFull = await handleMcpRequest(service, { id: 3, method: "tools/list" }, { fullTools: true });
    const fullTools = (listFull?.result as { tools: Array<{ name: string }> } | undefined)?.tools ?? [];
    expect(fullTools.length).toBeGreaterThanOrEqual(15);

    // Unlisted direct tool remains callable in Code Mode and returns structuredContent
    const directCall = await handleMcpRequest(service, {
      id: 4,
      method: "tools/call",
      params: { name: "list_tweets", arguments: { compact: true } },
    });
    const sc = (directCall?.result as { structuredContent: { total: number } } | undefined)?.structuredContent;
    expect(sc?.total).toBe(1);

    // Resources work
    const resRead = await handleMcpRequest(service, {
      id: 5,
      method: "resources/read",
      params: { uri: "xshelf://sdk.d.ts" },
    });
    const contents = (resRead?.result as { contents: Array<{ text: string }> } | undefined)?.contents ?? [];
    expect(contents[0]?.text).toContain("declare const shelf");
    db.close();
  });
});

describe("HTTP API, Streamable HTTP MCP, SSE & CSRF Guard", () => {
  test("serves REST API, rejects cross-origin writes, handles Streamable HTTP /mcp, and emits SSE events", async () => {
    const { db, service } = createTempShelf();
    db.upsertTweets([
      { id: "3001", url: "https://x.com/test/status/3001", authorHandle: "@test", text: "Agentic home view", source: "like" },
    ]);

    const server = startHttpServer(service, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;

    try {
      // Cross-origin POST is rejected (CSRF defense)
      const csrfRes = await fetch(`${base}/api/topics`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ name: "Bad" }),
      });
      expect(csrfRes.status).toBe(403);

      // Localhost POST succeeds
      const topicRes = await fetch(`${base}/api/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ name: "Agentic UI", color: "#2563EB" }),
      });
      expect(topicRes.status).toBe(201);

      // Streamable HTTP MCP endpoint works statelessly
      const mcpRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: {
            name: "shelf_execute",
            arguments: { code: `return shelf.stats().stats.total;` },
          },
        }),
      });
      expect(mcpRes.status).toBe(200);
      const mcpJson = (await mcpRes.json()) as {
        result: { structuredContent: { result: number } };
      };
      expect(mcpJson.result.structuredContent.result).toBe(1);

      // SSE /api/events delivers ready + live changed event on mutation
      const ac = new AbortController();
      const sseRes = await fetch(`${base}/api/events`, { signal: ac.signal });
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      const firstChunk = await reader.read();
      expect(decoder.decode(firstChunk.value)).toContain("event: ready");

      await fetch(`${base}/api/tweets/3001/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ add: ["agentic-ui"] }),
      });
      const secondChunk = await reader.read();
      expect(decoder.decode(secondChunk.value)).toContain("event: changed");
      ac.abort();
    } finally {
      server.stop(true);
      db.close();
    }
  });
});

describe("twitter-cli normalization", () => {
  test("normalizes camelCase payload and upgrades avatar resolution", () => {
    const norm = normalizeTwitterCliTweet(
      {
        id: "999",
        text: "Custom frontend for T3 Code",
        author: {
          name: "Harssha",
          screenName: "Harsshavardan3",
          profileImageUrl: "https://pbs.twimg.com/profile_images/1/abc_normal.jpg",
        },
        createdAtISO: "2026-12-10T10:00:00Z",
        media: [{ type: "photo", url: "https://pbs.twimg.com/media/abc.jpg" }],
      },
      "like"
    );
    expect(norm.url).toBe("https://x.com/Harsshavardan3/status/999");
    expect(norm.authorHandle).toBe("Harsshavardan3");
    expect(norm.authorAvatar).toContain("_bigger.jpg");
    expect(norm.media).toHaveLength(1);
  });
});
