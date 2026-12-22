#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/27ae633a76a2dfe6b49aa43a94c857b4862f3f5e1ff4c19d32c2f87eed7d9709/contract';
import endContract from '../../snapshots/27ae633a76a2dfe6b49aa43a94c857b4862f3f5e1ff4c19d32c2f87eed7d9709/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d9ceccfdb3018c3303892dbc5586f2426f58c6d5ea366443c1361159ed6bed92/contract';
import startContract from '../../snapshots/d9ceccfdb3018c3303892dbc5586f2426f58c6d5ea366443c1361159ed6bed92/contract.json' with { type: 'json' };
import { col, Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    // Links cut before this column existed: their cache stopped at the cut, so it is what they counted then. Approved phases are paid and left alone.
    const unapproved = `"hoursApproved" IS NOT NULL AND "claimedSecondsAtReview" IS NULL AND "cachedSeconds" IS NOT NULL AND EXISTS (SELECT 1 FROM "public"."theme_project" p WHERE p."id" = "hackatime_link"."themeProjectId" AND CASE WHEN "hackatime_link"."phase" = 'DESIGN' THEN p."designStatus" ELSE p."buildStatus" END <> 'approved')`;
    return [
      this.addColumn({
        schema: 'public',
        table: 'hackatime_link',
        column: col('claimedSecondsAtReview', 'int4', {
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      rawSql({
        id: 'backfill.hackatime_link_claimedSecondsAtReview',
        label: 'Record what already reviewed Hackatime links counted when they were cut',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'hackatime_link' } },
        precheck: [],
        execute: [
          { description: 'copy the frozen cache', sql: `UPDATE "public"."hackatime_link" SET "claimedSecondsAtReview" = "cachedSeconds" WHERE ${unapproved}`, params: [] },
        ],
        postcheck: [{ description: 'every unapproved reviewed link is recorded', sql: `SELECT NOT EXISTS (SELECT 1 FROM "public"."hackatime_link" WHERE ${unapproved}) AS "result"`, params: [] }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
