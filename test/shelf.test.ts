import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShelfDB } from "../src/db.ts";
import { startServer } from "../src/server.ts";
import { normalizeTwitterCliTweet } from "../src/sync.ts";

const tempDirs: string[] = [];

function createTempDb(): { db: ShelfDB; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "xshelf-test-"));
  tempDirs.push(dir);
  const db = new ShelfDB(join(dir, "xshelf.db"));
  return { db, dir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ShelfDB", () => {
  test("upserts tweets, merges like + bookmark into both, and supports FTS5 search", () => {
    const { db } = createTempDb();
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

    // Same tweet bookmarked later upgrades source to 'both'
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

    // FTS5 search matches text and handle
    const hits = db.listTweets({ q: "briefing" });
    expect(hits.total).toBe(1);
    expect(hits.tweets[0]?.id).toBe("1001");

    const stats = db.getStats();
    expect(stats.total).toBe(2);
    expect(stats.likes).toBe(1);
    expect(stats.bookmarks).toBe(2);
    expect(stats.untagged).toBe(2);
    db.close();
  });

  test("manages topics, batch assignments, notes, and merging", () => {
    const { db } = createTempDb();
    db.upsertTweets([
      {
        id: "2001",
        url: "https://x.com/a/status/2001",
        authorHandle: "@a",
        text: "Dashboard UI",
        source: "like",
      },
      {
        id: "2002",
        url: "https://x.com/b/status/2002",
        authorHandle: "@b",
        text: "Sidebar design",
        source: "like",
      },
    ]);

    const batch = db.assignBatch([
      { tweetId: "2001", topics: ["Dashboards", "Agentic UI"], note: "Home view inspo" },
      { tweetId: "2002", topics: ["UI Inspiration"] },
    ]);
    expect(batch.processed).toBe(2);
    expect(batch.topicsCreated).toBe(3);
    expect(batch.linksAdded).toBe(3);

    // Note is indexed in FTS5
    expect(db.listTweets({ q: "inspo" }).total).toBe(1);
    expect(db.getStats().untagged).toBe(0);

    // Merge UI Inspiration into Agentic UI
    const merged = db.mergeTopics("ui-inspiration", "agentic-ui");
    expect(merged.moved).toBe(1);
    expect(db.listTopics().length).toBe(2);
    expect(db.listTweets({ topic: "agentic-ui" }).total).toBe(2);

    // Delete topic preserves tweets
    expect(db.deleteTopic("dashboards")).toBe(true);
    expect(db.getTweet("2001")).not.toBeNull();
    db.close();
  });

  test("supports nested subtopics with rolled-up counts, descendant filtering, and cycle protection", () => {
    const { db } = createTempDb();
    db.upsertTweets([
      { id: "4001", url: "https://x.com/a/status/4001", authorHandle: "@a", text: "Material 3 Expressive blur", source: "like" },
      { id: "4002", url: "https://x.com/b/status/4002", authorHandle: "@b", text: "Ordered dithering shader", source: "like" },
      { id: "4003", url: "https://x.com/c/status/4003", authorHandle: "@c", text: "General typography notes", source: "like" },
    ]);

    const design = db.createTopic({ name: "Design", color: "#E11D48" });
    const m3 = db.createTopic({ name: "Material 3 Expressive", parent: design.slug });
    const dither = db.createTopic({ name: "Dithering", parent: design.slug });

    expect(m3.parentSlug).toBe("design");
    expect(m3.color).toBe("#E11D48"); // inherits parent color by default

    db.tagTweets(["4001"], [m3.slug]);
    db.tagTweets(["4002"], [dither.slug, design.slug]); // tagged with both child and parent
    db.tagTweets(["4003"], [design.slug]);

    const designAfter = db.getTopicBySlugOrId("design")!;
    expect(designAfter.tweetCount).toBe(3); // deduplicated roll-up across parent + children
    expect(designAfter.directTweetCount).toBe(2);

    // Filtering by parent returns all 3; directOnly returns 2; subtopic returns 1
    expect(db.listTweets({ topic: "design" }).total).toBe(3);
    expect(db.listTweets({ topic: "design", directOnly: true }).total).toBe(2);
    expect(db.listTweets({ topic: "material-3-expressive" }).total).toBe(1);

    // Cycle protection
    expect(() => db.updateTopic("design", { parent: "dithering" })).toThrow();
    expect(() => db.updateTopic("design", { parent: "design" })).toThrow();

    // Promoting a subtopic back to top-level
    const promoted = db.updateTopic("dithering", { parent: null });
    expect(promoted.parentId).toBeNull();
    expect(db.listTweets({ topic: "design" }).total).toBe(3); // 4002 is still directly on design
    db.close();
  });

  test("backfills avatars by handle and removes/downgrades tweet sources cleanly", () => {
    const { db } = createTempDb();
    db.upsertTweets([
      {
        id: "5001",
        url: "https://x.com/alice/status/5001",
        authorHandle: "@alice",
        authorAvatar: "",
        text: "Older post without avatar",
        source: "like",
      },
      {
        id: "5002",
        url: "https://x.com/alice/status/5002",
        authorHandle: "@alice",
        authorAvatar: "https://pbs.twimg.com/profile_images/1/pic_bigger.jpg",
        text: "Newer post with avatar",
        source: "like",
      },
    ]);

    // Backfilled older tweet from same handle
    expect(db.getTweet("5001")?.authorAvatar).toBe(
      "https://pbs.twimg.com/profile_images/1/pic_bigger.jpg"
    );

    // Upgrade 5002 to 'both', then remove 'like' -> downgrades to 'bookmark'
    db.upsertTweets([
      {
        id: "5002",
        url: "https://x.com/alice/status/5002",
        authorHandle: "@alice",
        text: "Newer post with avatar",
        source: "bookmark",
      },
    ]);
    expect(db.getTweet("5002")?.source).toBe("both");

    const r1 = db.removeTweetSource("5002", "like");
    expect(r1.removed).toBe(false);
    expect(r1.tweet?.source).toBe("bookmark");

    // Removing the last remaining source deletes the tweet locally
    const r2 = db.removeTweetSource("5002", "bookmark");
    expect(r2.removed).toBe(true);
    expect(db.getTweet("5002")).toBeNull();
    db.close();
  });
});

describe("twitter-cli normalization", () => {
  test("normalizes camelCase twitter-cli tweet payload", () => {
    const norm = normalizeTwitterCliTweet(
      {
        id: "999",
        text: "Custom frontend for T3 Code",
        author: { name: "Harssha", screenName: "Harsshavardan3" },
        createdAtISO: "2026-12-10T10:00:00Z",
        media: [{ type: "photo", url: "https://pbs.twimg.com/media/abc.jpg" }],
      },
      "like"
    );
    expect(norm.url).toBe("https://x.com/Harsshavardan3/status/999");
    expect(norm.authorHandle).toBe("Harsshavardan3");
    expect(norm.media).toHaveLength(1);
  });
});

describe("HTTP API", () => {
  test("serves stats, topics, tweets, and batch-tag endpoints", async () => {
    const { db } = createTempDb();
    db.upsertTweets([
      {
        id: "3001",
        url: "https://x.com/test/status/3001",
        authorHandle: "@test",
        text: "Agentic home view",
        source: "like",
      },
    ]);

    const server = startServer(db, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;

    try {
      const topicRes = await fetch(`${base}/api/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Agentic UI", color: "#2563EB" }),
      });
      expect(topicRes.status).toBe(201);

      const tagRes = await fetch(`${base}/api/tweets/3001/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ add: ["agentic-ui"] }),
      });
      expect(tagRes.status).toBe(200);
      const tagged = (await tagRes.json()) as { topics: Array<{ slug: string }> };
      expect(tagged.topics.map((t) => t.slug)).toEqual(["agentic-ui"]);

      const listRes = await fetch(`${base}/api/tweets?topic=agentic-ui`);
      const list = (await listRes.json()) as { total: number };
      expect(list.total).toBe(1);
    } finally {
      server.stop(true);
      db.close();
    }
  });
});
