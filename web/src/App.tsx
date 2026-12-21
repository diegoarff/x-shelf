import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Inbox } from "lucide-react";
import type { Topic } from "../../src/core/types.ts";
import { api } from "./api.ts";
import { useShelf, type SortMode } from "./hooks/useShelf.ts";
import { Sidebar, type NavFilter } from "./components/Sidebar.tsx";
import { Toolbar } from "./components/Toolbar.tsx";
import { TopicHeader } from "./components/TopicHeader.tsx";
import { TweetCard } from "./components/TweetCard.tsx";
import { BulkActionBar } from "./components/BulkActionBar.tsx";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

const TweetInspector = lazy(() =>
  import("./components/TweetInspector.tsx").then((m) => ({ default: m.TweetInspector }))
);
const SyncDrawer = lazy(() =>
  import("./components/SyncDrawer.tsx").then((m) => ({ default: m.SyncDrawer }))
);
const TopicDialog = lazy(() =>
  import("./components/TopicDialog.tsx").then((m) => ({ default: m.TopicDialog }))
);

const VIEW_LABELS: Record<string, string> = {
  all: "All saved",
  untagged: "Untagged",
  likes: "Likes",
  bookmarks: "Bookmarks",
  pinned: "Pinned",
  archived: "Archived",
};

export function App() {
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
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  const searchRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 180);
    return () => clearTimeout(t);
  }, [query]);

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

  const {
    stats,
    topics,
    tweets,
    total,
    loading,
    loadingMore,
    hasMore,
    setTweets,
    setTotal,
    loadMeta,
    loadTweets,
    loadMore,
    refreshAll,
  } = useShelf(active, debouncedQuery, sort);

  // Smooth pagination on scroll near bottom.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: "320px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  const selectedTweet = useMemo(
    () => tweets.find((t) => t.id === selectedTweetId) ?? null,
    [tweets, selectedTweetId]
  );

  const activeTopic = useMemo(
    () => (active.kind === "topic" ? topics.find((t) => t.slug === active.slug) ?? null : null),
    [active, topics]
  );

  const rootTopic = useMemo(() => {
    if (!activeTopic) return null;
    return activeTopic.parentId !== null
      ? (topics.find((t) => t.id === activeTopic.parentId) ?? activeTopic)
      : activeTopic;
  }, [activeTopic, topics]);

  const activeSubtopics = useMemo(
    () => (rootTopic ? topics.filter((t) => t.parentId === rootTopic.id) : []),
    [rootTopic, topics]
  );

  const openCreateTopic = useCallback((parentSlug: string | null = null) => {
    setCreateDefaultParent(parentSlug);
    setCreateTopicOpen(true);
  }, []);

  const toggleTheme = useCallback(() => {
    setDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      localStorage.setItem("xshelf-theme", next ? "dark" : "light");
      return next;
    });
  }, []);

  const handleToggleTopic = useCallback(
    async (tweetId: string, topicSlug: string, hasTopic: boolean) => {
      const updated = await api.updateTweetTopics(tweetId, {
        add: hasTopic ? [] : [topicSlug],
        remove: hasTopic ? [topicSlug] : [],
      });
      setTweets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      await loadMeta();
      if (active.kind === "topic" || (active.kind === "view" && active.view === "untagged")) {
        await loadTweets({ silent: true, keepCount: true });
      }
    },
    [active, loadMeta, loadTweets, setTweets]
  );

  const handleDropOnTopic = useCallback(
    async (tweetId: string, topicSlug: string) => {
      await api.updateTweetTopics(tweetId, { add: [topicSlug] });
      await refreshAll(true);
    },
    [refreshAll]
  );

  const handleSaveNote = useCallback(
    async (tweetId: string, note: string) => {
      setTweets((prev) => prev.map((t) => (t.id === tweetId ? { ...t, note } : t)));
      const updated = await api.updateTweet(tweetId, { note });
      setTweets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    },
    [setTweets]
  );

  const handleTogglePin = useCallback(
    async (tweetId: string, pinned: boolean) => {
      setTweets((prev) => prev.map((t) => (t.id === tweetId ? { ...t, pinned } : t)));
      try {
        const updated = await api.updateTweet(tweetId, { pinned });
        setTweets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        await refreshAll(true);
      } catch {
        await refreshAll(true);
      }
    },
    [refreshAll, setTweets]
  );

  const handleToggleArchive = useCallback(
    async (tweetId: string, archived: boolean) => {
      await api.updateTweet(tweetId, { archived });
      if (selectedTweetId === tweetId) setSelectedTweetId(null);
      await refreshAll(true);
    },
    [refreshAll, selectedTweetId]
  );

  const handleUnlikeTweet = useCallback(
    async (tweetId: string) => {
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
        await loadTweets({ silent: true, keepCount: true });
      }
    },
    [active, loadMeta, loadTweets, selectedTweetId, setTotal, setTweets]
  );

  const handleUnbookmarkTweet = useCallback(
    async (tweetId: string) => {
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
        await loadTweets({ silent: true, keepCount: true });
      }
    },
    [active, loadMeta, loadTweets, selectedTweetId, setTotal, setTweets]
  );

  const toggleChecked = useCallback((id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const heading = activeTopic
    ? activeTopic.name
    : (VIEW_LABELS[active.kind === "view" ? active.view : "all"] ?? "All saved");

  const topicModalOpen = createTopicOpen || editingTopic !== null;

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
        onOpenCreateTopic={(parentSlug) => openCreateTopic(parentSlug ?? null)}
        onDropTweetOnTopic={handleDropOnTopic}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background lg:my-2 lg:me-2 lg:rounded-2xl lg:border lg:border-border lg:shadow-xs/5">
        <Toolbar
          query={query}
          onQueryChange={setQuery}
          sort={sort}
          onSortChange={setSort}
          layout={layout}
          onLayoutChange={setLayout}
          bulkMode={bulkMode}
          onToggleBulkMode={() => {
            setBulkMode((v) => !v);
            setCheckedIds(new Set());
          }}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenSync={() => setSyncOpen(true)}
          searchRef={searchRef}
        />

        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-6">
          <div className="mx-auto max-w-[1360px]">
            <TopicHeader
              heading={heading}
              total={total}
              activeTopic={activeTopic}
              rootTopic={rootTopic}
              subtopics={activeSubtopics}
              onSelectTopic={(slug) => setActive({ kind: "topic", slug })}
              onCreateSubtopic={(parentSlug) => openCreateTopic(parentSlug)}
              onEditTopic={setEditingTopic}
            />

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
              <>
                <div
                  className={cn(
                    layout === "grid"
                      ? "grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3"
                      : "mx-auto max-w-3xl space-y-3"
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
                      onSelect={setSelectedTweetId}
                      onToggleChecked={toggleChecked}
                      onToggleTopic={handleToggleTopic}
                      onUnlike={handleUnlikeTweet}
                      onUnbookmark={handleUnbookmarkTweet}
                    />
                  ))}
                </div>

                {hasMore && (
                  <div ref={sentinelRef} className="mt-6 flex justify-center">
                    <Button
                      size="sm"
                      variant="outline"
                      loading={loadingMore}
                      onClick={() => void loadMore()}
                    >
                      Load more ({tweets.length} of {total})
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {bulkMode && checkedIds.size > 0 && (
        <BulkActionBar
          count={checkedIds.size}
          topics={topics}
          onAssignTopic={async (slug) => {
            await api.batchTagTweets({ tweetIds: [...checkedIds], add: [slug] });
            setCheckedIds(new Set());
            setBulkMode(false);
            await refreshAll(true);
          }}
          onArchive={async () => {
            await Promise.all([...checkedIds].map((id) => api.updateTweet(id, { archived: true })));
            setCheckedIds(new Set());
            setBulkMode(false);
            await refreshAll(true);
          }}
          onRemoveFromX={async () => {
            const action =
              active.kind === "view" && active.view === "likes"
                ? "unlike"
                : active.kind === "view" && active.view === "bookmarks"
                  ? "unbookmark"
                  : "both";
            await api.batchRemoveFromX({ tweetIds: [...checkedIds], action });
            setCheckedIds(new Set());
            setBulkMode(false);
            await refreshAll(true);
          }}
          onClear={() => {
            setCheckedIds(new Set());
            setBulkMode(false);
          }}
        />
      )}

      <Suspense fallback={null}>
        {selectedTweet && (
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
        )}

        {syncOpen && (
          <SyncDrawer
            open={syncOpen}
            onClose={() => setSyncOpen(false)}
            onSynced={() => refreshAll(true)}
          />
        )}

        {topicModalOpen && (
          <TopicDialog
            open={topicModalOpen}
            topics={topics}
            editingTopic={editingTopic}
            defaultParentSlug={createDefaultParent}
            onClose={() => {
              setCreateTopicOpen(false);
              setEditingTopic(null);
            }}
            onCreateTopic={async (input) => {
              await api.createTopic(input);
              await loadMeta();
            }}
            onUpdateTopic={async (slug, input) => {
              const updated = await api.updateTopic(slug, input);
              await refreshAll(true);
              if (active.kind === "topic" && active.slug === slug) {
                setActive({ kind: "topic", slug: updated.slug });
              }
            }}
            onDeleteTopic={async (slug) => {
              await api.deleteTopic(slug);
              if (active.kind === "topic" && active.slug === slug) {
                setActive({ kind: "view", view: "all" });
              }
              await refreshAll(true);
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
