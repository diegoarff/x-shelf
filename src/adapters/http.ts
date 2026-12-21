import { existsSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { executeShelfScript } from "../core/codemode.ts";
import { ShelfError, toShelfError } from "../core/errors.ts";
import { getMediaDir } from "../core/paths.ts";
import {
  AuthInputSchema,
  BatchRemoveInputSchema,
  BatchTagInputSchema,
  CacheMediaInputSchema,
  CreateTopicInputSchema,
  ExecuteCodeInputSchema,
  ListTweetsInputSchema,
  MergeTopicsInputSchema,
  parseWithSchema,
  SyncInputSchema,
  UpdateTopicInputSchema,
  UpdateTweetInputSchema,
  UpdateTweetTopicsInputSchema,
} from "../core/schemas.ts";
import type { ShelfService } from "../core/service.ts";
import { upgradeAvatarUrl } from "../core/sync.ts";
import type { ShelfChangeEvent } from "../core/types.ts";
import { handleMcpRequest, type JsonRpcRequest } from "./mcp.ts";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function readJsonBody(req: Request): Promise<unknown> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ShelfError("VALIDATION_ERROR", "Request body is not valid JSON");
  }
}

/**
 * Guard mutating localhost API calls against cross-origin browser CSRF.
 * Non-browser callers (curl, CLI, MCP) omit Origin and pass freely.
 */
function assertSafeOrigin(req: Request): void {
  const method = req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  const origin = req.headers.get("origin");
  if (!origin) return;
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    if (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") {
      return;
    }
  } catch {
    // Invalid Origin header falls through to reject.
  }
  throw new ShelfError("FORBIDDEN", `Cross-origin write blocked from ${origin}`);
}

export function startHttpServer(
  service: ShelfService,
  opts: { port?: number; host?: string; distDir?: string; mcpToken?: string } = {}
) {
  const port = opts.port ?? Number(process.env.PORT || 24310);
  const host = opts.host ?? "127.0.0.1";
  const distDir = opts.distDir ?? resolve(import.meta.dir, "..", "..", "web", "dist");
  const mediaDir = getMediaDir();
  const mcpToken = opts.mcpToken ?? process.env.XSHELF_MCP_TOKEN;

  // Cross-process SQLite change detection for SSE subscribers (e.g. CLI / MCP / systemd timer writes).
  const sseClients = new Set<(event: ShelfChangeEvent) => void>();
  let lastDataVersion = service.db.getDataVersion();
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const unsubscribeService = service.subscribe((ev) => {
    lastDataVersion = service.db.getDataVersion();
    for (const push of sseClients) push(ev);
  });

  function ensureWatcher() {
    if (pollTimer || sseClients.size === 0) return;
    pollTimer = setInterval(() => {
      if (sseClients.size === 0) {
        stopWatcher();
        return;
      }
      try {
        const current = service.db.getDataVersion();
        if (current !== lastDataVersion) {
          lastDataVersion = current;
          const ev: ShelfChangeEvent = {
            type: "changed",
            reason: "external:db",
            version: current,
            at: new Date().toISOString(),
          };
          for (const push of sseClients) push(ev);
        }
      } catch {
        // Ignore transient SQLite busy checks.
      }
    }, 1500);
  }

  function stopWatcher() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function createSseResponse(req: Request): Response {
    const encoder = new TextEncoder();
    let pushFn: ((ev: ShelfChangeEvent) => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (pushFn) {
        sseClients.delete(pushFn);
        pushFn = null;
      }
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (sseClients.size === 0) stopWatcher();
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };

        send(`event: ready\ndata: ${JSON.stringify({ ok: true, version: lastDataVersion })}\n\n`);

        pushFn = (ev) => {
          send(`event: changed\ndata: ${JSON.stringify(ev)}\n\n`);
        };
        sseClients.add(pushFn);
        ensureWatcher();

        heartbeat = setInterval(() => send(`: ping\n\n`), 25_000);
        req.signal.addEventListener("abort", cleanup, { once: true });
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  const server = Bun.serve({
    hostname: host,
    port,
    idleTimeout: 60,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;

      try {
        assertSafeOrigin(req);

        // --- Health & Live Events ---
        if (path === "/api/health" && method === "GET") {
          return jsonResponse({ ok: true, schemaVersion: service.db.schemaVersion });
        }

        if (path === "/api/events" && method === "GET") {
          return createSseResponse(req);
        }

        // --- Stateless Streamable HTTP MCP Endpoint ---
        if (path === "/mcp" && method === "POST") {
          if (mcpToken) {
            const auth = req.headers.get("authorization") || "";
            if (auth !== `Bearer ${mcpToken}`) {
              throw new ShelfError("AUTH_REQUIRED", "Missing or invalid MCP bearer token");
            }
          }
          const body = (await readJsonBody(req)) as JsonRpcRequest | JsonRpcRequest[];
          const fullTools = url.searchParams.get("mode") === "full";
          if (Array.isArray(body)) {
            const replies = (
              await Promise.all(body.map((r) => handleMcpRequest(service, r, { fullTools })))
            ).filter((r) => r !== null);
            return jsonResponse(replies);
          }
          const reply = await handleMcpRequest(service, body, { fullTools });
          if (!reply) return new Response(null, { status: 202 });
          return jsonResponse(reply);
        }

        // --- Stats & Code Mode ---
        if (path === "/api/stats" && method === "GET") {
          return jsonResponse(service.getStats());
        }

        if (path === "/api/execute" && method === "POST") {
          const parsed = parseWithSchema(ExecuteCodeInputSchema, await readJsonBody(req));
          return jsonResponse(await executeShelfScript(service, parsed));
        }

        // --- Sync & Auth ---
        if (path === "/api/sync/status" && method === "GET") {
          return jsonResponse(await service.getSyncStatus());
        }

        if (path === "/api/sync" && method === "POST") {
          const parsed = parseWithSchema(SyncInputSchema, await readJsonBody(req));
          const result = await service.runSync({ ...parsed, cacheMedia: parsed.cacheMedia ?? true });
          return jsonResponse(result, result.ok ? 200 : 400);
        }

        if (path === "/api/auth" && method === "POST") {
          const parsed = parseWithSchema(AuthInputSchema, await readJsonBody(req));
          return jsonResponse(await service.saveAuth(parsed));
        }

        if (path === "/api/cache-media" && method === "POST") {
          const parsed = parseWithSchema(CacheMediaInputSchema, await readJsonBody(req));
          const res = await service.cacheMedia(parsed.limit ?? 50);
          return jsonResponse({ ok: true, ...res });
        }

        // --- Tweets ---
        if (path === "/api/tweets" && method === "GET") {
          const parsed = parseWithSchema(ListTweetsInputSchema, {
            view: url.searchParams.get("view") || undefined,
            topic: url.searchParams.get("topic") || undefined,
            directOnly: url.searchParams.get("direct") === "true" ? true : undefined,
            q: url.searchParams.get("q") || undefined,
            sort: url.searchParams.get("sort") || undefined,
            limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : 80,
            offset: url.searchParams.has("offset") ? Number(url.searchParams.get("offset")) : 0,
            compact: url.searchParams.get("compact") === "true" ? true : undefined,
          });
          return jsonResponse(service.listTweets(parsed));
        }

        if (path === "/api/tweets/batch-tag" && method === "POST") {
          const parsed = parseWithSchema(BatchTagInputSchema, await readJsonBody(req));
          const linked = parsed.add?.length
            ? service.tagTweets(parsed.tweetIds, parsed.add, "user").linked
            : 0;
          const removed = parsed.remove?.length
            ? service.untagTweets(parsed.tweetIds, parsed.remove).removed
            : 0;
          return jsonResponse({ ok: true, linked, removed });
        }

        if (path === "/api/tweets/batch-remove" && method === "POST") {
          const parsed = parseWithSchema(BatchRemoveInputSchema, await readJsonBody(req));
          return jsonResponse(await service.batchRemoveFromX(parsed.tweetIds, parsed.action));
        }

        const tweetActionMatch = path.match(/^\/api\/tweets\/([^/]+)\/(unlike|unbookmark)$/);
        if (tweetActionMatch && method === "POST") {
          const id = decodeURIComponent(tweetActionMatch[1]!);
          const action = tweetActionMatch[2]! as "unlike" | "unbookmark";
          const res =
            action === "unlike"
              ? await service.unlikeTweet(id)
              : await service.unbookmarkTweet(id);
          return jsonResponse(res);
        }

        const tweetTopicsMatch = path.match(/^\/api\/tweets\/([^/]+)\/topics$/);
        if (tweetTopicsMatch && method === "POST") {
          const id = decodeURIComponent(tweetTopicsMatch[1]!);
          const parsed = parseWithSchema(UpdateTweetTopicsInputSchema, await readJsonBody(req));
          return jsonResponse(service.updateTweetTopics(id, parsed, "user"));
        }

        const tweetMatch = path.match(/^\/api\/tweets\/([^/]+)$/);
        if (tweetMatch) {
          const id = decodeURIComponent(tweetMatch[1]!);
          if (method === "GET") {
            return jsonResponse(service.getTweet(id));
          }
          if (method === "PATCH") {
            const parsed = parseWithSchema(UpdateTweetInputSchema, await readJsonBody(req));
            return jsonResponse(service.updateTweet(id, parsed));
          }
        }

        // --- Topics ---
        if (path === "/api/topics" && method === "GET") {
          return jsonResponse({ topics: service.listTopics() });
        }

        if (path === "/api/topics" && method === "POST") {
          const parsed = parseWithSchema(CreateTopicInputSchema, await readJsonBody(req));
          return jsonResponse(service.createTopic(parsed), 201);
        }

        if (path === "/api/topics/merge" && method === "POST") {
          const parsed = parseWithSchema(MergeTopicsInputSchema, await readJsonBody(req));
          return jsonResponse(service.mergeTopics(parsed.from, parsed.into));
        }

        const topicMatch = path.match(/^\/api\/topics\/([^/]+)$/);
        if (topicMatch) {
          const slugOrId = decodeURIComponent(topicMatch[1]!);
          if (method === "PATCH") {
            const parsed = parseWithSchema(UpdateTopicInputSchema, await readJsonBody(req));
            return jsonResponse(service.updateTopic(slugOrId, parsed));
          }
          if (method === "DELETE") {
            const deleted = service.deleteTopic(slugOrId);
            if (!deleted) throw new ShelfError("NOT_FOUND", `Topic not found: ${slugOrId}`);
            return jsonResponse({ ok: true });
          }
        }

        // --- Cached Avatars & Media ---
        const avatarMatch = path.match(/^\/api\/avatar\/([^/]+)$/);
        if (avatarMatch && method === "GET") {
          return await serveAvatar(service, mediaDir, decodeURIComponent(avatarMatch[1]!));
        }

        const mediaMatch = path.match(/^\/api\/media\/([^/]+)$/);
        if (mediaMatch && method === "GET") {
          const safeName = basename(decodeURIComponent(mediaMatch[1]!));
          const filePath = join(mediaDir, safeName);
          if (!existsSync(filePath)) return new Response("Not found", { status: 404 });
          return new Response(Bun.file(filePath), {
            headers: { "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400" },
          });
        }

        // --- Static Frontend Assets ---
        if (existsSync(distDir)) {
          const relPath = path === "/" ? "index.html" : path.replace(/^\/+/, "");
          const candidate = resolve(distDir, relPath);
          if (candidate.startsWith(distDir) && existsSync(candidate) && !candidate.endsWith("/")) {
            const isHashedAsset = relPath.startsWith("assets/");
            return new Response(Bun.file(candidate), {
              headers: {
                "Cache-Control": isHashedAsset
                  ? "public, max-age=31536000, immutable"
                  : "no-cache",
              },
            });
          }
          const indexFile = join(distDir, "index.html");
          if (existsSync(indexFile)) {
            return new Response(Bun.file(indexFile), {
              headers: { "Cache-Control": "no-cache" },
            });
          }
        }

        return new Response("x-shelf API is running. Run `bun run build:web` to build the UI.", {
          status: 200,
        });
      } catch (err) {
        const se = toShelfError(err);
        return jsonResponse({ ok: false, error: se.message, detail: se.toJSON() }, se.httpStatus);
      }
    },
  });

  const origStop = server.stop.bind(server);
  server.stop = (closeActiveConnections?: boolean) => {
    unsubscribeService();
    stopWatcher();
    return origStop(closeActiveConnections);
  };

  return server;
}

async function serveAvatar(
  service: ShelfService,
  mediaDir: string,
  rawHandle: string
): Promise<Response> {
  const handle = rawHandle.replace(/^@+/, "");
  const safeKey = handle.toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!safeKey) return new Response("Not found", { status: 404 });

  const filePath = join(mediaDir, `avatar_${safeKey}.jpg`);
  if (existsSync(filePath)) {
    return new Response(Bun.file(filePath), {
      headers: { "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400" },
    });
  }

  const remoteUrl = service.db.getAvatarUrlForHandle(handle);
  if (!remoteUrl) return new Response("Not found", { status: 404 });
  const upgraded = upgradeAvatarUrl(remoteUrl);

  try {
    const res = await fetch(upgraded, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return new Response("Not found", { status: 404 });
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength < 100) return new Response("Not found", { status: 404 });
    writeFileSync(filePath, buf);
    return new Response(buf, {
      headers: {
        "Content-Type": res.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
