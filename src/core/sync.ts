import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShelfDB } from "./db.ts";
import { getMediaDir, loadConfig, loadExtraEnv } from "./paths.ts";
import type { SyncResult, TweetMediaItem, TwitterCliStatus, UpsertTweetInput } from "./types.ts";

interface TwitterCliEnvelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

export interface TwitterCliTweet {
  id: string;
  text: string;
  author?: {
    name?: string;
    screenName?: string;
    profileImageUrl?: string;
  };
  createdAt?: string;
  createdAtISO?: string;
  createdAtLocal?: string;
  media?: Array<{
    type?: string;
    url?: string;
    posterUrl?: string;
    altText?: string;
    width?: number;
    height?: number;
  }>;
  quotedTweet?: {
    text?: string;
    author?: { screenName?: string; name?: string };
  };
  articleTitle?: string;
}

function buildTwitterEnv(): Record<string, string> {
  const merged: Record<string, string> = { ...loadExtraEnv() };
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) merged[k] = v;
  }
  return merged;
}

function hasAuthEnv(env: Record<string, string>): boolean {
  return Boolean(
    env.TWITTER_COOKIE_STRING || (env.TWITTER_AUTH_TOKEN && env.TWITTER_CT0)
  );
}

async function runTwitterCli(args: string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const proc = Bun.spawn(["twitter", ...args], {
    env: buildTwitterEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

export function upgradeAvatarUrl(url: string): string {
  const clean = url.trim();
  return clean ? clean.replace("_normal.", "_bigger.") : "";
}

export async function checkTwitterCliStatus(): Promise<TwitterCliStatus> {
  const hasEnv = hasAuthEnv(buildTwitterEnv());
  try {
    const res = await runTwitterCli(["status", "--json"]);
    const raw = res.stdout.trim();
    if (raw) {
      const parsed = JSON.parse(raw) as TwitterCliEnvelope<{
        authenticated?: boolean;
        user?: { screenName?: string; screen_name?: string };
      }>;
      if (parsed.ok && parsed.data?.authenticated) {
        const sn = parsed.data.user?.screenName || parsed.data.user?.screen_name || null;
        return {
          installed: true,
          authenticated: true,
          screenName: sn,
          hasEnvCredentials: hasEnv,
          detail: sn ? `Authenticated as @${sn}` : "Authenticated",
        };
      }
      const rawErr = parsed.error?.message || "";
      const friendly = rawErr.toLowerCase().includes("no twitter cookies")
        ? "No x.com session cookies detected. Set TWITTER_AUTH_TOKEN and TWITTER_CT0 via `xshelf auth` or the Sync sheet."
        : rawErr || "Not authenticated. Set TWITTER_AUTH_TOKEN and TWITTER_CT0 in ~/.config/x-shelf/env.";
      return {
        installed: true,
        authenticated: false,
        screenName: null,
        hasEnvCredentials: hasEnv,
        detail: friendly,
      };
    }
    return {
      installed: true,
      authenticated: false,
      screenName: null,
      hasEnvCredentials: hasEnv,
      detail: res.stderr.trim() || "twitter-cli could not find session cookies.",
    };
  } catch (err) {
    return {
      installed: false,
      authenticated: false,
      screenName: null,
      hasEnvCredentials: hasEnv,
      detail: err instanceof Error ? err.message : "twitter-cli is not installed",
    };
  }
}

export function normalizeTwitterCliTweet(
  raw: TwitterCliTweet,
  source: "like" | "bookmark"
): UpsertTweetInput {
  const handle = raw.author?.screenName || "unknown";
  const url = `https://x.com/${handle}/status/${raw.id}`;
  const media: TweetMediaItem[] = (raw.media ?? [])
    .filter((m) => Boolean(m.posterUrl || m.url))
    .map((m) => ({
      type: m.type === "video" || m.type === "animated_gif" ? m.type : "photo",
      url: m.posterUrl || m.url || "",
      posterUrl: m.posterUrl,
      altText: m.altText,
      width: m.width,
      height: m.height,
    }));

  const quotedText = raw.quotedTweet?.text
    ? `${raw.quotedTweet.author?.screenName ? `@${raw.quotedTweet.author.screenName}: ` : ""}${raw.quotedTweet.text}`
    : "";

  const text = raw.articleTitle
    ? `${raw.articleTitle}\n\n${raw.text || ""}`.trim()
    : raw.text || "";

  const iso = raw.createdAtISO || "";
  const displayDate = iso ? formatShortDate(iso) : raw.createdAtLocal || raw.createdAt || "";

  return {
    id: String(raw.id),
    url,
    authorHandle: handle,
    authorName: raw.author?.name || "",
    authorAvatar: upgradeAvatarUrl(raw.author?.profileImageUrl || ""),
    text,
    quotedText,
    source,
    createdAt: iso,
    displayDate,
    media,
    rawJson: JSON.stringify(raw),
  };
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function normalizeGenericJsonItem(
  item: Record<string, unknown>,
  fallbackSource: "like" | "bookmark"
): UpsertTweetInput | null {
  if (item.author && typeof item.author === "object") {
    return normalizeTwitterCliTweet(item as unknown as TwitterCliTweet, fallbackSource);
  }

  const id = String(item.id || "").trim();
  if (!id) return null;

  const handle = String(item.handle || item.authorHandle || item.screenName || "unknown")
    .trim()
    .replace(/^@+/, "");
  const url = String(item.url || `https://x.com/${handle}/status/${id}`);
  const rawSource = String(item.source || fallbackSource).toLowerCase();
  const source: "like" | "bookmark" = rawSource.includes("bookmark") ? "bookmark" : "like";

  const rawText = cleanScrapedText(String(item.text || ""));
  const quoteSplit = splitInlineQuote(rawText);

  const rawMedia = Array.isArray(item.media) ? item.media : [];
  const media: TweetMediaItem[] = [];
  for (const m of rawMedia) {
    if (typeof m === "string" && m.trim()) {
      const upgraded = m.replace("name=small", "name=large").replace("name=240x240", "name=large");
      media.push({
        type: upgraded.includes("video_thumb") ? "video" : "photo",
        url: upgraded,
      });
    } else if (m && typeof m === "object" && "url" in m) {
      const mo = m as TweetMediaItem;
      if (mo.url) media.push(mo);
    }
  }

  return {
    id,
    url,
    authorHandle: handle,
    authorName: String(item.authorName || item.author || ""),
    authorAvatar: upgradeAvatarUrl(String(item.authorAvatar || "")),
    text: quoteSplit.text,
    quotedText: String(item.quotedText || quoteSplit.quotedText || ""),
    source,
    createdAt: String(item.createdAt || ""),
    displayDate: String(item.displayDate || item.date || ""),
    media,
  };
}

function cleanScrapedText(raw: string): string {
  let s = raw.trim();
  s = s.replace(/\[\]\(\/[^)]+\)/g, " ");
  s = s.replace(/\s*\d+(?:\.\d+)?[KM]?\s*\[\]\(\/[A-Za-z0-9_]+\).*$/, "");
  s = s.replace(/(?:\bShow more)?\s*\d+(?:\.\d+)?[KM]?\s*$/, (match) => {
    if (/^\s*(19|20)\d{2}$/.test(match)) return match;
    if (/^\s*\d{1,3}$/.test(match)) return match;
    return "";
  });
  return s.replace(/\s+/g, " ").trim();
}

function splitInlineQuote(text: string): { text: string; quotedText: string } {
  const idx = text.indexOf("Quote");
  if (idx > 10) {
    const after = text.slice(idx + 5);
    if (/@[A-Za-z0-9_]+·/.test(after.slice(0, 80))) {
      return { text: text.slice(0, idx).trim(), quotedText: after.trim() };
    }
  }
  return { text, quotedText: "" };
}

async function runTwitterAction(
  command: "like" | "unlike" | "bookmark" | "unbookmark",
  tweetId: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanId = tweetId.trim();
  if (!/^\d+$/.test(cleanId)) {
    return { ok: false, error: `Invalid tweet ID: ${tweetId}` };
  }
  const res = await runTwitterCli([command, cleanId, "--json"]);
  const raw = res.stdout.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as TwitterCliEnvelope<unknown>;
      if (parsed.ok) return { ok: true };
      return {
        ok: false,
        error:
          parsed.error?.message || `twitter ${command} returned ${parsed.error?.code || "error"}`,
      };
    } catch {
      // Fall through to exitCode check.
    }
  }
  if (res.exitCode === 0) return { ok: true };
  return {
    ok: false,
    error:
      res.stderr.trim() || raw.slice(0, 200) || `twitter ${command} failed (exit ${res.exitCode})`,
  };
}

export function unlikeTweetOnX(tweetId: string) {
  return runTwitterAction("unlike", tweetId);
}

export function unbookmarkTweetOnX(tweetId: string) {
  return runTwitterAction("unbookmark", tweetId);
}

export async function syncFromTwitterCli(
  db: ShelfDB,
  opts: {
    source?: "likes" | "bookmarks" | "all";
    max?: number;
    screenName?: string;
    cacheMedia?: boolean;
  } = {}
): Promise<SyncResult> {
  const source = opts.source ?? "all";
  const max = opts.max ?? 100;
  const cfg = loadConfig();
  let screenName = (opts.screenName || cfg.screenName || "").replace(/^@+/, "");
  const startedAt = new Date().toISOString();

  if (!screenName && (source === "likes" || source === "all")) {
    const status = await checkTwitterCliStatus();
    if (status.screenName) {
      screenName = status.screenName.replace(/^@+/, "");
    }
  }

  if (!screenName && (source === "likes" || source === "all")) {
    return {
      ok: false,
      source,
      fetched: 0,
      added: 0,
      updated: 0,
      cachedMedia: 0,
      error:
        "X handle is required to sync likes. Pass --user <handle>, set XSHELF_SCREEN_NAME, or run `xshelf auth --user <handle>`.",
    };
  }

  const tasks: Array<{ kind: "like" | "bookmark"; args: string[] }> = [];
  if (source === "likes" || source === "all") {
    tasks.push({ kind: "like", args: ["likes", screenName, "--max", String(max), "--json"] });
  }
  if (source === "bookmarks" || source === "all") {
    tasks.push({ kind: "bookmark", args: ["bookmarks", "--max", String(max), "--json"] });
  }

  let totalFetched = 0;
  let totalAdded = 0;
  let totalUpdated = 0;
  const errors: string[] = [];

  for (const task of tasks) {
    const res = await runTwitterCli(task.args);
    const raw = res.stdout.trim();
    if (!raw) {
      errors.push(res.stderr.trim() || `twitter ${task.args[0]} exited with code ${res.exitCode}`);
      continue;
    }

    let parsed: TwitterCliEnvelope<TwitterCliTweet[]>;
    try {
      parsed = JSON.parse(raw) as TwitterCliEnvelope<TwitterCliTweet[]>;
    } catch {
      errors.push(`Unexpected output from twitter ${task.args[0]}: ${raw.slice(0, 160)}`);
      continue;
    }

    if (!parsed.ok || !Array.isArray(parsed.data)) {
      errors.push(
        parsed.error?.message ||
          `twitter ${task.args[0]} returned ${parsed.error?.code || "error"}`
      );
      continue;
    }

    const normalized = parsed.data.map((t) => normalizeTwitterCliTweet(t, task.kind));
    const counts = db.upsertTweets(normalized);
    totalFetched += normalized.length;
    totalAdded += counts.added;
    totalUpdated += counts.updated;
  }

  if (errors.length > 0 && totalFetched === 0) {
    const msg = errors.join("; ");
    db.recordSyncRun({
      source,
      status: "error",
      fetchedCount: 0,
      addedCount: 0,
      message: msg,
      startedAt,
    });
    return {
      ok: false,
      source,
      fetched: 0,
      added: 0,
      updated: 0,
      cachedMedia: 0,
      error: msg,
      authHint:
        "Export TWITTER_AUTH_TOKEN and TWITTER_CT0 from x.com cookies via `xshelf auth --auth-token ... --ct0 ...`.",
    };
  }

  let cachedMedia = 0;
  if (opts.cacheMedia !== false) {
    cachedMedia = await cachePendingMedia(db, 40);
  }

  db.recordSyncRun({
    source,
    status: "ok",
    fetchedCount: totalFetched,
    addedCount: totalAdded,
    message: errors.length > 0 ? `Partial warnings: ${errors.join("; ")}` : "",
    startedAt,
  });

  return {
    ok: true,
    source,
    fetched: totalFetched,
    added: totalAdded,
    updated: totalUpdated,
    cachedMedia,
    error: errors.length > 0 ? errors.join("; ") : undefined,
  };
}

export async function importFromJsonFile(
  db: ShelfDB,
  filePath: string,
  opts: { source?: "like" | "bookmark"; cacheMedia?: boolean; mediaLimit?: number } = {}
): Promise<SyncResult> {
  const startedAt = new Date().toISOString();
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown[] }).data)
      ? (raw as { data: unknown[] }).data
      : [];

  const fallbackSource = opts.source ?? "like";
  const normalized: UpsertTweetInput[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const norm = normalizeGenericJsonItem(item as Record<string, unknown>, fallbackSource);
    if (norm) normalized.push(norm);
  }

  const { added, updated } = db.upsertTweets(normalized);
  let cachedMedia = 0;
  if (opts.cacheMedia) {
    cachedMedia = await cachePendingMedia(db, opts.mediaLimit ?? 50);
  }

  db.recordSyncRun({
    source: `import:${fallbackSource}`,
    status: "ok",
    fetchedCount: normalized.length,
    addedCount: added,
    message: `Imported from ${filePath}`,
    startedAt,
  });

  return {
    ok: true,
    source: `import:${fallbackSource}`,
    fetched: normalized.length,
    added,
    updated,
    cachedMedia,
  };
}

export async function cachePendingMedia(db: ShelfDB, limit = 50): Promise<number> {
  const mediaDir = getMediaDir();
  const { tweets } = db.listTweets({ limit: 500 });

  interface PendingJob {
    tweetId: string;
    mediaIndex: number;
    item: TweetMediaItem;
    fileName: string;
    destPath: string;
  }

  const jobs: PendingJob[] = [];
  const tweetMediaMap = new Map<string, TweetMediaItem[]>();

  for (const tweet of tweets) {
    if (tweet.media.length === 0) continue;
    tweetMediaMap.set(
      tweet.id,
      tweet.media.map((m) => ({ ...m }))
    );
    for (let i = 0; i < tweet.media.length; i++) {
      if (jobs.length >= limit) break;
      const m = tweet.media[i]!;
      if (m.localFile && existsSync(join(mediaDir, m.localFile))) continue;
      if (!m.url) continue;
      const fileName = `${tweet.id}_${i}.jpg`;
      jobs.push({
        tweetId: tweet.id,
        mediaIndex: i,
        item: m,
        fileName,
        destPath: join(mediaDir, fileName),
      });
    }
    if (jobs.length >= limit) break;
  }

  // Bounded concurrency (6 parallel downloads) instead of serial fetch loop.
  let downloaded = 0;
  const changedTweets = new Set<string>();
  const concurrency = 6;
  let cursor = 0;

  async function worker() {
    while (cursor < jobs.length) {
      const job = jobs[cursor++]!;
      try {
        const res = await fetch(job.item.url, {
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) continue;
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength <= 500) continue;
        writeFileSync(job.destPath, buf);
        const list = tweetMediaMap.get(job.tweetId);
        if (list?.[job.mediaIndex]) {
          list[job.mediaIndex] = { ...job.item, localFile: job.fileName };
          changedTweets.add(job.tweetId);
          downloaded++;
        }
      } catch {
        // Leave remote URL intact on transient network failure.
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

  for (const tweetId of changedTweets) {
    const media = tweetMediaMap.get(tweetId);
    if (media) db.updateTweetMedia(tweetId, media);
  }

  return downloaded;
}
