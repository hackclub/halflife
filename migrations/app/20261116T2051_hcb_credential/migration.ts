#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/94dc330765925302542c3bf3709d28a7ac38104f1e30c0a7b0241d97ec1ca4b1/contract';
import endContract from '../../snapshots/94dc330765925302542c3bf3709d28a7ac38104f1e30c0a7b0241d97ec1ca4b1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6ad3721a501bbb03ba40afd7afaa14d2bea879e779fa140e510816ec26bcd38c/contract';
import startContract from '../../snapshots/6ad3721a501bbb03ba40afd7afaa14d2bea879e779fa140e510816ec26bcd38c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'hcb_credential',
        columns: [
          col('id', 'text', {
            notNull: true,
            default: lit('singleton'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('refreshToken', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
