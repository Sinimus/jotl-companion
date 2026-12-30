/// <reference lib="dom" />
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { build, type Plugin } from 'vite'

test.describe.configure({ timeout: 90_000 })

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

// The second build appends code to every chunk and to the stylesheet. A bare
// comment is stripped by the minifier before the hash is computed, so the
// appended code has to survive minification to change every file name.
const v2HashBump: Plugin = {
  name: 'update-probe-hash-bump',
  renderChunk(code) {
    return `${code}\n;(globalThis).__updateProbe = 2;\n`
  },
  transform(code, id) {
    if (!id.endsWith('.css')) return null
    return `${code}\n:root { --update-probe: 2; }\n`
  },
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
}

// Mirrors nginx.conf: these four paths must not be cached, or a new version
// never reaches the phones.
const NO_CACHE_PATHS = new Set([
  '/manifest.webmanifest',
  '/sw.js',
  '/registerSW.js',
  '/index.html',
])

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000

type StaticSiteServer = {
  url: string
  setRoot(root: string): void
  notFound: string[]
  close(): Promise<void>
}

let site: StaticSiteServer | undefined
let v1Dir = ''
let v2Dir = ''

function getSite(): StaticSiteServer {
  if (!site) throw new Error('static server is not running')
  return site
}

async function buildVersion(outDir: string, bumpHashes: boolean): Promise<void> {
  await build({
    root: repoRoot,
    configFile: path.join(repoRoot, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true },
    plugins: bumpHashes ? [v2HashBump] : [],
  })
}

async function fileStatus(target: string): Promise<'file' | 'directory' | 'missing'> {
  try {
    const info = await stat(target)
    if (info.isFile()) return 'file'
    if (info.isDirectory()) return 'directory'
    return 'missing'
  } catch {
    return 'missing'
  }
}

function resolveUnder(root: string, pathname: string): string | null {
  const target = path.resolve(root, `.${pathname}`)
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return null
  return target
}

async function sendFile(
  request: IncomingMessage,
  response: ServerResponse,
  filePath: string,
  headers: Readonly<Record<string, string>>,
): Promise<void> {
  const info = await stat(filePath)
  const extension = path.extname(filePath).toLowerCase()
  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
    'Content-Length': info.size,
    ...headers,
  })
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  createReadStream(filePath).pipe(response)
}

function sendNotFound(response: ServerResponse): void {
  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  response.end('Not found')
}

async function handleRequest(
  root: string,
  notFound: string[],
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const { pathname: rawPathname } = new URL(request.url ?? '/', 'http://127.0.0.1')
    const pathname = decodeURIComponent(rawPathname)

    if (NO_CACHE_PATHS.has(pathname)) {
      const target = resolveUnder(root, pathname)
      if (target !== null && (await fileStatus(target)) === 'file') {
        await sendFile(request, response, target, { 'Cache-Control': 'no-cache' })
      } else {
        notFound.push(pathname)
        sendNotFound(response)
      }
      return
    }

    if (pathname.startsWith('/assets/')) {
      const target = resolveUnder(root, pathname)
      if (target !== null && (await fileStatus(target)) === 'file') {
        await sendFile(request, response, target, {
          'Cache-Control': 'public, immutable',
          Expires: new Date(Date.now() + ONE_YEAR_MS).toUTCString(),
        })
      } else {
        notFound.push(pathname)
        sendNotFound(response)
      }
      return
    }

    const target = resolveUnder(root, pathname)
    if (target !== null) {
      const status = await fileStatus(target)
      if (status === 'file') {
        if (path.basename(target) === 'index.html') {
          await sendFile(request, response, target, { 'Cache-Control': 'no-cache' })
        } else {
          await sendFile(request, response, target, {})
        }
        return
      }
      if (status === 'directory') {
        const indexFile = path.join(target, 'index.html')
        if ((await fileStatus(indexFile)) === 'file') {
          await sendFile(request, response, indexFile, { 'Cache-Control': 'no-cache' })
          return
        }
      }
    }

    const fallback = path.join(root, 'index.html')
    if ((await fileStatus(fallback)) === 'file') {
      await sendFile(request, response, fallback, { 'Cache-Control': 'no-cache' })
    } else {
      notFound.push(pathname)
      sendNotFound(response)
    }
  } catch (error: unknown) {
    response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end(error instanceof Error ? error.message : 'Internal error')
  }
}

async function startStaticServer(initialRoot: string): Promise<StaticSiteServer> {
  let root = initialRoot
  const notFound: string[] = []
  const server = createServer((request, response) => {
    void handleRequest(root, notFound, request, response)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('static server did not get a TCP port')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    setRoot(next: string) {
      root = next
    },
    notFound,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        })
      }),
  }
}

function probePage(page: Page): string[] {
  const lines: string[] = []
  page.on('pageerror', (error) => {
    lines.push(`pageerror: ${error.message}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') lines.push(`console.error: ${message.text()}`)
  })
  page.on('requestfailed', (request) => {
    const failure = request.failure()
    lines.push(
      `requestfailed: ${request.method()} ${request.url()} (${failure ? failure.errorText : 'no reason'})`,
    )
  })
  page.on('response', (response) => {
    if (response.status() >= 400) {
      lines.push(
        `response: ${response.request().method()} ${response.url()} -> ${response.status()}`,
      )
    }
  })
  return lines
}

async function reportProbe(
  page: Page,
  label: string,
  lines: readonly string[],
  notFound: readonly string[],
  notFoundStart: number,
  notes: readonly string[] = [],
): Promise<void> {
  let rootState: string
  try {
    rootState = await page.evaluate(() => {
      const root = document.getElementById('root')
      if (!root) return 'missing'
      if (root.childElementCount === 0) return 'empty'
      return `not-empty (${root.childElementCount} children)`
    })
  } catch (error: unknown) {
    rootState = `unavailable (${error instanceof Error ? error.message : String(error)})`
  }
  const entries = [
    ...notes.map((note) => `[update-probe] ${label} ${note}`),
    ...lines.map((line) => `[update-probe] ${label} ${line}`),
    ...notFound
      .slice(notFoundStart)
      .map((pathname) => `[update-probe] ${label} server 404: ${pathname}`),
  ]
  for (const entry of entries) console.log(entry)
  console.log(`[update-probe] ${label} events: ${entries.length}`)
  console.log(`[update-probe] ${label} root-after-click: ${rootState}`)
}

async function openOldVersion(page: Page): Promise<void> {
  getSite().setRoot(v1Dir)
  await page.goto(`${getSite().url}/`)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.waitForFunction(
    () => {
      const controller = navigator.serviceWorker.controller
      return controller !== null && controller.state === 'activated'
    },
    undefined,
    { timeout: 60_000 },
  )
  await expect(
    page.getByRole('heading', { level: 1, name: 'Gloomhaven: Jaws of the Lion', exact: true }),
  ).toBeVisible()

  // Same steps as e2e/smoke.spec.ts, so the campaign lives in IndexedDB before
  // the new worker takes over.
  await page.getByPlaceholder('Campaign Name...').fill('Update probe')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: /continue/i }).click()
  await expect(page).toHaveURL(/\/campaign\/[^/]+$/)

  // Client-side link back to `/`: the same v1 document and bundle stay loaded.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Campaigns', exact: true })
    .click()
  await expect(page).toHaveURL(`${getSite().url}/`)
  await expect(
    page.getByRole('heading', { level: 2, name: 'Update probe', exact: true }),
  ).toBeVisible()
}

async function activateV2(page: Page, targetRoot: string): Promise<void> {
  getSite().setRoot(targetRoot)
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        navigator.serviceWorker.removeEventListener('controllerchange', onChange)
        reject(new Error('controllerchange was not fired within 60 seconds'))
      }, 60_000)
      const onChange = () => {
        clearTimeout(timeout)
        resolve()
      }
      navigator.serviceWorker.addEventListener('controllerchange', onChange, { once: true })
      registration.update().catch((error: unknown) => {
        clearTimeout(timeout)
        navigator.serviceWorker.removeEventListener('controllerchange', onChange)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  })
}

function rulesHeading(page: Page) {
  return page.getByRole('heading', { level: 1, name: 'Rules Glossary', exact: true })
}

async function clickRules(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Rules', exact: true })
    .click()
  await expect(rulesHeading(page)).toBeVisible({ timeout: 10_000 })
}

test.beforeAll(async ({ browserName }, testInfo) => {
  testInfo.setTimeout(300_000)
  // Clearing the HTTP cache below uses a Chrome DevTools Protocol session.
  expect(browserName).toBe('chromium')

  v1Dir = await mkdtemp(path.join(tmpdir(), 'jotl-update-v1-'))
  v2Dir = await mkdtemp(path.join(tmpdir(), 'jotl-update-v2-'))
  await buildVersion(v1Dir, false)
  await buildVersion(v2Dir, true)

  const v1Assets = await readdir(path.join(v1Dir, 'assets'))
  const v2Assets = new Set(await readdir(path.join(v2Dir, 'assets')))
  expect(v1Assets.length).toBeGreaterThan(0)
  for (const name of v1Assets) {
    expect(v2Assets.has(name), `v1 asset ${name} kept its name in the v2 build`).toBe(false)
  }
  const [v1Worker, v2Worker] = await Promise.all([
    readFile(path.join(v1Dir, 'sw.js'), 'utf8'),
    readFile(path.join(v2Dir, 'sw.js'), 'utf8'),
  ])
  expect(v2Worker).not.toBe(v1Worker)

  site = await startStaticServer(v1Dir)
})

test.afterAll(async () => {
  await site?.close()
  site = undefined
  for (const dir of [v1Dir, v2Dir]) {
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

test('control: the old page opens the lazily loaded Rules screen', async ({ page }) => {
  const label = 'control'
  const lines = probePage(page)
  const notFound = getSite().notFound
  const notFoundStart = notFound.length
  try {
    await openOldVersion(page)
    await clickRules(page)
  } finally {
    await reportProbe(page, label, lines, notFound, notFoundStart)
  }
})

test('update with the browser cache kept: the old page opens the Rules screen', async ({
  page,
}) => {
  const label = 'update-cache-kept'
  const lines = probePage(page)
  const notFound = getSite().notFound
  const notFoundStart = notFound.length
  try {
    await openOldVersion(page)
    await activateV2(page, v2Dir)
    await clickRules(page)
  } finally {
    await reportProbe(page, label, lines, notFound, notFoundStart)
  }
})

test('update with the browser cache cleared: the old page opens the Rules screen', async ({
  page,
}) => {
  const label = 'update-cache-cleared'
  const lines = probePage(page)
  const notes: string[] = []
  const notFound = getSite().notFound
  const notFoundStart = notFound.length
  try {
    await openOldVersion(page)
    await activateV2(page, v2Dir)
    const session = await page.context().newCDPSession(page)
    await session.send('Network.enable')
    await session.send('Network.clearBrowserCache')
    await session.detach()

    const heading = rulesHeading(page)
    const reload = page.getByRole('button', { name: 'Reload App', exact: true })
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Rules', exact: true })
      .click()

    await expect(page.locator('#root')).not.toBeEmpty()
    await expect(heading.or(reload)).toBeVisible({ timeout: 10_000 })

    const reloadShown = await reload.isVisible()
    const headings = await page.locator('h1').allTextContents()
    const headingText = headings.length > 0 ? headings.join(' | ') : 'none'
    notes.push(`outcome: ${reloadShown ? 'reload-button' : 'rules-heading'}`)
    notes.push(`heading-before-reload: ${headingText}`)

    if (reloadShown) {
      await reload.click()
      await expect(rulesHeading(page)).toBeVisible({ timeout: 15_000 })
      await page.goto(`${getSite().url}/`)
      await expect(
        page.getByRole('heading', { level: 2, name: 'Update probe', exact: true }),
      ).toBeVisible({ timeout: 10_000 })
    }
  } finally {
    await reportProbe(page, label, lines, notFound, notFoundStart, notes)
  }
})
