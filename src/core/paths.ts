import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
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

export function getEnvPath(): string {
  return join(homedir(), ".config", "x-shelf", "env");
}

export function loadConfig(): ShelfConfig {
  const path = getConfigPath();
  const fallback: ShelfConfig = {
    screenName: process.env.XSHELF_SCREEN_NAME || "",
  };
  if (!existsSync(path)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ShelfConfig>;
    return {
      screenName: parsed.screenName?.trim() || fallback.screenName,
    };
  } catch {
    return fallback;
  }
}

export function saveConfig(patch: Partial<ShelfConfig>): ShelfConfig {
  const next = { ...loadConfig(), ...patch };
  const path = getConfigPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

export function loadExtraEnv(): Record<string, string> {
  const envPath = getEnvPath();
  if (!existsSync(envPath)) return {};
  const result: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

export function saveAuthEnv(vars: Record<string, string | undefined>): string {
  const envPath = getEnvPath();
  mkdirSync(dirname(envPath), { recursive: true, mode: 0o700 });
  const existing = loadExtraEnv();
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) continue;
    const trimmed = v.trim();
    if (trimmed) existing[k] = trimmed;
    else delete existing[k];
  }
  const content =
    Object.entries(existing)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n";
  writeFileSync(envPath, content, { mode: 0o600 });
  try {
    chmodSync(envPath, 0o600);
  } catch {
    // Non-POSIX filesystems may ignore chmod.
  }
  return envPath;
}
