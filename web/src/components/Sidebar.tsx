import { useMemo, useState, type DragEvent } from "react";
import {
  Archive,
  Bookmark,
  ChevronRight,
  Heart,
  Inbox,
  Layers,
  Moon,
  Pin,
  Plus,
  RefreshCw,
  Sun,
  Terminal,
  Trash2,
} from "lucide-react";
import type { ShelfStats, Topic } from "../../../src/types.ts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetPopup } from "@/components/ui/sheet";

export type NavFilter =
  | { kind: "view"; view: "all" | "untagged" | "likes" | "bookmarks" | "pinned" | "archived" }
  | { kind: "topic"; slug: string };

const PRESET_COLORS = [
  "#2563eb",
  "#7c3aed",
  "#059669",
  "#d97706",
  "#e11d48",
  "#0891b2",
  "#ea580c",
  "#4f46e5",
];

interface SidebarProps {
  stats: ShelfStats | null;
  topics: Topic[];
  active: NavFilter;
  dark: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelect: (filter: NavFilter) => void;
  onToggleTheme: () => void;
  onOpenSync: () => void;
  onCreateTopic: (input: {
    name: string;
    color: string;
    description: string;
    parent: string | null;
  }) => Promise<void>;
  onUpdateTopic: (
    slug: string,
    input: { name: string; color: string; description: string; parent: string | null },
  ) => Promise<void>;
  onDeleteTopic: (slug: string) => Promise<void>;
  onDropTweetOnTopic: (tweetId: string, topicSlug: string) => Promise<void>;
  editingTopic: Topic | null;
  onCloseEditTopic: () => void;
  createOpen: boolean;
  createDefaultParent: string | null;
  onOpenCreate: (parentSlug?: string | null) => void;
  onCloseCreate: () => void;
}

export function Sidebar({
  stats,
  topics,
  active,
  dark,
  mobileOpen,
  onCloseMobile,
  onSelect,
  onToggleTheme,
  onOpenSync,
  onCreateTopic,
  onUpdateTopic,
  onDeleteTopic,
  onDropTweetOnTopic,
  editingTopic,
  onCloseEditTopic,
  createOpen,
  createDefaultParent,
  onOpenCreate,
  onCloseCreate,
}: SidebarProps) {
  const [topicName, setTopicName] = useState("");
  const [topicDesc, setTopicDesc] = useState("");
  const [topicColor, setTopicColor] = useState(PRESET_COLORS[0]!);
  const [topicParent, setTopicParent] = useState<string>("none");
  const [saving, setSaving] = useState(false);
  const [dragOverSlug, setDragOverSlug] = useState<string | null>(null);
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set());

  const modalOpen = createOpen || editingTopic !== null;

  const { topLevelTopics, childrenByParentId } = useMemo(() => {
    const byParent = new Map<number, Topic[]>();
    const roots: Topic[] = [];
    const ids = new Set(topics.map((t) => t.id));
    for (const t of topics) {
      if (t.parentId !== null && ids.has(t.parentId)) {
        const list = byParent.get(t.parentId) ?? [];
        list.push(t);
        byParent.set(t.parentId, list);
      } else {
        roots.push(t);
      }
    }
    return { topLevelTopics: roots, childrenByParentId: byParent };
  }, [topics]);

  // Valid parent candidates for the modal (top-level topics, excluding self)
  const parentOptions = useMemo(() => {
    return topLevelTopics.filter((t) => !editingTopic || t.id !== editingTopic.id);
  }, [topLevelTopics, editingTopic]);

  const parentLabel =
    topicParent === "none"
      ? "None (top-level)"
      : (topics.find((t) => t.slug === topicParent)?.name ?? "None (top-level)");

  // Reset form when createOpen transitions to true
  const [wasCreateOpen, setWasCreateOpen] = useState(false);
  if (createOpen && !wasCreateOpen) {
    setWasCreateOpen(true);
    setTopicName("");
    setTopicDesc("");
    const parentObj = createDefaultParent
      ? topics.find((t) => t.slug === createDefaultParent)
      : null;
    setTopicParent(parentObj ? parentObj.slug : "none");
    setTopicColor(
      parentObj?.color || PRESET_COLORS[topics.length % PRESET_COLORS.length]!,
    );
  } else if (!createOpen && wasCreateOpen) {
    setWasCreateOpen(false);
  }

  // Sync edit form values when editingTopic changes
  const [lastEditId, setLastEditId] = useState<number | null>(null);
  if (editingTopic && editingTopic.id !== lastEditId) {
    setLastEditId(editingTopic.id);
    setTopicName(editingTopic.name);
    setTopicDesc(editingTopic.description);
    setTopicColor(editingTopic.color);
    setTopicParent(editingTopic.parentSlug ?? "none");
  } else if (!editingTopic && lastEditId !== null) {
    setLastEditId(null);
  }

  function closeModal() {
    onCloseCreate();
    onCloseEditTopic();
  }

  function toggleCollapse(slug: string) {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  async function handleSubmitTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!topicName.trim()) return;
    setSaving(true);
    const parent = topicParent === "none" ? null : topicParent;
    try {
      if (editingTopic) {
        await onUpdateTopic(editingTopic.slug, {
          name: topicName.trim(),
          color: topicColor,
          description: topicDesc.trim(),
          parent,
        });
      } else {
        await onCreateTopic({
          name: topicName.trim(),
          color: topicColor,
          description: topicDesc.trim(),
          parent,
        });
      }
      closeModal();
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCurrentTopic() {
    if (!editingTopic) return;
    setSaving(true);
    try {
      await onDeleteTopic(editingTopic.slug);
      closeModal();
    } finally {
      setSaving(false);
    }
  }

  const views: Array<{
    id: "all" | "untagged" | "likes" | "bookmarks" | "pinned" | "archived";
    label: string;
    icon: typeof Layers;
    count: number;
  }> = [
    { id: "all", label: "All saved", icon: Layers, count: stats?.total ?? 0 },
    { id: "untagged", label: "Untagged", icon: Inbox, count: stats?.untagged ?? 0 },
    { id: "likes", label: "Likes", icon: Heart, count: stats?.likes ?? 0 },
    { id: "bookmarks", label: "Bookmarks", icon: Bookmark, count: stats?.bookmarks ?? 0 },
    { id: "pinned", label: "Pinned", icon: Pin, count: stats?.pinned ?? 0 },
    { id: "archived", label: "Archived", icon: Archive, count: stats?.archived ?? 0 },
  ];

  function handleDragOver(e: DragEvent, slug: string) {
    if (e.dataTransfer.types.includes("text/x-xshelf-tweet")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDragOverSlug(slug);
    }
  }

  async function handleDrop(e: DragEvent, slug: string) {
    e.preventDefault();
    setDragOverSlug(null);
    const tweetId = e.dataTransfer.getData("text/x-xshelf-tweet");
    if (tweetId) {
      await onDropTweetOnTopic(tweetId, slug);
    }
  }

  const sidebarBody = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand Header */}
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2.5">
          <img
            src="/favicon.svg"
            alt=""
            className="size-7 shrink-0 rounded-lg shadow-xs/5"
          />
          <span className="font-heading text-sm font-semibold tracking-tight text-foreground">
            x-shelf
          </span>
        </div>
        <Button
          size="xs"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            onCloseMobile();
            onOpenSync();
          }}
        >
          <RefreshCw className="size-3" />
          Sync
        </Button>
      </div>

      {/* Navigation */}
      <nav aria-label="Library navigation" className="flex-1 overflow-y-auto px-3 pb-4">
        <div className="space-y-0.5">
          {views.map((v) => {
            const Icon = v.icon;
            const isActive = active.kind === "view" && active.view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  onSelect({ kind: "view", view: v.id });
                  onCloseMobile();
                }}
                className={cn(
                  "flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[13px] transition-colors",
                  isActive
                    ? "border border-border bg-background font-medium text-foreground shadow-xs/5 dark:bg-card"
                    : "border border-transparent text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={cn(
                      "size-4 shrink-0",
                      isActive ? "text-foreground" : "text-muted-foreground",
                    )}
                  />
                  <span className="truncate">{v.label}</span>
                </span>
                <span
                  className={cn(
                    "text-xs tabular-nums",
                    v.id === "untagged" && v.count > 0 && !isActive
                      ? "font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {v.count}
                </span>
              </button>
            );
          })}
        </div>

        <Separator className="my-4 bg-sidebar-border" />

        <div className="mb-1.5 flex items-center justify-between px-2.5">
          <span className="text-[11px] font-medium tracking-wider text-sidebar-foreground/80 uppercase">
            Topics
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="New topic"
            onClick={() => onOpenCreate(null)}
            className="text-sidebar-foreground hover:text-foreground"
          >
            <Plus className="size-3.5" />
          </Button>
        </div>

        <div className="space-y-0.5">
          {topLevelTopics.map((topic) => {
            const children = childrenByParentId.get(topic.id) ?? [];
            const hasChildren = children.length > 0;
            const isActive = active.kind === "topic" && active.slug === topic.slug;
            const hasActiveChild =
              active.kind === "topic" && children.some((c) => c.slug === active.slug);
            const isExpanded = hasChildren && (!collapsedParents.has(topic.slug) || hasActiveChild);
            const isDragOver = dragOverSlug === topic.slug;

            return (
              <div key={topic.id} className="space-y-0.5">
                <div
                  className={cn(
                    "group flex h-8 w-full items-center rounded-lg transition-colors",
                    isDragOver
                      ? "border border-ring bg-sidebar-accent text-foreground ring-2 ring-ring/20"
                      : isActive
                        ? "border border-border bg-background font-medium text-foreground shadow-xs/5 dark:bg-card"
                        : "border border-transparent text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  )}
                  onDragOver={(e) => handleDragOver(e, topic.slug)}
                  onDragLeave={() => setDragOverSlug(null)}
                  onDrop={(e) => handleDrop(e, topic.slug)}
                >
                  {hasChildren ? (
                    <button
                      type="button"
                      aria-label={isExpanded ? `Collapse ${topic.name}` : `Expand ${topic.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapse(topic.slug);
                      }}
                      className="flex h-full w-6 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      <ChevronRight
                        className={cn(
                          "size-3.5 transition-transform duration-150",
                          isExpanded && "rotate-90",
                        )}
                      />
                    </button>
                  ) : (
                    <span className="w-2.5 shrink-0" />
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onSelect({ kind: "topic", slug: topic.slug });
                      onCloseMobile();
                    }}
                    className="flex h-full min-w-0 flex-1 items-center justify-between gap-2 pr-2.5 text-left text-[13px]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: topic.color }}
                      />
                      <span className="truncate">{topic.name}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {topic.tweetCount}
                    </span>
                  </button>
                </div>

                {isExpanded && (
                  <div className="ml-3.5 space-y-0.5 border-l border-sidebar-border pl-2">
                    {children.map((child) => {
                      const childActive = active.kind === "topic" && active.slug === child.slug;
                      const childDrag = dragOverSlug === child.slug;
                      return (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => {
                            onSelect({ kind: "topic", slug: child.slug });
                            onCloseMobile();
                          }}
                          onDragOver={(e) => handleDragOver(e, child.slug)}
                          onDragLeave={() => setDragOverSlug(null)}
                          onDrop={(e) => handleDrop(e, child.slug)}
                          className={cn(
                            "flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-[12.5px] transition-colors",
                            childDrag
                              ? "border border-ring bg-sidebar-accent text-foreground ring-2 ring-ring/20"
                              : childActive
                                ? "border border-border bg-background font-medium text-foreground shadow-xs/5 dark:bg-card"
                                : "border border-transparent text-sidebar-foreground/90 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className="size-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: child.color }}
                            />
                            <span className="truncate">{child.name}</span>
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                            {child.tweetCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {topics.length === 0 && (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">
              No topics yet. Create one or let an agent organize posts.
            </p>
          )}
        </div>
      </nav>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-sidebar-border px-3 py-2.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onCloseMobile();
            onOpenSync();
          }}
          className="h-8 justify-start px-2 text-xs text-sidebar-foreground hover:text-foreground"
        >
          <Terminal className="size-3.5" />
          Agent CLI &amp; MCP
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={onToggleTheme}
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          className="text-sidebar-foreground hover:text-foreground"
        >
          {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden w-64 shrink-0 lg:flex lg:flex-col">{sidebarBody}</aside>

      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={(open) => !open && onCloseMobile()}>
        <SheetPopup side="left" showCloseButton={false} className="max-w-68 p-0 lg:hidden">
          {sidebarBody}
        </SheetPopup>
      </Sheet>

      {/* Create / Edit Topic Dialog */}
      <Dialog open={modalOpen} onOpenChange={(open) => !open && closeModal()}>
        <DialogPopup className="max-w-md">
          <form onSubmit={handleSubmitTopic} className="contents">
            <DialogHeader>
              <DialogTitle>
                {editingTopic
                  ? "Edit topic"
                  : topicParent !== "none"
                    ? "New subtopic"
                    : "New topic"}
              </DialogTitle>
              <DialogDescription>
                {editingTopic
                  ? "Update the topic label, parent group, description, or color."
                  : "Group related posts or nest a subtopic under an existing category."}
              </DialogDescription>
            </DialogHeader>

            <DialogPanel className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="topic-name">Name</Label>
                <Input
                  id="topic-name"
                  required
                  value={topicName}
                  onChange={(e) => setTopicName(e.target.value)}
                  placeholder={
                    topicParent !== "none"
                      ? "e.g. Material 3 Expressive, Dithering"
                      : "e.g. Design, AI & Agents"
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label>Parent group</Label>
                <Select
                  value={topicParent}
                  onValueChange={(v) => {
                    if (!v) return;
                    setTopicParent(v);
                    const p = topics.find((t) => t.slug === v);
                    if (p && !editingTopic) setTopicColor(p.color);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>{parentLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="none">None (top-level)</SelectItem>
                    {parentOptions.map((opt) => (
                      <SelectItem key={opt.id} value={opt.slug}>
                        {opt.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="topic-description">Description</Label>
                <Input
                  id="topic-description"
                  value={topicDesc}
                  onChange={(e) => setTopicDesc(e.target.value)}
                  placeholder="Short scope hint for you and your agents"
                />
              </div>

              <div className="space-y-2">
                <Label>Color</Label>
                <div className="flex flex-wrap gap-2">
                  {PRESET_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setTopicColor(hex)}
                      aria-label={`Select color ${hex}`}
                      className={cn(
                        "size-6 rounded-full transition-transform",
                        topicColor.toLowerCase() === hex.toLowerCase()
                          ? "scale-110 ring-2 ring-ring ring-offset-2 ring-offset-background"
                          : "opacity-80 hover:opacity-100",
                      )}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </DialogPanel>

            <DialogFooter className="sm:justify-between">
              {editingTopic ? (
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  disabled={saving}
                  onClick={handleDeleteCurrentTopic}
                >
                  <Trash2 className="size-3.5" />
                  Delete topic
                </Button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <DialogClose render={<Button variant="outline" size="sm" />}>Cancel</DialogClose>
                <Button type="submit" size="sm" loading={saving}>
                  {editingTopic ? "Save changes" : "Create"}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </>
  );
}
