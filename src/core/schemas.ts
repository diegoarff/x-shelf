import { z } from "zod";
import { ShelfError } from "./errors.ts";

export const TweetViewSchema = z.enum([
  "all",
  "untagged",
  "likes",
  "bookmarks",
  "pinned",
  "archived",
]);

export const TweetSortSchema = z.enum([
  "newest",
  "oldest",
  "author",
  "untagged_first",
]);

export const ListTweetsInputSchema = z.object({
  view: TweetViewSchema.optional(),
  topic: z.string().trim().min(1).optional(),
  directOnly: z.boolean().optional(),
  q: z.string().optional(),
  sort: TweetSortSchema.optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
  compact: z.boolean().optional(),
});

export const TweetIdSchema = z.string().trim().min(1, "Tweet ID is required");

export const CreateTopicInputSchema = z.object({
  name: z.string().trim().min(1, "Topic name is required").max(120),
  color: z.string().trim().optional(),
  description: z.string().max(500).optional(),
  slug: z.string().trim().optional(),
  parent: z.union([z.string(), z.number(), z.null()]).optional(),
});

export const UpdateTopicInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  color: z.string().trim().optional(),
  description: z.string().max(500).optional(),
  position: z.number().int().min(0).optional(),
  parent: z.union([z.string(), z.number(), z.null()]).optional(),
});

export const MergeTopicsInputSchema = z.object({
  from: z.union([z.string().trim().min(1), z.number().int()]),
  into: z.union([z.string().trim().min(1), z.number().int()]),
});

export const UpdateTweetInputSchema = z.object({
  note: z.string().max(10_000).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export const UpdateTweetTopicsInputSchema = z.object({
  add: z.array(z.string().trim().min(1)).optional(),
  remove: z.array(z.string().trim().min(1)).optional(),
});

export const BatchTagInputSchema = z.object({
  tweetIds: z.array(TweetIdSchema).min(1, "tweetIds must be a non-empty array"),
  add: z.array(z.string().trim().min(1)).optional(),
  remove: z.array(z.string().trim().min(1)).optional(),
});

export const AssignBatchItemSchema = z.object({
  tweetId: TweetIdSchema,
  topics: z.array(z.string().trim().min(1)),
  note: z.string().max(10_000).optional(),
  replace: z.boolean().optional(),
});

export const AssignBatchInputSchema = z.object({
  assignments: z.array(AssignBatchItemSchema).min(1),
  dryRun: z.boolean().optional(),
});

export const BatchRemoveInputSchema = z.object({
  tweetIds: z.array(TweetIdSchema).min(1, "tweetIds must be a non-empty array"),
  action: z.enum(["unlike", "unbookmark", "both"]).default("both"),
});

export const SyncInputSchema = z.object({
  source: z.enum(["all", "likes", "bookmarks"]).optional(),
  max: z.number().int().min(1).max(1000).optional(),
  screenName: z.string().trim().optional(),
  cacheMedia: z.boolean().optional(),
});

export const AuthInputSchema = z.object({
  screenName: z.string().trim().optional(),
  authToken: z.string().trim().optional(),
  ct0: z.string().trim().optional(),
  cookieString: z.string().trim().optional(),
});

export const CacheMediaInputSchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
});

export const ExecuteCodeInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, "JavaScript code body is required")
    .max(32_000, "Script exceeds 32 KB limit"),
  dryRun: z.boolean().optional(),
  timeoutMs: z.number().int().min(100).max(30_000).optional(),
  maxOutputChars: z.number().int().min(500).max(64_000).optional(),
});

export const DescribeInputSchema = z.object({
  topic: z
    .string()
    .trim()
    .optional()
    .describe("Section or operation name: overview, sdk, tweets, topics, sync, or any tool name"),
});

export function parseWithSchema<T extends z.ZodType>(
  schema: T,
  input: unknown,
  hint?: string
): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) => ({
    path: i.path.join(".") || "(root)",
    message: i.message,
  }));
  const summary = issues.map((i) => `${i.path}: ${i.message}`).join("; ");
  throw new ShelfError("VALIDATION_ERROR", summary, { hint, details: issues });
}

export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema) as Record<string, unknown>;
}
