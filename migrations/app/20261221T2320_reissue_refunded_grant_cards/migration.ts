#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/3e98299e7303be24cedf63b8add7472ebb364624e912954468c0655ec8635669/contract';
import startContract from '../../snapshots/3e98299e7303be24cedf63b8add7472ebb364624e912954468c0655ec8635669/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/58c05e30138338b2ea49b8f64500751e530936e8cd7956310858cd5bb297a431/contract';
import endContract from '../../snapshots/58c05e30138338b2ea49b8f64500751e530936e8cd7956310858cd5bb297a431/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hcb_grant_card',
        column: col('reissueOfId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_grant_card',
        index: 'hcb_grant_card_reissueOfId_key',
        columns: ['reissueOfId'],
        extras: { unique: true },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
