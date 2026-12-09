#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/2036ce7291757eeb6ea76f4e03bf08375b3467f0d32f22bced3f8923b4c0d278/contract';
import startContract from '../../snapshots/2036ce7291757eeb6ea76f4e03bf08375b3467f0d32f22bced3f8923b4c0d278/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a2a6db5068b48386514b83fbcd31df47f69269e046860be117919f7807fa082a/contract';
import endContract from '../../snapshots/a2a6db5068b48386514b83fbcd31df47f69269e046860be117919f7807fa082a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'public', table: 'session_timelapse', column: 'objectKey' }),
      this.dropIndex({
        schema: 'public',
        table: 'session_timelapse',
        index: 'session_timelapse_provider_externalId_idx',
      }),
      this.dropColumn({ schema: 'public', table: 'session_timelapse', column: 'provider' }),
      this.createIndex({
        schema: 'public',
        table: 'session_timelapse',
        index: 'session_timelapse_externalId_idx',
        columns: ['externalId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
