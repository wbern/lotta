# Keep local Lotta tabs in sync without losing results

Deferred work item for Lotta. High priority because saved results can disappear. Outside the first round of targeted QA fixes.

## Reproduction on v1.27.0

1. Open two editable tabs in the same browser profile and storage partition before recording any results. Select groups A and B of one tournament.
2. Save a white win on board 1 in A. Then save a white win on board 1 in B.
3. Both tabs show success. Open a fresh tab. Only B's result remains.

Until fixed, use one editing tab and change groups in Lotta. If two tabs have diverged, export each separately before refreshing either.

## Desired behavior

Organizers can edit different groups or boards in different tabs while offline. Each tab retains its own view and drafts. Identical submissions are harmless. Conflicting submissions show the current result and the attempted change. A stale board, pairing or restore must never silently replace newer data.

## Existing work to reuse

[ADR-0007](../doc/adr/0007-readers-are-notified-of-every-write-by-the-persistence-layer.md) already centralizes refreshes. The P2P host uses the local provider. Most writes use `withSave` in `src/api/service-provider.ts`. However, each tab loads its own SQLite copy, and `src/db/persistence.ts` overwrites the entire IndexedDB snapshot. Restore, undo and migration have separate entry points. Undo history is in a separate database with an in-memory cursor. A UI invalidation alone rereads stale memory.

## Proposed approach to validate

1. Inventory local and authorized P2P writes, including board edits, settings, pairing, imports, restore, undo, redo and clear. Preserve peer permissions and actor identity. Route changes through a shared coordinator before mutation. Two simultaneous commands in an isolated test of `src/api/result-command.ts` both reported success against the same prior result.
2. Serialize short writes per database with Web Locks where available. Refresh from the latest committed revision and validate the user's original intent. Commit bytes and revision together with a conditional check in one IndexedDB read/write transaction. Reject stale writes even if coordination fails. Reapply only safe independent edits. Never retry a destructive operation blindly.
3. Calculate pairings outside the lock and recheck all relevant inputs before saving. Bind results to the original board, players and scores. Include a database generation across restore and clear.
4. Announce successful commits via BroadcastChannel. Refresh stale SQLite copies before using the existing notification bus. Catch up on focus, resume and before writes. The current save notification also fires on failure. Keep that local UI behavior separate from commit announcements.
5. Define shared undo semantics before rollout. Persist the history cursor consistently with the revision or disable unsafe undo across gaps. Show which group an undo affects. Protect unsaved forms, isolate rollback databases and fence older app versions that cannot check revisions.

## Release criteria

- Two Playwright pages in one browser context preserve both writes after reload, online and offline. Repeat with a connected referee and verify the host and both tabs agree.
- Concurrent opposite results yield one success and one conflict. Duplicate commands do not duplicate history. Reassigned boards reject old submissions.
- Verify missed messages, suspended tabs, crashes around commit, quota errors, concurrent pairing and editing, restore, undo and redo. No false success or silent data loss.
- Verify older open tabs cannot overwrite upgraded data. Exercise supported desktop and mobile browsers, including installed PWA mode. Measure save latency on large tournaments.
- The previous two-tab browser experiment tested only coordination primitives. Rerun against the real persistence and P2P paths before releasing.

## References

[Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API), [BroadcastChannel](https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API), [IndexedDB transactions](https://www.w3.org/TR/IndexedDB/), [PGlite multi-tab worker](https://pglite.dev/docs/multi-tab-worker), [RxDB leader election](https://rxdb.info/leader-election.html).
