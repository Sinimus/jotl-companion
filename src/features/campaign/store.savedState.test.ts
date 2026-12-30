import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/shared/db'
import { useCampaignStore } from './store'
import v1EarlyExport from '@/shared/db/fixtures/v1-early-export.json'
import v1LegacyExport from '@/shared/db/fixtures/v1-legacy-export.json'

// Probes of the reads and writes of saved state: localStorage failures, a
// rejected IndexedDB write, imports of older exports, and data a load drops.

const CAMPAIGN_ID = '6f1c2f3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const CHARACTER_ID = '11111111-2222-4333-8444-555555555555'

const currentCampaign = {
  id: CAMPAIGN_ID,
  name: 'Friday group',
  createdAt: new Date('2026-04-01T10:00:00.000Z'),
  updatedAt: new Date('2026-04-02T10:00:00.000Z'),
  characters: [
    {
      id: CHARACTER_ID,
      type: 'hatchet',
      name: 'Hatchet',
      experience: 95,
      gold: 40,
      checkmarks: 4,
      perkIds: [],
      itemIds: [1],
      equippedItemIds: [1],
      selectedAbilityIds: [],
      unlockedAbilityIds: [],
      bonusPerks: 0,
    },
  ],
  scenarioStatus: { 1: 'completed', 2: 'unlocked' },
  cityEventsDrawn: [],
  lootedTreasureIds: [],
  soldItemIds: [],
  scenarioLog: [],
}

/** A localStorage stub whose named method throws; the others behave as absent storage. */
function throwingStorage(method: 'getItem' | 'setItem' | 'removeItem') {
  const fail = (): never => {
    throw new DOMException(
      method === 'setItem' ? 'quota reached' : 'storage blocked',
      method === 'setItem' ? 'QuotaExceededError' : 'SecurityError'
    )
  }
  return {
    getItem: method === 'getItem' ? fail : () => null,
    setItem: method === 'setItem' ? fail : () => undefined,
    removeItem: method === 'removeItem' ? fail : () => undefined,
  }
}

function resetStore(): void {
  useCampaignStore.setState({
    campaigns: [],
    corruptedCampaigns: [],
    migrationNotes: [],
    activeCampaignId: null,
    isLoaded: false,
  })
}

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
  await db.campaigns.clear()
  await db.meta.clear()
  resetStore()
})

describe('localStorage that throws', () => {
  it.fails('still loads the campaigns stored in IndexedDB when localStorage.getItem throws', async () => {
    // DEFECT: a SecurityError from localStorage.getItem aborts the whole load, so the campaigns stay hidden even though IndexedDB returned them.
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await db.campaigns.put(currentCampaign as never)
    vi.stubGlobal('localStorage', throwingStorage('getItem'))

    await useCampaignStore.getState().initStore()

    const state = useCampaignStore.getState()
    expect(state.isLoaded).toBe(true)
    expect(state.campaigns.map((c) => c.id)).toEqual([CAMPAIGN_ID])
    expect(state.corruptedCampaigns).toEqual([])
  })

  it.fails('selects the campaign in memory when localStorage.setItem throws', async () => {
    // DEFECT: a quota or security error from localStorage.setItem throws before the state update, so selecting a campaign does nothing.
    await db.campaigns.put(currentCampaign as never)
    await useCampaignStore.getState().initStore()
    vi.stubGlobal('localStorage', throwingStorage('setItem'))

    expect(() => useCampaignStore.getState().setActiveCampaign(CAMPAIGN_ID)).not.toThrow()
    expect(useCampaignStore.getState().activeCampaignId).toBe(CAMPAIGN_ID)
  })

  it.fails('removes a deleted campaign from memory when localStorage.removeItem throws', async () => {
    // DEFECT: clearing the active key throws inside the state updater after the row was deleted, leaving the deleted campaign in memory.
    await db.campaigns.put(currentCampaign as never)
    await useCampaignStore.getState().initStore()
    useCampaignStore.getState().setActiveCampaign(CAMPAIGN_ID)
    vi.stubGlobal('localStorage', throwingStorage('removeItem'))

    await expect(useCampaignStore.getState().deleteCampaign(CAMPAIGN_ID)).resolves.toBeUndefined()
    const state = useCampaignStore.getState()
    expect(state.campaigns).toEqual([])
    expect(state.activeCampaignId).toBeNull()
    expect(await db.campaigns.count()).toBe(0)
  })

  it.fails('clears the campaigns in memory when localStorage.removeItem throws', async () => {
    // DEFECT: clearing the active key throws after the table was cleared, so the state still shows the campaigns that were deleted.
    await db.campaigns.put(currentCampaign as never)
    await useCampaignStore.getState().initStore()
    useCampaignStore.getState().setActiveCampaign(CAMPAIGN_ID)
    vi.stubGlobal('localStorage', throwingStorage('removeItem'))

    await expect(useCampaignStore.getState().clearAllCampaigns()).resolves.toBeUndefined()
    const state = useCampaignStore.getState()
    expect(state.campaigns).toEqual([])
    expect(state.activeCampaignId).toBeNull()
    expect(await db.campaigns.count()).toBe(0)
  })
})

describe('data dropped by a load', () => {
  it.fails('reports the item, perk and card a stored campaign dropped while loading', async () => {
    // DEFECT: loadCampaigns discards the notes of migrateCampaignRecord, so unknown item, perk and card ids vanish without telling the player.
    const stored = {
      ...currentCampaign,
      characters: [
        {
          ...currentCampaign.characters[0],
          itemIds: [99],
          equippedItemIds: [],
          perkIds: ['nope'],
          selectedAbilityIds: ['nope'],
        },
      ],
    }
    await db.campaigns.put(stored as never)

    await useCampaignStore.getState().initStore()

    const state = useCampaignStore.getState()
    expect(state.campaigns).toHaveLength(1)
    expect(state.campaigns[0].characters[0].itemIds).toEqual([])
    expect(state.migrationNotes.map((note) => note.kind)).toEqual(
      expect.arrayContaining(['item_dropped', 'perk_dropped', 'ability_dropped'])
    )
  })
})

describe('writes that are rejected', () => {
  it('leaves memory equal to storage when a campaign put is rejected', async () => {
    await db.campaigns.put(currentCampaign as never)
    await useCampaignStore.getState().initStore()
    const before = structuredClone(useCampaignStore.getState().campaigns)
    vi.spyOn(db.campaigns, 'put').mockRejectedValueOnce(
      new DOMException('quota reached', 'QuotaExceededError')
    )

    await expect(
      useCampaignStore.getState().updateCharacter(CAMPAIGN_ID, CHARACTER_ID, { gold: 50 })
    ).rejects.toThrow('quota reached')

    expect(useCampaignStore.getState().campaigns).toEqual(before)
    const stored = await db.campaigns.get(CAMPAIGN_ID)
    expect(stored).toEqual(before[0])
    expect(stored?.characters[0].gold).toBe(40)
  })

  it('returns an error and changes nothing when the import bulkPut is rejected', async () => {
    vi.spyOn(db.campaigns, 'bulkPut').mockRejectedValueOnce(
      new DOMException('quota reached', 'QuotaExceededError')
    )

    const result = await useCampaignStore.getState().importData(JSON.stringify([currentCampaign]))

    expect(result).toMatchObject({ success: false, count: 0 })
    expect(result.error).toContain('quota reached')
    expect(useCampaignStore.getState().campaigns).toEqual([])
    expect(await db.campaigns.count()).toBe(0)
  })
})

describe('imports of older exports', () => {
  it('rejects invalid JSON without writing anything', async () => {
    const result = await useCampaignStore.getState().importData('[{not json')

    expect(result.success).toBe(false)
    expect(result.count).toBe(0)
    expect(result.error).toBeTruthy()
    expect(await db.campaigns.count()).toBe(0)
    expect(useCampaignStore.getState().campaigns).toEqual([])
  })

  it('imports the earliest export shape, with a level field and without newer lists', async () => {
    const result = await useCampaignStore.getState().importData(JSON.stringify(v1EarlyExport))

    expect(result).toMatchObject({ success: true, count: 1, notes: [] })
    const [campaign] = useCampaignStore.getState().campaigns
    expect(campaign.createdAt).toEqual(new Date('2026-02-01T10:00:00.000Z'))
    expect(campaign.lootedTreasureIds).toEqual([])
    expect(campaign.soldItemIds).toEqual([])
    expect(campaign.scenarioLog).toEqual([])
    const [character] = campaign.characters
    expect(character).toMatchObject({
      experience: 95,
      gold: 40,
      itemIds: [1],
      equippedItemIds: [1],
      selectedAbilityIds: [],
      unlockedAbilityIds: [],
      bonusPerks: 0,
    })
    expect('level' in character).toBe(false)
  })

  it('imports the legacy export shape: refunds legacy items, renames perks and maps card names', async () => {
    const result = await useCampaignStore.getState().importData(JSON.stringify(v1LegacyExport))

    expect(result).toMatchObject({ success: true, count: 1 })
    expect(result.notes?.length ?? 0).toBeGreaterThan(0)
    const [campaign] = useCampaignStore.getState().campaigns
    expect(campaign.lootedTreasureIds).toEqual([5])
    expect(campaign.soldItemIds).toEqual([])
    expect(campaign.scenarioLog).toEqual([])
    expect(campaign.scenarioStatus[8]).toBe('closed')
    const [hatchet, guard] = campaign.characters
    expect(hatchet).toMatchObject({
      gold: 70,
      itemIds: [],
      equippedItemIds: [],
      selectedAbilityIds: ['hatchet-2-repeat-shot', 'hatchet-1-the-favorite'],
      unlockedAbilityIds: ['hatchet-2-repeat-shot'],
      bonusPerks: 0,
    })
    expect(guard).toMatchObject({
      gold: 20,
      itemIds: [],
      perkIds: ['red_guard_7a'],
    })
  })

  it.fails('tells the player when an import dropped fields it does not know', async () => {
    // DEFECT: importData reports success with no notes while CampaignSchema silently strips unknown campaign and character fields.
    const imported = {
      ...currentCampaign,
      futureRule: 'keep me',
      characters: [{ ...currentCampaign.characters[0], futureCard: 'also keep me' }],
    }

    const result = await useCampaignStore.getState().importData(JSON.stringify([imported]))

    expect(result.success).toBe(true)
    expect(result.notes?.length ?? 0).toBeGreaterThan(0)
  })
})
