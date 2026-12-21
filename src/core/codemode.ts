import vm from "node:vm";
import { ShelfError } from "./errors.ts";
import type { ShelfService } from "./service.ts";
import type { ListTweetsFilter } from "./types.ts";

export const SHELF_SDK_DTS = `// x-shelf Code Mode SDK (injected as \`shelf\` in shelf_execute / \`xshelf exec\`)
// Write async JavaScript returning any JSON-serializable value.
// Example:
//   const { tweets } = shelf.tweets.list({ view: "untagged", compact: true, limit: 50 });
//   return { count: tweets.length, sample: tweets.slice(0, 5) };

declare const shelf: {
  stats(): {
    stats: {
      total: number; likes: number; bookmarks: number; untagged: number;
      pinned: number; archived: number; topicCount: number;
      lastSyncAt: string | null; lastSyncSource: string | null;
    };
    config: { screenName: string };
  };

  tweets: {
    list(filter?: {
      view?: "all" | "untagged" | "likes" | "bookmarks" | "pinned" | "archived";
      topic?: string;
      directOnly?: boolean;
      q?: string;
      sort?: "newest" | "oldest" | "author" | "untagged_first";
      limit?: number;
      offset?: number;
      compact?: boolean;
    }): { tweets: any[]; total: number };

    get(id: string): {
      id: string; url: string; authorHandle: string; authorName: string;
      text: string; quotedText: string; source: "like" | "bookmark" | "both";
      displayDate: string; note: string; pinned: boolean; archived: boolean;
      media: Array<{ type: string; url: string; localFile?: string; absolutePath?: string }>;
      topics: Array<{ id: number; slug: string; name: string; color: string; parentSlug: string | null }>;
    };

    update(id: string, patch: { note?: string; pinned?: boolean; archived?: boolean }): any;
    tag(tweetIds: string[], topics: Array<string | number>): { linked: number };
    untag(tweetIds: string[], topics: Array<string | number>): { removed: number };
    assignBatch(assignments: Array<{
      tweetId: string;
      topics: string[];
      note?: string;
      replace?: boolean;
    }>): { processed: number; topicsCreated: number; linksAdded: number };

    /** Calls X via twitter-cli and removes/downgrades locally. Blocked in dryRun. */
    unlike(tweetIds: string[]): Promise<{ ok: boolean; processed: number; removed: number; downgraded: number; errors: any[] }>;
    /** Calls X via twitter-cli and removes/downgrades locally. Blocked in dryRun. */
    unbookmark(tweetIds: string[]): Promise<{ ok: boolean; processed: number; removed: number; downgraded: number; errors: any[] }>;
  };

  topics: {
    list(): Array<{
      id: number; slug: string; name: string; color: string; description: string;
      parentId: number | null; parentSlug: string | null;
      tweetCount: number; directTweetCount: number;
    }>;
    get(slugOrId: string | number): any;
    create(input: { name: string; color?: string; description?: string; slug?: string; parent?: string | number | null }): any;
    update(slugOrId: string | number, patch: { name?: string; color?: string; description?: string; parent?: string | number | null }): any;
    delete(slugOrId: string | number): { deleted: boolean };
    merge(from: string | number, into: string | number): { moved: number; target: any };
  };

  sync: {
    status(): Promise<{ twitterCli: any; config: { screenName: string } }>;
    /** Pulls new likes/bookmarks from X. Blocked in dryRun. */
    run(opts?: { source?: "all" | "likes" | "bookmarks"; max?: number; screenName?: string; cacheMedia?: boolean }): Promise<any>;
    /** Downloads missing thumbnails locally. Blocked in dryRun. */
    cacheMedia(limit?: number): Promise<{ downloaded: number }>;
  };
};

declare function log(...args: unknown[]): void;
`;

export interface CodeModeResult {
  ok: true;
  dryRun: boolean;
  result: unknown;
  logs: string[];
  truncated: boolean;
  durationMs: number;
}

function clonePlain<T>(val: T): T {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val)) as T;
}

function buildSandboxSdk(service: ShelfService, dryRun: boolean) {
  const blockExternalInDryRun = (op: string) => {
    if (dryRun) {
      throw new ShelfError(
        "FORBIDDEN",
        `${op} performs external network I/O and is blocked in dryRun mode`,
        { hint: "Re-run with dryRun: false to perform external X or network actions." }
      );
    }
  };

  return Object.freeze({
    stats: () => clonePlain(service.getStats()),
    tweets: Object.freeze({
      list: (filter?: ListTweetsFilter & { compact?: boolean }) =>
        clonePlain(service.listTweets(filter ?? {})),
      get: (id: string) => clonePlain(service.getTweet(String(id), { withAbsolutePaths: true })),
      update: (id: string, patch: { note?: string; pinned?: boolean; archived?: boolean }) =>
        clonePlain(service.updateTweet(String(id), patch)),
      tag: (tweetIds: string[], topics: Array<string | number>) =>
        clonePlain(service.tagTweets(tweetIds.map(String), topics, "agent")),
      untag: (tweetIds: string[], topics: Array<string | number>) =>
        clonePlain(service.untagTweets(tweetIds.map(String), topics)),
      assignBatch: (
        assignments: Array<{
          tweetId: string;
          topics: string[];
          note?: string;
          replace?: boolean;
        }>
      ) => clonePlain(service.assignBatch(assignments, "agent")),
      unlike: async (tweetIds: string[]) => {
        blockExternalInDryRun("shelf.tweets.unlike");
        return clonePlain(await service.batchRemoveFromX(tweetIds.map(String), "unlike"));
      },
      unbookmark: async (tweetIds: string[]) => {
        blockExternalInDryRun("shelf.tweets.unbookmark");
        return clonePlain(await service.batchRemoveFromX(tweetIds.map(String), "unbookmark"));
      },
    }),
    topics: Object.freeze({
      list: () => clonePlain(service.listTopics()),
      get: (slugOrId: string | number) => clonePlain(service.getTopic(slugOrId)),
      create: (input: {
        name: string;
        color?: string;
        description?: string;
        slug?: string;
        parent?: string | number | null;
      }) => clonePlain(service.createTopic(input)),
      update: (
        slugOrId: string | number,
        patch: {
          name?: string;
          color?: string;
          description?: string;
          parent?: string | number | null;
        }
      ) => clonePlain(service.updateTopic(slugOrId, patch)),
      delete: (slugOrId: string | number) => ({ deleted: service.deleteTopic(slugOrId) }),
      merge: (from: string | number, into: string | number) =>
        clonePlain(service.mergeTopics(from, into)),
    }),
    sync: Object.freeze({
      status: async () => clonePlain(await service.getSyncStatus()),
      run: async (opts?: {
        source?: "all" | "likes" | "bookmarks";
        max?: number;
        screenName?: string;
        cacheMedia?: boolean;
      }) => {
        blockExternalInDryRun("shelf.sync.run");
        return clonePlain(await service.runSync(opts ?? {}));
      },
      cacheMedia: async (limit?: number) => {
        blockExternalInDryRun("shelf.sync.cacheMedia");
        return clonePlain(await service.cacheMedia(limit ?? 50));
      },
    }),
  });
}

/**
 * Sandboxed Code Mode runner modeled on Cloudflare Code Mode / OpenCode / cua-driver run_script.
 * Runs user/agent JavaScript in an isolated node:vm context without host globals
 * (no process, Bun, fs, fetch, require, or dynamic code generation).
 * In dryRun mode, all SQLite writes run inside a SAVEPOINT and roll back cleanly.
 */
export async function executeShelfScript(
  service: ShelfService,
  opts: {
    code: string;
    dryRun?: boolean;
    timeoutMs?: number;
    maxOutputChars?: number;
  }
): Promise<CodeModeResult> {
  const dryRun = Boolean(opts.dryRun);
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? 10_000, 100), 30_000);
  const maxOutputChars = Math.min(Math.max(opts.maxOutputChars ?? 16_000, 500), 64_000);
  const started = performance.now();

  const logs: string[] = [];
  const log = (...args: unknown[]) => {
    if (logs.length >= 100) return;
    logs.push(
      args
        .map((a) => (typeof a === "string" ? a : safeStringify(a)))
        .join(" ")
        .slice(0, 1000)
    );
  };

  const sandbox = Object.assign(Object.create(null), {
    shelf: buildSandboxSdk(service, dryRun),
    log,
    console: Object.freeze({ log, info: log, warn: log, error: log }),
  });

  const context = vm.createContext(sandbox, {
    name: "x-shelf-codemode",
    codeGeneration: { strings: false, wasm: false },
  });

  const wrapped = `(async () => {\n"use strict";\n${opts.code}\n})()`;

  const runCore = async () => {
    let script: vm.Script;
    try {
      script = new vm.Script(wrapped, { filename: "shelf-script.js" });
    } catch (err) {
      throw new ShelfError(
        "SANDBOX_ERROR",
        `Syntax error: ${err instanceof Error ? err.message : String(err)}`,
        { hint: "Pass an async JS function body that ends with `return ...`." }
      );
    }

    const promise = script.runInContext(context, { timeout: timeoutMs }) as Promise<unknown>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new ShelfError("SANDBOX_ERROR", `Script exceeded ${timeoutMs}ms timeout`, {
                  hint: "Filter or paginate in smaller chunks inside your script.",
                })
              ),
            timeoutMs
          );
        }),
      ]);
      return value;
    } catch (err) {
      if (err instanceof ShelfError) throw err;
      throw new ShelfError(
        "SANDBOX_ERROR",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const rawResult = dryRun
    ? await service.db.runInDryRunSavepoint(runCore)
    : await runCore();

  const durationMs = Math.round(performance.now() - started);
  const { value, truncated } = enforceOutputBudget(rawResult, maxOutputChars);

  return {
    ok: true,
    dryRun,
    result: value,
    logs,
    truncated,
    durationMs,
  };
}

function safeStringify(val: unknown): string {
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function enforceOutputBudget(
  raw: unknown,
  maxChars: number
): { value: unknown; truncated: boolean } {
  const safe = raw === undefined ? null : clonePlain(raw);
  const serialized = safeStringify(safe);
  if (serialized.length <= maxChars) {
    return { value: safe, truncated: false };
  }
  return {
    value: {
      truncated: true,
      originalChars: serialized.length,
      maxChars,
      hint: "Filter, map to smaller fields, or use `compact: true` inside your script before returning.",
      preview: serialized.slice(0, Math.max(200, maxChars - 300)),
    },
    truncated: true,
  };
}
