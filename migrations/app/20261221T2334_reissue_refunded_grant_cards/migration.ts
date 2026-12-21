#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1611c2dd33398080bc350932d570237da44f5b837cecc8f3a90d1abd7cce1be4/contract';
import endContract from '../../snapshots/1611c2dd33398080bc350932d570237da44f5b837cecc8f3a90d1abd7cce1be4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/3e98299e7303be24cedf63b8add7472ebb364624e912954468c0655ec8635669/contract';
import startContract from '../../snapshots/3e98299e7303be24cedf63b8add7472ebb364624e912954468c0655ec8635669/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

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
      this.addColumn({
        schema: 'public',
        table: 'program_settings',
        column: col('grantReissueEnabled', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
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
