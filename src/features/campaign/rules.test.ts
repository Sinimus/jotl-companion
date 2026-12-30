import { describe, expect, it } from 'vitest'
import { items, scenarios } from '@/data'
import {
  abilityCardsFor,
  closingConfirmText,
  computeLevelFromXp,
  computeScenarioLevel,
  equipmentViolations,
  getUnlockedScenarios,
  handLimitFor,
  itemAvailability,
  itemSlotLimits,
  partyCopiesOwned,
  perkPoints,
  scenarioLabel,
  scenarioLevelRow,
  scenariosClosedByCompleting,
} from './rules'

// Level thresholds are printed under the levels on the character sheet and
// repeated in the Learn to Play Guide (p. 29): 0, 45, 95, 150, 210, 275, 345, 420, 500.
describe('computeLevelFromXp', () => {
  it('starts at level 1 with no experience', () => {
    expect(computeLevelFromXp(0)).toBe(1)
  })

  it('stays at level 1 one point below the level 2 threshold', () => {
    expect(computeLevelFromXp(44)).toBe(1)
  })

  it('reaches level 2 at exactly 45 experience', () => {
    expect(computeLevelFromXp(45)).toBe(2)
  })

  it('reaches level 9 at exactly 500 experience', () => {
    expect(computeLevelFromXp(500)).toBe(9)
  })

  it('does not go above level 9', () => {
    expect(computeLevelFromXp(10_000)).toBe(9)
  })

  it('stays at level 1 for negative experience', () => {
    // rules: tables.json levelThresholds (level 1 begins at 0, the lowest row)
    expect(computeLevelFromXp(-1)).toBe(1)
    expect(computeLevelFromXp(-500)).toBe(1)
  })

  it.each([
    [94, 2],
    [95, 3],
    [149, 3],
    [150, 4],
    [209, 4],
    [210, 5],
    [274, 5],
    [275, 6],
    [344, 6],
    [345, 7],
    [419, 7],
    [420, 8],
    [499, 8],
  ])('maps %i experience to level %i', (experience, level) => {
    expect(computeLevelFromXp(experience)).toBe(level)
  })
})

// Scenario level: average party level divided by two and rounded up, changed
// by the difficulty, clamped to 0-7 (Learn to Play Guide p. 29).
describe('computeScenarioLevel', () => {
  it('rounds the average party level up and applies the difficulty', () => {
    expect(computeScenarioLevel([2, 2, 2, 2], 'normal')).toBe(1)
    expect(computeScenarioLevel([3, 2, 2, 2], 'normal')).toBe(2)
    expect(computeScenarioLevel([1], 'easy')).toBe(0)
    expect(computeScenarioLevel([9, 9, 9, 9], 'very_hard')).toBe(7)
    expect(computeScenarioLevel([], 'normal')).toBe(1)
    expect(computeScenarioLevel([1, 1], 'very_hard')).toBe(3)
  })

  it('applies each difficulty modifier to the same rounded average', () => {
    // rules: LtP p.29 via rules.ts:82 (easy -1, normal 0, hard +1, very_hard +2)
    // [3, 3] average 3 / 2 = 1.5 -> 2
    expect(computeScenarioLevel([3, 3], 'easy')).toBe(1)
    expect(computeScenarioLevel([3, 3], 'normal')).toBe(2)
    expect(computeScenarioLevel([3, 3], 'hard')).toBe(3)
    expect(computeScenarioLevel([3, 3], 'very_hard')).toBe(4)
  })

  it('treats an empty party as level 1 before the difficulty', () => {
    // rules: LtP p.29 via rules.ts:86 (an empty party counts as level 1)
    expect(computeScenarioLevel([], 'easy')).toBe(0)
    expect(computeScenarioLevel([], 'normal')).toBe(1)
    expect(computeScenarioLevel([], 'hard')).toBe(2)
    expect(computeScenarioLevel([], 'very_hard')).toBe(3)
  })

  it('rounds the average halved up, not the average itself', () => {
    // rules: LtP p.29 (average level divided by two, rounded up)
    // [1, 2] average 1.5 / 2 = 0.75 -> 1
    expect(computeScenarioLevel([1, 2], 'normal')).toBe(1)
    // [2, 3] average 2.5 / 2 = 1.25 -> 2
    expect(computeScenarioLevel([2, 3], 'normal')).toBe(2)
    // [4] 4 / 2 = 2 exact
    expect(computeScenarioLevel([4], 'normal')).toBe(2)
    // [5] 5 / 2 = 2.5 -> 3
    expect(computeScenarioLevel([5], 'normal')).toBe(3)
  })

  it('reaches but never passes the maximum scenario level 7', () => {
    // rules: LtP p.29 (the scenario level chart covers levels 0-7)
    // [9, 9] average 9 / 2 = 4.5 -> 5, then the difficulty modifier
    expect(computeScenarioLevel([9, 9], 'normal')).toBe(5)
    expect(computeScenarioLevel([9, 9], 'hard')).toBe(6)
    expect(computeScenarioLevel([9, 9], 'very_hard')).toBe(7)
  })
})

// The chart on p. 29 of the Learn to Play Guide.
describe('getUnlockedScenarios', () => {
  it('returns only the unlock targets that are still locked', () => {
    // rules: scenarios.json scenario 6 unlocks 7 and 8
    expect(getUnlockedScenarios({ 7: 'locked', 8: 'locked' }, 6)).toEqual([7, 8])
    expect(getUnlockedScenarios({ 7: 'unlocked', 8: 'locked' }, 6)).toEqual([8])
    expect(getUnlockedScenarios({ 7: 'completed', 8: 'closed' }, 6)).toEqual([])
  })

  it('reads the unlocks list of the data row and ignores unknown scenarios', () => {
    // rules: scenarios.json scenario 1 unlocks [2]
    expect(getUnlockedScenarios({ 2: 'locked' }, 1)).toEqual([2])
    // rules: scenarios.json scenario 11 unlocks [13, 19]
    expect(getUnlockedScenarios({ 13: 'locked', 19: 'locked' }, 11)).toEqual([13, 19])
    // rules: scenarios.json scenario 17 unlocks [] (end of the campaign)
    expect(getUnlockedScenarios({}, 17)).toEqual([])
    // rules: scenarios.json has no scenario 99
    expect(getUnlockedScenarios({}, 99)).toEqual([])
  })
})

describe('itemSlotLimits and equipmentViolations', () => {
  it('limits head, body and feet to one and hand to two at every level', () => {
    // rules: LtP p.19 / Glossary p.12 via rules.ts:48-50 (one head, body, feet; two hand)
    for (const level of [1, 2, 3, 4, 9]) {
      expect(itemSlotLimits(level)).toMatchObject({ head: 1, body: 1, feet: 1, hand: 2 })
    }
  })

  it('allows small items equal to half the level rounded up', () => {
    // rules: Glossary p.12 (small items equal to half the character level rounded up)
    expect(itemSlotLimits(1).small).toBe(1)
    expect(itemSlotLimits(2).small).toBe(1)
    expect(itemSlotLimits(3).small).toBe(2)
    expect(itemSlotLimits(4).small).toBe(2)
    expect(itemSlotLimits(5).small).toBe(3)
    expect(itemSlotLimits(9).small).toBe(5)
  })

  it('reports no violation at exactly the slot limits', () => {
    // rules: LtP p.19 / Glossary p.12 (1 head, 1 body, 1 feet, 2 hand, small ceil(level/2))
    // items.json slots: 1 head, 3 body, 5 feet, 7 and 8 hand, 11 and 12 small
    expect(equipmentViolations([1, 3, 5, 7, 8, 11], 1)).toEqual([])
    expect(equipmentViolations([1, 3, 5, 7, 8, 11, 12], 3)).toEqual([])
  })

  it('reports each slot over its limit in slot order', () => {
    // rules: LtP p.19 / Glossary p.12 (one head, one body, one feet, two hand)
    expect(equipmentViolations([1, 2], 9)).toEqual(['head'])
    expect(equipmentViolations([3, 4], 9)).toEqual(['body'])
    expect(equipmentViolations([5, 6], 9)).toEqual(['feet'])
    expect(equipmentViolations([7, 8, 9], 9)).toEqual(['hand'])
    expect(equipmentViolations([1, 2, 7, 8, 9], 9)).toEqual(['head', 'hand'])
  })

  it('applies the small item limit at the level boundaries', () => {
    // rules: Glossary p.12 (small items = half level rounded up)
    expect(equipmentViolations([11, 12], 1)).toEqual(['small'])
    expect(equipmentViolations([11, 12], 2)).toEqual(['small'])
    expect(equipmentViolations([11, 12], 3)).toEqual([])
    expect(equipmentViolations([11, 12, 13], 3)).toEqual(['small'])
    expect(equipmentViolations([11, 12, 13], 5)).toEqual([])
  })

  it('ignores unknown item ids', () => {
    // rules: items.json holds items 1-36 (data.test.ts)
    expect(equipmentViolations([999], 1)).toEqual([])
  })
})

describe('scenarioLevelRow', () => {
  it('returns the eight rows of the scenario level chart exactly', () => {
    const rows = Array.from({ length: 8 }, (_, level) => scenarioLevelRow(level))
    expect(rows.map((row) => row.trapDamage)).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
    expect(rows.map((row) => row.goldConversion)).toEqual([2, 2, 3, 3, 4, 4, 5, 6])
    expect(rows.map((row) => row.bonusXp)).toEqual([4, 6, 8, 10, 12, 14, 16, 18])
  })

  it('throws for a level outside 0-7', () => {
    expect(() => scenarioLevelRow(-1)).toThrow()
    expect(() => scenarioLevelRow(8)).toThrow()
  })
})

// One perk per level gained (LtP p.29), one per three checkmarks (LtP p.25)
// and the bonus perks of scenario rewards (LtP p.24).
describe('perkPoints', () => {
  it('starts with no perks at level 1', () => {
    expect(perkPoints({ experience: 0, checkmarks: 0, bonusPerks: 0, perkIds: [] })).toEqual({
      earned: 0,
      spent: 0,
      available: 0,
    })
  })

  it('adds level, checkmark and bonus perks', () => {
    expect(perkPoints({ experience: 45, checkmarks: 3, bonusPerks: 1, perkIds: [] })).toEqual({
      earned: 3,
      spent: 0,
      available: 3,
    })
  })

  it('gives six perks for the maximum of 18 checkmarks', () => {
    const points = perkPoints({ experience: 0, checkmarks: 18, bonusPerks: 0, perkIds: [] })
    expect(points.earned).toBe(6)
  })

  it('counts taken perks as spent', () => {
    expect(
      perkPoints({ experience: 0, checkmarks: 3, bonusPerks: 0, perkIds: ['demolitionist_1'] })
    ).toEqual({ earned: 1, spent: 1, available: 0 })
  })

  it('needs a full three checkmarks for a perk', () => {
    // rules: LtP p.25 (every three check marks give one perk)
    expect(perkPoints({ experience: 0, checkmarks: 2, bonusPerks: 0, perkIds: [] }).earned).toBe(0)
    expect(perkPoints({ experience: 0, checkmarks: 3, bonusPerks: 0, perkIds: [] }).earned).toBe(1)
    expect(perkPoints({ experience: 0, checkmarks: 5, bonusPerks: 0, perkIds: [] }).earned).toBe(1)
    expect(perkPoints({ experience: 0, checkmarks: 6, bonusPerks: 0, perkIds: [] }).earned).toBe(2)
    expect(perkPoints({ experience: 0, checkmarks: 17, bonusPerks: 0, perkIds: [] }).earned).toBe(5)
  })

  it('gives one perk per level gained above 1, up to level 9', () => {
    // rules: LtP p.29 (one perk on each level-up; level 9 is the maximum)
    expect(perkPoints({ experience: 45, checkmarks: 0, bonusPerks: 0, perkIds: [] }).earned).toBe(1)
    expect(perkPoints({ experience: 500, checkmarks: 0, bonusPerks: 0, perkIds: [] }).earned).toBe(8)
  })
})

// Shop stock and rewards: items 01-13 enter the shop after scenario 2
// (LtP p.19), rewards come from scenarios and looted treasures.
describe('itemAvailability', () => {
  const item = (id: number) => {
    const found = items.find((i) => i.id === id)
    if (!found) throw new Error(`Missing item #${id}`)
    return found
  }
  const campaign = (
    scenarioStatus: Record<number, 'locked' | 'unlocked' | 'completed' | 'closed'>,
    lootedTreasureIds: number[] = [],
    soldItemIds: number[] = []
  ) => ({ scenarioStatus, lootedTreasureIds, soldItemIds })

  it('keeps item 1 out of the shop until scenario 2 is completed (LtP p.19)', () => {
    expect(itemAvailability(item(1), campaign({ 2: 'locked' }))).toBe('locked')
    expect(itemAvailability(item(1), campaign({ 2: 'unlocked' }))).toBe('locked')
    expect(itemAvailability(item(1), campaign({ 2: 'completed' }))).toBe('shop')
  })

  it('offers item 14 as a reward after scenario 4 or after looting treasure 16', () => {
    expect(itemAvailability(item(14), campaign({ 4: 'unlocked' }))).toBe('locked')
    expect(itemAvailability(item(14), campaign({ 4: 'completed' }))).toBe('reward')
    expect(itemAvailability(item(14), campaign({}, [16]))).toBe('reward')
  })

  it('offers item 32 once the misplaced-goods scenario 20 is unlocked', () => {
    expect(itemAvailability(item(32), campaign({ 20: 'locked' }))).toBe('locked')
    expect(itemAvailability(item(32), campaign({ 20: 'unlocked' }))).toBe('reward')
    expect(itemAvailability(item(32), campaign({ 20: 'completed' }))).toBe('reward')
  })

  it('puts a sold reward item in the shop (Glossary p.19)', () => {
    expect(itemAvailability(item(14), campaign({ 4: 'completed' }, [], [14]))).toBe('shop')
    expect(itemAvailability(item(28), campaign({}, [], [28]))).toBe('shop')
    expect(itemAvailability(item(28), campaign({}, [], [14]))).toBe('locked')
  })

  it('puts item 15 in the shop after scenario 9 is completed', () => {
    expect(itemAvailability(item(15), campaign({ 9: 'unlocked' }))).toBe('locked')
    expect(itemAvailability(item(15), campaign({ 9: 'completed' }))).toBe('shop')
  })

  it('does not treat a closed scenario as completed for shop or reward unlocks', () => {
    // rules: rules.ts:137-141 (a scenario reward needs the scenario completed; shop unlock too)
    expect(itemAvailability(item(1), campaign({ 2: 'closed' }))).toBe('locked')
    expect(itemAvailability(item(14), campaign({ 4: 'closed' }))).toBe('locked')
  })

  it('counts misplaced goods only for an unlocked or completed scenario (items.json item 32)', () => {
    expect(itemAvailability(item(32), campaign({}))).toBe('locked')
    expect(itemAvailability(item(32), campaign({ 20: 'locked' }))).toBe('locked')
    expect(itemAvailability(item(32), campaign({ 20: 'closed' }))).toBe('locked')
    expect(itemAvailability(item(32), campaign({ 20: 'unlocked' }))).toBe('reward')
    expect(itemAvailability(item(32), campaign({ 20: 'completed' }))).toBe('reward')
  })
})

describe('partyCopiesOwned', () => {
  it('counts the characters that own a copy of the item', () => {
    const party = [
      { itemIds: [2, 11] },
      { itemIds: [2] },
      { itemIds: [1, 12] },
    ]
    expect(partyCopiesOwned(2, party)).toBe(2)
    expect(partyCopiesOwned(11, party)).toBe(1)
    expect(partyCopiesOwned(13, party)).toBe(0)
    // rules: an empty party owns no copies
    expect(partyCopiesOwned(2, [])).toBe(0)
  })
})

describe('abilityCardsFor', () => {
  it('lists the Hatchet cards as A, B, 1, X, 2 … 9, by initiative inside a level', () => {
    expect(abilityCardsFor('hatchet').map((card) => card.id)).toEqual([
      'hatchet-a-second-wind',
      'hatchet-a-center-mass',
      'hatchet-a-close-cuts',
      'hatchet-a-stopping-power',
      'hatchet-a-disorienting-barrage',
      'hatchet-a-double-throw',
      'hatchet-b-center-mass',
      'hatchet-b-close-cuts',
      'hatchet-1-the-favorite',
      'hatchet-1-second-wind',
      'hatchet-1-center-mass',
      'hatchet-1-close-cuts',
      'hatchet-1-stopping-power',
      'hatchet-1-follow-through',
      'hatchet-1-retrieval',
      'hatchet-1-disorienting-barrage',
      'hatchet-1-power-pitch',
      'hatchet-1-double-throw',
      'hatchet-x-fancy-hat',
      'hatchet-x-extra-lift',
      'hatchet-x-care-package',
      'hatchet-2-repeat-shot',
      'hatchet-2-ricochet',
      'hatchet-3-sharpened-blades',
      'hatchet-3-fearsome-efficiency',
      'hatchet-4-ripped-from-the-flesh',
      'hatchet-4-overwatch',
      'hatchet-5-the-new-favorite',
      'hatchet-6-quick-turnaround',
      'hatchet-6-bombardment',
      'hatchet-7-brutalize',
      'hatchet-7-excessive-force',
      'hatchet-8-shrapnel',
      'hatchet-8-camaraderie',
      'hatchet-9-heart-seeker',
      'hatchet-9-executioners-axe',
    ])
  })

  it('returns every card exactly once', () => {
    expect(abilityCardsFor('voidwarden').length).toBe(37)
    expect(new Set(abilityCardsFor('demolitionist').map((card) => card.id)).size).toBe(35)
  })
})

describe('handLimitFor', () => {
  it('reads the hand limit from the character mats', () => {
    expect(handLimitFor('demolitionist')).toBe(9)
    expect(handLimitFor('red_guard')).toBe(10)
    expect(handLimitFor('hatchet')).toBe(10)
    expect(handLimitFor('voidwarden')).toBe(11)
  })

  it('throws for an unknown character', () => {
    expect(() => handLimitFor('quartermaster')).toThrow()
  })
})

// Completing a scenario closes its not-completed alternatives (Glossary p.18).
describe('scenariosClosedByCompleting', () => {
  it('lists only the blocks that are not completed', () => {
    expect(scenariosClosedByCompleting(7, { 7: 'unlocked', 8: 'unlocked' }).map((s) => s.id)).toEqual([8])
    expect(scenariosClosedByCompleting(7, { 7: 'unlocked', 8: 'completed' })).toEqual([])
    expect(scenariosClosedByCompleting(6, { 6: 'unlocked', 7: 'locked', 8: 'locked' })).toEqual([])
  })

  it('closes the alternative in either direction and includes one already closed', () => {
    // rules: scenarios.json scenario 8 blocks [7]
    expect(scenariosClosedByCompleting(8, { 7: 'unlocked' }).map((s) => s.id)).toEqual([7])
    // rules: rules.ts:214 (blocks that are not completed)
    expect(scenariosClosedByCompleting(7, { 8: 'closed' }).map((s) => s.id)).toEqual([8])
    // rules: scenarios.json has no scenario 99
    expect(scenariosClosedByCompleting(99, {})).toEqual([])
  })
})

describe('scenarioLabel', () => {
  it('prints the scenario id and its printed name', () => {
    // rules: scenarios.json id 4 name "A Ritual in Stone"
    expect(scenarioLabel(4)).toBe('4 (A Ritual in Stone)')
    // rules: scenarios.json id 17 name "Red Twilight"
    expect(scenarioLabel(17)).toBe('17 (Red Twilight)')
  })

  it('falls back to the bare id for an unknown scenario', () => {
    // rules: rules.ts:205 (an unknown id is listed as its number)
    expect(scenarioLabel(99)).toBe('99')
  })
})

describe('closingConfirmText', () => {
  it('names the scenario the completion closes', () => {
    const closed = scenariosClosedByCompleting(8, { 7: 'locked', 8: 'unlocked' })
    expect(closingConfirmText(closed)).toBe('Completing this closes scenario 7 (Sunken Tumor). Continue?')
  })

  it('uses the plural and lists several closed scenarios in order', () => {
    // rules: rules.ts:237 (plural when more than one scenario closes)
    const seven = scenarios.find((s) => s.id === 7)
    const eight = scenarios.find((s) => s.id === 8)
    if (!seven || !eight) throw new Error('fixture')
    expect(closingConfirmText([seven, eight])).toBe(
      'Completing this closes scenarios 7 (Sunken Tumor), 8 (Hidden Tumor). Continue?'
    )
  })

  it('has nothing to ask when no alternative is closed', () => {
    expect(closingConfirmText([])).toBeNull()
  })
})
