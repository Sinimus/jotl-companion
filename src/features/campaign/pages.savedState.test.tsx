import 'fake-indexeddb/auto'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { scenarios } from '@/data'
import { db } from '@/shared/db'
import { useCampaignStore } from './store'
import { CampaignList } from './CampaignList'
import { CampaignDetail } from './CampaignDetail'
import { CharacterDetail } from './CharacterDetail'
import { PostScenarioChecklist } from '@/features/scenarios/PostScenarioChecklist'
import { LearningGuidePage } from '@/features/scenarios/LearningGuidePage'
import { CalculatorPage } from '@/features/calculators/CalculatorPage'
import { SettingsPage } from '@/features/settings/SettingsPage'

// Stored rows are written straight into IndexedDB, loaded through the store and
// the pages are rendered to static markup: a damaged or older row must neither
// throw nor show a wrong number.

const CAMPAIGN_ID = '6f1c2f3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const CHARACTER_ID = '11111111-2222-4333-8444-555555555555'
const SECOND_CHARACTER_ID = '22222222-2222-4333-8444-555555555555'
const THIRD_CHARACTER_ID = '33333333-2222-4333-8444-555555555555'
const FOURTH_CHARACTER_ID = '44444444-2222-4333-8444-555555555555'
const LOG_ID = '77777777-7777-4777-8777-777777777777'
const MISSING_CAMPAIGN_ID = '99999999-9999-4999-8999-999999999999'

const currentCampaign = {
  id: CAMPAIGN_ID,
  name: 'Friday group',
  createdAt: new Date('2026-04-01T10:00:00.000Z'),
  updatedAt: new Date('2026-04-02T10:00:00.000Z'),
  characters: [
    {
      id: CHARACTER_ID,
      type: 'hatchet',
      name: 'Axe',
      experience: 95,
      gold: 40,
      checkmarks: 0,
      perkIds: [],
      itemIds: [1],
      equippedItemIds: [1],
      selectedAbilityIds: [],
      unlockedAbilityIds: [],
      bonusPerks: 0,
    },
  ],
  scenarioStatus: { 1: 'unlocked' },
  cityEventsDrawn: [],
  lootedTreasureIds: [],
  soldItemIds: [],
  scenarioLog: [],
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

/** React SSR reads the initial Zustand state; keep it equal to the loaded state before rendering. */
function syncStateForRender(): void {
  Object.assign(useCampaignStore.getInitialState(), useCampaignStore.getState())
}

function renderAt(path: string, routePath: string, element: ReactNode): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={routePath} element={element} />
      </Routes>
    </MemoryRouter>
  )
}

function textOf(markup: string): string {
  return markup
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
}

function renderCampaignPages(campaignId: string, characterId: string) {
  return {
    campaign: textOf(renderAt(`/campaign/${campaignId}`, '/campaign/:id', <CampaignDetail />)),
    scenarios: textOf(
      renderAt(`/campaign/${campaignId}?tab=scenarios`, '/campaign/:id', <CampaignDetail />)
    ),
    treasures: textOf(
      renderAt(`/campaign/${campaignId}?tab=treasures`, '/campaign/:id', <CampaignDetail />)
    ),
    character: textOf(
      renderAt(
        `/campaign/${campaignId}/character/${characterId}`,
        '/campaign/:campaignId/character/:characterId',
        <CharacterDetail />
      )
    ),
    perks: textOf(
      renderAt(
        `/campaign/${campaignId}/character/${characterId}?tab=perks`,
        '/campaign/:campaignId/character/:characterId',
        <CharacterDetail />
      )
    ),
    items: textOf(
      renderAt(
        `/campaign/${campaignId}/character/${characterId}?tab=items`,
        '/campaign/:campaignId/character/:characterId',
        <CharacterDetail />
      )
    ),
    checklist: textOf(
      renderAt(`/campaign/${campaignId}/checklist`, '/campaign/:campaignId/checklist', <PostScenarioChecklist />)
    ),
    learning: textOf(
      renderAt(`/campaign/${campaignId}/learning`, '/campaign/:campaignId/learning', <LearningGuidePage />)
    ),
    calculator: textOf(
      renderAt(`/campaign/${campaignId}/calculators`, '/campaign/:campaignId/calculators', <CalculatorPage />)
    ),
  }
}

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
  await db.campaigns.clear()
  await db.meta.clear()
  resetStore()
})

describe('pages render stored rows at and past the limits', () => {
  it('shows the boundary values of four characters and every campaign page', async () => {
    const boundary = {
      ...currentCampaign,
      characters: [
        {
          ...currentCampaign.characters[0],
          experience: Number.MAX_SAFE_INTEGER,
          gold: Number.MIN_SAFE_INTEGER,
          checkmarks: 18,
          perkIds: [],
          itemIds: [],
          equippedItemIds: [],
        },
        {
          id: SECOND_CHARACTER_ID,
          type: 'red_guard',
          name: 'Guard',
          experience: 500,
          gold: -5,
          checkmarks: 18,
          perkIds: [],
          itemIds: [36],
          equippedItemIds: [],
          selectedAbilityIds: [],
          unlockedAbilityIds: [],
          bonusPerks: 5,
        },
        {
          id: THIRD_CHARACTER_ID,
          type: 'voidwarden',
          name: 'Void',
          experience: 45,
          gold: 0,
          checkmarks: 0,
          perkIds: [],
          itemIds: [],
          equippedItemIds: [],
          selectedAbilityIds: [],
          unlockedAbilityIds: [],
          bonusPerks: 0,
        },
        {
          id: FOURTH_CHARACTER_ID,
          type: 'demolitionist',
          name: 'Demo',
          experience: 0,
          gold: 0,
          checkmarks: 0,
          perkIds: [],
          itemIds: [],
          equippedItemIds: [],
          selectedAbilityIds: [],
          unlockedAbilityIds: [],
          bonusPerks: 0,
        },
      ],
      scenarioStatus: Object.fromEntries(
        scenarios.map((scenario) => [scenario.id, scenario.id === 25 ? 'unlocked' : 'completed'])
      ),
      cityEventsDrawn: [99],
      lootedTreasureIds: [16, 99],
      soldItemIds: [99],
      scenarioLog: [
        {
          id: LOG_ID,
          scenarioId: 25,
          success: true,
          scenarioLevel: 7,
          recordedAt: new Date('2026-04-01T10:00:00.000Z'),
          characters: [],
        },
      ],
    }
    await db.campaigns.put(boundary as never)

    await useCampaignStore.getState().initStore()
    expect(useCampaignStore.getState().corruptedCampaigns).toEqual([])
    syncStateForRender()

    const pages = renderCampaignPages(CAMPAIGN_ID, CHARACTER_ID)
    expect(pages.campaign).toContain('24/25 Scenarios')
    expect(pages.campaign).toContain('Your Party (4/4)')
    expect(pages.scenarios).toContain('The Greatest Job in the World')
    expect(pages.treasures).toContain('Treasure Index')

    expect(pages.character).toContain('Level 9 Hatchet')
    expect(pages.character).toContain('20 Max HP')
    expect(pages.character).toContain('10 Hand limit')
    expect(pages.character).toContain('6 Perks Earned')
    expect(pages.character).toContain('9007199254740991 XP')
    expect(pages.perks).toContain('Available: 14 / Total: 14')
    expect(pages.items).toContain('Inventory')

    expect(pages.checklist).toContain('Scenario 25')
    expect(pages.checklist).toContain('Scenario 25 won, level 7')
    expect(pages.learning).toContain('Your party has finished the learning scenarios.')
    expect(pages.calculator).toContain('Average Level 5.3')
  })
})

describe('pages render older or damaged stored rows', () => {
  it('fills missing optional fields and shows the stored negative gold', async () => {
    const sparse = {
      id: CAMPAIGN_ID,
      name: 'Sparse',
      createdAt: '2026-02-01T10:00:00.000Z',
      updatedAt: '2026-02-02T10:00:00.000Z',
      characters: [
        {
          id: CHARACTER_ID,
          type: 'red_guard',
          name: 'Guard',
          experience: 0,
          gold: -5,
          checkmarks: 0,
          perkIds: [],
        },
      ],
      scenarioStatus: { 1: 'unlocked' },
      cityEventsDrawn: [2],
    }
    await db.campaigns.put(sparse as never)

    await useCampaignStore.getState().initStore()
    const [campaign] = useCampaignStore.getState().campaigns
    expect(campaign.lootedTreasureIds).toEqual([])
    expect(campaign.soldItemIds).toEqual([])
    expect(campaign.scenarioLog).toEqual([])
    expect(campaign.characters[0]).toMatchObject({
      itemIds: [],
      equippedItemIds: [],
      selectedAbilityIds: [],
      unlockedAbilityIds: [],
      bonusPerks: 0,
    })
    syncStateForRender()

    const pages = renderCampaignPages(CAMPAIGN_ID, CHARACTER_ID)
    expect(pages.campaign).toContain('-5g')
    expect(pages.campaign).toContain('0 items')
    expect(pages.character).toContain('Level 1 Red Guard')
    expect(pages.checklist).toContain('Scenario 1')
    expect(pages.learning).toContain('Your party has completed 0 of 5.')
  })

  it('repairs wrong-typed lists and renders the empty party', async () => {
    const messy = {
      id: CAMPAIGN_ID,
      name: 'Messy',
      createdAt: '2026-02-01T10:00:00.000Z',
      updatedAt: '2026-02-02T10:00:00.000Z',
      characters: 'not a list',
      scenarioStatus: { 1: 'unlocked' },
      cityEventsDrawn: null,
      lootedTreasureIds: 'nope',
      scenarioLog: 1,
      soldItemIds: {},
    }
    await db.campaigns.put(messy as never)

    await useCampaignStore.getState().initStore()
    const [campaign] = useCampaignStore.getState().campaigns
    expect(campaign.characters).toEqual([])
    expect(campaign.lootedTreasureIds).toEqual([])
    expect(campaign.cityEventsDrawn).toEqual([])
    expect(campaign.scenarioLog).toEqual([])
    expect(campaign.soldItemIds).toEqual([])
    syncStateForRender()

    const pages = renderCampaignPages(CAMPAIGN_ID, CHARACTER_ID)
    expect(pages.campaign).toContain('No characters yet')
    expect(pages.scenarios).toContain('Scenario 1')
    expect(pages.checklist).toContain('No characters in the party yet.')
    expect(pages.calculator).toContain('No characters in the party yet.')
  })

  it('drops unknown item, perk and card ids before rendering without throwing', async () => {
    const damaged = {
      ...currentCampaign,
      characters: [
        {
          ...currentCampaign.characters[0],
          itemIds: [99],
          equippedItemIds: [99],
          perkIds: ['nope'],
          selectedAbilityIds: ['nope'],
          unlockedAbilityIds: ['nope'],
        },
      ],
      soldItemIds: [99],
      lootedTreasureIds: [99],
      cityEventsDrawn: [99],
    }
    await db.campaigns.put(damaged as never)

    await useCampaignStore.getState().initStore()
    const [campaign] = useCampaignStore.getState().campaigns
    expect(campaign.characters[0]).toMatchObject({
      itemIds: [],
      equippedItemIds: [],
      perkIds: [],
      selectedAbilityIds: [],
      unlockedAbilityIds: [],
    })
    syncStateForRender()

    const pages = renderCampaignPages(CAMPAIGN_ID, CHARACTER_ID)
    expect(pages.campaign).toContain('0 items')
    expect(pages.character).toContain('Axe')
    expect(pages.items).toContain('No items yet')
    expect(pages.checklist).toContain('Axe')
  })

  it('reports out-of-range and wrong-typed rows as corrupted and still renders the good one', async () => {
    const outOfRange = {
      ...currentCampaign,
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      name: 'Too many checkmarks',
      characters: [{ ...currentCampaign.characters[0], checkmarks: 19 }],
    }
    const wrongType = {
      ...currentCampaign,
      id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      name: 'Scenario 26',
      scenarioStatus: { 1: 'unlocked', 26: 'locked' },
    }
    await db.campaigns.bulkPut([currentCampaign, outOfRange, wrongType] as never[])

    await useCampaignStore.getState().initStore()
    const state = useCampaignStore.getState()
    expect(state.campaigns.map((c) => c.id)).toEqual([CAMPAIGN_ID])
    expect(state.corruptedCampaigns.map((c) => c.name).sort()).toEqual([
      'Scenario 26',
      'Too many checkmarks',
    ])
    syncStateForRender()

    const list = textOf(renderAt('/', '/', <CampaignList />))
    expect(list).toContain('Friday group')
    expect(list).toContain('Data Error')
    const settings = textOf(renderAt('/settings', '/settings', <SettingsPage />))
    expect(settings).toContain('Data Corruption Warning')
    expect(settings).toContain('Too many checkmarks')
    expect(settings).toContain('Scenario 26')
    expect(settings).toContain('Download Raw JSON (Recover Data)')
  })

  it('falls back to the most recent campaign when the stored active id no longer exists', async () => {
    const older = {
      ...currentCampaign,
      id: 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      name: 'Older',
      updatedAt: new Date('2026-04-01T10:00:00.000Z'),
    }
    const newer = {
      ...currentCampaign,
      id: 'dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      name: 'Recent',
      updatedAt: new Date('2026-05-01T10:00:00.000Z'),
    }
    await db.campaigns.bulkPut([older, newer] as never[])
    vi.stubGlobal('localStorage', {
      getItem: () => MISSING_CAMPAIGN_ID,
      setItem: () => undefined,
      removeItem: () => undefined,
    })

    await useCampaignStore.getState().initStore()
    expect(useCampaignStore.getState().campaigns).toHaveLength(2)
    syncStateForRender()

    const list = textOf(renderAt('/', '/', <CampaignList />))
    expect(list).toContain('Recent')
    expect(list).toContain('Most Recent')
    expect(list).not.toContain('Active Campaign')
  })
})
