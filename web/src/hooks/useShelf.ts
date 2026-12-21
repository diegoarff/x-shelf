import { useCallback, useEffect, useRef, useState } from "react";
import type { ShelfStats, Topic, TweetRecord } from "../../../src/core/types.ts";
import { api } from "../api.ts";
import type { NavFilter } from "../components/Sidebar.tsx";

export type SortMode = "newest" | "oldest" | "author";

const PAGE_SIZE = 48;

export function useShelf(active: NavFilter, debouncedQuery: string, sort: SortMode) {
  const [stats, setStats] = useState<ShelfStats | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [tweets, setTweets] = useState<TweetRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const loadedCountRef = useRef(0);
  const requestSeqRef = useRef(0);

  const loadMeta = useCallback(async () => {
    const [statsRes, topicsRes] = await Promise.all([api.getStats(), api.getTopics()]);
    setStats(statsRes.stats);
    setTopics(topicsRes.topics);
  }, []);

  const loadTweets = useCallback(
    async (opts: { silent?: boolean; keepCount?: boolean } = {}) => {
      const seq = ++requestSeqRef.current;
      if (!opts.silent) setLoading(true);
      const limit = opts.keepCount
        ? Math.min(Math.max(loadedCountRef.current, PAGE_SIZE), 500)
        : PAGE_SIZE;
      try {
        const res = await api.listTweets({
          view: active.kind === "view" ? active.view : "all",
          topic: active.kind === "topic" ? active.slug : undefined,
          q: debouncedQuery || undefined,
          sort,
          limit,
          offset: 0,
        });
        if (seq !== requestSeqRef.current) return;
        setTweets(res.tweets);
        setTotal(res.total);
        loadedCountRef.current = res.tweets.length;
      } finally {
        if (!opts.silent && seq === requestSeqRef.current) setLoading(false);
      }
    },
    [active, debouncedQuery, sort]
  );

  const loadMore = useCallback(async () => {
    if (loadingMore || tweets.length >= total) return;
    setLoadingMore(true);
    try {
      const res = await api.listTweets({
        view: active.kind === "view" ? active.view : "all",
        topic: active.kind === "topic" ? active.slug : undefined,
        q: debouncedQuery || undefined,
        sort,
        limit: PAGE_SIZE,
        offset: tweets.length,
      });
      setTweets((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        const merged = [...prev, ...res.tweets.filter((t) => !seen.has(t.id))];
        loadedCountRef.current = merged.length;
        return merged;
      });
      setTotal(res.total);
    } finally {
      setLoadingMore(false);
    }
  }, [active, debouncedQuery, loadingMore, sort, total, tweets.length]);

  const refreshAll = useCallback(
    async (silent = false) => {
      await Promise.all([loadMeta(), loadTweets({ silent, keepCount: silent })]);
    },
    [loadMeta, loadTweets]
  );

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadedCountRef.current = 0;
    void loadTweets();
  }, [loadTweets]);

  // Real-time local-first SSE subscription (auto-updates UI when CLI, MCP, or systemd timer writes).
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/events");
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const onChanged = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refreshAll(true);
      }, 200);
    };

    es.addEventListener("changed", onChanged);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      es.removeEventListener("changed", onChanged);
      es.close();
    };
  }, [refreshAll]);

  return {
    stats,
    topics,
    tweets,
    total,
    loading,
    loadingMore,
    hasMore: tweets.length < total,
    setTweets,
    setTotal,
    loadMeta,
    loadTweets,
    loadMore,
    refreshAll,
  };
}
