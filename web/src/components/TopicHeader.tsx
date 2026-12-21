import { ChevronRight, Pencil, Plus } from "lucide-react";
import type { Topic } from "../../../src/core/types.ts";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface TopicHeaderProps {
  heading: string;
  total: number;
  activeTopic: Topic | null;
  rootTopic: Topic | null;
  subtopics: Topic[];
  onSelectTopic: (slug: string) => void;
  onCreateSubtopic: (parentSlug: string) => void;
  onEditTopic: (topic: Topic) => void;
}

export function TopicHeader({
  heading,
  total,
  activeTopic,
  rootTopic,
  subtopics,
  onSelectTopic,
  onCreateSubtopic,
  onEditTopic,
}: TopicHeaderProps) {
  return (
    <div className="mb-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {activeTopic && rootTopic && activeTopic.id !== rootTopic.id && (
            <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => onSelectTopic(rootTopic.slug)}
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
            <p className="mt-1 text-sm text-muted-foreground">{activeTopic.description}</p>
          )}
        </div>

        {activeTopic && (
          <div className="flex items-center gap-2">
            {rootTopic && activeTopic.id === rootTopic.id && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onCreateSubtopic(rootTopic.slug)}
              >
                <Plus className="size-3.5" />
                Subtopic
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => onEditTopic(activeTopic)}>
              <Pencil className="size-3.5" />
              Edit topic
            </Button>
          </div>
        )}
      </div>

      {rootTopic && subtopics.length > 0 && (
        <div
          role="tablist"
          aria-label={`${rootTopic.name} subtopics`}
          className="flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTopic?.id === rootTopic.id}
            onClick={() => onSelectTopic(rootTopic.slug)}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
              activeTopic?.id === rootTopic.id
                ? "border-primary bg-primary text-primary-foreground shadow-xs/5"
                : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>All</span>
            <span
              className={cn(
                "text-[11px] tabular-nums",
                activeTopic?.id === rootTopic.id
                  ? "text-primary-foreground/80"
                  : "text-muted-foreground"
              )}
            >
              {rootTopic.tweetCount}
            </span>
          </button>

          {subtopics.map((sub) => {
            const isSubActive = activeTopic?.id === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                role="tab"
                aria-selected={isSubActive}
                onClick={() => onSelectTopic(sub.slug)}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                  isSubActive
                    ? "border-primary bg-primary text-primary-foreground shadow-xs/5"
                    : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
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
                    isSubActive ? "text-primary-foreground/80" : "text-muted-foreground"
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
  );
}
