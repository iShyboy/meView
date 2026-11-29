# meView: handoff brief for Claude Code

Repo: https://github.com/iShyboy/meView
Work on branch: `test-comic-features` (starts from `upgrade-deps`, Electron 45). Never touch `master`.

Goal: turn meView into a comfortable hobbyist comic reader (Honeyview/BandiView style). No professional features (no ICC, RAW, conversion, file associations, Explorer thumbnails; the user uses SageThumbs).

Working rules from the user:
- Review each topic with the user before writing code. Topics 1 and 2 below are already agreed; 3 and 4 are not yet designed.
- Keep PDF and EPUB out of scope.
- Update CI actions in `.github/workflows/release.yml` to current versions (fixes the GitHub Node 20 warning). One-line level change.

## Existing code facts (from the repo)

- Build: Babel to `app/js`, Electron app, `app/src/main.js` (main process), `Window.js` / `Viewer.js` (renderer).
- `MediaDirectory.openZip` reads the whole zip with AdmZip and builds base64 data URIs. This is why big archives fail. Replace it.
- `MediaList` keeps `files[]` of `MediaFile`; `name` is the relative path inside the folder/archive, so grouping by folder needs no engine change.
- `MediaFile.element` creates `Image` / `video` with `src = path`.
- `MediaList.random()` calls `this.goTo(...)` but the method is `goto` (existing bug). `get last()` has an unreachable `else if`. Fix while touching the file.
- Settings use a custom `Settings.js` (electron-settings v2-compatible file). Defaults live in `app/config.json`.
- i18n: `app/locales/en.json` and `de.json`; add every new string to both.
- Lint style: double quotes, no semicolons, `.eslintrc` present.

## Topic 1: formats and big files

Formats: CBZ/ZIP, CBR/RAR (incl. RAR5), CB7/7Z, CBT/TAR. Images and videos inside open as they do today.

Engine (decided): bundle the official 7-Zip CLI and use it for every format.
- Windows x64/arm64: `7z.exe`. Linux x64/arm64: statically linked `7zzs`.
- Put the binary outside the asar (electron-builder `asarUnpack` / `extraResources`), with execute permission. Must work in AppImage and `.deb`.
- Open: list entries only (`7z l -slt`), no extraction.
- Show: extract one entry to stdout/memory on demand (`7z e -so`).
- Fallbacks: (1) bundled binary missing or failing, then system `7zz` / `7z`; (2) ZIP/CBZ keeps a built-in reader (yauzl) so it works with no 7-Zip; (3) if nothing is found for RAR/7Z, show a clear message ("install 7-Zip / p7zip-full").
- Download the 7-Zip binaries in the GitHub Actions build (the planning chat had no network). Verify on Linux for real.
- Backup plan only if 7-Zip fails on Linux: dedicated libraries for RAR/TAR, no 7Z on Linux.

Delivery to the viewer: serve archive entries through an internal protocol (e.g. `protocol.handle("meview-archive", ...)`) that reads from the cache. It must support HTTP Range requests so videos from archives can seek.

Memory cache:
- LRU of extracted items, default 2 GB, setting range about 256 MB to 4 GB ("Cache memory size" in settings).
- Keeps recently viewed items (a 200 MB video must stay cached when going back a few pages).
- Prefetch the next item(s) in the background (reuse `PRELOADRANGE`).
- Solid RAR/7Z archives are slow to extract from the middle, so the cache matters most there.
- Single extraction queue (one job at a time per archive), shared with thumbnail jobs. The page being viewed has the highest priority.

Acceptance: a 3.7 GB CBR/7Z opens immediately (file list only); paging back through cached items does not re-extract; videos in archives play and seek.

## Topic 2: thumbnail side panel and folder sections

Decided: "Option A" from the mockups: sections by default, tree view as a settings toggle.

Panel behaviour:
- Opens/closes with a titlebar icon (like the Claude desktop app) and the `T` shortcut; remembers open/closed state.
- Current page highlighted and kept scrolled into view.
- Videos: small play badge with duration; thumbnail is a frame at about 10% of the video, via the same streaming path as playback.
- Works for normal folders on disk as well as archives.
- If there is only one folder level (most comics), show no headers, just pages.

Sections view (default):
- Every folder listed flat, even nested ones, with the full path as header, a file count, and a collapse/expand arrow. Thumbnails under each header.

Tree view (setting):
- Real nesting, file names only, no thumbnails. Archive root shown as the top node.

Thumbnails:
- Generated alongside the file, lazily: only for items near the visible part of the panel plus a small buffer; more load as the user scrolls. Never build all of them for big archives.
- About 160 px, held in a small cache separate from the 2 GB page cache (they must never evict a video).
- No disk cache between sessions (user's choice).
- Extraction goes through the single shared queue; thumbnails are lowest priority, nearest to the current page first.

Titlebar icon requires a custom titlebar: hidden native frame with window-control overlay plus a slim custom bar holding the icon. Menu stays reachable with Alt. This touches `main.js`, `Window.js` and the CSS; build it together with topic 3.

## Topic 3: themes and settings window (themes decided; settings layout to confirm)

Themes: exactly three options, System / Light / Dark. No custom/user CSS themes (user decision: keep it simple). Remove the "User themes" folder, refresh button and `ThemeManager` file scanning.
- Use Electron `nativeTheme.themeSource` ("system" | "light" | "dark") plus CSS variables; System follows the OS live, no restart.
- Dark/light follows the OS everywhere. Accent color from the OS only where available (Windows/macOS, `systemPreferences.getAccentColor`); on Linux use a fixed blue fallback.
- Move all hard-coded colors (including the settings overlay and the new side panel) to variables.
- Fix: `index.html` links `css/theme/light.css` but the file is `Light.css` (breaks on case-sensitive Linux).
- Migrate the old saved `UI.theme` setting (an object) to the new value without errors.

Settings window: bigger BandiView-style overlay, category list on the left, options on the right, toggle switches. Categories: General, View (side panel, tree-view toggle, fit mode), Cache, Video, Slideshow, Keyboard, Appearance (theme, language), System (Windows context menu), Advanced. Skip BandiView's pro-only pages.
- Fix: the developer-menu toggle reads `this.general.devmode` (undefined); it should use `this.advanced.devmode`.

## Topic 4: zoom, scrolling and shortcuts (approved by the user)

Zoom and scrolling do not exist yet.
- View modes: fit to window (current), fit width (comic default, scroll tall pages), fit height, original size, zoom in/out.
- Move the hard-coded shortcuts in `AppMenu.js` into one action list (id plus default key); rebuild the menu from it. Keyboard tab edits it, warns on conflicts, has Reset.
- Honeyview defaults (approved): W/S scroll up/down, A/D previous/next image, Ctrl+A / Ctrl+D previous/next archive or folder, Backspace open folder, Ctrl+Num+ / Ctrl+Num- zoom. Shuffle moves to Ctrl+S and Random to Ctrl+R; Left/Right stay as extra keys.
- Previous/next archive: list sibling archives in the same folder in natural order and open the neighbour; integrate with the existing "folder end behaviour" setting.
- The user must be able to change every shortcut (Keyboard tab in settings): click an action, press the new key, conflict warning, per-action reset and a Reset all button. Store only overrides in the user settings so new default keys in later versions still apply.
- Default view mode: keep fit to window (today's behaviour) unless the user says otherwise; make it a setting, with fit width available as the comic option. (Not explicitly answered by the user; confirm when topic 4 is built.)
