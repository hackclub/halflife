#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/6d5cd37a52f2cf0b2b2b4ae618afb32e64ec2942604b1377d7ff12130850a390/contract';
import startContract from '../../snapshots/6d5cd37a52f2cf0b2b2b4ae618afb32e64ec2942604b1377d7ff12130850a390/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c2950257de83ee40c76cc8daf719c04b1bcefd2441fa4ab5aa73bcd33db25828/contract';
import endContract from '../../snapshots/c2950257de83ee40c76cc8daf719c04b1bcefd2441fa4ab5aa73bcd33db25828/contract.json' with { type: 'json' };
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
