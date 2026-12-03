#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/519b10a4311093d039bc504d1f563184b01fa136be969a67556ce404538a91d6/contract';
import startContract from '../../snapshots/519b10a4311093d039bc504d1f563184b01fa136be969a67556ce404538a91d6/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a28e2e67674636120048c3ba314ceb7208c41fd534112ea942044fe684aa89ae/contract';
import endContract from '../../snapshots/a28e2e67674636120048c3ba314ceb7208c41fd534112ea942044fe684aa89ae/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'program_settings',
        column: col('designSubmissionsLastDay', 'text', {
          default: lit('2026-12-20'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
