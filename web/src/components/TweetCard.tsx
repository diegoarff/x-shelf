import { memo, useState, type DragEvent } from "react";
import {
  Bookmark,
  Check,
  ExternalLink,
  Heart,
  ImageOff,
  Pin,
  Play,
  Plus,
  StickyNote,
} from "lucide-react";
import type { Topic, TweetRecord } from "../../../src/core/types.ts";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardFrame, CardFrameFooter } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";

interface TweetCardProps {
  tweet: TweetRecord;
  topics: Topic[];
  layout: "grid" | "list";
  selected: boolean;
  bulkMode: boolean;
  checked: boolean;
  onSelect: (tweetId: string) => void;
  onToggleChecked: (tweetId: string) => void;
  onToggleTopic: (tweetId: string, topicSlug: string, hasTopic: boolean) => Promise<void>;
  onUnlike: (tweetId: string) => Promise<void>;
  onUnbookmark: (tweetId: string) => Promise<void>;
}

function getInitial(name: string, handle: string): string {
  const raw = (name || handle).replace(/^@/, "").trim();
  return (raw[0] || "X").toUpperCase();
}

export const TweetCard = memo(function TweetCard({
  tweet,
  topics,
  layout,
  selected,
  bulkMode,
  checked,
  onSelect,
  onToggleChecked,
  onToggleTopic,
  onUnlike,
  onUnbookmark,
}: TweetCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState<"unlike" | "unbookmark" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<"unlike" | "unbookmark" | null>(null);

  const cleanHandle = tweet.authorHandle.replace(/^@+/, "");
  const avatarSrc =
    tweet.authorAvatar && !avatarFailed
      ? `/api/avatar/${encodeURIComponent(cleanHandle)}`
      : null;

  const isLiked = tweet.source === "like" || tweet.source === "both";
  const isBookmarked = tweet.source === "bookmark" || tweet.source === "both";

  const firstMedia = tweet.media[0];
  const mediaSrc = firstMedia
    ? firstMedia.localFile
      ? `/api/media/${encodeURIComponent(firstMedia.localFile)}`
      : firstMedia.url
    : null;
  const isVideoMedia = Boolean(
    firstMedia &&
      (firstMedia.type === "video" ||
        firstMedia.type === "animated_gif" ||
        firstMedia.url.includes("video_thumb"))
  );
  const mediaBadgeLabel = firstMedia?.type === "animated_gif" ? "GIF" : "Video";

  const assignedSlugs = new Set(tweet.topics.map((t) => t.slug));
  const sourceLabel =
    tweet.source === "both"
      ? "Liked & Bookmarked"
      : tweet.source === "bookmark"
        ? "Bookmarked"
        : "Liked";

  async function runRemoveAction(kind: "unlike" | "unbookmark") {
    setActionBusy(kind);
    setActionError(null);
    try {
      if (kind === "unlike") await onUnlike(tweet.id);
      else await onUnbookmark(tweet.id);
      setConfirmAction(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(null);
    }
  }

  function handleDragStart(e: DragEvent) {
    e.dataTransfer.setData("text/x-xshelf-tweet", tweet.id);
    e.dataTransfer.effectAllowed = "copy";
  }

  return (
    <CardFrame
      render={<article draggable onDragStart={handleDragStart} />}
      className={cn("group transition-colors", selected && "border-ring ring-2 ring-ring/20")}
    >
      <Card className={cn("justify-between", layout === "list" ? "p-3.5" : "p-4")}>
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {bulkMode ? (
                <Checkbox
                  checked={checked}
                  onCheckedChange={() => onToggleChecked(tweet.id)}
                  aria-label={`Select post by ${tweet.authorHandle}`}
                />
              ) : avatarSrc ? (
                <img
                  src={avatarSrc}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onError={() => setAvatarFailed(true)}
                  className="size-8 shrink-0 rounded-full border border-border bg-muted/60 object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted/60 font-mono text-[11px] font-medium text-foreground"
                >
                  {getInitial(tweet.authorName, tweet.authorHandle)}
                </div>
              )}

              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {tweet.authorName || tweet.authorHandle}
                  </span>
                  {tweet.authorName && (
                    <span className="truncate text-xs text-muted-foreground">
                      {tweet.authorHandle}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                  <span>{tweet.displayDate || "Saved"}</span>
                  <span aria-hidden="true">·</span>
                  <span>{sourceLabel}</span>
                  {tweet.pinned && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5 font-medium text-info-foreground">
                        <Pin className="size-2.5" />
                        Pinned
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {isLiked && (
                <Popover
                  open={confirmAction === "unlike"}
                  onOpenChange={(open) => {
                    setConfirmAction(open ? "unlike" : null);
                    if (!open) setActionError(null);
                  }}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`Unlike post by ${tweet.authorHandle} on X`}
                        title="Unlike on X"
                        className="size-9 shrink-0 text-muted-foreground hover:text-destructive-foreground sm:size-6"
                      />
                    }
                  >
                    <Heart className="size-4 sm:size-3.5" />
                  </PopoverTrigger>
                  {confirmAction === "unlike" && (
                    <PopoverPopup
                      align="end"
                      sideOffset={6}
                      className="w-60 [&_[data-slot=popover-viewport]]:p-3"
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
                        {actionError && (
                          <p className="text-[11px] text-destructive-foreground">{actionError}</p>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <PopoverClose render={<Button size="xs" variant="outline" />}>
                            Cancel
                          </PopoverClose>
                          <Button
                            size="xs"
                            variant="destructive"
                            loading={actionBusy === "unlike"}
                            onClick={() => runRemoveAction("unlike")}
                          >
                            Unlike
                          </Button>
                        </div>
                      </div>
                    </PopoverPopup>
                  )}
                </Popover>
              )}

              {isBookmarked && (
                <Popover
                  open={confirmAction === "unbookmark"}
                  onOpenChange={(open) => {
                    setConfirmAction(open ? "unbookmark" : null);
                    if (!open) setActionError(null);
                  }}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`Unbookmark post by ${tweet.authorHandle} on X`}
                        title="Unbookmark on X"
                        className="size-9 shrink-0 text-muted-foreground hover:text-destructive-foreground sm:size-6"
                      />
                    }
                  >
                    <Bookmark className="size-4 sm:size-3.5" />
                  </PopoverTrigger>
                  {confirmAction === "unbookmark" && (
                    <PopoverPopup
                      align="end"
                      sideOffset={6}
                      className="w-60 [&_[data-slot=popover-viewport]]:p-3"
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
                        {actionError && (
                          <p className="text-[11px] text-destructive-foreground">{actionError}</p>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <PopoverClose render={<Button size="xs" variant="outline" />}>
                            Cancel
                          </PopoverClose>
                          <Button
                            size="xs"
                            variant="destructive"
                            loading={actionBusy === "unbookmark"}
                            onClick={() => runRemoveAction("unbookmark")}
                          >
                            Unbookmark
                          </Button>
                        </div>
                      </div>
                    </PopoverPopup>
                  )}
                </Popover>
              )}

              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Open post by ${tweet.authorHandle} on X`}
                className="size-9 shrink-0 text-muted-foreground hover:text-foreground sm:size-6"
                render={<a href={tweet.url} target="_blank" rel="noreferrer" />}
              >
                <ExternalLink className="size-4 sm:size-3.5" />
              </Button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => (bulkMode ? onToggleChecked(tweet.id) : onSelect(tweet.id))}
            className="mt-3 block w-full cursor-pointer text-left focus-visible:outline-none"
          >
            <p
              className={cn(
                "break-words text-[13.5px] leading-[1.55] text-foreground/95",
                layout === "grid" ? "line-clamp-5" : "line-clamp-3"
              )}
            >
              {tweet.text || "(Media post)"}
            </p>

            {tweet.quotedText && (
              <div className="mt-2.5 rounded-lg border border-border bg-muted/40 px-2.5 py-2">
                <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {tweet.quotedText}
                </p>
              </div>
            )}

            {mediaSrc && (
              <div className="relative mt-3 overflow-hidden rounded-xl border border-border bg-muted/40">
                {!imgFailed ? (
                  <>
                    <img
                      src={mediaSrc}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      onError={() => setImgFailed(true)}
                      className={cn(
                        "w-full object-cover",
                        layout === "grid" ? "h-40" : "h-32 max-w-sm"
                      )}
                    />
                    {isVideoMedia && (
                      <>
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
                          <span className="flex size-10 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white shadow-sm backdrop-blur-sm">
                            <Play className="ml-0.5 size-4 fill-current" />
                          </span>
                        </div>
                        <span className="pointer-events-none absolute bottom-2 left-2 rounded-md border border-white/15 bg-black/70 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-white backdrop-blur-sm">
                          {mediaBadgeLabel}
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <div className="flex h-28 items-center justify-center gap-1.5 text-xs text-muted-foreground">
                    <ImageOff className="size-4" />
                    <span>Preview unavailable</span>
                  </div>
                )}
              </div>
            )}
          </button>

          {tweet.note && (
            <div className="mt-2.5 flex items-start gap-1.5 text-xs text-muted-foreground">
              <StickyNote className="mt-0.5 size-3.5 shrink-0 opacity-75" />
              <span className="line-clamp-2">{tweet.note}</span>
            </div>
          )}
        </div>
      </Card>

      <CardFrameFooter className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5">
          {tweet.topics.slice(0, 2).map((t) => (
            <Badge
              key={t.id}
              variant="outline"
              render={
                <button
                  type="button"
                  onClick={() => onToggleTopic(tweet.id, t.slug, true)}
                  title={`Remove ${t.name}`}
                />
              }
              className="h-5.5 min-w-0 max-w-full shrink gap-1.5 rounded-md bg-background px-2 text-[11px] font-medium text-foreground shadow-none hover:bg-accent dark:bg-card"
            >
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: t.color }}
              />
              <span className="truncate">{t.name}</span>
            </Badge>
          ))}
          {tweet.topics.length > 2 && (
            <Badge
              variant="secondary"
              render={
                <button
                  type="button"
                  onClick={() => onSelect(tweet.id)}
                  title={tweet.topics.slice(2).map((t) => t.name).join(", ")}
                />
              }
              className="h-5.5 shrink-0 rounded-md px-1.5 text-[11px] tabular-nums"
            >
              +{tweet.topics.length - 2}
            </Badge>
          )}
          {tweet.topics.length === 0 && (
            <span className="text-[11px] text-muted-foreground">Untagged</span>
          )}
        </div>

        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            render={
              <Button
                size={tweet.topics.length === 0 ? "xs" : "icon-xs"}
                variant="outline"
                aria-label={`Assign topic to post by ${tweet.authorHandle}`}
                className={cn(
                  "shrink-0 bg-background dark:bg-card",
                  tweet.topics.length === 0 ? "h-9 px-2.5 sm:h-6 sm:px-2" : "size-9 sm:size-6"
                )}
              />
            }
          >
            <Plus className="size-3.5 sm:size-3" />
            {tweet.topics.length === 0 && <span>Topic</span>}
          </PopoverTrigger>
          {pickerOpen && (
            <PopoverPopup
              align="end"
              side="top"
              sideOffset={6}
              className="w-56 [&_[data-slot=popover-viewport]]:p-1.5"
            >
              {topics.length === 0 ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  Create a topic in the sidebar first.
                </p>
              ) : (
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {topics
                    .filter((t) => t.parentId === null)
                    .map((parent) => {
                      const children = topics.filter((c) => c.parentId === parent.id);
                      const hasParent = assignedSlugs.has(parent.slug);
                      return (
                        <div key={parent.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => onToggleTopic(tweet.id, parent.slug, hasParent)}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-popover-foreground transition-colors hover:bg-accent"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: parent.color }}
                              />
                              <span className="truncate">{parent.name}</span>
                            </span>
                            {hasParent && <Check className="size-3.5 shrink-0 text-foreground" />}
                          </button>
                          {children.map((child) => {
                            const hasChild = assignedSlugs.has(child.slug);
                            return (
                              <button
                                key={child.id}
                                type="button"
                                onClick={() => onToggleTopic(tweet.id, child.slug, hasChild)}
                                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 pr-2 pl-5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-popover-foreground"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <span
                                    className="size-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: child.color }}
                                  />
                                  <span className="truncate">{child.name}</span>
                                </span>
                                {hasChild && (
                                  <Check className="size-3.5 shrink-0 text-foreground" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                </div>
              )}
            </PopoverPopup>
          )}
        </Popover>
      </CardFrameFooter>
    </CardFrame>
  );
});
