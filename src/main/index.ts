import { app, BrowserWindow, ipcMain, shell, clipboard, Menu } from 'electron'
import { join } from 'path'
import { TabManager } from './tabs'
import { Store, storage, buildSearchUrl, isUrl, normalizeUrl, type Settings } from './storage'

let mainWindow: BrowserWindow | null = null
let tabManager: TabManager | null = null

function send(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

async function pushDownloads(): Promise<void> {
  const downloads = await Store.downloads()
  send('downloads:changed', { downloads })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 320,
    title: 'Island',
    backgroundColor: '#0d0d12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  tabManager = new TabManager(mainWindow, send)

  mainWindow.loadFile(join(__dirname, '../renderer/index.html'))

  mainWindow.on('ready-to-show', () => {
    void (async () => {
      const settings = await Store.settings()
      if (settings.startupPage === 'lastSession') {
        const sessionUrls = await Store.session()
        if (sessionUrls.length > 0) {
          for (const url of sessionUrls) await tabManager!.createTab(url)
          return
        }
      }
      const tabId = await tabManager!.createTab()
      if (settings.startupPage === 'homepage') {
        tabManager!.navigate(tabId, normalizeUrl(settings.homepage))
      }
    })()
    mainWindow?.show()
  })

  mainWindow.on('resize', () => tabManager?.handleResize())
  mainWindow.on('closed', () => {
    void (async () => {
      const tabs = tabManager?.list() ?? []
      const urls = tabs
        .filter((t) => !t.isNewTab && (t.url.startsWith('http://') || t.url.startsWith('https://')))
        .map((t) => t.url)
      await Store.saveSession(urls)
    })()
    tabManager?.destroy()
    mainWindow = null
    tabManager = null
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault())
}

app.whenReady().then(() => {
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  registerIpc()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void storage.flush()
})

function registerIpc(): void {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    name: app.getName()
  }))

  ipcMain.handle('tabs:list', () => ({
    tabs: tabManager?.list() ?? [],
    activeId: tabManager?.getActiveId() ?? null
  }))
  ipcMain.handle('tabs:create', (_e, url?: string) => tabManager?.createTab(url) ?? null)
  ipcMain.handle('tabs:close', (_e, id: string) => tabManager?.closeTab(id))
  ipcMain.handle('tabs:activate', (_e, id: string) => tabManager?.setActive(id))
  ipcMain.handle('tabs:reorder', (_e, id: string, index: number) =>
    tabManager?.reorderTab(id, index)
  )
  ipcMain.handle('tabs:restore', () => tabManager?.restoreClosed() ?? false)

  ipcMain.handle('nav:url', async (_e, id: string, input: string) => {
    const settings = await Store.settings()
    const target = isUrl(input) ? normalizeUrl(input) : buildSearchUrl(settings.searchEngine, input)
    tabManager?.navigate(id, target)
  })
  ipcMain.handle('nav:search', async (_e, query: string) => {
    const settings = await Store.settings()
    return tabManager?.createTab(buildSearchUrl(settings.searchEngine, query))
  })
  ipcMain.handle('nav:back', (_e, id: string) => tabManager?.back(id))
  ipcMain.handle('nav:forward', (_e, id: string) => tabManager?.forward(id))
  ipcMain.handle('nav:reload', (_e, id: string) => tabManager?.reload(id))
  ipcMain.handle('nav:stop', (_e, id: string) => tabManager?.stop(id))

  ipcMain.handle('settings:get', () => Store.settings())
  ipcMain.handle('settings:save', (_e, settings: Settings) => Store.saveSettings(settings))

  ipcMain.handle('bookmarks:list', () => Store.bookmarks())
  ipcMain.handle('bookmarks:add', (_e, url: string, title: string) =>
    Store.addBookmark(url, title)
  )
  ipcMain.handle('bookmarks:remove', (_e, id: string) => Store.removeBookmark(id))

  ipcMain.handle('history:list', () => Store.history())
  ipcMain.handle('history:clear', () => Store.clearHistory())

  ipcMain.handle('downloads:list', () => Store.downloads())
  ipcMain.handle('downloads:open', async (_e, filePath: string) => {
    await shell.openPath(filePath)
  })
  ipcMain.handle('downloads:openFolder', async (_e, filePath: string) => {
    await shell.openPath(filePath)
  })

  ipcMain.on('layout:setContentInset', (_e, inset: { top: number; right: number; bottom: number; left: number }) => {
    tabManager?.setContentInset(inset)
  })

  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())

  ipcMain.handle(
    'menu:popup',
    (_e, items: { id?: string; label?: string; separator?: boolean; enabled?: boolean }[], x: number, y: number) => {
      const template = items.map((item) => {
        if (item.separator) return { type: 'separator' as const }
        return {
          label: item.label ?? '',
          enabled: item.enabled ?? true,
          click: () => send('menu:action', { id: item.id })
        }
      })
      const menu = Menu.buildFromTemplate(template)
      menu.popup({ window: mainWindow ?? undefined, x: Math.round(x), y: Math.round(y) })
    }
  )

  ipcMain.handle('shell:openExternal', (_e, url: string) => shell.openExternal(url))
  ipcMain.handle('clipboard:read', () => clipboard.readText())
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text))

  ipcMain.on('find:query', (_e, id: string, text: string) => {
    const wc = tabManager?.getWebContents(id)
    if (!wc) return
    if (!text) {
      wc.stopFindInPage('clearSelection')
      return
    }
    wc.findInPage(text, { findNext: false })
  })

  ipcMain.on('find:next', (_e, id: string) => {
    tabManager?.getWebContents(id)?.findInPage('', { findNext: true })
  })

  ipcMain.on('find:prev', (_e, id: string) => {
    tabManager?.getWebContents(id)?.findInPage('', { findNext: true, forward: false })
  })

  ipcMain.on('find:close', (_e, id: string) => {
    tabManager?.getWebContents(id)?.stopFindInPage('clearSelection')
  })
}
