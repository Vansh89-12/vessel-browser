import { app } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'

export interface Bookmark {
  id: string
  url: string
  title: string
  createdAt: number
}

export interface HistoryEntry {
  url: string
  title: string
  visitedAt: number
}

export interface DownloadEntry {
  id: string
  url: string
  filePath: string
  fileName: string
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  receivedBytes: number
  totalBytes: number
  startedAt: number
}

export interface QuickLink {
  url: string
  title: string
}

export interface Settings {
  theme: 'dark' | 'light' | 'system'
  searchEngine: 'google' | 'duckduckgo' | 'bing' | 'startpage'
  startupPage: 'newtab' | 'lastSession' | 'homepage'
  homepage: string
  islandPosition: 'bottom' | 'top' | 'left' | 'right'
  islandHoverDelay: number
  blockPopups: boolean
  saveHistory: boolean
  clearCacheOnExit: boolean
  quickLinks: QuickLink[]
}

const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  searchEngine: 'google',
  startupPage: 'newtab',
  homepage: 'https://www.google.com',
  islandPosition: 'bottom',
  islandHoverDelay: 250,
  blockPopups: true,
  saveHistory: true,
  clearCacheOnExit: false,
  quickLinks: [
    { url: 'https://www.google.com', title: 'Google' },
    { url: 'https://www.youtube.com', title: 'YouTube' },
    { url: 'https://github.com', title: 'GitHub' },
    { url: 'https://chatgpt.com', title: 'ChatGPT' }
  ]
}

const SEARCH_ENGINES: Record<Settings['searchEngine'], (q: string) => string> = {
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  startpage: (q) => `https://www.startpage.com/sp/search?query=${encodeURIComponent(q)}`
}

export function buildSearchUrl(engine: Settings['searchEngine'], query: string): string {
  return SEARCH_ENGINES[engine](query)
}

export function isUrl(input: string): boolean {
  const trimmed = input.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      new URL(trimmed)
      return true
    } catch {
      return false
    }
  }
  if (/^\[?\w[\w.-]*\]?(:\d+)?(\/\S*)?$/i.test(trimmed) && trimmed.includes('.')) {
    try {
      new URL(`https://${trimmed}`)
      return true
    } catch {
      return false
    }
  }
  return false
}

export function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

class Storage {
  private dataDir: string
  private cache: Record<string, unknown> = {}
  private writeQueue: Promise<void> = Promise.resolve()

  constructor() {
    this.dataDir = join(app.getPath('userData'))
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true })
  }

  private file(name: string): string {
    return join(this.dataDir, `${name}.json`)
  }

  async load<T>(name: string, fallback: T): Promise<T> {
    if (this.cache[name] !== undefined) return this.cache[name] as T
    try {
      const raw = await fs.readFile(this.file(name), 'utf-8')
      const data = JSON.parse(raw) as T
      this.cache[name] = data
      return data
    } catch {
      this.cache[name] = fallback
      await this.persist(name, fallback)
      return fallback
    }
  }

  persist(name: string, data: unknown): Promise<void> {
    this.cache[name] = data
    this.writeQueue = this.writeQueue.then(async () => {
      await this.ensureDir()
      const tmp = this.file(name) + '.tmp'
      await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8')
      await fs.rename(tmp, this.file(name))
    })
    return this.writeQueue
  }

  async flush(): Promise<void> {
    await this.writeQueue
  }
}

export const storage = new Storage()

export const Store = {
  settings: () => storage.load<Settings>('settings', DEFAULT_SETTINGS),
  saveSettings: (s: Settings) => storage.persist('settings', s),

  bookmarks: () => storage.load<Bookmark[]>('bookmarks', []),
  saveBookmarks: (b: Bookmark[]) => storage.persist('bookmarks', b),

  history: () => storage.load<HistoryEntry[]>('history', []),
  saveHistory: (h: HistoryEntry[]) => storage.persist('history', h),

  downloads: () => storage.load<DownloadEntry[]>('downloads', []),
  saveDownloads: (d: DownloadEntry[]) => storage.persist('downloads', d),

  async addBookmark(url: string, title: string): Promise<Bookmark[]> {
    const bookmarks = await Store.bookmarks()
    if (bookmarks.some((b) => b.url === url)) return bookmarks
    const bm: Bookmark = {
      id: crypto.randomUUID(),
      url,
      title: title || url,
      createdAt: Date.now()
    }
    const next = [bm, ...bookmarks]
    await Store.saveBookmarks(next)
    return next
  },

  async removeBookmark(id: string): Promise<Bookmark[]> {
    const bookmarks = await Store.bookmarks()
    const next = bookmarks.filter((b) => b.id !== id)
    await Store.saveBookmarks(next)
    return next
  },

  async addHistory(url: string, title: string, saveHistory: boolean): Promise<HistoryEntry[]> {
    if (!saveHistory) return Store.history()
    const history = await Store.history()
    const entry: HistoryEntry = { url, title: title || url, visitedAt: Date.now() }
    const next = [entry, ...history.filter((h) => h.url !== url)].slice(0, 2000)
    await Store.saveHistory(next)
    return next
  },

  async clearHistory(): Promise<void> {
    await Store.saveHistory([])
  },

  session: () => storage.load<string[]>('session', []),
  saveSession: (urls: string[]) => storage.persist('session', urls),

  async upsertDownload(entry: DownloadEntry): Promise<DownloadEntry[]> {
    const downloads = await Store.downloads()
    const idx = downloads.findIndex((d) => d.id === entry.id)
    const next = [...downloads]
    if (idx >= 0) next[idx] = entry
    else next.unshift(entry)
    await Store.saveDownloads(next)
    return next
  }
}
