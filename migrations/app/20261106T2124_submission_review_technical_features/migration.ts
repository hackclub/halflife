#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/6ae12a8b670984f542ab0dfcc4ccdbba7fa829345436ead151898c39a0b39505/contract';
import endContract from '../../snapshots/6ae12a8b670984f542ab0dfcc4ccdbba7fa829345436ead151898c39a0b39505/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ed72b81b28203dfd91eb7257cd5c53283932a2e123f8661e601486b4ef400163/contract';
import startContract from '../../snapshots/ed72b81b28203dfd91eb7257cd5c53283932a2e123f8661e601486b4ef400163/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('technicalFeatures', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
