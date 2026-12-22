#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1611c2dd33398080bc350932d570237da44f5b837cecc8f3a90d1abd7cce1be4/contract';
import startContract from '../../snapshots/1611c2dd33398080bc350932d570237da44f5b837cecc8f3a90d1abd7cce1be4/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d9ceccfdb3018c3303892dbc5586f2426f58c6d5ea366443c1361159ed6bed92/contract';
import endContract from '../../snapshots/d9ceccfdb3018c3303892dbc5586f2426f58c6d5ea366443c1361159ed6bed92/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    // These indexes were sorted this way on databases carried over from before the baseline, but the baseline creates them plain ascending.
    // The runner skips an operation whose postcheck already passes, so only databases with the plain index rebuild it.
    return [
      rawSql({
        id: 'reorderIndex.hackatime_link_cachedAt_idx',
        label: 'Set the sort order of index "hackatime_link_cachedAt_idx"',
        operationClass: 'destructive',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'hackatime_link_cachedAt_idx', table: 'hackatime_link' } },
        precheck: [],
        execute: [
          { description: 'drop index "hackatime_link_cachedAt_idx"', sql: `DROP INDEX IF EXISTS "public"."hackatime_link_cachedAt_idx"`, params: [] },
          { description: 'create index "hackatime_link_cachedAt_idx"', sql: `CREATE INDEX "hackatime_link_cachedAt_idx" ON "public"."hackatime_link" ("cachedAt" ASC NULLS FIRST) WHERE ("hoursApproved" IS NULL)`, params: [] },
        ],
        postcheck: [{ description: 'index "hackatime_link_cachedAt_idx" has its sort order', sql: `SELECT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public."hackatime_link_cachedAt_idx"') AND indoption::text = '2') AS "result"`, params: [] }],
      }),
      rawSql({
        id: 'reorderIndex.phase_submission_themeProjectId_phase_createdAt_idx',
        label: 'Set the sort order of index "phase_submission_themeProjectId_phase_createdAt_idx"',
        operationClass: 'destructive',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'phase_submission_themeProjectId_phase_createdAt_idx', table: 'phase_submission' } },
        precheck: [],
        execute: [
          { description: 'drop index "phase_submission_themeProjectId_phase_createdAt_idx"', sql: `DROP INDEX IF EXISTS "public"."phase_submission_themeProjectId_phase_createdAt_idx"`, params: [] },
          { description: 'create index "phase_submission_themeProjectId_phase_createdAt_idx"', sql: `CREATE INDEX "phase_submission_themeProjectId_phase_createdAt_idx" ON "public"."phase_submission" ("themeProjectId", "phase", "createdAt" DESC)`, params: [] },
        ],
        postcheck: [{ description: 'index "phase_submission_themeProjectId_phase_createdAt_idx" has its sort order', sql: `SELECT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public."phase_submission_themeProjectId_phase_createdAt_idx"') AND indoption::text = '0 0 3') AS "result"`, params: [] }],
      }),
      rawSql({
        id: 'reorderIndex.post_status_publishedAt_idx',
        label: 'Set the sort order of index "post_status_publishedAt_idx"',
        operationClass: 'destructive',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'post_status_publishedAt_idx', table: 'post' } },
        precheck: [],
        execute: [
          { description: 'drop index "post_status_publishedAt_idx"', sql: `DROP INDEX IF EXISTS "public"."post_status_publishedAt_idx"`, params: [] },
          { description: 'create index "post_status_publishedAt_idx"', sql: `CREATE INDEX "post_status_publishedAt_idx" ON "public"."post" ("status", "publishedAt" DESC)`, params: [] },
        ],
        postcheck: [{ description: 'index "post_status_publishedAt_idx" has its sort order', sql: `SELECT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public."post_status_publishedAt_idx"') AND indoption::text = '0 3') AS "result"`, params: [] }],
      }),
      rawSql({
        id: 'reorderIndex.repo_sync_run_themeProjectId_startedAt_idx',
        label: 'Set the sort order of index "repo_sync_run_themeProjectId_startedAt_idx"',
        operationClass: 'destructive',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'repo_sync_run_themeProjectId_startedAt_idx', table: 'repo_sync_run' } },
        precheck: [],
        execute: [
          { description: 'drop index "repo_sync_run_themeProjectId_startedAt_idx"', sql: `DROP INDEX IF EXISTS "public"."repo_sync_run_themeProjectId_startedAt_idx"`, params: [] },
          { description: 'create index "repo_sync_run_themeProjectId_startedAt_idx"', sql: `CREATE INDEX "repo_sync_run_themeProjectId_startedAt_idx" ON "public"."repo_sync_run" ("themeProjectId", "startedAt" DESC)`, params: [] },
        ],
        postcheck: [{ description: 'index "repo_sync_run_themeProjectId_startedAt_idx" has its sort order', sql: `SELECT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public."repo_sync_run_themeProjectId_startedAt_idx"') AND indoption::text = '0 3') AS "result"`, params: [] }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
