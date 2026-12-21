import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  CheckSquare,
  ChevronRight,
  HeartOff,
  Inbox,
  LayoutGrid,
  List,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tag,
  X,
} from "lucide-react";
import type { ShelfStats, Topic, TweetRecord } from "../../src/types.ts";
import { api } from "./api.ts";
import { Sidebar, type NavFilter } from "./components/Sidebar.tsx";
import { TweetCard } from "./components/TweetCard.tsx";
import { TweetInspector } from "./components/TweetInspector.tsx";
import { SyncDrawer } from "./components/SyncDrawer.tsx";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

type SortMode = "newest" | "oldest" | "author";

const SORT_LABELS: Record<SortMode, string> = {
  newest: "Newest",
  oldest: "Oldest",
  author: "Author",
};

const VIEW_LABELS: Record<string, string> = {
  all: "All saved",
  untagged: "Untagged",
  likes: "Likes",
  bookmarks: "Bookmarks",
  pinned: "Pinned",
  archived: "Archived",
};

export function App() {
  const [stats, setStats] = useState<ShelfStats | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [tweets, setTweets] = useState<TweetRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<NavFilter>({ kind: "view", view: "all" });
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<SortMode>("newest");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [selectedTweetId, setSelectedTweetId] = useState<string | null>(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [syncOpen, setSyncOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null);
  const [createTopicOpen, setCreateTopicOpen] = useState(false);
  const [createDefaultParent, setCreateDefaultParent] = useState<string | null>(null);
  const [bulkRemoving, setBulkRemoving] = useState(false);
  const [bulkRemoveOpen, setBulkRemoveOpen] = useState(false);
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("dark"),
  );
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 180);
    return () => clearTimeout(t);
  }, [query]);

  // Press "/" to focus search
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const loadMeta = useCallback(async () => {
    const [statsRes, topicsRes] = await Promise.all([api.getStats(), api.getTopics()]);
    setStats(statsRes.stats);
    setTopics(topicsRes.topics);
  }, []);

  const loadTweets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTweets({
        view: active.kind === "view" ? active.view : "all",
        topic: active.kind === "topic" ? active.slug : undefined,
        q: debouncedQuery || undefined,
        sort,
        limit: 120,
      });
      setTweets(res.tweets);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  }, [active, debouncedQuery, sort]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadTweets();
  }, [loadTweets]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadMeta(), loadTweets()]);
  }, [loadMeta, loadTweets]);

  const selectedTweet = useMemo(
    () => tweets.find((t) => t.id === selectedTweetId) ?? null,
    [tweets, selectedTweetId],
  );

  const activeTopic = useMemo(
    () => (active.kind === "topic" ? topics.find((t) => t.slug === active.slug) ?? null : null),
    [active, topics],
  );

  const rootTopic = useMemo(() => {
    if (!activeTopic) return null;
    if (activeTopic.parentId !== null) {
      return topics.find((t) => t.id === activeTopic.parentId) ?? activeTopic;
    }
    return activeTopic;
  }, [activeTopic, topics]);

  const activeSubtopics = useMemo(() => {
    if (!rootTopic) return [];
    return topics.filter((t) => t.parentId === rootTopic.id);
  }, [rootTopic, topics]);

  function openCreateTopic(parentSlug: string | null = null) {
    setCreateDefaultParent(parentSlug);
    setCreateTopicOpen(true);
  }

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("xshelf-theme", next ? "dark" : "light");
  }

  async function handleToggleTopic(tweetId: string, topicSlug: string, hasTopic: boolean) {
    const updated = await api.updateTweetTopics(tweetId, {
      add: hasTopic ? [] : [topicSlug],
      remove: hasTopic ? [topicSlug] : [],
    });
    setTweets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    await loadMeta();
    if (active.kind === "topic" || (active.kind === "view" && active.view === "untagged")) {
      await loadTweets();
    }
  }

  async function handleDropOnTopic(tweetId: string, topicSlug: string) {
    await api.updateTweetTopics(tweetId, { add: [topicSlug] });
    await refreshAll();
  }

  async function handleSaveNote(tweetId: string, note: string) {
    const updated = await api.updateTweet(tweetId, { note });
    setTweets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }

  async function handleTogglePin(tweetId: string, pinned: boolean) {
    const updated = await api.updateTweet(tweetId, { pinned });
    setTweets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    await refreshAll();
  }

  async function handleToggleArchive(tweetId: string, archived: boolean) {
    await api.updateTweet(tweetId, { archived });
    if (selectedTweetId === tweetId) setSelectedTweetId(null);
    await refreshAll();
  }

  async function handleBulkAddTopic(topicSlug: string) {
    if (checkedIds.size === 0) return;
    await api.batchTagTweets({ tweetIds: [...checkedIds], add: [topicSlug] });
    setCheckedIds(new Set());
    setBulkMode(false);
    await refreshAll();
  }

  async function handleUnlikeTweet(tweetId: string) {
    const res = await api.unlikeTweet(tweetId);
    if (res.removed) {
      setTweets((prev) => prev.filter((t) => t.id !== tweetId));
      setTotal((n) => Math.max(0, n - 1));
      if (selectedTweetId === tweetId) setSelectedTweetId(null);
    } else if (res.tweet) {
      setTweets((prev) => prev.map((t) => (t.id === tweetId ? res.tweet! : t)));
    }
    await loadMeta();
    if (active.kind === "view" && active.view === "likes") {
      await loadTweets();
    }
  }

  async function handleUnbookmarkTweet(tweetId: string) {
    const res = await api.unbookmarkTweet(tweetId);
    if (res.removed) {
      setTweets((prev) => prev.filter((t) => t.id !== tweetId));
      setTotal((n) => Math.max(0, n - 1));
      if (selectedTweetId === tweetId) setSelectedTweetId(null);
    } else if (res.tweet) {
      setTweets((prev) => prev.map((t) => (t.id === tweetId ? res.tweet! : t)));
    }
    await loadMeta();
    if (active.kind === "view" && active.view === "bookmarks") {
      await loadTweets();
    }
  }

  async function handleBulkRemoveFromX() {
    if (checkedIds.size === 0) return;
    setBulkRemoving(true);
    try {
      const action =
        active.kind === "view" && active.view === "likes"
          ? "unlike"
          : active.kind === "view" && active.view === "bookmarks"
            ? "unbookmark"
            : "both";
      await api.batchRemoveFromX({ tweetIds: [...checkedIds], action });
      setCheckedIds(new Set());
      setBulkMode(false);
      setBulkRemoveOpen(false);
      await refreshAll();
    } finally {
      setBulkRemoving(false);
    }
  }

  async function handleBulkArchive() {
    if (checkedIds.size === 0) return;
    await Promise.all([...checkedIds].map((id) => api.updateTweet(id, { archived: true })));
    setCheckedIds(new Set());
    setBulkMode(false);
    await refreshAll();
  }

  function toggleChecked(id: string) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const heading = activeTopic
    ? activeTopic.name
    : VIEW_LABELS[active.kind === "view" ? active.view : "all"];

  return (
    <div className="flex h-full bg-sidebar text-foreground">
      <Sidebar
        stats={stats}
        topics={topics}
        active={active}
        dark={dark}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSelect={(filter) => {
          setActive(filter);
          setSelectedTweetId(null);
          setCheckedIds(new Set());
        }}
        onToggleTheme={toggleTheme}
        onOpenSync={() => setSyncOpen(true)}
        onCreateTopic={async (input) => {
          await api.createTopic(input);
          await loadMeta();
        }}
        onUpdateTopic={async (slug, input) => {
          const updated = await api.updateTopic(slug, input);
          await refreshAll();
          if (active.kind === "topic" && active.slug === slug) {
            setActive({ kind: "topic", slug: updated.slug });
          }
        }}
        onDeleteTopic={async (slug) => {
          await api.deleteTopic(slug);
          if (active.kind === "topic" && active.slug === slug) {
            setActive({ kind: "view", view: "all" });
          }
          await refreshAll();
        }}
        onDropTweetOnTopic={handleDropOnTopic}
        editingTopic={editingTopic}
        onCloseEditTopic={() => setEditingTopic(null)}
        createOpen={createTopicOpen}
        createDefaultParent={createDefaultParent}
        onOpenCreate={(parentSlug) => openCreateTopic(parentSlug ?? null)}
        onCloseCreate={() => setCreateTopicOpen(false)}
      />

      {/* Inset coss main workspace container */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background lg:my-2 lg:me-2 lg:rounded-2xl lg:border lg:border-border lg:shadow-xs/5">
        {/* Top Toolbar */}
        <header className="shrink-0 border-b border-border bg-background/95 backdrop-blur-sm">
          {/* Mobile two-row header */}
          <div className="space-y-2.5 px-3.5 py-2.5 sm:hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Open navigation"
                  onClick={() => setMobileNavOpen(true)}
                >
                  <Menu className="size-4" />
                </Button>
                <span className="font-heading text-sm font-semibold tracking-tight">
                  x-shelf
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <Button size="xs" variant="outline" className="gap-1.5" onClick={() => setSyncOpen(true)}>
                  <RefreshCw className="size-3" />
                  Sync
                </Button>
                <Button
                  size="xs"
                  variant={bulkMode ? "default" : "outline"}
                  className="gap-1.5"
                  onClick={() => {
                    setBulkMode((v) => !v);
                    setCheckedIds(new Set());
                  }}
                >
                  <CheckSquare className="size-3" />
                  Select
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <InputGroup className="min-w-0 flex-1">
                <InputGroupAddon align="inline-start">
                  <Search className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  size="sm"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search posts..."
                />
                {query && (
                  <InputGroupAddon align="inline-end">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Clear search"
                      onClick={() => setQuery("")}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </InputGroupAddon>
                )}
              </InputGroup>

              <Select
                value={sort}
                onValueChange={(v) => {
                  if (v === "newest" || v === "oldest" || v === "author") setSort(v);
                }}
              >
                <SelectTrigger size="sm" aria-label="Sort posts" className="w-28 min-w-0 shrink-0">
                  <SelectValue>{SORT_LABELS[sort]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="newest">Newest</SelectItem>
                  <SelectItem value="oldest">Oldest</SelectItem>
                  <SelectItem value="author">Author</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          </div>

          {/* Tablet / Desktop single-row header */}
          <div className="hidden h-14 items-center justify-between gap-3 px-4 sm:flex lg:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Open navigation"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden"
              >
                <Menu className="size-4" />
              </Button>

              <InputGroup className="max-w-md flex-1">
                <InputGroupAddon align="inline-start">
                  <Search className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  ref={searchRef}
                  size="sm"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search posts, @handles, notes..."
                />
                <InputGroupAddon align="inline-end">
                  {query ? (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Clear search"
                      onClick={() => setQuery("")}
                    >
                      <X className="size-3.5" />
                    </Button>
                  ) : (
                    <Kbd className="border border-border bg-muted text-muted-foreground">/</Kbd>
                  )}
                </InputGroupAddon>
              </InputGroup>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Select
                value={sort}
                onValueChange={(v) => {
                  if (v === "newest" || v === "oldest" || v === "author") setSort(v);
                }}
              >
                <SelectTrigger size="sm" aria-label="Sort posts" className="w-28 min-w-0">
                  <SelectValue>{SORT_LABELS[sort]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="newest">Newest</SelectItem>
                  <SelectItem value="oldest">Oldest</SelectItem>
                  <SelectItem value="author">Author</SelectItem>
                </SelectPopup>
              </Select>

              <Button
                size="sm"
                variant={bulkMode ? "default" : "outline"}
                onClick={() => {
                  setBulkMode((v) => !v);
                  setCheckedIds(new Set());
                }}
              >
                <CheckSquare className="size-3.5" />
                Select
              </Button>

              <ToggleGroup
                variant="outline"
                size="sm"
                value={[layout]}
                onValueChange={(vals) => {
                  const next = vals[0];
                  if (next === "grid" || next === "list") setLayout(next);
                }}
              >
                <ToggleGroupItem value="grid" aria-label="Grid view">
                  <LayoutGrid className="size-3.5" />
                </ToggleGroupItem>
                <ToggleGroupItem value="list" aria-label="List view">
                  <List className="size-3.5" />
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-6">
          <div className="mx-auto max-w-[1360px]">
            {/* Section Title Row */}
            <div className="mb-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  {activeTopic && rootTopic && activeTopic.id !== rootTopic.id && (
                    <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => setActive({ kind: "topic", slug: rootTopic.slug })}
                        className="inline-flex cursor-pointer items-center gap-1.5 transition-colors hover:text-foreground"
                      >
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: rootTopic.color }}
                        />
                        <span>{rootTopic.name}</span>
                      </button>
                      <ChevronRight className="size-3 opacity-60" />
                      <span className="text-foreground">{activeTopic.name}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2.5">
                    {activeTopic && (
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: activeTopic.color }}
                      />
                    )}
                    <h1 className="font-heading text-xl font-semibold tracking-[-0.02em] text-foreground">
                      {heading}
                    </h1>
                    <Badge variant="secondary" className="tabular-nums">
                      {total}
                    </Badge>
                  </div>
                  {activeTopic?.description && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {activeTopic.description}
                    </p>
                  )}
                </div>

                {activeTopic && (
                  <div className="flex items-center gap-2">
                    {rootTopic && activeTopic.id === rootTopic.id && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openCreateTopic(rootTopic.slug)}
                      >
                        <Plus className="size-3.5" />
                        Subtopic
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingTopic(activeTopic)}
                    >
                      <Pencil className="size-3.5" />
                      Edit topic
                    </Button>
                  </div>
                )}
              </div>

              {/* Subtopic Filter Pill Strip (All + children) */}
              {rootTopic && activeSubtopics.length > 0 && (
                <div
                  role="tablist"
                  aria-label={`${rootTopic.name} subtopics`}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTopic?.id === rootTopic.id}
                    onClick={() => setActive({ kind: "topic", slug: rootTopic.slug })}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                      activeTopic?.id === rootTopic.id
                        ? "border-primary bg-primary text-primary-foreground shadow-xs/5"
                        : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <span>All</span>
                    <span
                      className={cn(
                        "text-[11px] tabular-nums",
                        activeTopic?.id === rootTopic.id
                          ? "text-primary-foreground/80"
                          : "text-muted-foreground",
                      )}
                    >
                      {rootTopic.tweetCount}
                    </span>
                  </button>

                  {activeSubtopics.map((sub) => {
                    const isSubActive = activeTopic?.id === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        role="tab"
                        aria-selected={isSubActive}
                        onClick={() => setActive({ kind: "topic", slug: sub.slug })}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                          isSubActive
                            ? "border-primary bg-primary text-primary-foreground shadow-xs/5"
                            : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        <span
                          className="size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: sub.color }}
                        />
                        <span>{sub.name}</span>
                        <span
                          className={cn(
                            "text-[11px] tabular-nums",
                            isSubActive
                              ? "text-primary-foreground/80"
                              : "text-muted-foreground",
                          )}
                        >
                          {sub.tweetCount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Cards Grid / List */}
            {loading && tweets.length === 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-56 animate-pulse rounded-2xl border border-border bg-muted/40"
                  />
                ))}
              </div>
            ) : tweets.length === 0 ? (
              <Empty className="rounded-2xl border border-dashed border-border bg-muted/20 py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Inbox />
                  </EmptyMedia>
                  <EmptyTitle>No matching posts</EmptyTitle>
                  <EmptyDescription>
                    {debouncedQuery
                      ? `Nothing matched "${debouncedQuery}".`
                      : "Sync your likes and bookmarks or drag posts onto a topic in the sidebar."}
                  </EmptyDescription>
                </EmptyHeader>
                {debouncedQuery && (
                  <EmptyContent>
                    <Button size="sm" variant="outline" onClick={() => setQuery("")}>
                      Clear search
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            ) : (
              <div
                className={cn(
                  layout === "grid"
                    ? "grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3"
                    : "mx-auto max-w-3xl space-y-3",
                )}
              >
                {tweets.map((tweet) => (
                  <TweetCard
                    key={tweet.id}
                    tweet={tweet}
                    topics={topics}
                    layout={layout}
                    selected={selectedTweetId === tweet.id}
                    bulkMode={bulkMode}
                    checked={checkedIds.has(tweet.id)}
                    onSelect={() => setSelectedTweetId(tweet.id)}
                    onToggleChecked={() => toggleChecked(tweet.id)}
                    onToggleTopic={handleToggleTopic}
                    onUnlike={handleUnlikeTweet}
                    onUnbookmark={handleUnbookmarkTweet}
                  />
                ))}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Floating Bulk Action Bar */}
      {bulkMode && checkedIds.size > 0 && (
        <div className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2">
          <Card className="flex-row items-center gap-2 bg-popover px-3 py-2 shadow-lg/10">
            <Badge variant="default" className="tabular-nums">
              {checkedIds.size} selected
            </Badge>

            <Popover>
              <PopoverTrigger render={<Button size="sm" variant="outline" />}>
                <Tag className="size-3.5" />
                Assign topic
              </PopoverTrigger>
              <PopoverPopup
                side="top"
                sideOffset={8}
                className="w-56 [&_[data-slot=popover-viewport]]:p-1.5"
              >
                <div className="max-h-60 space-y-0.5 overflow-y-auto">
                  {topics
                    .filter((t) => t.parentId === null)
                    .map((parent) => {
                      const children = topics.filter((c) => c.parentId === parent.id);
                      return (
                        <div key={parent.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => handleBulkAddTopic(parent.slug)}
                            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-popover-foreground hover:bg-accent"
                          >
                            <span
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: parent.color }}
                            />
                            <span className="truncate">{parent.name}</span>
                          </button>
                          {children.map((child) => (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => handleBulkAddTopic(child.slug)}
                              className="flex w-full cursor-pointer items-center gap-2 rounded-md py-1 pr-2 pl-5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-popover-foreground"
                            >
                              <span
                                className="size-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: child.color }}
                              />
                              <span className="truncate">{child.name}</span>
                            </button>
                          ))}
                        </div>
                      );
                    })}
                </div>
              </PopoverPopup>
            </Popover>

            <Button size="sm" variant="outline" onClick={handleBulkArchive}>
              <Archive className="size-3.5" />
              Archive
            </Button>

            <Popover open={bulkRemoveOpen} onOpenChange={setBulkRemoveOpen}>
              <PopoverTrigger render={<Button size="sm" variant="destructive-outline" />}>
                <HeartOff className="size-3.5" />
                Remove from X
              </PopoverTrigger>
              <PopoverPopup
                side="top"
                sideOffset={8}
                className="w-64 [&_[data-slot=popover-viewport]]:p-3"
              >
                <div className="space-y-2.5">
                  <div>
                    <p className="text-xs font-semibold text-foreground">
                      Remove {checkedIds.size} {checkedIds.size === 1 ? "post" : "posts"} from X?
                    </p>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                      Unlikes and/or unbookmarks the selected posts on your X account and updates
                      this shelf.
                    </p>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <PopoverClose render={<Button size="xs" variant="outline" />}>
                      Cancel
                    </PopoverClose>
                    <Button
                      size="xs"
                      variant="destructive"
                      loading={bulkRemoving}
                      onClick={handleBulkRemoveFromX}
                    >
                      Confirm
                    </Button>
                  </div>
                </div>
              </PopoverPopup>
            </Popover>

            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setCheckedIds(new Set());
                setBulkMode(false);
              }}
            >
              Clear
            </Button>
          </Card>
        </div>
      )}

      {/* Floating Inset Inspector Sheet */}
      <TweetInspector
        tweet={selectedTweet}
        topics={topics}
        onClose={() => setSelectedTweetId(null)}
        onSaveNote={handleSaveNote}
        onTogglePin={handleTogglePin}
        onToggleArchive={handleToggleArchive}
        onToggleTopic={handleToggleTopic}
        onUnlike={handleUnlikeTweet}
        onUnbookmark={handleUnbookmarkTweet}
        onCreateTopic={() => openCreateTopic(rootTopic?.slug ?? null)}
      />

      {/* Floating Inset Sync & Agent Controls Sheet */}
      <SyncDrawer
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        onSynced={refreshAll}
      />
    </div>
  );
}
