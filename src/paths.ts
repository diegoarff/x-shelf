import { mkdirSync, existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ShelfConfig } from "./types.ts";

export function getDataDir(): string {
  const dir = process.env.XSHELF_DATA_DIR || join(homedir(), ".local", "share", "x-shelf");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDbPath(): string {
  return join(getDataDir(), "xshelf.db");
}

export function getMediaDir(): string {
  const dir = join(getDataDir(), "media");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getConfigPath(): string {
  return join(getDataDir(), "config.json");
}

export function getEnvFilePath(): string {
  const dir = join(homedir(), ".config", "x-shelf");
  mkdirSync(dir, { recursive: true });
  return join(dir, "env");
}

export function loadConfig(): ShelfConfig {
  const path = getConfigPath();
  if (!existsSync(path)) {
    return { screenName: process.env.XSHELF_SCREEN_NAME || "" };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ShelfConfig>;
    return {
      screenName: parsed.screenName || process.env.XSHELF_SCREEN_NAME || "",
    };
  } catch {
    return { screenName: process.env.XSHELF_SCREEN_NAME || "" };
  }
}

export function saveConfig(config: ShelfConfig): void {
  writeFileSync(getConfigPath(), JSON.stringify(config, null, 2) + "\n", "utf8");
}

/**
 * Load KEY=VALUE pairs from ~/.config/x-shelf/env without overriding process.env.
 */
export function loadExtraEnv(): Record<string, string> {
  const envPath = getEnvFilePath();
  const out: Record<string, string> = {};
  if (!existsSync(envPath)) return out;
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function saveAuthEnv(vars: {
  TWITTER_AUTH_TOKEN?: string;
  TWITTER_CT0?: string;
  TWITTER_COOKIE_STRING?: string;
}): void {
  const existing = loadExtraEnv();
  const merged: Record<string, string> = { ...existing };
  for (const [k, v] of Object.entries(vars)) {
    if (v !== undefined && v.trim()) {
      merged[k] = v.trim();
    }
  }
  const lines = Object.entries(merged).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
  const envPath = getEnvFilePath();
  writeFileSync(envPath, lines.join("\n") + "\n", { mode: 0o600 });
  try {
    chmodSync(envPath, 0o600);
  } catch {
    // Ignore chmod failures on filesystems that do not support POSIX modes.
  }
}
