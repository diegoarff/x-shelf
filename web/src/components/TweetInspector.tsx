import { useEffect, useState } from "react";
import { Archive, Bookmark, Check, Copy, ExternalLink, Heart, Pin, Play, Plus } from "lucide-react";
import type { Topic, TweetRecord } from "../../../src/core/types.ts";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/ui/frame";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

interface TweetInspectorProps {
  tweet: TweetRecord | null;
  topics: Topic[];
  onClose: () => void;
  onSaveNote: (tweetId: string, note: string) => Promise<void>;
  onTogglePin: (tweetId: string, pinned: boolean) => Promise<void>;
  onToggleArchive: (tweetId: string, archived: boolean) => Promise<void>;
  onToggleTopic: (tweetId: string, topicSlug: string, hasTopic: boolean) => Promise<void>;
  onUnlike: (tweetId: string) => Promise<void>;
  onUnbookmark: (tweetId: string) => Promise<void>;
  onCreateTopic?: () => void;
}

export function TweetInspector({
  tweet,
  topics,
  onClose,
  onSaveNote,
  onTogglePin,
  onToggleArchive,
  onToggleTopic,
  onUnlike,
  onUnbookmark,
  onCreateTopic,
}: TweetInspectorProps) {
  const [note, setNote] = useState(tweet?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<"unlike" | "unbookmark" | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    setNote(tweet?.note ?? "");
    setAvatarFailed(false);
    setConfirmRemove(null);
    setRemoveError(null);
  }, [tweet?.id, tweet?.note]);

  const cleanHandle = tweet?.authorHandle.replace(/^@+/, "") ?? "";
  const avatarSrc =
    tweet?.authorAvatar && !avatarFailed
      ? `/api/avatar/${encodeURIComponent(cleanHandle)}`
      : null;
  const initial = ((tweet?.authorName || tweet?.authorHandle || "X").replace(/^@/, "").trim()[0] || "X").toUpperCase();
  const isLiked = tweet?.source === "like" || tweet?.source === "both";
  const isBookmarked = tweet?.source === "bookmark" || tweet?.source === "both";

  async function handleConfirmRemove(kind: "unlike" | "unbookmark") {
    if (!tweet) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      if (kind === "unlike") await onUnlike(tweet.id);
      else await onUnbookmark(tweet.id);
      setConfirmRemove(null);
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemoving(false);
    }
  }

  const assignedSlugs = new Set(tweet?.topics.map((t) => t.slug) ?? []);
  const noteDirty = tweet ? note !== tweet.note : false;

  const sourceLabel =
    tweet?.source === "both"
      ? "Liked & Bookmarked"
      : tweet?.source === "bookmark"
        ? "Bookmarked"
        : "Liked";

  async function handleSaveNote() {
    if (!tweet || !noteDirty) return;
    setSaving(true);
    try {
      await onSaveNote(tweet.id, note);
    } finally {
      setSaving(false);
    }
  }

  function copyAgentCmd() {
    if (!tweet) return;
    navigator.clipboard.writeText(`xshelf get ${tweet.id} --json`).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Sheet open={tweet !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetPopup side="right" variant="inset" className="max-w-lg">
        {tweet && (
          <>
            <SheetHeader className="border-b border-border pb-3.5 pr-12">
              <div className="flex items-center gap-3">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt=""
                    onError={() => setAvatarFailed(true)}
                    className="size-9 shrink-0 rounded-full border border-border bg-muted/60 object-cover"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-muted/60 font-mono text-xs font-medium text-foreground"
                  >
                    {initial}
                  </div>
                )}
                <div className="min-w-0">
                  <SheetTitle className="truncate text-base">
                    {tweet.authorName || tweet.authorHandle}
                  </SheetTitle>
                  <SheetDescription className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                    {tweet.authorName && <span>{tweet.authorHandle}</span>}
                    {tweet.authorName && <span aria-hidden="true">·</span>}
                    <span>{tweet.displayDate || "Saved"}</span>
                    <span aria-hidden="true">·</span>
                    <span>{sourceLabel}</span>
                  </SheetDescription>
                </div>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Button
                  size="xs"
                  variant={tweet.pinned ? "default" : "outline"}
                  className="gap-1.5"
                  onClick={() => onTogglePin(tweet.id, !tweet.pinned)}
                >
                  <Pin className="size-3" />
                  {tweet.pinned ? "Pinned" : "Pin"}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  className="gap-1.5"
                  onClick={() => onToggleArchive(tweet.id, !tweet.archived)}
                >
                  <Archive className="size-3" />
                  {tweet.archived ? "Unarchive" : "Archive"}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  className="gap-1.5"
                  render={<a href={tweet.url} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLink className="size-3" />
                  Open on X
                </Button>

                {isLiked && (
                  <Popover
                    open={confirmRemove === "unlike"}
                    onOpenChange={(open) => {
                      setConfirmRemove(open ? "unlike" : null);
                      if (!open) setRemoveError(null);
                    }}
                  >
                    <PopoverTrigger
                      render={
                        <Button size="xs" variant="destructive-outline" className="gap-1.5" />
                      }
                    >
                      <Heart className="size-3" />
                      Unlike
                    </PopoverTrigger>
                    <PopoverPopup
                      align="start"
                      sideOffset={6}
                      className="w-64 [&_[data-slot=popover-viewport]]:p-3"
                    >
                      <div className="space-y-2.5">
                        <div>
                          <p className="text-xs font-semibold text-foreground">Unlike on X?</p>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                            {tweet.source === "both"
                              ? "Removes this like on X. It will stay in Bookmarks."
                              : "Removes this like on X and removes it from your shelf."}
                          </p>
                        </div>
                        {removeError && (
                          <p className="text-[11px] text-destructive-foreground">{removeError}</p>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <PopoverClose render={<Button size="xs" variant="outline" />}>
                            Cancel
                          </PopoverClose>
                          <Button
                            size="xs"
                            variant="destructive"
                            loading={removing}
                            onClick={() => handleConfirmRemove("unlike")}
                          >
                            Unlike
                          </Button>
                        </div>
                      </div>
                    </PopoverPopup>
                  </Popover>
                )}

                {isBookmarked && (
                  <Popover
                    open={confirmRemove === "unbookmark"}
                    onOpenChange={(open) => {
                      setConfirmRemove(open ? "unbookmark" : null);
                      if (!open) setRemoveError(null);
                    }}
                  >
                    <PopoverTrigger
                      render={
                        <Button size="xs" variant="destructive-outline" className="gap-1.5" />
                      }
                    >
                      <Bookmark className="size-3" />
                      Unbookmark
                    </PopoverTrigger>
                    <PopoverPopup
                      align="start"
                      sideOffset={6}
                      className="w-64 [&_[data-slot=popover-viewport]]:p-3"
                    >
                      <div className="space-y-2.5">
                        <div>
                          <p className="text-xs font-semibold text-foreground">Unbookmark on X?</p>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                            {tweet.source === "both"
                              ? "Removes from X Bookmarks. It will stay in Likes."
                              : "Removes from X Bookmarks and removes it from your shelf."}
                          </p>
                        </div>
                        {removeError && (
                          <p className="text-[11px] text-destructive-foreground">{removeError}</p>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <PopoverClose render={<Button size="xs" variant="outline" />}>
                            Cancel
                          </PopoverClose>
                          <Button
                            size="xs"
                            variant="destructive"
                            loading={removing}
                            onClick={() => handleConfirmRemove("unbookmark")}
                          >
                            Unbookmark
                          </Button>
                        </div>
                      </div>
                    </PopoverPopup>
                  </Popover>
                )}
              </div>
            </SheetHeader>

            <SheetPanel className="space-y-3 py-3.5">
              {/* Post content */}
              <div className="space-y-3">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                  {tweet.text || "(Media post)"}
                </p>

                {tweet.quotedText && (
                  <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                    {tweet.quotedText}
                  </div>
                )}

                {tweet.media.length > 0 && (
                  <div className="space-y-2">
                    {tweet.media.map((m, idx) => {
                      const src = m.localFile
                        ? `/api/media/${encodeURIComponent(m.localFile)}`
                        : m.url;
                      const isVideo =
                        m.type === "video" ||
                        m.type === "animated_gif" ||
                        m.url.includes("video_thumb");
                      return (
                        <a
                          key={`${m.url}-${idx}`}
                          href={tweet.url}
                          target="_blank"
                          rel="noreferrer"
                          className="relative block overflow-hidden rounded-xl border border-border bg-muted/40"
                        >
                          <img
                            src={src}
                            alt=""
                            className="max-h-72 w-full object-cover"
                          />
                          {isVideo && (
                            <>
                              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
                                <span className="flex size-11 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white shadow-sm backdrop-blur-sm">
                                  <Play className="ml-0.5 size-4 fill-current" />
                                </span>
                              </div>
                              <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-md border border-white/15 bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                                {m.type === "animated_gif" ? "GIF" : "Video"}
                              </span>
                            </>
                          )}
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Topics Frame */}
              <Frame>
                <FrameHeader className="flex-row items-center justify-between gap-2 px-4 py-2.5">
                  <FrameTitle className="text-xs font-semibold text-foreground">
                    Topics
                  </FrameTitle>
                  {onCreateTopic && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="gap-1 bg-background dark:bg-card"
                      onClick={onCreateTopic}
                    >
                      <Plus className="size-3" />
                      New topic
                    </Button>
                  )}
                </FrameHeader>
                <FramePanel className="space-y-3 p-3.5">
                  {topics
                    .filter((t) => t.parentId === null)
                    .map((parent) => {
                      const children = topics.filter((c) => c.parentId === parent.id);
                      const parentActive = assignedSlugs.has(parent.slug);
                      return (
                        <div key={parent.id} className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={parentActive ? "default" : "outline"}
                              size="lg"
                              render={
                                <button
                                  type="button"
                                  onClick={() => onToggleTopic(tweet.id, parent.slug, parentActive)}
                                />
                              }
                              className={cn(
                                "h-7 gap-1.5 rounded-lg px-2.5 text-xs font-medium",
                                !parentActive && "bg-background hover:bg-accent dark:bg-card",
                              )}
                            >
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: parent.color }}
                              />
                              <span>{parent.name}</span>
                              {parentActive && (
                                <Check className="size-3.5 stroke-[2.5] text-primary-foreground opacity-100" />
                              )}
                            </Badge>
                            {children.map((child) => {
                              const childActive = assignedSlugs.has(child.slug);
                              return (
                                <Badge
                                  key={child.id}
                                  variant={childActive ? "default" : "outline"}
                                  render={
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onToggleTopic(tweet.id, child.slug, childActive)
                                      }
                                    />
                                  }
                                  className={cn(
                                    "h-6.5 gap-1.5 rounded-md px-2 text-[11.5px] font-medium",
                                    !childActive &&
                                      "bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground dark:bg-muted/30",
                                  )}
                                >
                                  <span
                                    className="size-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: child.color }}
                                  />
                                  <span>{child.name}</span>
                                  {childActive && (
                                    <Check className="size-3 stroke-[2.5] text-primary-foreground opacity-100" />
                                  )}
                                </Badge>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </FramePanel>
              </Frame>

              {/* Note Frame */}
              <Frame>
                <FrameHeader className="px-4 py-2.5">
                  <FrameTitle className="text-xs font-semibold text-foreground">
                    Note
                  </FrameTitle>
                  <FrameDescription className="text-xs text-muted-foreground">
                    Indexed in search and readable by agents.
                  </FrameDescription>
                </FrameHeader>
                <FramePanel className="space-y-3 p-3.5">
                  <Textarea
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Add context, takeaways, or why you saved this..."
                  />
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant={noteDirty ? "default" : "outline"}
                      disabled={!noteDirty}
                      loading={saving}
                      onClick={handleSaveNote}
                    >
                      Save note
                    </Button>
                  </div>
                </FramePanel>
              </Frame>

              {/* Agent CLI Frame */}
              <Frame>
                <FrameHeader className="flex-row items-center justify-between px-4 py-2.5">
                  <FrameTitle className="text-xs font-semibold text-foreground">
                    Agent CLI
                  </FrameTitle>
                  <Button size="xs" variant="outline" className="gap-1.5" onClick={copyAgentCmd}>
                    {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </FrameHeader>
                <FramePanel className="p-3">
                  <code className="block overflow-x-auto font-mono text-xs text-foreground">
                    xshelf get {tweet.id} --json
                  </code>
                </FramePanel>
              </Frame>
            </SheetPanel>
          </>
        )}
      </SheetPopup>
    </Sheet>
  );
}
