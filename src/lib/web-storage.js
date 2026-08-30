// Browser-only storage for the GitHub Pages build.
//
// The local editor still uses the Node bridge. Production builds do not have
// a server to write files to, so this small virtual file system keeps the same
// /ads/... paths in IndexedDB and stores uploaded assets as data URLs.

const DB_NAME = 'open-banner-web'
const DB_VERSION = 1
const FILES = 'files'
const PROJECTS = 'projects'
const ASSET_EXT = /\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|txt|csv|json)$/i

export const WEB_MODE = import.meta.env.PROD
  || new URLSearchParams(window.location.search).has('web')

export function appUrl(path) {
  if (!path) return new URL(import.meta.env.BASE_URL || './', document.baseURI).href
  if (/^(?:https?:|data:|blob:)/i.test(path)) return path
  const clean = String(path).replace(/^\/+/, '')
  return new URL(clean, new URL(import.meta.env.BASE_URL || './', document.baseURI)).href
}

function cleanPath(path) {
  const value = String(path || '')
  return value.startsWith('/') ? value : '/' + value
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'))
  })
}

let dbPromise
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB is not available in this browser'))
        return
      }
      const request = window.indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES, { keyPath: 'path' })
        if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: 'dir' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || new Error('Could not open IndexedDB'))
    })
  }
  return dbPromise
}

async function withStore(name, mode, action) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode)
    const store = tx.objectStore(name)
    let result
    try { result = action(store) } catch (err) { reject(err); return }
    tx.oncomplete = () => resolve(result)
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'))
  })
}

export async function getWebFile(path) {
  const row = await withStore(FILES, 'readonly', (store) => requestResult(store.get(cleanPath(path))))
  return row || null
}

export async function putWebFile(path, content, meta = {}) {
  const row = { path: cleanPath(path), content: String(content ?? ''), ...meta, updatedAt: Date.now() }
  await withStore(FILES, 'readwrite', (store) => store.put(row))
  return row
}

export async function listWebFiles(prefix = '/') {
  const normalized = cleanPath(prefix).replace(/\/$/, '') + '/'
  const rows = await withStore(FILES, 'readonly', (store) => requestResult(store.getAll()))
  return rows.filter((row) => row.path.startsWith(normalized)).sort((a, b) => a.path.localeCompare(b.path))
}

export async function putWebProject(dir, meta = {}) {
  const row = { dir: cleanPath(dir).replace(/\/$/, ''), ...meta, updatedAt: Date.now() }
  await withStore(PROJECTS, 'readwrite', (store) => store.put(row))
  return row
}

export async function getWebProject(dir) {
  const row = await withStore(PROJECTS, 'readonly', (store) => requestResult(store.get(cleanPath(dir).replace(/\/$/, ''))))
  return row || null
}

export async function listWebAds() {
  const rows = await withStore(FILES, 'readonly', (store) => requestResult(store.getAll()))
  const ads = new Map()
  for (const row of rows) {
    const match = row.path.match(/^\/ads\/([^/]+)\/(\d{2,4}x\d{2,4})\.html?$/i)
    if (!match) continue
    const dir = '/ads/' + match[1]
    if (!ads.has(dir)) ads.set(dir, { dir, sizes: new Set(), bytes: 0 })
    const ad = ads.get(dir)
    ad.sizes.add(match[2])
  }
  for (const ad of ads.values()) {
    const files = rows.filter((row) => row.path.startsWith(ad.dir + '/'))
    ad.bytes = files.reduce((total, row) => total + (row.bytes || new Blob([row.content]).size), 0)
    ad.sizes = [...ad.sizes].sort()
  }
  return [...ads.values()].sort((a, b) => a.dir.localeCompare(b.dir))
}

function dataUrlMime(path) {
  const ext = path.split('.').pop()?.toLowerCase()
  return ({
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif', mp4: 'video/mp4',
    webm: 'video/webm', txt: 'text/plain', csv: 'text/csv', json: 'application/json',
  })[ext] || 'application/octet-stream'
}

export function bufferToDataUrl(buffer, mime = 'application/octet-stream') {
  let binary = ''
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${mime};base64,${btoa(binary)}`
}

export async function fileToDataUrl(file) {
  return bufferToDataUrl(await file.arrayBuffer(), file.type || dataUrlMime(file.name))
}

export async function webAssets(dir) {
  const rows = await listWebFiles(dir)
  return rows
    .filter((row) => ASSET_EXT.test(row.path))
    .map((row) => ({
      path: row.path.slice(cleanPath(dir).length + 1),
      url: row.content,
      bytes: row.bytes || new Blob([row.content]).size,
    }))
}

export async function webBudget(dir, limit) {
  const rows = await listWebFiles(dir)
  const files = rows.map((row) => ({
    path: row.path.slice(cleanPath(dir).length + 1),
    bytes: row.bytes || new Blob([row.content]).size,
  }))
  const total = files.reduce((sum, file) => sum + file.bytes, 0)
  return {
    ok: true,
    total,
    limit,
    pct: limit ? (total / limit) * 100 : 0,
    fileCount: files.length,
    files: files.sort((a, b) => b.bytes - a.bytes),
    excluded: [],
  }
}

export async function staticManifest() {
  const response = await fetch(appUrl('/open-banner-manifest.json'))
  if (!response.ok) throw new Error(`Could not load the static catalog (${response.status})`)
  return response.json()
}

export function htmlWithBase(html, basePath) {
  const base = appUrl(basePath.endsWith('/') ? basePath : basePath + '/')
  const tag = `<base id="ob-web-base" href="${base.replace(/"/g, '&quot;')}">`
  if (/<head(?:\s[^>]*)?>/i.test(html)) return html.replace(/(<head(?:\s[^>]*)?>)/i, `$1${tag}`)
  return html.replace(/<!doctype[^>]*>/i, (doctype) => `${doctype}<head>${tag}</head>`)
}
