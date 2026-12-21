import { join } from "node:path";
import type { ShelfDB } from "./db.ts";
import { getMediaDir } from "./paths.ts";
import {
  cachePendingMedia,
  syncFromTwitterCli,
  unbookmarkTweetOnX,
  unlikeTweetOnX,
} from "./sync.ts";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "get_stats",
    description: "Get counts of liked/bookmarked tweets, untagged tweets, topics, and last sync status.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_tweets",
    description:
      "List or search saved tweets. Supports filtering by view (all, untagged, likes, bookmarks, pinned, archived), topic slug, full-text query, and pagination.",
    inputSchema: {
      type: "object",
      properties: {
        view: {
          type: "string",
          enum: ["all", "untagged", "likes", "bookmarks", "pinned", "archived"],
        },
        topic: { type: "string", description: "Topic slug, name, or id" },
        q: { type: "string", description: "Full-text search query" },
        sort: {
          type: "string",
          enum: ["newest", "oldest", "author", "untagged_first"],
        },
        limit: { type: "number", default: 40 },
        offset: { type: "number", default: 0 },
      },
    },
  },
  {
    name: "get_tweet",
    description:
      "Get full details of one tweet by ID, including absolute paths to any locally cached media images so you can visually inspect them.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "list_topics",
    description: "List all topics with slugs, colors, descriptions, and tweet counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_topic",
    description: "Create a new topic or subtopic (idempotent by slug). Pass parent slug/id to nest under a parent topic.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        color: { type: "string" },
        description: { type: "string" },
        parent: { type: "string", description: "Optional parent topic slug or id to create a subtopic" },
      },
      required: ["name"],
    },
  },
  {
    name: "update_topic",
    description: "Rename or update a topic's color, description, or parent topic (pass parent: null or 'none' to move to top-level).",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Topic slug or id" },
        name: { type: "string" },
        color: { type: "string" },
        description: { type: "string" },
        parent: { type: ["string", "null"], description: "Parent topic slug/id, or null/'none' for top-level" },
      },
      required: ["topic"],
    },
  },
  {
    name: "delete_topic",
    description: "Delete a topic (tweets remain in the shelf).",
    inputSchema: {
      type: "object",
      properties: { topic: { type: "string" } },
      required: ["topic"],
    },
  },
  {
    name: "merge_topics",
    description: "Move all tweets from one topic into another and delete the source topic.",
    inputSchema: {
      type: "object",
      properties: {
        fromTopic: { type: "string" },
        intoTopic: { type: "string" },
      },
      required: ["fromTopic", "intoTopic"],
    },
  },
  {
    name: "assign_topics",
    description:
      "Batch-assign topics (creating missing topics automatically) and optional notes to one or more tweets.",
    inputSchema: {
      type: "object",
      properties: {
        assignments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              tweetId: { type: "string" },
              topics: { type: "array", items: { type: "string" } },
              note: { type: "string" },
              replace: { type: "boolean" },
            },
            required: ["tweetId", "topics"],
          },
        },
      },
      required: ["assignments"],
    },
  },
  {
    name: "untag_tweets",
    description: "Remove one or more topics from the specified tweet IDs.",
    inputSchema: {
      type: "object",
      properties: {
        tweetIds: { type: "array", items: { type: "string" } },
        topics: { type: "array", items: { type: "string" } },
      },
      required: ["tweetIds", "topics"],
    },
  },
  {
    name: "update_tweet",
    description: "Update a tweet's note, pinned state, or archived state.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        note: { type: "string" },
        pinned: { type: "boolean" },
        archived: { type: "boolean" },
      },
      required: ["id"],
    },
  },
  {
    name: "sync_tweets",
    description: "Sync recent likes and/or bookmarks from X via twitter-cli and cache thumbnails.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", enum: ["all", "likes", "bookmarks"] },
        max: { type: "number", default: 100 },
        screenName: { type: "string" },
      },
    },
  },
  {
    name: "cache_media",
    description: "Download missing media thumbnails locally for offline viewing and visual inspection.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", default: 50 } },
    },
  },
  {
    name: "unlike_tweets",
    description: "Unlike one or more tweets on X via twitter-cli and sync the removal locally.",
    inputSchema: {
      type: "object",
      properties: { tweetIds: { type: "array", items: { type: "string" } } },
      required: ["tweetIds"],
    },
  },
  {
    name: "unbookmark_tweets",
    description: "Remove one or more tweets from X bookmarks via twitter-cli and sync the removal locally.",
    inputSchema: {
      type: "object",
      properties: { tweetIds: { type: "array", items: { type: "string" } } },
      required: ["tweetIds"],
    },
  },
];

async function handleToolCall(
  db: ShelfDB,
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  switch (name) {
    case "get_stats":
      return db.getStats();
    case "list_tweets":
      return db.listTweets({
        view: args.view as "all" | "untagged" | "likes" | "bookmarks" | "pinned" | "archived" | undefined,
        topic: typeof args.topic === "string" ? args.topic : undefined,
        q: typeof args.q === "string" ? args.q : undefined,
        sort: args.sort as "newest" | "oldest" | "author" | "untagged_first" | undefined,
        limit: typeof args.limit === "number" ? args.limit : 40,
        offset: typeof args.offset === "number" ? args.offset : 0,
      });
    case "get_tweet": {
      const tweet = db.getTweet(String(args.id || ""));
      if (!tweet) throw new Error(`Tweet not found: ${args.id}`);
      const mediaDir = getMediaDir();
      return {
        ...tweet,
        media: tweet.media.map((m) => ({
          ...m,
          absolutePath: m.localFile ? join(mediaDir, m.localFile) : undefined,
        })),
      };
    }
    case "list_topics":
      return db.listTopics();
    case "create_topic":
      return db.createTopic({
        name: String(args.name || ""),
        color: typeof args.color === "string" ? args.color : undefined,
        description: typeof args.description === "string" ? args.description : undefined,
        parent: typeof args.parent === "string" || typeof args.parent === "number" ? args.parent : undefined,
      });
    case "update_topic":
      return db.updateTopic(String(args.topic || ""), {
        name: typeof args.name === "string" ? args.name : undefined,
        color: typeof args.color === "string" ? args.color : undefined,
        description: typeof args.description === "string" ? args.description : undefined,
        parent:
          args.parent === null || typeof args.parent === "string" || typeof args.parent === "number"
            ? args.parent
            : undefined,
      });
    case "delete_topic":
      return { deleted: db.deleteTopic(String(args.topic || "")) };
    case "merge_topics":
      return db.mergeTopics(String(args.fromTopic || ""), String(args.intoTopic || ""));
    case "assign_topics": {
      const assignments = Array.isArray(args.assignments)
        ? (args.assignments as Array<{
            tweetId: string;
            topics: string[];
            note?: string;
            replace?: boolean;
          }>)
        : [];
      return db.assignBatch(assignments, "agent");
    }
    case "untag_tweets":
      return db.untagTweets(
        Array.isArray(args.tweetIds) ? args.tweetIds.map(String) : [],
        Array.isArray(args.topics) ? args.topics.map(String) : []
      );
    case "update_tweet":
      return db.updateTweet(String(args.id || ""), {
        note: typeof args.note === "string" ? args.note : undefined,
        pinned: typeof args.pinned === "boolean" ? args.pinned : undefined,
        archived: typeof args.archived === "boolean" ? args.archived : undefined,
      });
    case "sync_tweets":
      return syncFromTwitterCli(db, {
        source: (args.source as "all" | "likes" | "bookmarks") ?? "all",
        max: typeof args.max === "number" ? args.max : 100,
        screenName: typeof args.screenName === "string" ? args.screenName : undefined,
      });
    case "cache_media":
      return { downloaded: await cachePendingMedia(db, typeof args.limit === "number" ? args.limit : 50) };
    case "unlike_tweets":
    case "unbookmark_tweets": {
      const ids = Array.isArray(args.tweetIds) ? args.tweetIds.map(String) : [];
      const isUnlike = name === "unlike_tweets";
      const results: Array<{ id: string; ok: boolean; removed?: boolean; error?: string }> = [];
      for (const id of ids) {
        const remote = isUnlike ? await unlikeTweetOnX(id) : await unbookmarkTweetOnX(id);
        if (!remote.ok) {
          results.push({ id, ok: false, error: remote.error });
          continue;
        }
        const local = db.removeTweetSource(id, isUnlike ? "like" : "bookmark");
        results.push({ id, ok: true, removed: local.removed });
      }
      return { ok: results.every((r) => r.ok), results };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function runMcpServer(db: ShelfDB): Promise<void> {
  const send = (msg: Record<string, unknown>) => {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  };

  let buffer = "";
  const decoder = new TextDecoder();

  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
      if (!line) continue;

      let req: JsonRpcRequest;
      try {
        req = JSON.parse(line) as JsonRpcRequest;
      } catch {
        continue;
      }

      if (req.method === "notifications/initialized") {
        continue;
      }

      if (req.method === "initialize") {
        send({
          id: req.id ?? null,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "x-shelf", version: "0.1.0" },
          },
        });
        continue;
      }

      if (req.method === "tools/list") {
        send({ id: req.id ?? null, result: { tools: TOOLS } });
        continue;
      }

      if (req.method === "tools/call") {
        const name = String(req.params?.name || "");
        const args = (req.params?.arguments as Record<string, unknown>) ?? {};
        try {
          const data = await handleToolCall(db, name, args);
          send({
            id: req.id ?? null,
            result: {
              content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
            },
          });
        } catch (err) {
          send({
            id: req.id ?? null,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: err instanceof Error ? err.message : String(err),
                },
              ],
            },
          });
        }
        continue;
      }

      if (req.id !== undefined) {
        send({
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        });
      }
    }
  }
}
