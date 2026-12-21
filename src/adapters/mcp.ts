import { z } from "zod";
import { executeShelfScript, SHELF_SDK_DTS } from "../core/codemode.ts";
import { ShelfError, toShelfError } from "../core/errors.ts";
import {
  AssignBatchInputSchema,
  CacheMediaInputSchema,
  CreateTopicInputSchema,
  DescribeInputSchema,
  ExecuteCodeInputSchema,
  ListTweetsInputSchema,
  MergeTopicsInputSchema,
  parseWithSchema,
  SyncInputSchema,
  toJsonSchema,
  TweetIdSchema,
  UpdateTopicInputSchema,
  UpdateTweetInputSchema,
} from "../core/schemas.ts";
import type { ShelfService } from "../core/service.ts";

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpOptions {
  /** When true, advertise all fine-grained tools instead of the 3-tool Code Mode pack. */
  fullTools?: boolean;
}

const MCP_PROTOCOL_VERSION = "2025-11-25";

const SERVER_INSTRUCTIONS = `x-shelf is a local-first SQLite library of saved X likes and bookmarks with nested topics and cached media.

Code Mode workflow (default; keeps context small and avoids multi-turn round trips):
1. Call \`shelf_info\` first for stats, topic hierarchy, and sync state.
2. Call \`shelf_describe({ topic: "sdk" })\` if you need the full \`shelf\` TypeScript SDK signatures.
3. Call \`shelf_execute({ code })\` to query, filter, create subtopics, batch-tag, or annotate in a single sandboxed async JavaScript call (pass \`dryRun: true\` to preview writes inside a rolled-back SQLite SAVEPOINT).
4. Keep returned payloads concise (use \`compact: true\` or map fields before returning). Individual legacy tools also remain directly callable by name.`;

interface ToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations: ToolAnnotations;
  pack: "codemode" | "legacy";
}

const EMPTY_OBJECT_SCHEMA = toJsonSchema(z.object({}));

const GENERIC_OBJECT_OUTPUT = {
  type: "object",
  additionalProperties: true,
};

const CODE_MODE_TOOLS: McpToolDef[] = [
  {
    name: "shelf_info",
    description:
      "Return library stats, full topic/subtopic tree with counts, and twitter-cli auth status in one call.",
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: {
      type: "object",
      properties: {
        stats: { type: "object" },
        topics: { type: "array" },
        config: { type: "object" },
        twitterCli: { type: "object" },
      },
      required: ["stats", "topics", "config"],
    },
    annotations: {
      title: "Get shelf overview",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "codemode",
  },
  {
    name: "shelf_execute",
    description:
      "Execute an async JavaScript body in an isolated sandbox with the typed `shelf` SDK injected (queries, filtering, nested topic management, atomic batch tagging, notes, and sync). Prefer this over repeated single-item calls. Pass `dryRun: true` to test SQLite mutations inside a rolled-back SAVEPOINT.",
    inputSchema: toJsonSchema(ExecuteCodeInputSchema),
    outputSchema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        dryRun: { type: "boolean" },
        result: {},
        logs: { type: "array", items: { type: "string" } },
        truncated: { type: "boolean" },
        durationMs: { type: "number" },
      },
      required: ["ok", "dryRun", "result", "logs", "truncated", "durationMs"],
    },
    annotations: {
      title: "Execute shelf Code Mode script",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    pack: "codemode",
  },
  {
    name: "shelf_describe",
    description:
      "Progressive disclosure guide: returns the `shelf` Code Mode TypeScript SDK (`topic: \"sdk\"`), concise workflow overview (`\"overview\"`), or JSON schema for any operation.",
    inputSchema: toJsonSchema(DescribeInputSchema),
    outputSchema: {
      type: "object",
      properties: {
        topic: { type: "string" },
        content: { type: "string" },
        schema: { type: "object" },
      },
      required: ["topic", "content"],
    },
    annotations: {
      title: "Describe shelf SDK or tool",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "codemode",
  },
];

const LEGACY_TOOLS: McpToolDef[] = [
  {
    name: "get_stats",
    description: "Get counts of liked/bookmarked tweets, untagged tweets, topics, and last sync status.",
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Get library stats",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "list_tweets",
    description:
      "List or search saved tweets. Supports view, topic (rolls up subtopics), full-text query, pagination, and compact projection.",
    inputSchema: toJsonSchema(ListTweetsInputSchema),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "List or search tweets",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "get_tweet",
    description:
      "Get full details of one tweet by ID, including absolute paths to locally cached media images.",
    inputSchema: toJsonSchema(z.object({ id: TweetIdSchema })),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Get tweet details",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "list_topics",
    description: "List all topics and subtopics with slugs, parent relationships, colors, and rolled-up counts.",
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: { type: "object", properties: { topics: { type: "array" } }, required: ["topics"] },
    annotations: {
      title: "List topics",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "create_topic",
    description: "Create a topic or nested subtopic (idempotent by slug).",
    inputSchema: toJsonSchema(CreateTopicInputSchema),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Create topic",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "update_topic",
    description: "Rename or update a topic's color, description, or parent group.",
    inputSchema: toJsonSchema(
      UpdateTopicInputSchema.extend({ topic: z.union([z.string().min(1), z.number().int()]) })
    ),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Update topic",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "delete_topic",
    description: "Delete a topic (tweets remain in the shelf; child subtopics move to top-level).",
    inputSchema: toJsonSchema(z.object({ topic: z.union([z.string().min(1), z.number().int()]) })),
    outputSchema: { type: "object", properties: { deleted: { type: "boolean" } }, required: ["deleted"] },
    annotations: {
      title: "Delete topic",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "merge_topics",
    description: "Move all tweets and subtopics from one topic into another and delete the source topic.",
    inputSchema: toJsonSchema(
      z.object({
        fromTopic: z.union([z.string().min(1), z.number().int()]),
        intoTopic: z.union([z.string().min(1), z.number().int()]),
      })
    ),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Merge topics",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "assign_topics",
    description: "Batch-assign topics (creating missing topics automatically) and optional notes.",
    inputSchema: toJsonSchema(AssignBatchInputSchema),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Batch-assign topics",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "untag_tweets",
    description: "Remove one or more topics from the specified tweet IDs.",
    inputSchema: toJsonSchema(
      z.object({
        tweetIds: z.array(TweetIdSchema).min(1),
        topics: z.array(z.string().min(1)).min(1),
      })
    ),
    outputSchema: { type: "object", properties: { removed: { type: "number" } }, required: ["removed"] },
    annotations: {
      title: "Untag tweets",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "update_tweet",
    description: "Update a tweet's note, pinned state, or archived state.",
    inputSchema: toJsonSchema(UpdateTweetInputSchema.extend({ id: TweetIdSchema })),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Update tweet metadata",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    pack: "legacy",
  },
  {
    name: "sync_tweets",
    description: "Sync recent likes and/or bookmarks from X via twitter-cli and cache thumbnails.",
    inputSchema: toJsonSchema(SyncInputSchema),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Sync tweets from X",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    pack: "legacy",
  },
  {
    name: "cache_media",
    description: "Download missing media thumbnails locally for offline viewing and visual inspection.",
    inputSchema: toJsonSchema(CacheMediaInputSchema),
    outputSchema: { type: "object", properties: { downloaded: { type: "number" } }, required: ["downloaded"] },
    annotations: {
      title: "Cache media thumbnails",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    pack: "legacy",
  },
  {
    name: "unlike_tweets",
    description: "Unlike one or more tweets on X via twitter-cli and sync the removal locally.",
    inputSchema: toJsonSchema(z.object({ tweetIds: z.array(TweetIdSchema).min(1) })),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Unlike tweets on X",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
    pack: "legacy",
  },
  {
    name: "unbookmark_tweets",
    description: "Remove one or more tweets from X bookmarks via twitter-cli and sync locally.",
    inputSchema: toJsonSchema(z.object({ tweetIds: z.array(TweetIdSchema).min(1) })),
    outputSchema: GENERIC_OBJECT_OUTPUT,
    annotations: {
      title: "Unbookmark tweets on X",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
    pack: "legacy",
  },
];

const ALL_TOOLS = [...CODE_MODE_TOOLS, ...LEGACY_TOOLS];

export function describeShelfTopic(topicRaw?: string): {
  topic: string;
  content: string;
  schema?: Record<string, unknown>;
} {
  const key = (topicRaw || "overview").trim().toLowerCase();
  if (key === "sdk" || key === "codemode" || key === "execute" || key === "shelf_execute") {
    return { topic: "sdk", content: SHELF_SDK_DTS };
  }
  if (key === "overview" || key === "help") {
    return {
      topic: "overview",
      content: [
        SERVER_INSTRUCTIONS,
        "",
        "Available direct operations (also callable inside `shelf_execute`):",
        ...LEGACY_TOOLS.map((t) => `- ${t.name}: ${t.description}`),
      ].join("\n"),
    };
  }
  const found = ALL_TOOLS.find((t) => t.name.toLowerCase() === key);
  if (found) {
    return {
      topic: found.name,
      content: `${found.name}: ${found.description}`,
      schema: found.inputSchema,
    };
  }
  if (key === "tweets" || key === "topics" || key === "sync") {
    const matched = ALL_TOOLS.filter(
      (t) => t.name.includes(key.replace(/s$/, "")) || t.description.toLowerCase().includes(key)
    );
    return {
      topic: key,
      content: [
        `Operations matching "${key}":`,
        ...matched.map((t) => `- ${t.name}: ${t.description}`),
        "",
        "Full Code Mode TypeScript signatures: call `shelf_describe({ topic: \"sdk\" })`.",
      ].join("\n"),
    };
  }
  throw new ShelfError("NOT_FOUND", `Unknown describe topic: ${topicRaw}`, {
    hint: `Try "overview", "sdk", "tweets", "topics", "sync", or a tool name.`,
  });
}

async function executeTool(
  service: ShelfService,
  name: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  switch (name) {
    case "shelf_info": {
      const { stats, config } = service.getStats();
      const topics = service.listTopics();
      const { twitterCli } = await service.getSyncStatus();
      return { stats, topics, config, twitterCli };
    }
    case "shelf_describe": {
      const parsed = parseWithSchema(DescribeInputSchema, args);
      return describeShelfTopic(parsed.topic);
    }
    case "shelf_execute": {
      const parsed = parseWithSchema(ExecuteCodeInputSchema, args);
      return (await executeShelfScript(service, parsed)) as unknown as Record<string, unknown>;
    }
    case "get_stats":
      return service.getStats().stats as unknown as Record<string, unknown>;
    case "list_tweets": {
      const parsed = parseWithSchema(ListTweetsInputSchema, args);
      return service.listTweets({ ...parsed, limit: parsed.limit ?? 40 });
    }
    case "get_tweet": {
      const id = parseWithSchema(TweetIdSchema, args.id);
      return service.getTweet(id, { withAbsolutePaths: true }) as unknown as Record<string, unknown>;
    }
    case "list_topics":
      return { topics: service.listTopics() };
    case "create_topic": {
      const parsed = parseWithSchema(CreateTopicInputSchema, args);
      return service.createTopic(parsed) as unknown as Record<string, unknown>;
    }
    case "update_topic": {
      const { topic, ...rest } = args;
      const patch = parseWithSchema(UpdateTopicInputSchema, rest);
      return service.updateTopic(String(topic ?? ""), patch) as unknown as Record<string, unknown>;
    }
    case "delete_topic":
      return { deleted: service.deleteTopic(String(args.topic ?? "")) };
    case "merge_topics": {
      const parsed = parseWithSchema(MergeTopicsInputSchema, {
        from: args.fromTopic ?? args.from,
        into: args.intoTopic ?? args.into,
      });
      return service.mergeTopics(parsed.from, parsed.into) as unknown as Record<string, unknown>;
    }
    case "assign_topics": {
      const parsed = parseWithSchema(AssignBatchInputSchema, args);
      if (parsed.dryRun) {
        const preview = await service.db.runInDryRunSavepoint(() =>
          service.db.assignBatch(parsed.assignments, "agent")
        );
        return { dryRun: true, ...preview };
      }
      return service.assignBatch(parsed.assignments, "agent");
    }
    case "untag_tweets": {
      const tweetIds = Array.isArray(args.tweetIds) ? args.tweetIds.map(String) : [];
      const topics = Array.isArray(args.topics) ? args.topics.map(String) : [];
      return service.untagTweets(tweetIds, topics);
    }
    case "update_tweet": {
      const id = parseWithSchema(TweetIdSchema, args.id);
      const patch = parseWithSchema(UpdateTweetInputSchema, args);
      return service.updateTweet(id, patch) as unknown as Record<string, unknown>;
    }
    case "sync_tweets": {
      const parsed = parseWithSchema(SyncInputSchema, args);
      return (await service.runSync(parsed)) as unknown as Record<string, unknown>;
    }
    case "cache_media": {
      const parsed = parseWithSchema(CacheMediaInputSchema, args);
      return await service.cacheMedia(parsed.limit ?? 50);
    }
    case "unlike_tweets":
    case "unbookmark_tweets": {
      const tweetIds = Array.isArray(args.tweetIds) ? args.tweetIds.map(String) : [];
      if (tweetIds.length === 0) {
        throw new ShelfError("VALIDATION_ERROR", "tweetIds must be a non-empty array");
      }
      const action = name === "unlike_tweets" ? "unlike" : "unbookmark";
      return await service.batchRemoveFromX(tweetIds, action);
    }
    default:
      throw new ShelfError("NOT_FOUND", `Unknown MCP tool: ${name}`, {
        hint: `Use shelf_info, shelf_execute, or shelf_describe({ topic: "overview" }).`,
      });
  }
}

const RESOURCES = [
  {
    uri: "xshelf://stats",
    name: "Shelf stats",
    description: "Current counts of likes, bookmarks, untagged posts, topics, and sync state.",
    mimeType: "application/json",
  },
  {
    uri: "xshelf://topics",
    name: "Topic hierarchy",
    description: "All parent topics and nested subtopics with slugs and rolled-up counts.",
    mimeType: "application/json",
  },
  {
    uri: "xshelf://sdk.d.ts",
    name: "Code Mode SDK types",
    description: "TypeScript declarations for the `shelf` object injected into `shelf_execute`.",
    mimeType: "text/plain",
  },
];

const RESOURCE_TEMPLATES = [
  {
    uriTemplate: "xshelf://tweet/{id}",
    name: "Saved tweet",
    description: "Full JSON record of a single saved tweet including cached media paths.",
    mimeType: "application/json",
  },
];

function readResource(service: ShelfService, uri: string): {
  contents: Array<{ uri: string; mimeType: string; text: string }>;
} {
  if (uri === "xshelf://stats") {
    return {
      contents: [
        { uri, mimeType: "application/json", text: JSON.stringify(service.getStats(), null, 2) },
      ],
    };
  }
  if (uri === "xshelf://topics") {
    return {
      contents: [
        { uri, mimeType: "application/json", text: JSON.stringify(service.listTopics(), null, 2) },
      ],
    };
  }
  if (uri === "xshelf://sdk.d.ts") {
    return { contents: [{ uri, mimeType: "text/plain", text: SHELF_SDK_DTS }] };
  }
  const match = uri.match(/^xshelf:\/\/tweet\/([^/]+)$/);
  if (match) {
    const tweet = service.getTweet(decodeURIComponent(match[1]!), { withAbsolutePaths: true });
    return {
      contents: [{ uri, mimeType: "application/json", text: JSON.stringify(tweet, null, 2) }],
    };
  }
  throw new ShelfError("NOT_FOUND", `Unknown resource URI: ${uri}`);
}

/**
 * Transport-agnostic MCP 2025-11-25 JSON-RPC 2.0 handler.
 * Shared identically by stdio (`xshelf mcp`) and Streamable HTTP (`POST /mcp`).
 */
export async function handleMcpRequest(
  service: ShelfService,
  req: JsonRpcRequest,
  opts: McpOptions = {}
): Promise<JsonRpcResponse | null> {
  // Notifications require no response.
  if (req.method === "notifications/initialized" || req.method.startsWith("notifications/")) {
    return null;
  }

  const id = req.id ?? null;

  if (req.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (req.method === "initialize") {
    const clientVersion =
      typeof req.params?.protocolVersion === "string"
        ? req.params.protocolVersion
        : MCP_PROTOCOL_VERSION;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: clientVersion || MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: {
          name: "x-shelf",
          version: "0.2.0",
        },
        instructions: SERVER_INSTRUCTIONS,
      },
    };
  }

  if (req.method === "tools/list") {
    const advertised = opts.fullTools ? ALL_TOOLS : CODE_MODE_TOOLS;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: advertised.map(({ pack: _pack, ...tool }) => tool),
      },
    };
  }

  if (req.method === "resources/list") {
    return { jsonrpc: "2.0", id, result: { resources: RESOURCES } };
  }

  if (req.method === "resources/templates/list") {
    return { jsonrpc: "2.0", id, result: { resourceTemplates: RESOURCE_TEMPLATES } };
  }

  if (req.method === "resources/read") {
    try {
      const uri = String(req.params?.uri ?? "");
      return { jsonrpc: "2.0", id, result: readResource(service, uri) };
    } catch (err) {
      const se = toShelfError(err);
      return { jsonrpc: "2.0", id, error: { code: -32002, message: se.message, data: se.toJSON() } };
    }
  }

  if (req.method === "tools/call") {
    const name = String(req.params?.name ?? "");
    const args = (req.params?.arguments as Record<string, unknown>) ?? {};
    try {
      const data = await executeTool(service, name, args);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          structuredContent: data,
        },
      };
    } catch (err) {
      const se = toShelfError(err);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ ok: false, error: se.toJSON() }, null, 2) }],
          structuredContent: { ok: false, error: se.toJSON() },
        },
      };
    }
  }

  if (req.id !== undefined) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }

  return null;
}

export async function runMcpStdioServer(
  service: ShelfService,
  opts: McpOptions = {}
): Promise<void> {
  const send = (res: JsonRpcResponse): boolean => {
    try {
      process.stdout.write(`${JSON.stringify(res)}\n`);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "EPIPE") return false;
      throw err;
    }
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

      const res = await handleMcpRequest(service, req, opts);
      if (res && !send(res)) return;
    }
  }
}
