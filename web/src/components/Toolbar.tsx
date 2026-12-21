import type { RefObject } from "react";
import { CheckSquare, LayoutGrid, List, Menu, RefreshCw, Search, X } from "lucide-react";
import type { SortMode } from "../hooks/useShelf.ts";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const SORT_LABELS: Record<SortMode, string> = {
  newest: "Newest",
  oldest: "Oldest",
  author: "Author",
};

interface ToolbarProps {
  query: string;
  onQueryChange: (q: string) => void;
  sort: SortMode;
  onSortChange: (s: SortMode) => void;
  layout: "grid" | "list";
  onLayoutChange: (l: "grid" | "list") => void;
  bulkMode: boolean;
  onToggleBulkMode: () => void;
  onOpenMobileNav: () => void;
  onOpenSync: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
}

export function Toolbar({
  query,
  onQueryChange,
  sort,
  onSortChange,
  layout,
  onLayoutChange,
  bulkMode,
  onToggleBulkMode,
  onOpenMobileNav,
  onOpenSync,
  searchRef,
}: ToolbarProps) {
  return (
    <header className="shrink-0 border-b border-border bg-background/95 backdrop-blur-sm">
      {/* Mobile two-row header */}
      <div className="space-y-2.5 px-3.5 py-2.5 sm:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Open navigation"
              onClick={onOpenMobileNav}
            >
              <Menu className="size-4" />
            </Button>
            <span className="font-heading text-sm font-semibold tracking-tight">x-shelf</span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="outline" className="gap-1.5" onClick={onOpenSync}>
              <RefreshCw className="size-3" />
              Sync
            </Button>
            <Button
              size="xs"
              variant={bulkMode ? "default" : "outline"}
              className="gap-1.5"
              onClick={onToggleBulkMode}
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
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search posts..."
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Clear search"
                  onClick={() => onQueryChange("")}
                >
                  <X className="size-3.5" />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>

          <Select
            value={sort}
            onValueChange={(v) => {
              if (v === "newest" || v === "oldest" || v === "author") onSortChange(v);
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
            onClick={onOpenMobileNav}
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
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search posts, @handles, notes..."
            />
            <InputGroupAddon align="inline-end">
              {query ? (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Clear search"
                  onClick={() => onQueryChange("")}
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
              if (v === "newest" || v === "oldest" || v === "author") onSortChange(v);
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
            onClick={onToggleBulkMode}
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
              if (next === "grid" || next === "list") onLayoutChange(next);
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
  );
}
