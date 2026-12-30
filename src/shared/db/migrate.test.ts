import { describe, expect, it } from 'vitest'
import { migrateCampaignRecord, LEGACY_ITEM_COSTS } from './migrate.ts'

// Version-1 records as they sit in a player's browser: card names instead of
// ids, the unsplit Red Guard perk 7, items of the bigger Gloomhaven box.

function character(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '11111111-2222-4333-8444-555555555555',
    type: 'hatchet',
    name: 'Hatchet',
    experience: 95,
    gold: 40,
    checkmarks: 0,
    perkIds: [],
    itemIds: [],
    selectedAbilityIds: [],
    ...patch,
  }
}

function campaignWith(
  characters: unknown[],
  scenarioStatus: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id: '6f1c2f3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
    name: 'Friday group',
    createdAt: '2026-04-01T10:00:00.000Z',
    updatedAt: '2026-04-29T18:30:00.000Z',
    characters,
    scenarioStatus,
    cityEventsDrawn: [],
  }
}

interface MigratedCharacter {
  gold: unknown
  itemIds: unknown
  equippedItemIds: unknown
  perkIds: unknown
  selectedAbilityIds: unknown
}

function asMigrated(record: unknown): {
  characters: MigratedCharacter[]
  scenarioStatus: Record<string, unknown>
  lootedTreasureIds: unknown[]
} {
  return record as {
    characters: MigratedCharacter[]
    scenarioStatus: Record<string, unknown>
    lootedTreasureIds: unknown[]
  }
}

describe('migrateCampaignRecord', () => {
  it('refunds the removed items and keeps the rest of a version 1 campaign', () => {
    const input = campaignWith(
      [
        character({
          gold: 40,
          perkIds: ['hatchet_6'],
          itemIds: [1, 10, 18, 52, 40],
          selectedAbilityIds: ['Void Walk', 'Repeat Shot', 'Repeat Shot', 'The Favorite', 'Center Mass'],
        }),
        character({
          id: '66666666-7777-4888-8999-000000000000',
          type: 'red_guard',
          name: 'Guard',
          perkIds: ['red_guard_7'],
        }),
      ],
      { 6: 'completed', 7: 'completed', 8: 'unlocked' }
    )
    const before = structuredClone(input)
    const { record, notes } = migrateCampaignRecord(input)
    const migrated = asMigrated(record)

    expect(input).toEqual(before) // the input is never mutated

    const [hatchet, redGuard] = migrated.characters
    expect(hatchet.gold).toBe(80) // 40 + 30 (item 52) + 10 (item 40)
    expect(hatchet.itemIds).toEqual([1, 10, 18])
    expect(hatchet.equippedItemIds).toEqual([1, 10, 18]) // head 1, hand 2 at level 3
    expect(hatchet.perkIds).toEqual(['hatchet_6'])
    expect(hatchet.selectedAbilityIds).toEqual([
      'hatchet-2-repeat-shot',
      'hatchet-1-the-favorite',
      'hatchet-1-center-mass',
    ])
    expect(redGuard.perkIds).toEqual(['red_guard_7a'])
    expect(migrated.scenarioStatus).toEqual({ 6: 'completed', 7: 'completed', 8: 'closed' })
    expect(migrated.lootedTreasureIds).toEqual([])

    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: 'Hatchet',
      kind: 'item_removed',
      detail: '#52 Steel Ring (duplicate): +30 gold refunded',
    })
    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: 'Hatchet',
      kind: 'item_removed',
      detail: '#40 Minor Antidote: +10 gold refunded',
    })
    expect(notes.filter((n) => n.kind === 'ability_renamed').map((n) => n.detail)).toEqual([
      'Repeat Shot → hatchet-2-repeat-shot',
      'Repeat Shot → hatchet-2-repeat-shot',
      'The Favorite → hatchet-1-the-favorite',
      'Center Mass → hatchet-1-center-mass',
    ])
    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: 'Hatchet',
      kind: 'ability_dropped',
      detail: 'Void Walk: no such card for this class, removed',
    })
    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: 'Guard',
      kind: 'perk_renamed',
      detail: 'red_guard_7 → red_guard_7a',
    })
    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: null,
      kind: 'scenario_closed',
      detail: 'Scenario 8 closed by completing scenario 7',
    })
  })

  it('is idempotent — the second run returns an equal record and no notes', () => {
    const input = campaignWith(
      [character({ itemIds: [1, 52], selectedAbilityIds: ['The Favorite'] })],
      { 7: 'completed', 8: 'unlocked' }
    )
    const first = migrateCampaignRecord(input)
    const second = migrateCampaignRecord(first.record)

    expect(second.record).toEqual(first.record)
    expect(second.notes).toEqual([])
  })

  it('splits a doubled Red Guard perk 7 into 7a and 7b', () => {
    const input = campaignWith([
      character({
        id: '66666666-7777-4888-8999-000000000000',
        type: 'red_guard',
        name: 'Guard',
        perkIds: ['red_guard_7', 'red_guard_7'],
      }),
    ])
    const { record, notes } = migrateCampaignRecord(input)

    expect(asMigrated(record).characters[0].perkIds).toEqual(['red_guard_7a', 'red_guard_7b'])
    expect(notes.map((n) => n.detail)).toEqual([
      'red_guard_7 → red_guard_7a',
      'red_guard_7 → red_guard_7b',
    ])
  })

  it('drops unknown items without a refund and deduplicates the rest', () => {
    const input = campaignWith([character({ gold: 25, itemIds: [99, 3, 3] })])
    const { record, notes } = migrateCampaignRecord(input)

    const [hatchet] = asMigrated(record).characters
    expect(hatchet.itemIds).toEqual([3])
    expect(hatchet.gold).toBe(25)
    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: 'Hatchet',
      kind: 'item_dropped',
      detail: '#99: unknown item',
    })
  })

  it('prunes an equipped list down to the owned items', () => {
    const input = campaignWith([character({ itemIds: [1], equippedItemIds: [1, 2, 2] })])
    const { record } = migrateCampaignRecord(input)

    expect(asMigrated(record).characters[0].equippedItemIds).toEqual([1])
  })

  it('leaves non-integer gold alone when refunding a removed item', () => {
    const input = campaignWith([character({ gold: '40', itemIds: [52] })])
    const { record, notes } = migrateCampaignRecord(input)

    const [hatchet] = asMigrated(record).characters
    expect(hatchet.gold).toBe('40')
    expect(hatchet.itemIds).toEqual([])
    expect(notes.map((n) => n.kind)).toEqual(['item_removed'])
  })

  it('reports a pair of completed alternative scenarios once', () => {
    const input = campaignWith([character()], { 7: 'completed', 8: 'completed' })
    const { record, notes } = migrateCampaignRecord(input)

    expect(asMigrated(record).scenarioStatus).toEqual({ 7: 'completed', 8: 'completed' })
    expect(notes.filter((n) => n.kind === 'scenario_conflict')).toHaveLength(1)
  })

  it('returns garbage unchanged without notes and does not throw', () => {
    expect(migrateCampaignRecord(null)).toEqual({ record: null, notes: [] })
    expect(migrateCampaignRecord(42)).toEqual({ record: 42, notes: [] })
    expect(() => migrateCampaignRecord({})).not.toThrow()
    expect(migrateCampaignRecord('nonsense')).toEqual({ record: 'nonsense', notes: [] })
  })

  it('pins the refund prices of the legacy items', () => {
    expect(LEGACY_ITEM_COSTS[37]).toBe(20)
    expect(LEGACY_ITEM_COSTS[52]).toBe(30)
    expect(Object.keys(LEGACY_ITEM_COSTS)).toHaveLength(16)
  })

  it('refunds each legacy item 37-52 at its purchase price and removes it', () => {
    // rules: README.md database version 2 (items 37 to 52 refunded)
    // rules: LEGACY_ITEM_COSTS (migrate.ts:39-42, r192 prices)
    const costs: Record<number, number> = {
      37: 20,
      38: 30,
      39: 30,
      40: 10,
      41: 30,
      42: 30,
      43: 40,
      44: 30,
      45: 50,
      46: 50,
      47: 60,
      48: 50,
      49: 30,
      50: 50,
      51: 50,
      52: 30,
    }
    for (const [rawId, cost] of Object.entries(costs)) {
      const id = Number(rawId)
      const { record, notes } = migrateCampaignRecord(
        campaignWith([character({ gold: 100, itemIds: [id] })])
      )
      const [migrated] = asMigrated(record).characters
      expect(migrated.gold, `item ${id}`).toBe(100 + cost)
      expect(migrated.itemIds, `item ${id}`).toEqual([])
      expect(notes.filter((note) => note.kind === 'item_removed'), `item ${id}`).toHaveLength(1)
    }
    // rules: README.md database version 2 counts 37-52; item 36 is a JotL item
    const kept = migrateCampaignRecord(campaignWith([character({ gold: 10, itemIds: [36] })]))
    expect(asMigrated(kept.record).characters[0]).toMatchObject({ gold: 10, itemIds: [36] })
    expect(kept.notes).toEqual([])
  })

  it('maps card names case-insensitively and trims surrounding spaces', () => {
    // rules: README.md database version 2 (card names to card ids)
    // rules: abilities.json names Repeat Shot, The Favorite and Care Package
    const input = campaignWith([
      character({ selectedAbilityIds: ['  repeat shot  ', 'THE FAVORITE', 'care package'] }),
    ])
    const { record } = migrateCampaignRecord(input)
    const ch = (record as { characters: Record<string, unknown>[] }).characters[0]
    expect(ch.selectedAbilityIds).toEqual([
      'hatchet-2-repeat-shot',
      'hatchet-1-the-favorite',
      'hatchet-x-care-package',
    ])
  })

  it('drops unknown and non-string card entries with a note', () => {
    // rules: migrate.ts:217 (a card name with no matching card is removed)
    const input = campaignWith([character({ selectedAbilityIds: ['Not A Card', 42] })])
    const { record, notes } = migrateCampaignRecord(input)
    const ch = (record as { characters: Record<string, unknown>[] }).characters[0]
    expect(ch.selectedAbilityIds).toEqual([])
    expect(notes.map((note) => note.detail)).toEqual([
      'Not A Card: no such card for this class, removed',
      '42: no such card for this class, removed',
    ])
  })

  it('splits level 2+ cards out of a version 2 card list into cards gained at level-up', () => {
    // rules: README.md database version 3 (cards of level 2 and above split off as cards gained at level-up)
    const v2 = campaignWith([
      character({
        selectedAbilityIds: [
          'hatchet-1-retrieval',
          'hatchet-2-repeat-shot',
          'hatchet-3-sharpened-blades',
          'hatchet-x-fancy-hat',
        ],
      }),
    ])
    const { record, notes } = migrateCampaignRecord(v2)
    const migrated = record as {
      characters: Record<string, unknown>[]
      scenarioLog: unknown
      soldItemIds: unknown
    }
    const ch = migrated.characters[0]
    expect(ch.unlockedAbilityIds).toEqual(['hatchet-2-repeat-shot', 'hatchet-3-sharpened-blades'])
    expect(ch.selectedAbilityIds).toEqual([
      'hatchet-1-retrieval',
      'hatchet-2-repeat-shot',
      'hatchet-3-sharpened-blades',
      'hatchet-x-fancy-hat',
    ])
    expect(notes).toContainEqual({
      campaignName: 'Friday group',
      characterName: 'Hatchet',
      kind: 'ability_unlocked',
      detail: 'hatchet-2-repeat-shot, hatchet-3-sharpened-blades: kept as cards gained at level-up',
    })
    // rules: README.md database version 3 (an empty scenario log); version 4 empty sold items
    expect(migrated.scenarioLog).toEqual([])
    expect(migrated.soldItemIds).toEqual([])
  })

  it('keeps only valid level 2+ card ids when unlockedAbilityIds already exists', () => {
    // rules: README.md database version 3; progression.ts:124-127 (only cards of level 2+)
    const v3 = campaignWith([
      character({
        unlockedAbilityIds: [
          'hatchet-2-repeat-shot',
          'hatchet-2-repeat-shot',
          'hatchet-1-retrieval',
          'hatchet-x-fancy-hat',
          'red_guard-2-harvest-sickle',
          'nope',
          42,
        ],
      }),
    ])
    const { record, notes } = migrateCampaignRecord(v3)
    const ch = (record as { characters: Record<string, unknown>[] }).characters[0]
    expect(ch.unlockedAbilityIds).toEqual(['hatchet-2-repeat-shot'])
    expect(notes).toEqual([])
  })

  it('keeps the arrays of a current record when they are already lists', () => {
    // rules: README.md database versions 3 and 4 (scenario log and sold items lists)
    const input = {
      ...campaignWith([character()]),
      lootedTreasureIds: [16],
      cityEventsDrawn: [3],
      scenarioLog: [{ id: 'log-1' }],
      soldItemIds: [14],
    }
    const { record, notes } = migrateCampaignRecord(input)
    expect(record).toMatchObject({
      lootedTreasureIds: [16],
      cityEventsDrawn: [3],
      scenarioLog: [{ id: 'log-1' }],
      soldItemIds: [14],
    })
    expect(notes).toEqual([])
  })

  it('repairs missing or damaged campaign lists for a damaged record', () => {
    // rules: migrate.ts:289-295 (missing lists become empty; non-list characters become [])
    const missing = migrateCampaignRecord({ id: 'x', name: 'No party' })
    const missingRecord = missing.record as Record<string, unknown>
    expect(missingRecord.characters).toEqual([])
    expect(missingRecord.lootedTreasureIds).toEqual([])
    expect(missingRecord.cityEventsDrawn).toEqual([])
    expect(missingRecord.scenarioLog).toEqual([])
    expect(missingRecord.soldItemIds).toEqual([])

    const wrongTypes = migrateCampaignRecord({
      ...campaignWith([character()]),
      lootedTreasureIds: 'nope',
      cityEventsDrawn: null,
      scenarioLog: 1,
      soldItemIds: {},
    })
    expect(wrongTypes.record).toMatchObject({
      lootedTreasureIds: [],
      cityEventsDrawn: [],
      scenarioLog: [],
      soldItemIds: [],
    })

    const mixed = migrateCampaignRecord({
      ...campaignWith([character()]),
      characters: [character(), null, 7, 'x'],
    })
    expect((mixed.record as { characters: unknown[] }).characters).toHaveLength(1)
  })

  it('repairs a character with damaged lists and reports dropped entries', () => {
    // rules: migrate.ts:130-132 (a missing list is empty); migrate.ts:197 (a dropped perk is reported)
    const input = campaignWith([
      character({
        name: undefined,
        itemIds: 'not-a-list',
        perkIds: [7, 'not_a_perk'],
        selectedAbilityIds: null,
      }),
    ])
    const { record, notes } = migrateCampaignRecord(input)
    const ch = (record as { characters: Record<string, unknown>[] }).characters[0]
    expect(ch.itemIds).toEqual([])
    expect(ch.equippedItemIds).toEqual([])
    expect(ch.perkIds).toEqual([])
    expect(ch.selectedAbilityIds).toEqual([])
    expect(notes.every((note) => note.characterName === 'hatchet')).toBe(true)
    expect(notes.filter((note) => note.kind === 'perk_dropped').map((note) => note.detail)).toEqual([
      '7: not available to this character',
      'not_a_perk: not available to this character',
    ])
  })

  it('leaves perk and card lists untouched for an unknown class', () => {
    // rules: migrate.ts:179-182 (an unknown class fails validation; its lists stay untouched)
    const input = campaignWith([
      character({
        type: 'wizard',
        perkIds: ['whatever'],
        selectedAbilityIds: ['Center Mass'],
        unlockedAbilityIds: ['x'],
      }),
    ])
    const { record, notes } = migrateCampaignRecord(input)
    const ch = (record as { characters: Record<string, unknown>[] }).characters[0]
    expect(ch.perkIds).toEqual(['whatever'])
    expect(ch.selectedAbilityIds).toEqual(['Center Mass'])
    expect(ch.unlockedAbilityIds).toEqual(['x'])
    expect(notes).toEqual([])
  })

  it('drops non-integer and unknown item entries with notes', () => {
    // rules: migrate.ts:158 (an unknown item is dropped)
    // rules: items.json holds items 1-36
    const input = campaignWith([character({ gold: 10, itemIds: [1, 1.5, 'two', 99, 1] })])
    const { record, notes } = migrateCampaignRecord(input)
    const ch = (record as { characters: Record<string, unknown>[] }).characters[0]
    expect(ch.itemIds).toEqual([1])
    expect(ch.gold).toBe(10)
    expect(notes.filter((note) => note.kind === 'item_dropped').map((note) => note.detail)).toEqual([
      '#1.5: unknown item',
      'two: unknown item',
      '#99: unknown item',
    ])
  })

  it('leaves a missing or non-object scenarioStatus for validation to reject', () => {
    // rules: migrate.ts:296-298 (only an object scenarioStatus is migrated)
    const missing = migrateCampaignRecord({ id: 'x', name: 'No status' })
    expect((missing.record as Record<string, unknown>).scenarioStatus).toBeUndefined()
    const bad = migrateCampaignRecord({ ...campaignWith([character()]), scenarioStatus: 'done' })
    expect((bad.record as Record<string, unknown>).scenarioStatus).toBe('done')
  })

  it('closes the alternative of scenario 8 and leaves an already closed one without a second note', () => {
    // rules: Glossary p.18 / scenarios.json scenario 8 blocks [7]
    const closedByEight = migrateCampaignRecord(
      campaignWith([character()], { 8: 'completed', 7: 'unlocked' })
    )
    expect(asMigrated(closedByEight.record).scenarioStatus).toEqual({ 8: 'completed', 7: 'closed' })
    const already = migrateCampaignRecord(campaignWith([character()], { 7: 'completed', 8: 'closed' }))
    expect(asMigrated(already.record).scenarioStatus).toEqual({ 7: 'completed', 8: 'closed' })
    expect(already.notes.filter((note) => note.kind === 'scenario_closed')).toEqual([])
  })
})
