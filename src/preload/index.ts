import { contextBridge, ipcRenderer } from 'electron'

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

const api = {
  app: {
    info: () => ipcRenderer.invoke('app:info')
  },
  tabs: {
    list: (): Promise<{ tabs: TabInfo[]; activeId: string | null }> =>
      ipcRenderer.invoke('tabs:list'),
    create: (url?: string) => ipcRenderer.invoke('tabs:create', url),
    close: (id: string) => ipcRenderer.invoke('tabs:close', id),
    activate: (id: string) => ipcRenderer.invoke('tabs:activate', id),
    reorder: (id: string, index: number) => ipcRenderer.invoke('tabs:reorder', id, index),
    restore: () => ipcRenderer.invoke('tabs:restore'),
    onChanged: (cb: (data: { tabs: TabInfo[]; activeId: string | null }) => void) => {
      const listener = (_e: unknown, data: { tabs: TabInfo[]; activeId: string | null }) => cb(data)
      ipcRenderer.on('tabs:changed', listener)
      return () => ipcRenderer.removeListener('tabs:changed', listener)
    }
  },
  nav: {
    url: (id: string, input: string) => ipcRenderer.invoke('nav:url', id, input),
    search: (query: string) => ipcRenderer.invoke('nav:search', query),
    back: (id: string) => ipcRenderer.invoke('nav:back', id),
    forward: (id: string) => ipcRenderer.invoke('nav:forward', id),
    reload: (id: string) => ipcRenderer.invoke('nav:reload', id),
    stop: (id: string) => ipcRenderer.invoke('nav:stop', id)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings: unknown) => ipcRenderer.invoke('settings:save', settings)
  },
  bookmarks: {
    list: () => ipcRenderer.invoke('bookmarks:list'),
    add: (url: string, title: string) => ipcRenderer.invoke('bookmarks:add', url, title),
    remove: (id: string) => ipcRenderer.invoke('bookmarks:remove', id)
  },
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    clear: () => ipcRenderer.invoke('history:clear')
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    open: (path: string) => ipcRenderer.invoke('downloads:open', path),
    onChanged: (cb: (data: { downloads: unknown[] }) => void) => {
      const listener = (_e: unknown, data: { downloads: unknown[] }) => cb(data)
      ipcRenderer.on('downloads:changed', listener)
      return () => ipcRenderer.removeListener('downloads:changed', listener)
    }
  },
  find: {
    query: (id: string, text: string) => ipcRenderer.send('find:query', id, text),
    next: (id: string) => ipcRenderer.send('find:next', id),
    prev: (id: string) => ipcRenderer.send('find:prev', id),
    close: (id: string) => ipcRenderer.send('find:close', id),
    onResult: (cb: (data: { tabId: string; result: { matches: number; activeMatchOrdinal: number } }) => void) => {
      const listener = (_e: unknown, data: { tabId: string; result: { matches: number; activeMatchOrdinal: number } }) => cb(data)
      ipcRenderer.on('find:result', listener)
      return () => ipcRenderer.removeListener('find:result', listener)
    }
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    setContentInset: (inset: { top: number; right: number; bottom: number; left: number }) =>
      ipcRenderer.send('layout:setContentInset', inset)
  },
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url)
  },
  menu: {
    popup: (
      items: { id?: string; label?: string; separator?: boolean; enabled?: boolean }[],
      x: number,
      y: number
    ) => ipcRenderer.invoke('menu:popup', items, x, y),
    onAction: (cb: (data: { id?: string }) => void) => {
      const listener = (_e: unknown, data: { id?: string }) => cb(data)
      ipcRenderer.on('menu:action', listener)
      return () => ipcRenderer.removeListener('menu:action', listener)
    }
  },
  clipboard: {
    read: () => ipcRenderer.invoke('clipboard:read'),
    write: (text: string) => ipcRenderer.invoke('clipboard:write', text)
  }
}

contextBridge.exposeInMainWorld('island', api)

export type IslandAPI = typeof api
