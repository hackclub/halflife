#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/593b2614b4ecd932b521f224ed5f920add78aa97a39e4bac81b0578dcce3ab11/contract';
import endContract from '../../snapshots/593b2614b4ecd932b521f224ed5f920add78aa97a39e4bac81b0578dcce3ab11/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ec0355332d2e0cd5d90181480688f1d7fe019552279b53b856ed4219298b51b0/contract';
import startContract from '../../snapshots/ec0355332d2e0cd5d90181480688f1d7fe019552279b53b856ed4219298b51b0/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('changesSinceLast', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('extraNotes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
