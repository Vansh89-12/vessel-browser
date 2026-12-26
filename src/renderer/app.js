import { Island } from './island.js'

const $ = (sel) => document.querySelector(sel)
const api = window.island

const state = {
  tabs: [],
  activeId: null,
  settings: null,
  bookmarks: [],
  currentPanel: null,
  findOpen: false
}

const els = {
  toolbar: $('#toolbar'),
  urlInput: $('#urlInput'),
  addressBar: $('#addressBar'),
  btnBack: $('#btnBack'),
  btnForward: $('#btnForward'),
  btnReload: $('#btnReload'),
  btnBookmark: $('#btnBookmark'),
  btnNewTab: $('#btnNewTab'),
  btnMenu: $('#btnMenu'),
  loadingBar: $('#loadingBar'),
  loadingBarFill: $('#loadingBarFill'),
  islandRoot: $('#islandRoot'),
  sidePanel: $('#sidePanel'),
  panelTitle: $('#panelTitle'),
  panelBody: $('#panelBody'),
  panelClose: $('#panelClose'),
  findBar: $('#findBar'),
  findInput: $('#findInput'),
  findCount: $('#findCount'),
  toastRoot: $('#toastRoot')
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function activeTab() {
  return state.tabs.find((t) => t.id === state.activeId)
}

function toast(message, ms = 2200) {
  const el = document.createElement('div')
  el.className = 'toast'
  el.textContent = message
  els.toastRoot.appendChild(el)
  setTimeout(() => {
    el.classList.add('leaving')
    setTimeout(() => el.remove(), 200)
  }, ms)
}

/* ============ Layout insets (keep web content clear of all UI) ============ */

let insetRaf = 0
function scheduleInsetUpdate() {
  cancelAnimationFrame(insetRaf)
  insetRaf = requestAnimationFrame(updateContentInset)
}

function updateContentInset() {
  const toolbarH = els.toolbar.offsetHeight
  let top = toolbarH
  let right = 0
  let bottom = 0
  let left = 0
  const pos = state.settings?.islandPosition ?? 'bottom'
  const island = els.islandRoot
  if (pos === 'bottom') bottom = island.offsetHeight
  else if (pos === 'top') top += island.offsetHeight
  else if (pos === 'left') left = island.offsetWidth
  else if (pos === 'right') right += island.offsetWidth

  if (state.currentPanel) right += els.sidePanel.offsetWidth
  if (state.findOpen) top += els.findBar.offsetHeight + 8

  api.window.setContentInset({ top, right, bottom, left })
}

window.addEventListener('resize', scheduleInsetUpdate)

/* ============ Toolbar ============ */

function updateToolbar() {
  const tab = activeTab()
  const has = !!tab
  els.btnBack.disabled = !has || !tab.canGoBack
  els.btnForward.disabled = !has || !tab.canGoForward
  els.btnReload.classList.toggle('loading', has && tab.loading)

  if (document.activeElement !== els.urlInput) {
    els.urlInput.value = !has || tab.isNewTab ? '' : tab.url
  }
  els.addressBar.classList.toggle('is-search', has && tab.isNewTab)
  els.addressBar.classList.toggle('insecure', has && !tab.isNewTab && !tab.url.startsWith('https://'))

  const bookmarked = has && state.bookmarks.some((b) => b.url === tab.url)
  els.btnBookmark.classList.toggle('bookmarked', bookmarked)

  if (has && tab.loading) {
    els.loadingBar.classList.add('active')
    els.loadingBarFill.style.width = '30%'
    requestAnimationFrame(() => {
      els.loadingBarFill.style.width = '75%'
    })
  } else {
    els.loadingBarFill.style.width = '100%'
    setTimeout(() => {
      els.loadingBar.classList.remove('active')
      els.loadingBarFill.style.width = '0%'
    }, 250)
  }
}

els.urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const tab = activeTab()
    const value = els.urlInput.value.trim()
    if (!tab || !value) return
    els.urlInput.blur()
    api.nav.url(tab.id, value)
  }
  if (e.key === 'Escape') {
    els.urlInput.blur()
    updateToolbar()
  }
})
els.urlInput.addEventListener('focus', () => els.urlInput.select())

els.btnBack.addEventListener('click', () => state.activeId && api.nav.back(state.activeId))
els.btnForward.addEventListener('click', () => state.activeId && api.nav.forward(state.activeId))
els.btnReload.addEventListener('click', () => {
  const tab = activeTab()
  if (!tab) return
  tab.loading ? api.nav.stop(tab.id) : api.nav.reload(tab.id)
})
els.btnNewTab.addEventListener('click', () => api.tabs.create())

els.btnBookmark.addEventListener('click', async () => {
  const tab = activeTab()
  if (!tab || tab.isNewTab) return
  const existing = state.bookmarks.find((b) => b.url === tab.url)
  if (existing) {
    state.bookmarks = await api.bookmarks.remove(existing.id)
    toast('Bookmark removed')
  } else {
    state.bookmarks = await api.bookmarks.add(tab.url, tab.title)
    toast('Bookmark added')
  }
  updateToolbar()
})



/* ============ Native context menus ============ */

const menuActions = new Map()

function showMenu(x, y, items) {
  menuActions.clear()
  const template = items.map((item) => {
    if (item.separator) return { separator: true }
    menuActions.set(item.action, item.onClick)
    return { id: item.action, label: item.label, enabled: item.enabled }
  })
  api.menu.popup(template, x, y)
}

api.menu.onAction(({ id }) => {
  if (id) menuActions.get(id)?.()
})

function windowMenuItems() {
  return [
    { label: 'New Tab', action: 'newtab', onClick: () => api.tabs.create() },
    { label: 'Bookmarks', action: 'bookmarks', onClick: () => openPanel('bookmarks') },
    { label: 'History', action: 'history', onClick: () => openPanel('history') },
    { label: 'Downloads', action: 'downloads', onClick: () => openPanel('downloads') },
    { separator: true },
    { label: 'Find in Page', action: 'find', onClick: () => openFind() },
    { label: 'Settings', action: 'settings', onClick: () => openPanel('settings') },
    { separator: true },
    { label: 'Reopen Closed Tab', action: 'restore', onClick: () => api.tabs.restore() }
  ]
}

els.btnMenu.addEventListener('click', (e) => {
  const r = els.btnMenu.getBoundingClientRect()
  showMenu(r.left, r.bottom + 4, windowMenuItems())
})

/* ============ Island ============ */

const island = new Island(els.islandRoot, api, {
  onNewTab: () => api.tabs.create(),
  onActivate: (id) => api.tabs.activate(id),
  onClose: (id) => api.tabs.close(id),
  onRestore: () => api.tabs.restore(),
  onReorder: (id, index) => api.tabs.reorder(id, index),
  onLayoutChange: () => scheduleInsetUpdate(),
  onContextMenu: (x, y, tabs, activeId) => {
    const tab = tabs.find((t) => t.id === activeId)
    const items = [
      { label: 'New Tab', action: 'newtab', onClick: () => api.tabs.create() },
      { label: 'Reopen Closed Tab', action: 'restore', onClick: () => api.tabs.restore() },
      { separator: true }
    ]
    if (tab) {
      items.push(
        { label: 'Reload', action: 'reload', onClick: () => api.nav.reload(tab.id) },
        {
          label: 'Duplicate Tab',
          action: 'duplicate',
          onClick: () => api.tabs.create(tab.isNewTab ? undefined : tab.url)
        },
        { label: 'Close Tab', action: 'close', onClick: () => api.tabs.close(tab.id) }
      )
    }
    showMenu(x, y, items)
  }
})

/* ============ Side panel ============ */

function openPanel(name) {
  state.currentPanel = name
  els.sidePanel.classList.remove('hidden')
  requestAnimationFrame(() => els.sidePanel.classList.add('open'))
  renderPanel()
  scheduleInsetUpdate()
}

function closePanel() {
  els.sidePanel.classList.remove('open')
  state.currentPanel = null
  setTimeout(() => els.sidePanel.classList.add('hidden'), 220)
  scheduleInsetUpdate()
}

els.panelClose.addEventListener('click', closePanel)

const ICON_BOOKMARK = '<svg viewBox="0 0 24 24"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>'
const ICON_HISTORY = '<svg viewBox="0 0 24 24"><path d="M12 8v5l3 2M12 21a9 9 0 1 1 9-9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M3 4v4h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'

async function renderPanel() {
  const name = state.currentPanel
  if (!name) return
  const titles = { bookmarks: 'Bookmarks', history: 'History', downloads: 'Downloads', settings: 'Settings' }
  els.panelTitle.textContent = titles[name]
  if (name === 'bookmarks') return renderBookmarks()
  if (name === 'history') return renderHistory()
  if (name === 'downloads') return renderDownloads()
  if (name === 'settings') return renderSettings()
}

function emptyState(icon, text) {
  return `<div class="panel-empty">${icon}<p>${esc(text)}</p></div>`
}

async function renderBookmarks() {
  state.bookmarks = await api.bookmarks.list()
  if (!state.bookmarks.length) {
    els.panelBody.innerHTML = emptyState(ICON_BOOKMARK, 'No bookmarks yet. Press Ctrl+D to bookmark the current page.')
    return
  }
  els.panelBody.innerHTML = `<div class="panel-list">${state.bookmarks
    .map(
      (b) => `
    <div class="panel-item" data-url="${esc(b.url)}">
      <span class="pi-icon">${esc((b.title || '?').charAt(0).toUpperCase())}</span>
      <span class="pi-identity">
        <span class="pi-title">${esc(b.title)}</span>
        <span class="pi-url">${esc(hostOf(b.url))}</span>
      </span>
      <button class="pi-action danger" data-remove="${b.id}" title="Remove">
        <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
      </button>
    </div>`
    )
    .join('')}</div>`
  els.panelBody.querySelectorAll('.panel-item').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-remove]')) return
      api.tabs.create(el.dataset.url)
      closePanel()
    })
  })
  els.panelBody.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      state.bookmarks = await api.bookmarks.remove(btn.dataset.remove)
      renderBookmarks()
      updateToolbar()
    })
  })
}

async function renderHistory() {
  const history = await api.history.list()
  if (!history.length) {
    els.panelBody.innerHTML = emptyState(ICON_HISTORY, 'No history yet. Pages you visit will appear here.')
    return
  }
  const groups = {}
  for (const h of history) {
    const d = new Date(h.visitedAt)
    const key = d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
    ;(groups[key] ||= []).push(h)
  }
  els.panelBody.innerHTML =
    Object.entries(groups)
      .map(
        ([day, entries]) => `
    <div class="panel-section-title">${esc(day)}</div>
    <div class="panel-list">
      ${entries
        .map(
          (h) => `
        <div class="panel-item" data-url="${esc(h.url)}">
          <span class="pi-icon">${esc((h.title || '?').charAt(0).toUpperCase())}</span>
          <span class="pi-identity">
            <span class="pi-title">${esc(h.title)}</span>
            <span class="pi-url">${esc(hostOf(h.url))} · ${new Date(h.visitedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </span>
        </div>`
        )
        .join('')}
    </div>`
      )
      .join('') +
    `<div style="padding:12px"><button class="island-footer-btn" id="clearHistory" style="width:100%">Clear History</button></div>`
  els.panelBody.querySelectorAll('.panel-item').forEach((el) => {
    el.addEventListener('click', () => {
      api.tabs.create(el.dataset.url)
      closePanel()
    })
  })
  els.panelBody.querySelector('#clearHistory')?.addEventListener('click', async () => {
    await api.history.clear()
    renderHistory()
    toast('History cleared')
  })
}

async function renderDownloads() {
  const downloads = await api.downloads.list()
  if (!downloads.length) {
    els.panelBody.innerHTML = emptyState(ICON_DOWNLOAD, 'No downloads yet.')
    return
  }
  els.panelBody.innerHTML = `<div class="panel-list">${downloads
    .map((d) => {
      const pct = d.totalBytes > 0 ? Math.round((d.receivedBytes / d.totalBytes) * 100) : 0
      const status =
        d.state === 'completed'
          ? 'Done'
          : d.state === 'progressing'
            ? `${pct}%`
            : d.state === 'cancelled'
              ? 'Cancelled'
              : 'Interrupted'
      const size =
        d.totalBytes > 0
          ? ` · ${(d.receivedBytes / 1048576).toFixed(1)} / ${(d.totalBytes / 1048576).toFixed(1)} MB`
          : ''
      return `
      <div class="panel-item" data-path="${esc(d.filePath)}">
        <span class="pi-icon">${ICON_DOWNLOAD}</span>
        <span class="pi-identity">
          <span class="pi-title">${esc(d.fileName)}</span>
          <span class="pi-url">${status}${size}</span>
        </span>
        ${d.state === 'completed' ? '<span class="pi-action" title="Open"><svg viewBox="0 0 20 20"><path d="M7.5 4l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' : ''}
      </div>`
    })
    .join('')}</div>`
  els.panelBody.querySelectorAll('.panel-item').forEach((el) => {
    el.addEventListener('click', () => {
      if (el.querySelector('.pi-action')) api.downloads.open(el.dataset.path)
    })
  })
}

async function renderSettings() {
  state.settings = await api.settings.get()
  const s = state.settings
  els.panelBody.innerHTML = `
    <div class="settings-group">
      <h3>Appearance</h3>
      <div class="setting-row">
        <label>Theme</label>
        <div class="seg-control" id="setTheme">
          ${['dark', 'light', 'system'].map((t) => `<button data-value="${t}" class="${s.theme === t ? 'selected' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="settings-group">
      <h3>Browser</h3>
      <div class="setting-row">
        <label>Search engine</label>
        <select class="select-input" id="setSearch">
          ${['google', 'duckduckgo', 'bing', 'startpage'].map((e) => `<option value="${e}" ${s.searchEngine === e ? 'selected' : ''}>${e[0].toUpperCase() + e.slice(1)}</option>`).join('')}
        </select>
      </div>
      <div class="setting-row">
        <label>Startup page</label>
        <select class="select-input" id="setStartup">
          ${['newtab', 'homepage', 'lastSession'].map((e) => `<option value="${e}" ${s.startupPage === e ? 'selected' : ''}>${e === 'newtab' ? 'New Tab' : e === 'homepage' ? 'Homepage' : 'Last Session'}</option>`).join('')}
        </select>
      </div>
      <div class="setting-row">
        <div><label>Homepage</label><div class="setting-hint">Used when startup page is Homepage</div></div>
        <input class="text-input" id="setHomepage" value="${esc(s.homepage)}" />
      </div>
    </div>
    <div class="settings-group">
      <h3>Island</h3>
      <div class="setting-row">
        <label>Position</label>
        <div class="seg-control" id="setIslandPos">
          ${['bottom', 'top', 'left', 'right'].map((p) => `<button data-value="${p}" class="${s.islandPosition === p ? 'selected' : ''}">${p[0].toUpperCase() + p.slice(1)}</button>`).join('')}
        </div>
      </div>
      <div class="setting-row">
        <label>Hover delay (ms)</label>
        <input class="text-input" id="setHoverDelay" type="number" min="0" max="2000" step="50" value="${s.islandHoverDelay}" style="width:90px" />
      </div>
    </div>
    <div class="settings-group">
      <h3>Privacy</h3>
      <div class="setting-row">
        <div><label>Save history</label><div class="setting-hint">Record visited pages</div></div>
        <div class="toggle ${s.saveHistory ? 'on' : ''}" id="setSaveHistory"></div>
      </div>
      <div class="setting-row">
        <div><label>Block popups</label><div class="setting-hint">Open popups in the default browser</div></div>
        <div class="toggle ${s.blockPopups ? 'on' : ''}" id="setBlockPopups"></div>
      </div>
    </div>
  `

  const save = () => api.settings.save(state.settings).then(() => applySettings())

  els.panelBody.querySelectorAll('#setTheme button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.theme = btn.dataset.value
      els.panelBody.querySelectorAll('#setTheme button').forEach((b) => b.classList.toggle('selected', b === btn))
      save()
    })
  })
  els.panelBody.querySelector('#setSearch').addEventListener('change', (e) => {
    state.settings.searchEngine = e.target.value
    save()
  })
  els.panelBody.querySelector('#setStartup').addEventListener('change', (e) => {
    state.settings.startupPage = e.target.value
    save()
  })
  els.panelBody.querySelector('#setHomepage').addEventListener('change', (e) => {
    state.settings.homepage = e.target.value
    save()
  })
  els.panelBody.querySelectorAll('#setIslandPos button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.islandPosition = btn.dataset.value
      els.panelBody.querySelectorAll('#setIslandPos button').forEach((b) => b.classList.toggle('selected', b === btn))
      island.setPosition(btn.dataset.value)
      save()
    })
  })
  els.panelBody.querySelector('#setHoverDelay').addEventListener('change', (e) => {
    state.settings.islandHoverDelay = Number(e.target.value) || 250
    save()
  })
  const bindToggle = (id, key) => {
    els.panelBody.querySelector(id).addEventListener('click', (e) => {
      state.settings[key] = !state.settings[key]
      e.currentTarget.classList.toggle('on', state.settings[key])
      save()
    })
  }
  bindToggle('#setSaveHistory', 'saveHistory')
  bindToggle('#setBlockPopups', 'blockPopups')
}

function applySettings() {
  if (!state.settings) return
  const theme = state.settings.theme
  const resolved =
    theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : theme
  document.documentElement.dataset.theme = resolved
  island.setPosition(state.settings.islandPosition)
  scheduleInsetUpdate()
}

/* ============ Find in page ============ */

function openFind() {
  state.findOpen = true
  els.findBar.classList.remove('hidden')
  els.findInput.focus()
  els.findInput.select()
  scheduleInsetUpdate()
}

function closeFind() {
  state.findOpen = false
  els.findBar.classList.add('hidden')
  if (state.activeId) api.find.close(state.activeId)
  els.findCount.textContent = ''
  scheduleInsetUpdate()
}

els.findInput.addEventListener('input', () => {
  if (state.activeId) api.find.query(state.activeId, els.findInput.value)
})
els.findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    e.shiftKey ? api.find.prev(state.activeId) : api.find.next(state.activeId)
  }
  if (e.key === 'Escape') closeFind()
})
$('#findNext').addEventListener('click', () => api.find.next(state.activeId))
$('#findPrev').addEventListener('click', () => api.find.prev(state.activeId))
$('#findClose').addEventListener('click', closeFind)

/* ============ Keyboard shortcuts ============ */

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.key === 't') {
    e.preventDefault()
    api.tabs.create()
  } else if (mod && e.key === 'w') {
    e.preventDefault()
    if (state.activeId) api.tabs.close(state.activeId)
  } else if (mod && e.shiftKey && e.key === 'T') {
    e.preventDefault()
    api.tabs.restore()
  } else if (mod && e.key === 'l') {
    e.preventDefault()
    els.urlInput.focus()
  } else if (mod && e.key === 'd') {
    e.preventDefault()
    els.btnBookmark.click()
  } else if (mod && e.key === 'r') {
    e.preventDefault()
    els.btnReload.click()
  } else if (mod && e.key === 'Tab') {
    e.preventDefault()
    cycleTab(e.shiftKey ? -1 : 1)
  } else if (mod && ['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(e.key)) {
    e.preventDefault()
    const idx = Number(e.key) - 1
    state.tabs[idx] && api.tabs.activate(state.tabs[idx].id)
  } else if (mod && e.key === 'f') {
    e.preventDefault()
    openFind()
  } else if (e.key === 'F3') {
    e.preventDefault()
    openFind()
  } else if (e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault()
    state.activeId && api.nav.back(state.activeId)
  } else if (e.altKey && e.key === 'ArrowRight') {
    e.preventDefault()
    state.activeId && api.nav.forward(state.activeId)
  } else if (e.key === 'Escape') {
    if (state.findOpen) closeFind()
    else if (state.currentPanel) closePanel()
    else island.close()
  }
})

function cycleTab(dir) {
  if (state.tabs.length < 2) return
  const idx = state.tabs.findIndex((t) => t.id === state.activeId)
  const next = state.tabs[(idx + dir + state.tabs.length) % state.tabs.length]
  api.tabs.activate(next.id)
}

/* ============ IPC subscriptions ============ */

api.tabs.onChanged((data) => {
  state.tabs = data.tabs
  state.activeId = data.activeId
  island.update({ tabs: state.tabs, activeId: state.activeId })
  updateToolbar()
})

api.downloads.onChanged(() => {
  if (state.currentPanel === 'downloads') renderDownloads()
})

api.find.onResult(({ tabId, result }) => {
  if (tabId !== state.activeId) return
  els.findCount.textContent = result.matches
    ? `${result.activeMatchOrdinal} of ${result.matches}`
    : 'No results'
})

/* ============ Init ============ */

async function init() {
  state.settings = await api.settings.get()
  state.bookmarks = await api.bookmarks.list()
  applySettings()

  const { tabs, activeId } = await api.tabs.list()
  state.tabs = tabs
  state.activeId = activeId
  island.update({ tabs, activeId })
  updateToolbar()
  updateContentInset()

  const info = await api.app.info()
  document.title = `Island ${info.version}`
}

init()
