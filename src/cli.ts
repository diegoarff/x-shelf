#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ShelfDB } from "./db.ts";
import { runMcpServer } from "./mcp.ts";
import { getDataDir, getMediaDir, loadConfig, saveAuthEnv, saveConfig } from "./paths.ts";
import { startServer } from "./server.ts";
import {
  cachePendingMedia,
  checkTwitterCliStatus,
  importFromJsonFile,
  syncFromTwitterCli,
  unbookmarkTweetOnX,
  unlikeTweetOnX,
} from "./sync.ts";

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean | string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const eq = key.indexOf("=");
      if (eq !== -1) {
        pushFlag(flags, key.slice(0, eq), key.slice(eq + 1));
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          pushFlag(flags, key, next);
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function pushFlag(
  flags: Record<string, string | boolean | string[]>,
  key: string,
  val: string
): void {
  const prev = flags[key];
  if (prev === undefined) {
    flags[key] = val;
  } else if (Array.isArray(prev)) {
    prev.push(val);
  } else if (typeof prev === "string") {
    flags[key] = [prev, val];
  } else {
    flags[key] = val;
  }
}

function flagStr(flags: ParsedArgs["flags"], key: string): string | undefined {
  const v = flags[key];
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v[0];
  return undefined;
}

function flagList(flags: ParsedArgs["flags"], key: string): string[] {
  const v = flags[key];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v;
  return [];
}

function flagBool(flags: ParsedArgs["flags"], key: string): boolean {
  return Boolean(flags[key]);
}

function flagNum(flags: ParsedArgs["flags"], key: string): number | undefined {
  const s = flagStr(flags, key);
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function printOut(data: unknown, asJson: boolean, humanText?: string): void {
  if (asJson || !process.stdout.isTTY || !humanText) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(humanText);
  }
}

function printHelp(): void {
  console.log(`x-shelf — local organizer for X likes & bookmarks (human UI + agent CLI/MCP)

Usage:
  xshelf serve [--port 24310]                     Start local web app & HTTP API
  xshelf mcp                                      Run stdio MCP server for AI agents
  xshelf status [--json]                          Show counts, last sync, and twitter-cli auth
  xshelf auth [--user handle] [--auth-token ...] [--ct0 ...]
  xshelf sync [--source all|likes|bookmarks] [--max 100] [--user handle] [--no-cache-media] [--json]
  xshelf import <file.json> [--source like|bookmark] [--cache-media] [--json]
  xshelf cache-media [--limit 50] [--json]

Query & organize tweets:
  xshelf list [--view all|untagged|likes|bookmarks|pinned|archived] [--topic slug] [--q query]
              [--sort newest|oldest|author|untagged_first] [--limit 50] [--offset 0] [--json]
  xshelf get <tweet-id> [--json]                  Full tweet + local cached media paths
  xshelf tag <tweet-id...> --topic <slug> [--topic <slug2>] [--json]
  xshelf untag <tweet-id...> --topic <slug> [--json]
  xshelf assign-batch <file.json|-> [--json]      Atomic batch topic & note assignment
  xshelf note <tweet-id> <text> [--json]
  xshelf pin <tweet-id> | unpin <tweet-id> | archive <tweet-id> | unarchive <tweet-id>
  xshelf unlike <tweet-id...> [--json]            Unlike on X and update local shelf
  xshelf unbookmark <tweet-id...> [--json]        Unbookmark on X and update local shelf

Topics:
  xshelf topics list [--json]
  xshelf topics create <name> [--parent <slug>] [--color #hex] [--description text] [--json]
  xshelf topics update <slug> [--name ...] [--parent <slug|none>] [--color ...] [--description ...] [--json]
  xshelf topics delete <slug> [--json]
  xshelf topics merge <from-slug> <into-slug> [--json]`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  const asJson = flagBool(flags, "json");

  if (!cmd || cmd === "help" || flagBool(flags, "help")) {
    printHelp();
    return;
  }

  const db = new ShelfDB();

  try {
    if (cmd === "serve") {
      const port = flagNum(flags, "port") ?? Number(process.env.PORT || 24310);
      const server = startServer(db, { port });
      console.log(`x-shelf running at http://${server.hostname}:${server.port}`);
      console.log(`Data directory: ${getDataDir()}`);
      return;
    }

    if (cmd === "mcp") {
      await runMcpServer(db);
      return;
    }

    if (cmd === "status") {
      const stats = db.getStats();
      const twitterCli = await checkTwitterCliStatus();
      const config = loadConfig();
      const payload = { stats, config, dataDir: getDataDir(), twitterCli };
      printOut(
        payload,
        asJson,
        [
          `x-shelf (${getDataDir()})`,
          `  Posts:     ${stats.total} active (${stats.likes} likes, ${stats.bookmarks} bookmarks, ${stats.untagged} untagged, ${stats.pinned} pinned, ${stats.archived} archived)`,
          `  Topics:    ${stats.topicCount}`,
          `  Last sync: ${stats.lastSyncAt ?? "never"}`,
          `  Handle:    ${config.screenName ? `@${config.screenName}` : "(not set)"}`,
          `  twitter:   ${twitterCli.detail}`,
        ].join("\n")
      );
      db.close();
      return;
    }

    if (cmd === "auth") {
      const user = flagStr(flags, "user");
      const authToken = flagStr(flags, "auth-token");
      const ct0 = flagStr(flags, "ct0");
      const cookieString = flagStr(flags, "cookie-string");
      if (user) saveConfig({ screenName: user.replace(/^@+/, "") });
      if (authToken || ct0 || cookieString) {
        saveAuthEnv({
          TWITTER_AUTH_TOKEN: authToken,
          TWITTER_CT0: ct0,
          TWITTER_COOKIE_STRING: cookieString,
        });
      }
      const twitterCli = await checkTwitterCliStatus();
      printOut({ ok: true, config: loadConfig(), twitterCli }, asJson, twitterCli.detail);
      db.close();
      return;
    }

    if (cmd === "sync") {
      const source = (flagStr(flags, "source") || "all") as "all" | "likes" | "bookmarks";
      const max = flagNum(flags, "max") ?? 100;
      const user = flagStr(flags, "user");
      const cacheMedia = !flagBool(flags, "no-cache-media");
      const result = await syncFromTwitterCli(db, {
        source,
        max,
        screenName: user,
        cacheMedia,
      });
      printOut(
        result,
        asJson,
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
      if (!filePath) throw new Error("Usage: xshelf import <file.json> [--source like|bookmark]");
      const source = (flagStr(flags, "source") || "like") as "like" | "bookmark";
      const cacheMedia = flagBool(flags, "cache-media");
      const mediaLimit = flagNum(flags, "media-limit") ?? 50;
      const result = await importFromJsonFile(db, filePath, {
        source,
        cacheMedia,
        mediaLimit,
      });
      printOut(
        result,
        asJson,
        `Imported ${result.fetched} posts (${result.added} new, ${result.updated} updated, ${result.cachedMedia} thumbnails cached).`
      );
      db.close();
      return;
    }

    if (cmd === "cache-media") {
      const limit = flagNum(flags, "limit") ?? 50;
      const downloaded = await cachePendingMedia(db, limit);
      printOut({ ok: true, downloaded }, asJson, `Cached ${downloaded} media thumbnails.`);
      db.close();
      return;
    }

    if (cmd === "list") {
      const view = (flagStr(flags, "view") ||
        (flagBool(flags, "untagged") ? "untagged" : "all")) as
        | "all"
        | "untagged"
        | "likes"
        | "bookmarks"
        | "pinned"
        | "archived";
      const result = db.listTweets({
        view,
        topic: flagStr(flags, "topic"),
        q: flagStr(flags, "q"),
        sort: (flagStr(flags, "sort") || "newest") as
          | "newest"
          | "oldest"
          | "author"
          | "untagged_first",
        limit: flagNum(flags, "limit") ?? 50,
        offset: flagNum(flags, "offset") ?? 0,
      });
      const lines = result.tweets.map((t) => {
        const tagStr = t.topics.length ? ` [${t.topics.map((x) => x.slug).join(", ")}]` : "";
        return `${t.id}  ${t.displayDate.padEnd(12)} ${t.authorHandle.padEnd(18)}${tagStr}\n  ${t.text.slice(0, 140)}`;
      });
      printOut(result, asJson, `Showing ${result.tweets.length} of ${result.total}:\n` + lines.join("\n"));
      db.close();
      return;
    }

    if (cmd === "get") {
      const id = positionals[1];
      if (!id) throw new Error("Usage: xshelf get <tweet-id>");
      const tweet = db.getTweet(id);
      if (!tweet) throw new Error(`Tweet not found: ${id}`);
      const mediaDir = getMediaDir();
      const enriched = {
        ...tweet,
        media: tweet.media.map((m) => ({
          ...m,
          absolutePath: m.localFile ? join(mediaDir, m.localFile) : undefined,
        })),
      };
      printOut(enriched, asJson);
      db.close();
      return;
    }

    if (cmd === "topics") {
      const sub = positionals[1] || "list";
      if (sub === "list") {
        const topics = db.listTopics();
        printOut(
          { topics },
          asJson,
          topics.length
            ? topics
                .map((t) => {
                  const prefix = t.parentSlug ? `  ↳ ` : "";
                  return `${(prefix + t.slug).padEnd(28)} ${String(t.tweetCount).padStart(4)}  ${t.name}`;
                })
                .join("\n")
            : "No topics yet."
        );
      } else if (sub === "create") {
        const name = positionals.slice(2).join(" ").trim();
        if (!name) throw new Error("Usage: xshelf topics create <name> [--parent <slug>]");
        const topic = db.createTopic({
          name,
          color: flagStr(flags, "color"),
          description: flagStr(flags, "description"),
          slug: flagStr(flags, "slug"),
          parent: flagStr(flags, "parent"),
        });
        printOut(topic, asJson, `Topic ready: ${topic.name} (${topic.slug})`);
      } else if (sub === "update") {
        const slug = positionals[2];
        if (!slug) throw new Error("Usage: xshelf topics update <slug> [--name ...] [--parent <slug|none>] [--color ...]");
        const parentFlag = flagStr(flags, "parent");
        const topic = db.updateTopic(slug, {
          name: flagStr(flags, "name"),
          color: flagStr(flags, "color"),
          description: flagStr(flags, "description"),
          parent: parentFlag !== undefined ? parentFlag : undefined,
        });
        printOut(topic, asJson, `Updated topic: ${topic.name} (${topic.slug})`);
      } else if (sub === "delete") {
        const slug = positionals[2];
        if (!slug) throw new Error("Usage: xshelf topics delete <slug>");
        const deleted = db.deleteTopic(slug);
        printOut({ deleted }, asJson, deleted ? `Deleted topic: ${slug}` : `Not found: ${slug}`);
      } else if (sub === "merge") {
        const from = positionals[2];
        const into = positionals[3];
        if (!from || !into) throw new Error("Usage: xshelf topics merge <from-slug> <into-slug>");
        const result = db.mergeTopics(from, into);
        printOut(
          result,
          asJson,
          `Merged ${from} into ${result.target.slug} (${result.moved} tweets moved).`
        );
      } else {
        throw new Error(`Unknown topics subcommand: ${sub}`);
      }
      db.close();
      return;
    }

    if (cmd === "tag") {
      const tweetIds = positionals.slice(1);
      const topics = flagList(flags, "topic");
      if (tweetIds.length === 0 || topics.length === 0) {
        throw new Error("Usage: xshelf tag <tweet-id...> --topic <slug>");
      }
      const res = db.tagTweets(tweetIds, topics, "agent");
      printOut(res, asJson, `Linked ${res.linked} topic assignment(s).`);
      db.close();
      return;
    }

    if (cmd === "untag") {
      const tweetIds = positionals.slice(1);
      const topics = flagList(flags, "topic");
      if (tweetIds.length === 0 || topics.length === 0) {
        throw new Error("Usage: xshelf untag <tweet-id...> --topic <slug>");
      }
      const res = db.untagTweets(tweetIds, topics);
      printOut(res, asJson, `Removed ${res.removed} topic assignment(s).`);
      db.close();
      return;
    }

    if (cmd === "assign-batch") {
      const target = positionals[1] || "-";
      const rawText =
        target === "-" ? await new Response(Bun.stdin.stream()).text() : readFileSync(target, "utf8");
      const parsed = JSON.parse(rawText) as Array<{
        tweetId: string;
        topics: string[];
        note?: string;
        replace?: boolean;
      }>;
      const res = db.assignBatch(parsed, "agent");
      printOut(
        res,
        asJson,
        `Processed ${res.processed} tweets (${res.topicsCreated} topics created, ${res.linksAdded} links added).`
      );
      db.close();
      return;
    }

    if (cmd === "note") {
      const id = positionals[1];
      const text = positionals.slice(2).join(" ");
      if (!id) throw new Error("Usage: xshelf note <tweet-id> <text>");
      const updated = db.updateTweet(id, { note: text });
      if (!updated) throw new Error(`Tweet not found: ${id}`);
      printOut(updated, asJson, `Updated note on ${id}.`);
      db.close();
      return;
    }

    if (cmd === "unlike" || cmd === "unbookmark") {
      const ids = positionals.slice(1);
      if (ids.length === 0) throw new Error(`Usage: xshelf ${cmd} <tweet-id...>`);
      const kind = cmd === "unlike" ? "like" : "bookmark";
      const results: Array<{ id: string; ok: boolean; removed?: boolean; error?: string }> = [];
      for (const id of ids) {
        const remote = cmd === "unlike" ? await unlikeTweetOnX(id) : await unbookmarkTweetOnX(id);
        if (!remote.ok) {
          results.push({ id, ok: false, error: remote.error });
          continue;
        }
        const local = db.removeTweetSource(id, kind);
        results.push({ id, ok: true, removed: local.removed });
      }
      printOut(
        { ok: results.every((r) => r.ok), results },
        asJson,
        results
          .map((r) => (r.ok ? `${cmd}d ${r.id}${r.removed ? " (removed locally)" : " (kept other source)"}` : `Failed ${r.id}: ${r.error}`))
          .join("\n")
      );
      db.close();
      if (results.some((r) => !r.ok)) process.exit(1);
      return;
    }

    if (cmd === "pin" || cmd === "unpin" || cmd === "archive" || cmd === "unarchive") {
      const id = positionals[1];
      if (!id) throw new Error(`Usage: xshelf ${cmd} <tweet-id>`);
      const patch =
        cmd === "pin"
          ? { pinned: true }
          : cmd === "unpin"
            ? { pinned: false }
            : cmd === "archive"
              ? { archived: true }
              : { archived: false };
      const updated = db.updateTweet(id, patch);
      if (!updated) throw new Error(`Tweet not found: ${id}`);
      printOut(updated, asJson, `Updated ${id} (${cmd}).`);
      db.close();
      return;
    }

    throw new Error(`Unknown command: ${cmd}. Run \`xshelf --help\` for usage.`);
  } catch (err) {
    db.close();
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

await main();
