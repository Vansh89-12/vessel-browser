# Island Browser

A premium desktop web browser built with **Electron**, featuring the **Island** — a floating,
expandable tab-management system. Real Chromium web content runs in isolated per-tab
`WebContentsView` processes (not iframes), with a fully custom, dark-first interface.

![Island Browser](https://img.shields.io/badge/Electron-45-8b7cf6) ![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6) ![Tests](https://img.shields.io/badge/tests-7%20passing-34d399)

## Features

### Island tab system
- Compact floating pill showing the **active tab's favicon, title, and host**
- **Click** to expand/collapse the tab overview; **double-click** for a new tab
- Expandable tab list with active / loading / background indicators
- **Tab switching, creation, closing, restoration** (reopen closed), and **drag-and-drop reordering**
- Configurable dock position: **bottom / top / left / right**
- Keyboard accessible (arrow keys, Enter, Delete, Escape)
- Right-click context menu (native OS menu)

### Real browsing
- Navigate to real websites (Google, YouTube, GitHub, ChatGPT, …) via Chromium
- URL **and** search input (configurable search engine: Google, DuckDuckGo, Bing, Startpage)
- Back / forward / reload / stop
- Multiple independent tabs, each with its own navigation history
- Page loading indicator, favicons, and titles
- New Tab dashboard with search, quick links, and recently visited pages
- Find in page (Ctrl+F) with match count and next/previous
- Download handling with progress, history, and open-after-complete
- Popup windows open in the default system browser
- Full keyboard shortcut set

### Data & persistence
- **Bookmarks** — add/remove, persistent, manageable from the side panel (Ctrl+D)
- **History** — automatic recording, grouped by day, searchable, clearable
- **Downloads** — progress, status, history, open completed files
- **Settings** — theme (dark/light/system), search engine, startup page, homepage,
  Island position, privacy toggles — all persisted

## Architecture

```
┌──────────────────────────────────────────────────────┐
│  BrowserWindow (native frame)                        │
│  ┌────────────────────────────────────────────────┐  │
│  │ Renderer (window webContents)                  │  │  ← toolbar, Island, side panel,
│  │  • toolbar (nav, address bar, actions)         │  │     find bar, toasts
│  │  • Island (docked strip)                       │  │
│  │  • side panel (bookmarks/history/downloads/    │  │
│  │    settings)                                   │  │
│  └────────────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────────────┐  │
│  │ WebContentsView (active tab, top layer)        │  │  ← real Chromium content
│  │  • inset to avoid all renderer UI regions      │  │
│  └────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────┘
         │  IPC (contextIsolation + preload bridge)
┌──────────────────────────────────────────────────────┐
│  Main process                                        │
│  • TabManager — WebContentsView lifecycle, nav       │
│  • Storage — atomic JSON persistence                 │
│  • Native Menu — OS-level context menus (always on top)│
│  • Downloads, favicons (net.fetch), session restore  │
└──────────────────────────────────────────────────────┘
```

### Key design decisions
- **Process separation**: each tab is a `WebContentsView` with `contextIsolation` + `sandbox`,
  so untrusted pages cannot touch Node or the privileged renderer.
- **Single source of truth**: tab state lives in the main process `TabManager`; the renderer
  is a pure view that subscribes to `tabs:changed` events. No duplicated state.
- **Secure IPC**: all renderer↔main communication goes through a `contextBridge` preload
  that exposes a minimal, typed API. The renderer has no direct Node access.
- **Insets over overlays**: Electron stacks child views *above* the window's renderer, so the
  web-content view is **inset** (via `setContentInset`) to keep every UI region clear rather
  than relying on transparency/overlay tricks that are platform-fragile.
- **Atomic storage**: settings/bookmarks/history/downloads are written to JSON with
  write-to-temp + rename, queued through a single write chain.

## Project structure

```
island-browser/
├── electron.vite.config.ts
├── tsconfig.json
├── package.json
├── src/
│   ├── main/
│   │   ├── index.ts        # app entry, window, IPC handlers, native menus
│   │   ├── tabs.ts         # TabManager — WebContentsView lifecycle & navigation
│   │   └── storage.ts      # persistent settings/bookmarks/history/downloads
│   ├── preload/
│   │   └── index.ts        # contextBridge API
│   └── renderer/
│       ├── index.html      # app shell
│       ├── styles.css      # design system (dark-first)
│       ├── app.js          # UI logic, insets, panels, shortcuts
│       └── island.js       # Island component & gestures
├── tests/
│   └── storage.test.mjs    # unit tests for URL/search logic
└── out/                    # build output (generated)
```

## Getting started

```bash
npm install
npm run dev        # start Electron in dev mode with hot reload
```

## Building

```bash
npm run build      # production build into out/
npm start          # run the built app
```

## Testing

```bash
npm test           # unit tests (node:test)
npm run typecheck  # TypeScript type checking
```

## Packaging

The app is bundled with `electron-vite`. To produce installers, add a packager:

```bash
npm install --save-dev electron-builder
npx electron-builder --dir          # unpacked app
npx electron-builder                # platform installer
```

Add a `build` section to `package.json` (appId, productName, directories) as needed.

## Known limitations

> Runtime GUI behavior could not be executed in the development sandbox (no display
> server and Electron's system libraries are unavailable without root). The build,
> type checking, and unit tests pass; interactive behavior is implemented but
> **not runtime-verified** here. Please run `npm run dev` locally to confirm.

- **Island docking**: because Electron renders child views above the window renderer,
  the Island docks in a configurable strip and the web-content view is inset to stay
  clear of it, rather than floating *over* page content. This is a deliberate
  robustness trade-off; a true overlay would require per-platform transparency.
- **Native title bar**: the window uses the OS frame so edge-resizing, snapping,
  dragging, and window controls work reliably on all platforms. The browser chrome
  below the title bar is fully custom.
- **Context menus** use the native OS menu (always on top, reliable) rather than a
  custom themed popup.
- **Left/right Island positions** size the strip to the pill's width; bottom/top are
  the most compact options.
- **Download conflicts**: files saved with an existing name may be suffixed by the OS.
- **`lastSession` startup** restores tab URLs (not full scroll/state).
