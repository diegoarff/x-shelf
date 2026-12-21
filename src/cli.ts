#!/usr/bin/env bun
import { runCli } from "./adapters/cli.ts";

process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
});

await runCli(process.argv.slice(2));
