#!/usr/bin/env node
// scripts/ci/queue-pr.js — QUEUE-1. WHICH PR IS THIS MERGE-QUEUE ENTRY?
//
// GitHub's merge queue tests each entry on a branch named
//   gh-readonly-queue/main/pr-<number>-<sha of main it started from>
// (the event's merge_group.head_ref, with or without refs/heads/). With a group of several PRs the
// ref names the LAST one, which is the entry this run decides. Prints the number, or nothing when
// the ref is not a queue ref; never guesses.
const ref = String(process.argv[2] || "");
const m = /^(?:refs\/heads\/)?gh-readonly-queue\/[^/]+(?:\/[^/]+)*\/pr-(\d+)-[0-9a-f]{7,40}$/.exec(ref);
if (m) process.stdout.write(m[1]);
