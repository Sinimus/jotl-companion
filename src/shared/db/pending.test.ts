import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from './index.ts'
import { readPendingMigration } from './pending.ts'

describe('readPendingMigration branches', () => {
  beforeEach(async () => {
    await db.delete({ disableAutoOpen: false })
  })

  afterEach(async () => {
    await db.delete({ disableAutoOpen: false })
  })

  it('returns an empty record list when an older database has no campaigns table', async () => {
    // rules: pending.ts:18-21 (an existing database without a campaigns table previews no records)
    const probe = new Dexie('jotl-companion')
    probe.version(1).stores({ other: 'id' })
    await probe.open()
    probe.close()

    expect(await readPendingMigration()).toEqual({ fromVersion: 1, records: [] })
  })

  it('returns null for a missing database', async () => {
    // rules: pending.ts:11 (no database means nothing to migrate)
    expect(await readPendingMigration()).toBeNull()
  })
})
