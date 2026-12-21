import { useEffect, useState } from "react";
import { Check, Copy, RefreshCw, ShieldCheck } from "lucide-react";
import { api, type SyncRunResponse, type SyncStatusResponse } from "../api.ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/ui/frame";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";

interface SyncDrawerProps {
  open: boolean;
  onClose: () => void;
  onSynced: () => Promise<void>;
}

const MCP_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      "x-shelf": {
        command: "xshelf",
        args: ["mcp"],
      },
    },
  },
  null,
  2,
);

const SOURCE_LABELS: Record<"all" | "likes" | "bookmarks", string> = {
  all: "Likes + Bookmarks",
  likes: "Likes only",
  bookmarks: "Bookmarks only",
};

export function SyncDrawer({ open, onClose, onSynced }: SyncDrawerProps) {
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [source, setSource] = useState<"all" | "likes" | "bookmarks">("all");
  const [maxPosts, setMaxPosts] = useState(100);
  const [screenName, setScreenName] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [ct0, setCt0] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [savingAuth, setSavingAuth] = useState(false);
  const [result, setResult] = useState<SyncRunResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoadingStatus(true);
    setError(null);
    api
      .getSyncStatus()
      .then((s) => {
        setStatus(s);
        if (s.config.screenName) {
          setScreenName(s.config.screenName);
        } else if (s.twitterCli.screenName) {
          setScreenName(s.twitterCli.screenName);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingStatus(false));
  }, [open]);

  async function handleSaveAuth(e: React.FormEvent) {
    e.preventDefault();
    setSavingAuth(true);
    setError(null);
    try {
      const updated = await api.saveAuth({
        screenName: screenName.trim(),
        authToken: authToken.trim() || undefined,
        ct0: ct0.trim() || undefined,
      });
      setStatus(updated);
      if (updated.config.screenName) {
        setScreenName(updated.config.screenName);
      } else if (updated.twitterCli.screenName) {
        setScreenName(updated.twitterCli.screenName);
      }
      setAuthToken("");
      setCt0("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAuth(false);
    }
  }

  async function handleRunSync() {
    setSyncing(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.runSync({ source, max: maxPosts, screenName: screenName.trim() });
      setResult(res);
      if (res.ok) {
        await onSynced();
      } else {
        setError(res.error || "Sync failed");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  }

  function copyMcp() {
    navigator.clipboard.writeText(MCP_SNIPPET).catch(() => {});
    setCopiedMcp(true);
    setTimeout(() => setCopiedMcp(false), 1500);
  }

  const readyToSync = Boolean(
    status?.twitterCli.authenticated || status?.twitterCli.hasEnvCredentials,
  );
  const canSaveCreds = Boolean(authToken.trim() && ct0.trim());

  const sessionFrame = (
    <Frame>
      <FrameHeader className="flex-row items-start justify-between gap-2 px-3.5 py-2.5">
        <div className="min-w-0">
          <FrameTitle>Connect X session</FrameTitle>
          <FrameDescription className="mt-0.5 text-xs">
            Copy from x.com &rarr; DevTools &rarr; Application &rarr; Cookies. Saved in{" "}
            <code className="font-mono text-[11px] text-foreground">~/.config/x-shelf/env</code>{" "}
            (0600).
          </FrameDescription>
        </div>
        {loadingStatus ? (
          <Badge variant="secondary" className="shrink-0">
            Checking...
          </Badge>
        ) : readyToSync ? (
          <Badge variant="success" className="shrink-0">
            <ShieldCheck className="size-3" />
            {status?.twitterCli.screenName
              ? `@${status.twitterCli.screenName}`
              : "Connected"}
          </Badge>
        ) : (
          <Badge variant="warning" className="shrink-0">
            Needs cookies
          </Badge>
        )}
      </FrameHeader>
      <FramePanel className="p-3">
        <form onSubmit={handleSaveAuth} className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="auth-token" className="flex items-center justify-between text-xs">
                <span>Auth token</span>
                <span className="font-mono text-[10px] font-normal text-muted-foreground">
                  auth_token
                </span>
              </Label>
              <Input
                id="auth-token"
                size="sm"
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Paste auth_token"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="auth-ct0" className="flex items-center justify-between text-xs">
                <span>CSRF token</span>
                <span className="font-mono text-[10px] font-normal text-muted-foreground">
                  ct0
                </span>
              </Label>
              <Input
                id="auth-ct0"
                size="sm"
                type="password"
                value={ct0}
                onChange={(e) => setCt0(e.target.value)}
                placeholder="Paste ct0"
              />
            </div>
          </div>
          <Button
            type="submit"
            size="sm"
            variant={readyToSync ? "outline" : "default"}
            disabled={!canSaveCreds}
            loading={savingAuth}
            className="w-full"
          >
            Save credentials
          </Button>
        </form>
      </FramePanel>
    </Frame>
  );

  const syncFrame = (
    <Frame>
      <FrameHeader className="px-3.5 py-2.5">
        <FrameTitle>Sync via twitter-cli</FrameTitle>
        <FrameDescription className="text-xs">
          Pull new likes and bookmarks into your local SQLite store.
        </FrameDescription>
      </FrameHeader>
      <FramePanel className="space-y-2.5 p-3">
        <div className="space-y-1">
          <Label htmlFor="sync-handle" className="text-xs">
            X handle
          </Label>
          <Input
            id="sync-handle"
            size="sm"
            value={screenName}
            onChange={(e) => setScreenName(e.target.value)}
            placeholder="yourhandle"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <Label className="text-xs">Source</Label>
            <Select
              value={source}
              onValueChange={(v) => {
                if (v === "all" || v === "likes" || v === "bookmarks") setSource(v);
              }}
            >
              <SelectTrigger size="sm" className="min-w-0">
                <SelectValue>{SOURCE_LABELS[source]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="all">Likes + Bookmarks</SelectItem>
                <SelectItem value="likes">Likes only</SelectItem>
                <SelectItem value="bookmarks">Bookmarks only</SelectItem>
              </SelectPopup>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sync-max" className="text-xs">
              Max per source
            </Label>
            <Input
              id="sync-max"
              size="sm"
              type="number"
              min={10}
              max={1000}
              value={maxPosts}
              onChange={(e) => setMaxPosts(Number(e.target.value) || 100)}
            />
          </div>
        </div>

        <Button
          size="sm"
          variant={readyToSync ? "default" : "outline"}
          disabled={syncing || loadingStatus || !readyToSync}
          loading={syncing}
          onClick={handleRunSync}
          className="w-full"
        >
          <RefreshCw className="size-3.5" />
          {!readyToSync && !loadingStatus ? "Save session cookies first" : "Sync now"}
        </Button>

        {result?.ok && (
          <div className="rounded-lg border border-success/30 bg-success/8 px-3 py-2 text-xs text-success-foreground">
            Fetched {result.fetched} posts ({result.added} new, {result.updated} updated,{" "}
            {result.cachedMedia} images cached).
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive-foreground">
            {error}
          </div>
        )}
      </FramePanel>
    </Frame>
  );

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetPopup side="right" variant="inset" className="max-w-lg">
        <SheetHeader className="border-b border-border pb-3.5">
          <SheetTitle>Sync &amp; Agent Controls</SheetTitle>
          <SheetDescription>
            Sync X likes and bookmarks locally or connect AI agents over CLI and MCP.
          </SheetDescription>
        </SheetHeader>

        <SheetPanel className="space-y-3 pt-3 pb-6">
          {readyToSync ? (
            <>
              {syncFrame}
              {sessionFrame}
            </>
          ) : (
            <>
              {sessionFrame}
              {syncFrame}
            </>
          )}

          {/* Agent CLI & MCP */}
          <Frame>
            <FrameHeader className="flex-row items-center justify-between gap-2 px-3.5 py-2.5">
              <div>
                <FrameTitle>Connect your agents</FrameTitle>
                <FrameDescription className="text-xs">
                  Code Mode MCP (stdio or <code className="font-mono text-foreground">POST /mcp</code>) and <code className="font-mono text-foreground">xshelf exec</code>:
                </FrameDescription>
              </div>
              <Button size="xs" variant="outline" className="gap-1.5 shrink-0" onClick={copyMcp}>
                {copiedMcp ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copiedMcp ? "Copied" : "Copy JSON"}
              </Button>
            </FrameHeader>
            <FramePanel className="p-3">
              <pre className="overflow-x-auto font-mono text-[11px] leading-snug text-foreground">
                {MCP_SNIPPET}
              </pre>
            </FramePanel>
          </Frame>
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}
