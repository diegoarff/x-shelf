import { useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import type { Topic } from "../../../src/core/types.ts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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

interface TopicDialogProps {
  open: boolean;
  topics: Topic[];
  editingTopic: Topic | null;
  defaultParentSlug: string | null;
  onClose: () => void;
  onCreateTopic: (input: {
    name: string;
    color: string;
    description: string;
    parent: string | null;
  }) => Promise<void>;
  onUpdateTopic: (
    slug: string,
    input: { name: string; color: string; description: string; parent: string | null }
  ) => Promise<void>;
  onDeleteTopic: (slug: string) => Promise<void>;
}

export function TopicDialog({
  open,
  topics,
  editingTopic,
  defaultParentSlug,
  onClose,
  onCreateTopic,
  onUpdateTopic,
  onDeleteTopic,
}: TopicDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(PRESET_COLORS[0]!);
  const [parent, setParent] = useState<string>("none");
  const [saving, setSaving] = useState(false);

  const parentOptions = useMemo(
    () => topics.filter((t) => t.parentId === null && (!editingTopic || t.id !== editingTopic.id)),
    [topics, editingTopic]
  );

  useEffect(() => {
    if (!open) return;
    if (editingTopic) {
      setName(editingTopic.name);
      setDescription(editingTopic.description);
      setColor(editingTopic.color);
      setParent(editingTopic.parentSlug ?? "none");
    } else {
      const parentObj = defaultParentSlug
        ? topics.find((t) => t.slug === defaultParentSlug)
        : null;
      setName("");
      setDescription("");
      setParent(parentObj ? parentObj.slug : "none");
      setColor(parentObj?.color || PRESET_COLORS[topics.length % PRESET_COLORS.length]!);
    }
  }, [open, editingTopic, defaultParentSlug, topics]);

  const parentLabel =
    parent === "none"
      ? "None (top-level)"
      : (topics.find((t) => t.slug === parent)?.name ?? "None (top-level)");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    const parentVal = parent === "none" ? null : parent;
    try {
      if (editingTopic) {
        await onUpdateTopic(editingTopic.slug, {
          name: name.trim(),
          color,
          description: description.trim(),
          parent: parentVal,
        });
      } else {
        await onCreateTopic({
          name: name.trim(),
          color,
          description: description.trim(),
          parent: parentVal,
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editingTopic) return;
    setSaving(true);
    try {
      await onDeleteTopic(editingTopic.slug);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogPopup className="max-w-md">
        <form onSubmit={handleSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {editingTopic ? "Edit topic" : parent !== "none" ? "New subtopic" : "New topic"}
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
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  parent !== "none"
                    ? "e.g. Material 3 Expressive, Dithering"
                    : "e.g. Design, AI & Agents"
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label>Parent group</Label>
              <Select
                value={parent}
                onValueChange={(v) => {
                  if (!v) return;
                  setParent(v);
                  const p = topics.find((t) => t.slug === v);
                  if (p && !editingTopic) setColor(p.color);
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
                value={description}
                onChange={(e) => setDescription(e.target.value)}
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
                    onClick={() => setColor(hex)}
                    aria-label={`Select color ${hex}`}
                    className={cn(
                      "size-6 rounded-full transition-transform",
                      color.toLowerCase() === hex.toLowerCase()
                        ? "scale-110 ring-2 ring-ring ring-offset-2 ring-offset-background"
                        : "opacity-80 hover:opacity-100"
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
                onClick={handleDelete}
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
  );
}
