import { useState } from "react";
import { Archive, HeartOff, Tag } from "lucide-react";
import type { Topic } from "../../../src/core/types.ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";

interface BulkActionBarProps {
  count: number;
  topics: Topic[];
  onAssignTopic: (slug: string) => Promise<void>;
  onArchive: () => Promise<void>;
  onRemoveFromX: () => Promise<void>;
  onClear: () => void;
}

export function BulkActionBar({
  count,
  topics,
  onAssignTopic,
  onArchive,
  onRemoveFromX,
  onClear,
}: BulkActionBarProps) {
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function handleConfirmRemove() {
    setRemoving(true);
    try {
      await onRemoveFromX();
      setRemoveOpen(false);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2">
      <Card className="flex-row items-center gap-2 bg-popover px-3 py-2 shadow-lg/10">
        <Badge variant="default" className="tabular-nums">
          {count} selected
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
                        onClick={() => onAssignTopic(parent.slug)}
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
                          onClick={() => onAssignTopic(child.slug)}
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

        <Button size="sm" variant="outline" onClick={onArchive}>
          <Archive className="size-3.5" />
          Archive
        </Button>

        <Popover open={removeOpen} onOpenChange={setRemoveOpen}>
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
                  Remove {count} {count === 1 ? "post" : "posts"} from X?
                </p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                  Unlikes and/or unbookmarks the selected posts on your X account and updates this
                  shelf.
                </p>
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <PopoverClose render={<Button size="xs" variant="outline" />}>Cancel</PopoverClose>
                <Button
                  size="xs"
                  variant="destructive"
                  loading={removing}
                  onClick={handleConfirmRemove}
                >
                  Confirm
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>

        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </Card>
    </div>
  );
}
