import { existsSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { ShelfDB } from "./db.ts";
import { getMediaDir, loadConfig, saveAuthEnv, saveConfig } from "./paths.ts";
import {
  cachePendingMedia,
  checkTwitterCliStatus,
  syncFromTwitterCli,
  unbookmarkTweetOnX,
  unlikeTweetOnX,
  upgradeAvatarUrl,
} from "./sync.ts";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function readJsonBody<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new Error("Invalid JSON body");
  }
}

export function startServer(
  db: ShelfDB,
  opts: { port?: number; host?: string; distDir?: string } = {}
) {
  const port = opts.port ?? Number(process.env.PORT || 24310);
  const host = opts.host ?? "127.0.0.1";
  const distDir = opts.distDir ?? resolve(import.meta.dir, "..", "web", "dist");
  const mediaDir = getMediaDir();

  const server = Bun.serve({
    hostname: host,
    port,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;

      try {
        if (path === "/api/health" && method === "GET") {
          return jsonResponse({ ok: true });
        }

        if (path === "/api/stats" && method === "GET") {
          return jsonResponse({
            stats: db.getStats(),
            config: loadConfig(),
          });
        }

        if (path === "/api/sync/status" && method === "GET") {
          const status = await checkTwitterCliStatus();
          return jsonResponse({
            twitterCli: status,
            config: loadConfig(),
          });
        }

        if (path === "/api/sync" && method === "POST") {
          const body: {
            source?: "all" | "likes" | "bookmarks";
            max?: number;
            screenName?: string;
          } = await readJsonBody<{
            source?: "all" | "likes" | "bookmarks";
            max?: number;
            screenName?: string;
          }>(req).catch(() => ({}));
          if (body.screenName) {
            saveConfig({ screenName: body.screenName.replace(/^@+/, "") });
          }
          const result = await syncFromTwitterCli(db, {
            source: body.source ?? "all",
            max: body.max ?? 100,
            screenName: body.screenName,
            cacheMedia: true,
          });
          return jsonResponse(result, result.ok ? 200 : 400);
        }

        if (path === "/api/auth" && method === "POST") {
          const body = await readJsonBody<{
            screenName?: string;
            authToken?: string;
            ct0?: string;
          }>(req);
          if (body.screenName?.trim()) {
            saveConfig({ screenName: body.screenName.trim().replace(/^@+/, "") });
          }
          if (body.authToken?.trim() || body.ct0?.trim()) {
            saveAuthEnv({
              TWITTER_AUTH_TOKEN: body.authToken,
              TWITTER_CT0: body.ct0,
            });
          }
          const status = await checkTwitterCliStatus();
          if (!loadConfig().screenName && status.screenName) {
            saveConfig({ screenName: status.screenName.replace(/^@+/, "") });
          }
          return jsonResponse({ ok: true, twitterCli: status, config: loadConfig() });
        }

        if (path === "/api/cache-media" && method === "POST") {
          const body: { limit?: number } = await readJsonBody<{ limit?: number }>(
            req
          ).catch(() => ({}));
          const downloaded = await cachePendingMedia(db, body.limit ?? 50);
          return jsonResponse({ ok: true, downloaded });
        }

        if (path === "/api/tweets" && method === "GET") {
          const view = (url.searchParams.get("view") || "all") as
            | "all"
            | "untagged"
            | "likes"
            | "bookmarks"
            | "pinned"
            | "archived";
          const topic = url.searchParams.get("topic") || undefined;
          const directOnly = url.searchParams.get("direct") === "true";
          const q = url.searchParams.get("q") || undefined;
          const sort = (url.searchParams.get("sort") || "newest") as
            | "newest"
            | "oldest"
            | "author"
            | "untagged_first";
          const limit = Number(url.searchParams.get("limit") || 80);
          const offset = Number(url.searchParams.get("offset") || 0);

          const data = db.listTweets({ view, topic, directOnly, q, sort, limit, offset });
          return jsonResponse(data);
        }

        const tweetMatch = path.match(/^\/api\/tweets\/([^/]+)$/);
        if (tweetMatch) {
          const id = decodeURIComponent(tweetMatch[1]!);
          if (method === "GET") {
            const tweet = db.getTweet(id);
            if (!tweet) return jsonResponse({ error: "Tweet not found" }, 404);
            return jsonResponse(tweet);
          }
          if (method === "PATCH") {
            const body = await readJsonBody<{
              note?: string;
              pinned?: boolean;
              archived?: boolean;
            }>(req);
            const updated = db.updateTweet(id, body);
            if (!updated) return jsonResponse({ error: "Tweet not found" }, 404);
            return jsonResponse(updated);
          }
        }

        const tweetTopicMatch = path.match(/^\/api\/tweets\/([^/]+)\/topics$/);
        if (tweetTopicMatch && method === "POST") {
          const id = decodeURIComponent(tweetTopicMatch[1]!);
          const body = await readJsonBody<{
            add?: string[];
            remove?: string[];
          }>(req);
          if (body.add?.length) {
            db.tagTweets([id], body.add, "user");
          }
          if (body.remove?.length) {
            db.untagTweets([id], body.remove);
          }
          const updated = db.getTweet(id);
          if (!updated) return jsonResponse({ error: "Tweet not found" }, 404);
          return jsonResponse(updated);
        }

        const tweetActionMatch = path.match(/^\/api\/tweets\/([^/]+)\/(unlike|unbookmark)$/);
        if (tweetActionMatch && method === "POST") {
          const id = decodeURIComponent(tweetActionMatch[1]!);
          const action = tweetActionMatch[2]! as "unlike" | "unbookmark";
          const tweet = db.getTweet(id);
          if (!tweet) return jsonResponse({ error: "Tweet not found" }, 404);

          const remoteRes =
            action === "unlike" ? await unlikeTweetOnX(id) : await unbookmarkTweetOnX(id);
          if (!remoteRes.ok) {
            return jsonResponse({ error: remoteRes.error || `Failed to ${action} on X` }, 502);
          }

          const localRes = db.removeTweetSource(id, action === "unlike" ? "like" : "bookmark");
          return jsonResponse({ ok: true, action, ...localRes });
        }

        if (path === "/api/tweets/batch-remove" && method === "POST") {
          const body = await readJsonBody<{
            tweetIds: string[];
            action?: "unlike" | "unbookmark" | "both";
          }>(req);
          if (!Array.isArray(body.tweetIds) || body.tweetIds.length === 0) {
            return jsonResponse({ error: "tweetIds must be a non-empty array" }, 400);
          }
          const action = body.action ?? "both";
          let processed = 0;
          let removed = 0;
          let downgraded = 0;
          const errors: Array<{ id: string; error: string }> = [];

          for (const id of body.tweetIds) {
            const tweet = db.getTweet(id);
            if (!tweet) continue;
            const doUnlike =
              (action === "unlike" || action === "both") &&
              (tweet.source === "like" || tweet.source === "both");
            const doUnbookmark =
              (action === "unbookmark" || action === "both") &&
              (tweet.source === "bookmark" || tweet.source === "both");

            let hadError = false;
            if (doUnlike) {
              const r = await unlikeTweetOnX(id);
              if (!r.ok) {
                errors.push({ id, error: r.error || "Failed to unlike" });
                hadError = true;
              } else {
                const lr = db.removeTweetSource(id, "like");
                if (lr.removed) removed++;
                else downgraded++;
              }
            }
            if (doUnbookmark) {
              const r = await unbookmarkTweetOnX(id);
              if (!r.ok) {
                errors.push({ id, error: r.error || "Failed to unbookmark" });
                hadError = true;
              } else {
                const lr = db.removeTweetSource(id, "bookmark");
                if (lr.removed) removed++;
                else downgraded++;
              }
            }
            if (!hadError && (doUnlike || doUnbookmark)) processed++;
          }

          return jsonResponse({
            ok: errors.length === 0,
            processed,
            removed,
            downgraded,
            errors,
          });
        }

        if (path === "/api/tweets/batch-tag" && method === "POST") {
          const body = await readJsonBody<{
            tweetIds: string[];
            add?: string[];
            remove?: string[];
          }>(req);
          if (!Array.isArray(body.tweetIds) || body.tweetIds.length === 0) {
            return jsonResponse({ error: "tweetIds must be a non-empty array" }, 400);
          }
          let linked = 0;
          let removed = 0;
          if (body.add?.length) {
            linked = db.tagTweets(body.tweetIds, body.add, "user").linked;
          }
          if (body.remove?.length) {
            removed = db.untagTweets(body.tweetIds, body.remove).removed;
          }
          return jsonResponse({ ok: true, linked, removed });
        }

        if (path === "/api/topics" && method === "GET") {
          return jsonResponse({ topics: db.listTopics() });
        }

        if (path === "/api/topics" && method === "POST") {
          const body = await readJsonBody<{
            name: string;
            color?: string;
            description?: string;
            parent?: string | number | null;
          }>(req);
          const topic = db.createTopic(body);
          return jsonResponse(topic, 201);
        }

        const topicMatch = path.match(/^\/api\/topics\/([^/]+)$/);
        if (topicMatch) {
          const slugOrId = decodeURIComponent(topicMatch[1]!);
          if (method === "PATCH") {
            const body = await readJsonBody<{
              name?: string;
              color?: string;
              description?: string;
              position?: number;
              parent?: string | number | null;
            }>(req);
            const topic = db.updateTopic(slugOrId, body);
            return jsonResponse(topic);
          }
          if (method === "DELETE") {
            const deleted = db.deleteTopic(slugOrId);
            if (!deleted) return jsonResponse({ error: "Topic not found" }, 404);
            return jsonResponse({ ok: true });
          }
        }

        if (path === "/api/topics/merge" && method === "POST") {
          const body = await readJsonBody<{ from: string; into: string }>(req);
          const result = db.mergeTopics(body.from, body.into);
          return jsonResponse(result);
        }

        const avatarMatch = path.match(/^\/api\/avatar\/([^/]+)$/);
        if (avatarMatch && method === "GET") {
          const handle = decodeURIComponent(avatarMatch[1]!).replace(/^@+/, "");
          const safeKey = handle.toLowerCase().replace(/[^a-z0-9_]/g, "");
          if (!safeKey) return new Response("Not found", { status: 404 });
          const filePath = join(mediaDir, `avatar_${safeKey}.jpg`);
          if (existsSync(filePath)) {
            return new Response(Bun.file(filePath), {
              headers: { "Cache-Control": "public, max-age=604800" },
            });
          }
          const remoteUrl = db.getAvatarUrlForHandle(handle);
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
                "Cache-Control": "public, max-age=604800",
              },
            });
          } catch {
            return new Response("Not found", { status: 404 });
          }
        }

        const mediaMatch = path.match(/^\/api\/media\/([^/]+)$/);
        if (mediaMatch && method === "GET") {
          const safeName = basename(decodeURIComponent(mediaMatch[1]!));
          const filePath = join(mediaDir, safeName);
          if (!existsSync(filePath)) {
            return new Response("Not found", { status: 404 });
          }
          return new Response(Bun.file(filePath), {
            headers: { "Cache-Control": "public, max-age=86400" },
          });
        }

        // Static frontend serving (production dist build)
        if (existsSync(distDir)) {
          const relPath = path === "/" ? "index.html" : path.replace(/^\/+/, "");
          const candidate = resolve(distDir, relPath);
          if (candidate.startsWith(distDir) && existsSync(candidate) && !candidate.endsWith("/")) {
            return new Response(Bun.file(candidate));
          }
          const indexFile = join(distDir, "index.html");
          if (existsSync(indexFile)) {
            return new Response(Bun.file(indexFile));
          }
        }

        return new Response(
          "x-shelf API is running. Run `bun run build:web` to build the UI.",
          { status: 200 }
        );
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : String(err) },
          400
        );
      }
    },
  });

  return server;
}
