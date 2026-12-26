import {
  BrowserWindow,
  WebContentsView,
  shell,
  nativeImage,
  net,
  session,
  app,
  type WebContents
} from 'electron'
import { join } from 'path'
import { Store, type DownloadEntry } from './storage'

export interface TabInfo {
  id: string
  url: string
  title: string
  favicon: string | null
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  isActive: boolean
  isNewTab: boolean
}

interface Tab {
  id: string
  view: WebContentsView
  isNewTab: boolean
  favicon: string | null
}

export const NEW_TAB_URL = 'island://newtab'

export class TabManager {
  private tabs: Tab[] = []
  private activeId: string | null = null
  private closedStack: { url: string; index: number }[] = []
  private win: BrowserWindow
  private send: (channel: string, payload: unknown) => void
  private contentInset = { top: 0, right: 0, bottom: 0, left: 0 }

  private downloadSessionAttached = false

  constructor(win: BrowserWindow, send: (channel: string, payload: unknown) => void) {
    this.win = win
    this.send = send
    this.attachDownloadHandler()
  }

  private attachDownloadHandler(): void {
    if (this.downloadSessionAttached) return
    this.downloadSessionAttached = true
    session.defaultSession.on('will-download', (_e, item) => {
      const downloadDir = app.getPath('downloads')
      item.setSavePath(join(downloadDir, item.getFilename()))
      const entry: DownloadEntry = {
        id: crypto.randomUUID(),
        url: item.getURL(),
        filePath: item.getSavePath(),
        fileName: item.getFilename(),
        state: 'progressing',
        receivedBytes: 0,
        totalBytes: item.getTotalBytes(),
        startedAt: Date.now()
      }
      void Store.upsertDownload(entry).then((all) =>
        this.send('downloads:changed', { downloads: all })
      )
      item.on('updated', () => {
        entry.receivedBytes = item.getReceivedBytes()
        entry.totalBytes = item.getTotalBytes()
        entry.filePath = item.getSavePath()
        void Store.upsertDownload(entry).then((all) =>
          this.send('downloads:changed', { downloads: all })
        )
      })
      item.once('done', (_e2, state) => {
        entry.state = state as DownloadEntry['state']
        entry.filePath = item.getSavePath()
        entry.receivedBytes = item.getReceivedBytes()
        void Store.upsertDownload(entry).then((all) =>
          this.send('downloads:changed', { downloads: all })
        )
      })
    })
  }

  private emit(): void {
    this.send('tabs:changed', { tabs: this.list(), activeId: this.activeId })
  }

  getActiveId(): string | null {
    return this.activeId
  }

  list(): TabInfo[] {
    return this.tabs.map((t) => {
      const wc = t.view.webContents
      const rawUrl = wc.getURL()
      const isNewTab = t.isNewTab || rawUrl === 'about:blank' || rawUrl.startsWith('data:text/html')
      return {
        id: t.id,
        url: isNewTab ? NEW_TAB_URL : rawUrl,
        title: isNewTab ? 'New Tab' : wc.getTitle() || rawUrl,
        favicon: isNewTab ? null : t.favicon,
        loading: wc.isLoading(),
        canGoBack: wc.canGoBack(),
        canGoForward: wc.canGoForward(),
        isActive: t.id === this.activeId,
        isNewTab
      }
    })
  }

  private createView(): WebContentsView {
    return new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
  }

  private attachListeners(tab: Tab): void {
    const wc = tab.view.webContents

    wc.on('did-start-loading', () => this.emit())
    wc.on('did-stop-loading', () => this.emit())
    wc.on('did-finish-load', () => {
      void this.recordHistory(tab)
      this.emit()
    })
    wc.on('page-favicon-updated', (_e, urls) => {
      if (urls.length > 0) void this.fetchFavicon(tab, urls[0])
    })
    wc.on('page-title-updated', () => this.emit())
    wc.on('did-navigate', () => {
      tab.isNewTab = false
      this.emit()
    })
    wc.on('did-navigate-in-page', () => this.emit())
    wc.on('found-in-page', (_e, result) => {
      this.send('find:result', { tabId: tab.id, result })
    })
    wc.on('destroyed', () => {
      const idx = this.tabs.findIndex((t) => t.id === tab.id)
      if (idx >= 0) this.tabs.splice(idx, 1)
      if (this.activeId === tab.id) this.activeId = null
      this.emit()
    })

    wc.setWindowOpenHandler(({ url }) => {
      void shell.openExternal(url)
      return { action: 'deny' }
    })

    wc.on('will-navigate', (event, url) => {
      if (
        !url.startsWith('http://') &&
        !url.startsWith('https://') &&
        !url.startsWith('file://') &&
        !url.startsWith('data:')
      ) {
        event.preventDefault()
        void shell.openExternal(url)
      }
    })
  }

  private async fetchFavicon(tab: Tab, url: string): Promise<void> {
    try {
      const resolved = new URL(url, tab.view.webContents.getURL()).toString()
      const response = await net.fetch(resolved)
      if (!response.ok) return
      const buffer = Buffer.from(await response.arrayBuffer())
      const img = nativeImage.createFromBuffer(buffer)
      if (img.isEmpty()) return
      tab.favicon = img.toDataURL()
      this.emit()
    } catch {
      // favicon unavailable
    }
  }

  private async recordHistory(tab: Tab): Promise<void> {
    const wc = tab.view.webContents
    const url = wc.getURL()
    if (!url.startsWith('http://') && !url.startsWith('https://')) return
    const settings = await Store.settings()
    await Store.addHistory(url, wc.getTitle(), settings.saveHistory)
  }

  get activeTab(): Tab | undefined {
    return this.tabs.find((t) => t.id === this.activeId)
  }

  async createTab(url?: string, activate = true): Promise<string> {
    const id = crypto.randomUUID()
    const view = this.createView()
    const tab: Tab = { id, view, isNewTab: true, favicon: null }
    this.attachListeners(tab)

    const existing = this.activeTab
    const insertAt = existing ? this.tabs.indexOf(existing) + 1 : this.tabs.length
    this.tabs.splice(insertAt, 0, tab)

    if (activate || !this.activeId) {
      this.activeId = id
    }
    this.rebuildViews()

    if (url && url !== NEW_TAB_URL) {
      tab.isNewTab = false
      view.webContents.loadURL(url)
    } else {
      await this.loadNewTabPage(tab)
    }

    this.emit()
    return id
  }

  private async loadNewTabPage(tab: Tab): Promise<void> {
    const html = await this.renderNewTabPage()
    tab.view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    tab.isNewTab = true
  }

  private async renderNewTabPage(): Promise<string> {
    const [settings, history] = await Promise.all([Store.settings(), Store.history()])
    const recent = history.slice(0, 6)
    const links = settings.quickLinks
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const linksHtml = links
      .map(
        (l) => `<a class="quick-link" href="${esc(l.url)}">
          <span class="ql-favicon"></span>
          <span class="ql-title">${esc(l.title)}</span>
        </a>`
      )
      .join('')
    const recentHtml = recent
      .map(
        (h) => `<a class="recent-item" href="${esc(h.url)}">
          <span class="ri-title">${esc(h.title)}</span>
          <span class="ri-url">${esc(h.url)}</span>
        </a>`
      )
      .join('')
    const script = [
      "const form=document.getElementById('sf');",
      "const input=document.getElementById('si');",
      "form.addEventListener('submit',(e)=>{e.preventDefault();const q=input.value.trim();if(!q)return;",
      "const isUrl=/^https?:\\/\\//.test(q)||/^[\\w.-]+\\.[a-z]{2,}/i.test(q);",
      "const url=isUrl?(q.startsWith('http')?q:'https://'+q):'https://www.google.com/search?q='+encodeURIComponent(q);",
      "window.location.href=url;});",
      "document.querySelectorAll('a.quick-link,a.recent-item').forEach(a=>{",
      "a.addEventListener('click',(e)=>{e.preventDefault();window.location.href=a.getAttribute('href');});});"
    ].join('\n')
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { margin:0; padding:0; box-sizing:border-box; }
      body { font-family: -apple-system, 'Segoe UI', Roboto, sans-serif; background: #0d0d12; color: #e8e8ef; display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:100vh; }
      .nt-logo { font-size: 44px; font-weight: 800; letter-spacing:-2px; margin-bottom: 28px; background: linear-gradient(135deg,#8b7cf6,#5eead4); -webkit-background-clip:text; -webkit-text-fill-color:transparent; }
      .nt-search { display:flex; width:min(560px, 80vw); background:#17171f; border:1px solid #26262f; border-radius: 16px; overflow:hidden; margin-bottom: 36px; }
      .nt-search input { flex:1; background:transparent; border:none; outline:none; color:#e8e8ef; font-size:16px; padding: 16px 20px; }
      .nt-search button { background:#8b7cf6; color:white; border:none; padding: 0 24px; font-size:15px; font-weight:600; cursor:pointer; }
      .nt-search button:hover { background:#7a6cef; }
      .nt-section { width:min(560px, 80vw); margin-bottom: 28px; }
      .nt-section h3 { font-size:12px; text-transform:uppercase; letter-spacing:1.5px; color:#6b6b7a; margin-bottom:12px; font-weight:600; }
      .quick-links { display:grid; grid-template-columns: repeat(4, 1fr); gap:10px; }
      .quick-link { display:flex; flex-direction:column; align-items:center; gap:8px; padding:14px 8px; background:#17171f; border:1px solid #26262f; border-radius:14px; text-decoration:none; color:#e8e8ef; transition: all .15s; }
      .quick-link:hover { background:#1e1e28; border-color:#3a3a48; transform:translateY(-2px); }
      .ql-favicon { width:24px; height:24px; border-radius:6px; background:#26262f; }
      .ql-title { font-size:12px; color:#a0a0b0; text-align:center; }
      .recent-list { display:flex; flex-direction:column; gap:4px; }
      .recent-item { display:flex; flex-direction:column; gap:2px; padding:10px 14px; border-radius:10px; text-decoration:none; }
      .recent-item:hover { background:#17171f; }
      .ri-title { font-size:14px; color:#e8e8ef; }
      .ri-url { font-size:12px; color:#6b6b7a; }
      .nt-hint { margin-top: 40px; font-size:12px; color:#4a4a58; }
    </style></head><body>
      <div class="nt-logo">Island</div>
      <form class="nt-search" id="sf"><input id="si" type="text" placeholder="Search or enter address" autofocus><button type="submit">Go</button></form>
      <div class="nt-section"><h3>Quick Links</h3><div class="quick-links">${linksHtml}</div></div>
      ${recent.length ? `<div class="nt-section"><h3>Recent</h3><div class="recent-list">${recentHtml}</div></div>` : ''}
      <div class="nt-hint">Press Ctrl+T for a new tab &middot; Click the Island to manage tabs</div>
      <script>${script}<\/script>
    </body></html>`
  }

  private rebuildViews(): void {
    for (const t of this.tabs) {
      try {
        this.win.contentView.removeChildView(t.view)
      } catch {
        // not attached
      }
    }
    const active = this.activeTab
    if (active) this.win.contentView.addChildView(active.view)
    this.layout()
  }

  setActive(id: string): void {
    if (!this.tabs.some((t) => t.id === id)) return
    this.activeId = id
    this.rebuildViews()
    this.emit()
  }

  closeTab(id: string): void {
    const idx = this.tabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    const tab = this.tabs[idx]
    const info = this.list()[idx]
    this.closedStack.push({
      url: info.isNewTab ? NEW_TAB_URL : info.url,
      index: idx
    })
    if (this.closedStack.length > 20) this.closedStack.shift()

    try {
      this.win.contentView.removeChildView(tab.view)
    } catch {
      // not attached
    }
    this.tabs.splice(idx, 1)

    if (this.activeId === id) {
      const next = this.tabs[Math.min(idx, this.tabs.length - 1)]
      this.activeId = next ? next.id : null
    }
    if (this.tabs.length === 0) {
      void this.createTab()
      return
    }
    this.rebuildViews()
    this.emit()
  }

  restoreClosed(): boolean {
    const entry = this.closedStack.pop()
    if (!entry) return false
    void this.createTab(entry.url === NEW_TAB_URL ? undefined : entry.url).then((id) => {
      const from = this.tabs.findIndex((t) => t.id === id)
      if (from >= 0) {
        const [tab] = this.tabs.splice(from, 1)
        this.tabs.splice(Math.min(entry.index, this.tabs.length), 0, tab)
        this.emit()
      }
    })
    return true
  }

  reorderTab(id: string, toIndex: number): void {
    const from = this.tabs.findIndex((t) => t.id === id)
    if (from < 0) return
    const [tab] = this.tabs.splice(from, 1)
    this.tabs.splice(Math.max(0, Math.min(toIndex, this.tabs.length)), 0, tab)
    this.emit()
  }

  navigate(id: string, url: string): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) return
    tab.isNewTab = false
    tab.view.webContents.loadURL(url)
  }

  reload(id: string): void {
    this.tabs.find((t) => t.id === id)?.view.webContents.reload()
  }

  stop(id: string): void {
    this.tabs.find((t) => t.id === id)?.view.webContents.stop()
  }

  back(id: string): void {
    const wc = this.tabs.find((t) => t.id === id)?.view.webContents
    if (wc?.canGoBack()) wc.goBack()
  }

  forward(id: string): void {
    const wc = this.tabs.find((t) => t.id === id)?.view.webContents
    if (wc?.canGoForward()) wc.goForward()
  }

  getWebContents(id: string): WebContents | null {
    return this.tabs.find((t) => t.id === id)?.view.webContents ?? null
  }

  setContentInset(inset: { top: number; right: number; bottom: number; left: number }): void {
    this.contentInset = inset
    this.layout()
  }

  layout(): void {
    const active = this.activeTab
    if (!active) return
    const bounds = this.win.getContentBounds()
    active.view.setBounds({
      x: bounds.x + this.contentInset.left,
      y: bounds.y + this.contentInset.top,
      width: Math.max(0, bounds.width - this.contentInset.left - this.contentInset.right),
      height: Math.max(0, bounds.height - this.contentInset.top - this.contentInset.bottom)
    })
  }

  handleResize(): void {
    this.layout()
  }

  destroy(): void {
    for (const t of this.tabs) {
      try {
        this.win.contentView.removeChildView(t.view)
      } catch {
        // not attached
      }
    }
    this.tabs = []
    this.activeId = null
  }
}
