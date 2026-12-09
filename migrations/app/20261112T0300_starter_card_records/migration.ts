#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/71828ea2c54e011c8b0d939b0a601d14890e5b6b8dbc79643b4bba183a0b1bee/contract';
import endContract from '../../snapshots/71828ea2c54e011c8b0d939b0a601d14890e5b6b8dbc79643b4bba183a0b1bee/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/52a6a86cb5b768b9604afb40ff459e25615a4b2ac68c2d0516a572f646bc245d/contract';
import startContract from '../../snapshots/52a6a86cb5b768b9604afb40ff459e25615a4b2ac68c2d0516a572f646bc245d/contract.json' with { type: 'json' };
import { col, Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

/**
 * Starter card records: a CSV export row can now be superseded when its HCB grant is cancelled, so the project can be paid again.
 *
 * The unique index on a project's export row only covers live rows, so the superseded history stays in the table. The planner cannot change an existing index's condition, so the index is replaced here.
 */
export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_SUPERSEDE_GRANT_CARD_EXPORT',
      }),
      this.addColumn({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        column: col('supersededAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.dropIndex({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        index: 'hcb_card_grant_export_row_project_key',
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        index: 'hcb_card_grant_export_row_project_key',
        columns: ['themeProjectId'],
        extras: {
          where: sql`("supersededAt" IS NULL)`,
          unique: true,
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
