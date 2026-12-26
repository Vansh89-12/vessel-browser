const ICON_CLOSE = '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
const ICON_PLUS = '<svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
const ICON_RESTORE = '<svg viewBox="0 0 20 20"><path d="M4 10a6 6 0 1 0 1.76-4.24M4 3v4h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'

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

export class Island {
  constructor(root, api, callbacks) {
    this.root = root
    this.api = api
    this.cb = callbacks
    this.tabs = []
    this.activeId = null
    this.open = false
    this.position = 'bottom'
    this.drag = null
    this.pressTimer = null
    this.suppressClick = false
    this._build()
    this._bindGestures()
  }

  _build() {
    this.root.innerHTML = `
      <div class="island" id="island">
        <div class="island-panel" id="islandPanel" role="dialog" aria-label="Tab overview">
          <div class="island-panel-header">
            <h3>Tabs</h3>
            <div class="island-panel-actions">
              <button class="tb-btn" id="islandRestore" title="Reopen closed tab (Ctrl+Shift+T)">${ICON_RESTORE}</button>
            </div>
          </div>
          <div class="island-tabs" id="islandTabs"></div>
          <div class="island-panel-footer">
            <button class="island-footer-btn primary" id="islandNewTab">${ICON_PLUS} New Tab</button>
          </div>
        </div>
        <div class="island-pill" id="islandPill" role="button" tabindex="0" aria-label="Island tab manager" aria-expanded="false">
          <span class="island-favicon" id="islandFavicon"><span class="island-glyph">i</span></span>
          <span class="island-identity">
            <span class="island-title" id="islandTitle">New Tab</span>
            <span class="island-subtitle" id="islandSubtitle">island</span>
          </span>
          <span class="island-badge" id="islandBadge">1</span>
          <span class="island-spinner hidden" id="islandSpinner"></span>
        </div>
      </div>
    `
    this.el = this.root.querySelector('#island')
    this.pill = this.root.querySelector('#islandPill')
    this.panel = this.root.querySelector('#islandPanel')
    this.tabsEl = this.root.querySelector('#islandTabs')
    this.favEl = this.root.querySelector('#islandFavicon')
    this.titleEl = this.root.querySelector('#islandTitle')
    this.subtitleEl = this.root.querySelector('#islandSubtitle')
    this.badgeEl = this.root.querySelector('#islandBadge')
    this.spinnerEl = this.root.querySelector('#islandSpinner')

    this.root.querySelector('#islandNewTab').addEventListener('click', () => {
      this.close()
      this.cb.onNewTab()
    })
    this.root.querySelector('#islandRestore').addEventListener('click', () => {
      this.cb.onRestore()
    })
  }

  _bindGestures() {
    let downX = 0
    let downY = 0
    let downTime = 0
    let moved = false

    this.pill.addEventListener('pointerdown', (e) => {
      downX = e.clientX
      downY = e.clientY
      downTime = Date.now()
      moved = false
      this.drag = { startX: e.clientX, startY: e.clientY, moved: false }
      this.pill.setPointerCapture(e.pointerId)
    })

    this.pill.addEventListener('pointermove', (e) => {
      if (!this.drag) return
      const dx = e.clientX - this.drag.startX
      const dy = e.clientY - this.drag.startY
      if (!this.drag.moved && Math.hypot(dx, dy) > 8) {
        this.drag.moved = true
        moved = true
      }
    })

    this.pill.addEventListener('pointerup', (e) => {
      const dt = Date.now() - downTime
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY)
      this.drag = null
      if (moved || dist > 8) {
        this.suppressClick = true
        setTimeout(() => (this.suppressClick = false), 50)
        return
      }
      if (dt < 280 && dist < 8) {
        this.toggle()
      }
    })

    this.pill.addEventListener('dblclick', (e) => {
      e.preventDefault()
      this.close()
      this.cb.onNewTab()
    })

    this.pill.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        this.toggle()
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        if (!this.open) this.openPanel()
        this._moveFocus(e.key === 'ArrowDown' ? 1 : -1)
      }
      if (e.key === 'Escape') this.close()
    })

    this.pill.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.cb.onContextMenu(e.clientX, e.clientY, this.tabs, this.activeId)
    })

    document.addEventListener('pointerdown', (e) => {
      if (this.open && !this.el.contains(e.target)) this.close()
    })
  }

  _moveFocus(dir) {
    const items = [...this.tabsEl.querySelectorAll('.island-tab')]
    if (!items.length) return
    const current = items.findIndex((el) => el === document.activeElement)
    const next = items[Math.max(0, Math.min(items.length - 1, (current < 0 ? 0 : current) + dir))]
    next?.focus()
  }

  toggle() {
    this.open ? this.close() : this.openPanel()
  }

  openPanel() {
    this.open = true
    this.el.classList.add('open')
    this.pill.setAttribute('aria-expanded', 'true')
    this.renderTabs()
    this.cb.onLayoutChange?.()
  }

  close() {
    if (!this.open) return
    this.open = false
    this.el.classList.remove('open')
    this.pill.setAttribute('aria-expanded', 'false')
    this.cb.onLayoutChange?.()
  }

  setPosition(pos) {
    this.position = pos
    this.root.className = `pos-${pos}`
    this.cb.onLayoutChange?.()
  }

  update(state) {
    this.tabs = state.tabs
    this.activeId = state.activeId
    const active = this.tabs.find((t) => t.id === this.activeId)

    if (active) {
      this.titleEl.textContent = active.title
      this.subtitleEl.textContent = active.isNewTab ? 'island://newtab' : hostOf(active.url)
      if (active.favicon) {
        this.favEl.innerHTML = `<img src="${esc(active.favicon)}" alt="" />`
      } else {
        this.favEl.innerHTML = '<span class="island-glyph">i</span>'
      }
      this.spinnerEl.classList.toggle('hidden', !active.loading)
    }
    this.badgeEl.textContent = String(this.tabs.length)
    this.badgeEl.classList.toggle('hidden', this.tabs.length <= 1)
    if (this.open) {
      this.renderTabs()
      this.cb.onLayoutChange?.()
    }
  }

  renderTabs() {
    this.tabsEl.innerHTML = this.tabs
      .map((t) => {
        const fav = t.favicon
          ? `<img src="${esc(t.favicon)}" alt="" />`
          : esc((t.title || '?').charAt(0).toUpperCase())
        return `
        <div class="island-tab ${t.id === this.activeId ? 'active' : ''}" data-id="${t.id}" draggable="true" tabindex="0" role="option" aria-selected="${t.id === this.activeId}">
          <span class="it-favicon">${fav}</span>
          <span class="it-identity">
            <span class="it-title">${esc(t.title)}</span>
            <span class="it-url">${esc(t.isNewTab ? 'New Tab' : hostOf(t.url))}</span>
          </span>
          <span class="it-status">${t.loading ? '<span class="island-spinner"></span>' : ''}</span>
          <button class="it-close" data-close="${t.id}" title="Close tab" aria-label="Close tab">${ICON_CLOSE}</button>
        </div>`
      })
      .join('')

    this.tabsEl.querySelectorAll('.island-tab').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.it-close')) return
        this.close()
        this.cb.onActivate(el.dataset.id)
      })
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          this.close()
          this.cb.onActivate(el.dataset.id)
        }
        if (e.key === 'Delete') {
          this.cb.onClose(el.dataset.id)
          this.renderTabs()
        }
      })
      el.addEventListener('dragstart', (e) => {
        el.classList.add('dragging')
        e.dataTransfer.setData('text/plain', el.dataset.id)
        e.dataTransfer.effectAllowed = 'move'
      })
      el.addEventListener('dragend', () => el.classList.remove('dragging'))
      el.addEventListener('dragover', (e) => {
        e.preventDefault()
        el.classList.add('drag-over')
      })
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'))
      el.addEventListener('drop', (e) => {
        e.preventDefault()
        el.classList.remove('drag-over')
        const id = e.dataTransfer.getData('text/plain')
        const toIndex = this.tabs.findIndex((t) => t.id === el.dataset.id)
        if (id && id !== el.dataset.id) this.cb.onReorder(id, toIndex)
      })
    })

    this.tabsEl.querySelectorAll('.it-close').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        this.cb.onClose(btn.dataset.close)
      })
    })
  }
}
