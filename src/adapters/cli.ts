import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { executeShelfScript } from "../core/codemode.ts";
import { ShelfDB } from "../core/db.ts";
import { ShelfError, toShelfError } from "../core/errors.ts";
import { getDataDir, getDbPath, getEnvPath, getMediaDir } from "../core/paths.ts";
import {
  AssignBatchItemSchema,
  ListTweetsInputSchema,
  parseWithSchema,
} from "../core/schemas.ts";
import { ShelfService } from "../core/service.ts";
import { z } from "zod";
import { startHttpServer } from "./http.ts";
import { describeShelfTopic, runMcpStdioServer } from "./mcp.ts";

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean | string[]>;
}

const VALUE_FLAGS = new Set([
  "port",
  "host",
  "view",
  "topic",
  "q",
  "sort",
  "limit",
  "offset",
  "source",
  "max",
  "user",
  "auth-token",
  "ct0",
  "cookie-string",
  "color",
  "description",
  "slug",
  "name",
  "parent",
  "media-limit",
  "fields",
  "timeout",
  "max-output",
]);

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === "-c") {
      flags.compact = true;
      continue;
    }
    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        const key = token.slice(2, eq);
        const val = token.slice(eq + 1);
        appendFlag(flags, key, val);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (VALUE_FLAGS.has(key) && next !== undefined && !next.startsWith("--")) {
          appendFlag(flags, key, next);
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function appendFlag(
  flags: Record<string, string | boolean | string[]>,
  key: string,
  val: string
): void {
  const existing = flags[key];
  if (existing === undefined) flags[key] = val;
  else if (Array.isArray(existing)) existing.push(val);
  else flags[key] = [String(existing), val];
}

function flagStr(flags: ParsedArgs["flags"], key: string): string | undefined {
  const v = flags[key];
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v[v.length - 1];
  return undefined;
}

function flagList(flags: ParsedArgs["flags"], key: string): string[] {
  const v = flags[key];
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return [v];
  return [];
}

function flagBool(flags: ParsedArgs["flags"], key: string): boolean {
  return flags[key] === true;
}

function flagNum(flags: ParsedArgs["flags"], key: string): number | undefined {
  const s = flagStr(flags, key);
  if (s === undefined) return undefined;
  const n = Number(s);
  if (Number.isNaN(n)) {
    throw new ShelfError("VALIDATION_ERROR", `Flag --${key} expects a number, got "${s}"`);
  }
  return n;
}

function projectFields(items: readonly object[], fieldsRaw?: string): readonly unknown[] {
  if (!fieldsRaw) return items;
  const fields = fieldsRaw
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  if (fields.length === 0) return items;
  return items.map((item) => {
    const out: Record<string, unknown> = {};
    const rec = item as Record<string, unknown>;
    for (const f of fields) {
      if (f in rec) out[f] = rec[f];
    }
    return out;
  });
}

function printOut(data: unknown, asJson: boolean, humanText?: string): void {
  if (asJson || !process.stdout.isTTY || !humanText) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(humanText);
  }
}

function printHelp(): void {
  console.log(`x-shelf: local-first X likes & bookmarks organizer (web UI, agent CLI, Code Mode MCP)

Usage:
  xshelf serve [--port 24310] [--host 127.0.0.1]   Start web UI, REST API, SSE & Streamable HTTP MCP
  xshelf mcp [--full | --legacy-mcp]               Run stdio MCP server (Code Mode default; --full for all tools)
  xshelf exec <js-code | -> [--dry-run] [--json]   Run sandboxed Code Mode script against the shelf SDK
  xshelf describe [overview|sdk|<tool>] [--json]   Print SDK signatures or JSON Schema for any tool
  xshelf doctor [--json]                           Check SQLite integrity, migrations, auth, and media cache
  xshelf status [--json]                           Show counts, last sync, and twitter-cli auth
  xshelf auth [--user handle] [--auth-token ...] [--ct0 ...]
  xshelf sync [--source all|likes|bookmarks] [--max 100] [--user handle] [--no-cache-media] [--json]
  xshelf import <file.json> [--source like|bookmark] [--cache-media] [--json]
  xshelf cache-media [--limit 50] [--json]

Query & organize tweets:
  xshelf list [--view all|untagged|likes|bookmarks|pinned|archived] [--topic slug] [--direct]
              [--q query] [--sort newest|oldest|author|untagged_first]
              [--limit 50] [--offset 0] [-c|--compact] [--fields id,authorHandle,text] [--json]
  xshelf get <tweet-id> [--fields ...] [--json]
  xshelf tag <tweet-id...> --topic <slug> [--dry-run] [--json]
  xshelf untag <tweet-id...> --topic <slug> [--dry-run] [--json]
  xshelf assign-batch <file.json|-> [--dry-run] [--json]
  xshelf note <tweet-id> <text> [--json]
  xshelf pin <tweet-id> | unpin <tweet-id> | archive <tweet-id> | unarchive <tweet-id>
  xshelf unlike <tweet-id...> [--dry-run] [--json]
  xshelf unbookmark <tweet-id...> [--dry-run] [--json]

Topics:
  xshelf topics list [--json]
  xshelf topics create <name> [--parent <slug>] [--color #hex] [--description text] [--json]
  xshelf topics update <slug> [--name ...] [--parent <slug|none>] [--color ...] [--description ...] [--json]
  xshelf topics delete <slug> [--dry-run] [--json]
  xshelf topics merge <from-slug> <into-slug> [--dry-run] [--json]`);
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0];
  const asJson = flagBool(flags, "json") || !process.stdout.isTTY;

  if (!cmd || cmd === "help" || flagBool(flags, "help")) {
    printHelp();
    return;
  }

  const db = new ShelfDB();
  const service = new ShelfService(db);

  try {
    if (cmd === "serve") {
      const port = flagNum(flags, "port") ?? Number(process.env.PORT || 24310);
      const host = flagStr(flags, "host") || "127.0.0.1";
      const server = startHttpServer(service, { port, host });
      console.log(`x-shelf running at http://${server.hostname}:${server.port}`);
      console.log(`Data directory: ${getDataDir()}`);
      return;
    }

    if (cmd === "mcp") {
      const fullTools = flagBool(flags, "full") || flagBool(flags, "legacy-mcp");
      await runMcpStdioServer(service, { fullTools });
      return;
    }

    if (cmd === "describe") {
      const info = describeShelfTopic(positionals[1]);
      printOut(info, flagBool(flags, "json"), info.content);
      db.close();
      return;
    }

    if (cmd === "exec") {
      const arg = positionals.slice(1).join(" ").trim();
      const code =
        !arg || arg === "-" ? await new Response(Bun.stdin.stream()).text() : arg;
      if (!code.trim()) {
        throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf exec <js-code | -> [--dry-run]");
      }
      const res = await executeShelfScript(service, {
        code,
        dryRun: flagBool(flags, "dry-run"),
        timeoutMs: flagNum(flags, "timeout"),
        maxOutputChars: flagNum(flags, "max-output"),
      });
      printOut(res, true);
      db.close();
      return;
    }

    if (cmd === "doctor") {
      const integrity = db.quickCheck();
      const envPath = getEnvPath();
      const envExists = existsSync(envPath);
      const envMode = envExists ? (statSync(envPath).mode & 0o777).toString(8).padStart(4, "0") : null;
      const mediaDir = getMediaDir();
      const mediaFiles = existsSync(mediaDir) ? readdirSync(mediaDir).length : 0;
      const { twitterCli, config } = await service.getSyncStatus();
      const stats = db.getStats();

      const report = {
        ok: integrity === "ok",
        db: { path: getDbPath(), schemaVersion: db.schemaVersion, integrity },
        media: { dir: mediaDir, cachedFiles: mediaFiles },
        env: { path: envPath, exists: envExists, mode: envMode },
        config,
        stats,
        twitterCli,
      };
      printOut(
        report,
        flagBool(flags, "json"),
        [
          `x-shelf doctor`,
          `  SQLite:      ${integrity} (schema v${db.schemaVersion}) at ${getDbPath()}`,
          `  Posts:       ${stats.total} active, ${stats.untagged} untagged, ${stats.topicCount} topics`,
          `  Media cache: ${mediaFiles} files in ${mediaDir}`,
          `  Auth env:    ${envExists ? `${envPath} (mode ${envMode})` : "not configured"}`,
          `  twitter-cli: ${twitterCli.detail}`,
        ].join("\n")
      );
      db.close();
      return;
    }

    if (cmd === "status") {
      const { stats, config } = service.getStats();
      const { twitterCli } = await service.getSyncStatus();
      const payload = { stats, config, dataDir: getDataDir(), schemaVersion: db.schemaVersion, twitterCli };
      printOut(
        payload,
        flagBool(flags, "json"),
        [
          `x-shelf (${getDataDir()})`,
          `  Posts:     ${stats.total} active (${stats.likes} likes, ${stats.bookmarks} bookmarks, ${stats.untagged} untagged, ${stats.pinned} pinned, ${stats.archived} archived)`,
          `  Topics:    ${stats.topicCount}`,
          `  Last sync: ${stats.lastSyncAt ?? "never"}`,
          `  Handle:    @${config.screenName}`,
          `  twitter:   ${twitterCli.detail}`,
        ].join("\n")
      );
      db.close();
      return;
    }

    if (cmd === "auth") {
      const res = await service.saveAuth({
        screenName: flagStr(flags, "user"),
        authToken: flagStr(flags, "auth-token"),
        ct0: flagStr(flags, "ct0"),
        cookieString: flagStr(flags, "cookie-string"),
      });
      printOut(res, flagBool(flags, "json"), res.twitterCli.detail);
      db.close();
      return;
    }

    if (cmd === "sync") {
      const result = await service.runSync({
        source: (flagStr(flags, "source") || "all") as "all" | "likes" | "bookmarks",
        max: flagNum(flags, "max") ?? 100,
        screenName: flagStr(flags, "user"),
        cacheMedia: !flagBool(flags, "no-cache-media"),
      });
      printOut(
        result,
        flagBool(flags, "json"),
        result.ok
          ? `Synced ${result.fetched} posts (${result.added} new, ${result.updated} updated, ${result.cachedMedia} thumbnails cached).`
          : `Sync failed: ${result.error}\n${result.authHint || ""}`
      );
      db.close();
      if (!result.ok) process.exit(1);
      return;
    }

    if (cmd === "import") {
      const filePath = positionals[1];
      if (!filePath) {
        throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf import <file.json> [--source like|bookmark]");
      }
      const result = await service.importJson(filePath, {
        source: (flagStr(flags, "source") || "like") as "like" | "bookmark",
        cacheMedia: flagBool(flags, "cache-media"),
        mediaLimit: flagNum(flags, "media-limit") ?? 50,
      });
      printOut(
        result,
        flagBool(flags, "json"),
        `Imported ${result.fetched} posts (${result.added} new, ${result.updated} updated, ${result.cachedMedia} thumbnails cached).`
      );
      db.close();
      return;
    }

    if (cmd === "cache-media") {
      const res = await service.cacheMedia(flagNum(flags, "limit") ?? 50);
      printOut({ ok: true, ...res }, flagBool(flags, "json"), `Cached ${res.downloaded} media thumbnails.`);
      db.close();
      return;
    }

    if (cmd === "list") {
      const compact = flagBool(flags, "compact");
      const fields = flagStr(flags, "fields");
      const parsed = parseWithSchema(ListTweetsInputSchema, {
        view: flagStr(flags, "view") || (flagBool(flags, "untagged") ? "untagged" : "all"),
        topic: flagStr(flags, "topic"),
        directOnly: flagBool(flags, "direct") || undefined,
        q: flagStr(flags, "q"),
        sort: flagStr(flags, "sort") || "newest",
        limit: flagNum(flags, "limit") ?? 50,
        offset: flagNum(flags, "offset") ?? 0,
        compact,
      });
      const res = service.listTweets(parsed);
      const projected = fields
        ? { tweets: projectFields(res.tweets, fields), total: res.total }
        : res;

      const human =
        res.tweets.length === 0
          ? "No tweets match this filter."
          : res.tweets
              .map((t) => {
                if ("author" in t) {
                  const tags = t.topics.length ? ` [${t.topics.join(", ")}]` : " [untagged]";
                  return `${t.id}  ${t.author} (${t.date})${tags}\n  ${t.text.replace(/\s+/g, " ").slice(0, 120)}`;
                }
                const tags = t.topics.length
                  ? ` [${t.topics.map((x) => x.slug).join(", ")}]`
                  : " [untagged]";
                return `${t.id}  ${t.authorHandle} (${t.displayDate || t.source})${tags}\n  ${t.text.replace(/\s+/g, " ").slice(0, 120)}`;
              })
              .join("\n\n") + `\n\nShowing ${res.tweets.length} of ${res.total}`;
      printOut(projected, flagBool(flags, "json"), human);
      db.close();
      return;
    }

    if (cmd === "get") {
      const id = positionals[1];
      if (!id) throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf get <tweet-id>");
      const tweet = service.getTweet(id, { withAbsolutePaths: true });
      const fields = flagStr(flags, "fields");
      const out = fields ? projectFields([tweet], fields)[0] : tweet;
      printOut(out, true);
      db.close();
      return;
    }

    if (cmd === "topics") {
      const sub = positionals[1] || "list";
      const dryRun = flagBool(flags, "dry-run");
      if (sub === "list") {
        const topics = service.listTopics();
        printOut(
          { topics },
          flagBool(flags, "json"),
          topics.length
            ? topics
                .map((t) => {
                  const prefix = t.parentSlug ? "  ↳ " : "";
                  return `${(prefix + t.slug).padEnd(28)} ${String(t.tweetCount).padStart(4)}  ${t.name}`;
                })
                .join("\n")
            : "No topics yet."
        );
      } else if (sub === "create") {
        const name = positionals.slice(2).join(" ").trim();
        if (!name) throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf topics create <name> [--parent <slug>]");
        const topic = service.createTopic({
          name,
          color: flagStr(flags, "color"),
          description: flagStr(flags, "description"),
          slug: flagStr(flags, "slug"),
          parent: flagStr(flags, "parent"),
        });
        printOut(topic, flagBool(flags, "json"), `Topic ready: ${topic.name} (${topic.slug})`);
      } else if (sub === "update") {
        const slug = positionals[2];
        if (!slug) {
          throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf topics update <slug> [--name ...] [--parent <slug|none>]");
        }
        const topic = service.updateTopic(slug, {
          name: flagStr(flags, "name"),
          color: flagStr(flags, "color"),
          description: flagStr(flags, "description"),
          parent: flagStr(flags, "parent"),
        });
        printOut(topic, flagBool(flags, "json"), `Updated topic: ${topic.name} (${topic.slug})`);
      } else if (sub === "delete") {
        const slug = positionals[2];
        if (!slug) throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf topics delete <slug>");
        const deleted = dryRun
          ? await db.runInDryRunSavepoint(() => db.deleteTopic(slug))
          : service.deleteTopic(slug);
        printOut(
          { deleted, dryRun },
          flagBool(flags, "json"),
          `${dryRun ? "[dry-run] " : ""}${deleted ? `Deleted topic: ${slug}` : `Not found: ${slug}`}`
        );
      } else if (sub === "merge") {
        const from = positionals[2];
        const into = positionals[3];
        if (!from || !into) {
          throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf topics merge <from-slug> <into-slug>");
        }
        const result = dryRun
          ? await db.runInDryRunSavepoint(() => db.mergeTopics(from, into))
          : service.mergeTopics(from, into);
        printOut(
          { ...result, dryRun },
          flagBool(flags, "json"),
          `${dryRun ? "[dry-run] " : ""}Merged ${from} into ${result.target.slug} (${result.moved} tweets moved).`
        );
      } else {
        throw new ShelfError("VALIDATION_ERROR", `Unknown topics subcommand: ${sub}`);
      }
      db.close();
      return;
    }

    if (cmd === "tag" || cmd === "untag") {
      const tweetIds = positionals.slice(1);
      const topics = flagList(flags, "topic");
      const dryRun = flagBool(flags, "dry-run");
      if (tweetIds.length === 0 || topics.length === 0) {
        throw new ShelfError("VALIDATION_ERROR", `Usage: xshelf ${cmd} <tweet-id...> --topic <slug>`);
      }
      if (cmd === "tag") {
        const res = dryRun
          ? await db.runInDryRunSavepoint(() => db.tagTweets(tweetIds, topics, "agent"))
          : service.tagTweets(tweetIds, topics, "agent");
        printOut(
          { ...res, dryRun },
          flagBool(flags, "json"),
          `${dryRun ? "[dry-run] " : ""}Linked ${res.linked} topic assignment(s).`
        );
      } else {
        const res = dryRun
          ? await db.runInDryRunSavepoint(() => db.untagTweets(tweetIds, topics))
          : service.untagTweets(tweetIds, topics);
        printOut(
          { ...res, dryRun },
          flagBool(flags, "json"),
          `${dryRun ? "[dry-run] " : ""}Removed ${res.removed} topic assignment(s).`
        );
      }
      db.close();
      return;
    }

    if (cmd === "assign-batch") {
      const target = positionals[1] || "-";
      const dryRun = flagBool(flags, "dry-run");
      const rawText =
        target === "-" ? await new Response(Bun.stdin.stream()).text() : readFileSync(target, "utf8");
      const parsed = parseWithSchema(z.array(AssignBatchItemSchema).min(1), JSON.parse(rawText));
      const res = dryRun
        ? await db.runInDryRunSavepoint(() => db.assignBatch(parsed, "agent"))
        : service.assignBatch(parsed, "agent");
      printOut(
        { ...res, dryRun },
        flagBool(flags, "json"),
        `${dryRun ? "[dry-run] " : ""}Processed ${res.processed} tweets (${res.topicsCreated} topics created, ${res.linksAdded} links added).`
      );
      db.close();
      return;
    }

    if (cmd === "note") {
      const id = positionals[1];
      const text = positionals.slice(2).join(" ");
      if (!id) throw new ShelfError("VALIDATION_ERROR", "Usage: xshelf note <tweet-id> <text>");
      const updated = service.updateTweet(id, { note: text });
      printOut(updated, flagBool(flags, "json"), `Updated note on ${id}.`);
      db.close();
      return;
    }

    if (cmd === "unlike" || cmd === "unbookmark") {
      const ids = positionals.slice(1);
      const dryRun = flagBool(flags, "dry-run");
      if (ids.length === 0) throw new ShelfError("VALIDATION_ERROR", `Usage: xshelf ${cmd} <tweet-id...>`);
      if (dryRun) {
        const preview = ids.map((id) => {
          const t = db.getTweet(id);
          return {
            id,
            exists: Boolean(t),
            currentSource: t?.source ?? null,
            wouldRemoveLocally: t ? t.source === (cmd === "unlike" ? "like" : "bookmark") : false,
          };
        });
        printOut({ ok: true, dryRun: true, action: cmd, preview }, flagBool(flags, "json"));
        db.close();
        return;
      }
      const res = await service.batchRemoveFromX(ids, cmd);
      printOut(res, flagBool(flags, "json"));
      db.close();
      if (!res.ok) process.exit(1);
      return;
    }

    if (cmd === "pin" || cmd === "unpin" || cmd === "archive" || cmd === "unarchive") {
      const id = positionals[1];
      if (!id) throw new ShelfError("VALIDATION_ERROR", `Usage: xshelf ${cmd} <tweet-id>`);
      const patch =
        cmd === "pin"
          ? { pinned: true }
          : cmd === "unpin"
            ? { pinned: false }
            : cmd === "archive"
              ? { archived: true }
              : { archived: false };
      const updated = service.updateTweet(id, patch);
      printOut(updated, flagBool(flags, "json"), `Updated ${id} (${cmd}).`);
      db.close();
      return;
    }

    throw new ShelfError("VALIDATION_ERROR", `Unknown command: ${cmd}`, {
      hint: "Run `xshelf --help` or `xshelf describe`.",
    });
  } catch (err) {
    db.close();
    const se = toShelfError(err);
    if (asJson) {
      console.error(JSON.stringify({ ok: false, error: se.toJSON() }, null, 2));
    } else {
      console.error(`Error [${se.code}]: ${se.message}${se.hint ? `\nHint: ${se.hint}` : ""}`);
    }
    process.exit(se.exitCode);
  }
}
