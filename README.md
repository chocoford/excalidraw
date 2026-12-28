# Excalidraw core for ExcalidrawZ

See the [upstream project](https://github.com/excalidraw/excalidraw), [SDK docs](https://plus.excalidraw.com/docs/sdk), [CLI](https://github.com/excalidraw/cli), and [MCP integration](https://github.com/excalidraw/excalidraw-mcp) for the upstream editor and its integrations.

### What's changed

- Hide App bottom bar at `packages/excalidraw/components/MobileMenu.tsx` line 164.
- Prevent image invert at `packages/excalidraw/renderer/renderElement.ts` line 432.
- Hide canvas actions at `packages/excalidraw/components/LayerUI.tsx`.
- Hide footer at `packages/excalidraw/components/footer/Footer.tsx` line 38.
- Hide welcome screen actions at `packages/excalidraw/components/welcome-screen/WelcomeScreen.Center.tsx`.
- Watch activeTool changes at `excalidraw-app/App.tsx` line 1082-1083.
- Reset history after load file to canvas at `packages/excalidraw/components/App.tsx` line 13413.
- Remove the handler of `⌘P` at `packages/excalidraw/components/App.tsx` line 5645-5659.
- Disable the pen mode detecting at `packages/excalidraw/components/App.tsx` line 8686-8695.
- Add new ExcalidrawZFont in `packages/excalidraw/fonts`.
- Add YDSZST font folder in `packages/excalidraw/fonts`.
- Chnage `CJK_HAND_DRAWN_FALLBACK_FONT` to `YDSZST`. Relavent files:
  - `packages/excalidraw/constants.ts` line 120.
  - `packages/excalidraw/Fonts.ts` line 414.
- Remove Help&ImageExport keyboard shortcut in `packages/excalidraw/components/App.tsx` line 5708-5721.
- Modify css style of `Excalidraw Modal` in `packages/excalidraw/components/Modal.scss` line 138-146.
- Modify css style of `Excalidraw TTD-Dialog` in `packages/excalidraw/components/TTDDialog/TTDDialog.scss` line 15.
- Add elements selection message in `packages/excalidraw/components/App.tsx` line 2524-2535.

- Add codes in `excalidraw-app/collab/Collab.tsx` to listen collaborators changes at line 900-953.

- Keep the Native `followCollaborator` bridge on upstream's atom-backed follow flow through `setUserToFollow()` in `excalidraw-app/collab/Collab.tsx` line 213-224 and line 1039-1066.

- Add codes in `excalidraw-app/collab/Collab.tsx` to trigger `onStateChanged`.

- Keep the host-owned top-right chrome mounted but hidden in `packages/excalidraw/components/LayerUI.tsx` line 406-424; host-independent stats remain outside the hidden wrapper.

- Hide `LiveCollaborationTrigger` in `excalidraw-app/App.tsx` at line 1376-1383.

- Use local font preloads in `scripts/woff2/woff2-vite-plugins.js` line 19. Let Vite bundle the Assistant UI fonts through the relative URLs in `packages/excalidraw/fonts/fonts.css` line 4 rather than rewriting them in the plugin.

- Disable `Sitemap` plugin in `excalidraw-app/vite.config.mts` at line 57-63.

- Open element-link icons with the complete URL in the first `ownerWindow.open(url, target, "noopener,noreferrer")` call at `packages/excalidraw/components/App.tsx` line 6857. Do not open a blank window and then assign `location`: Native must receive custom schemes such as `things:///` immediately, even when no window object is returned. Preserve URL normalization, local/external targets, and `onLinkOpen` cancellation. Regression coverage: `packages/excalidraw/tests/linkNavigation.test.tsx` line 44 (custom scheme, HTTPS, and local links with a null window return) and line 64 (cancelled default navigation).

- Match link-icon backgrounds to the canvas's displayed color with `applyDarkModeFilter` in `packages/excalidraw/renderer/staticScene.ts` line 281. The existing icon cache uses this final color, so light/dark themes do not share a white-background bitmap; custom backgrounds and transparency are preserved. SVG strokes, link hit areas, navigation, and image inversion behavior are unchanged. Coverage in `packages/excalidraw/tests/renderCaches.test.ts` line 210 verifies external/internal links, light/dark custom colors, theme-switch cache reuse, and transparent backgrounds.

- Support dark `exportToBlob`: `packages/utils/export.ts` line 126-134.

- Adjust the rendering thickness of freedraw to enhance the writing experience with the Apple Pencil. The code is located in `packages/excalidraw/renderer/renderElement.ts` line 1063.

  - ```
    - size: element.strokeWidth * 4.25,
    + size: element.strokeWidth * 1.8,
    ```

- Add `resetScene` after dropping excalidraw file in `packages/excalidraw/components/App.tsx` line 13390.
- Return process while the Native host handles a dropped library file in `packages/excalidraw/components/App.tsx` line 13470-13479; normal web/test imports continue through upstream handling.

### Cross-document Rendering

- Support mounting Excalidraw into another document through the stable `ownerDocument` prop in `packages/excalidraw/types.ts` line 786-798 and its wiring in `packages/excalidraw/index.tsx` line 68-213.
- Centralize the editor's owning document and window in `packages/excalidraw/components/App.tsx` line 655-666. DOM creation, event listeners, browser constructors, portals, font loading, and viewport sizing use those owners instead of assuming the global document.
- Keep ExcalidrawZ's Native integrations on the same owning window: PDF actions, selection notifications, pointer observation, dropped library handoff, and Native eyedropper requests use `app.ownerWindow` / `this.ownerWindow`, preserving the bridge in the Native WebView while remaining safe for cross-document mounts.
- Cover iframe-owned constructors, events, portals, fonts, canvas creation, and cleanup in `packages/common/src/utils.test.ts` line 19-48 and `packages/excalidraw/tests/crossDocument.test.tsx` line 14-147.

### Native Image Paste Preflight

HEIC/HEIF are not added to Excalidraw's supported image formats. Native may convert otherwise unsupported clipboard images into standard SDR PNG, including the WKWebView case where a paste reports `types: ["Files"]` but both `items` and `files` are empty. The previous WebKit-only HEIC/HEIF whitelist, UA detection, normalization/resize exceptions, and temporary paste diagnostics are removed.

After helper readiness, opt in only when the Native request handler is installed:

```js
window.excalidrawZHelper.setNativePasteEnabled(true);
```

Web sends the following through `window.webkit.messageHandlers.excalidrawZ.postMessage`:

```json
{
  "event": "requestNativePaste",
  "data": {
    "requestId": "generated-unique-id",
    "reason": "empty-files",
    "types": ["Files"],
    "files": []
  }
}
```

`reason` is `"empty-files"` or `"unsupported-image"`. When files are visible, `files` contains metadata only: `{ "name": "capture.heic", "mimeType": "image/heic", "size": 12345 }`. The request does not transfer original image bytes. Native should promptly snapshot the system clipboard and perform any conversion on that snapshot, not read a potentially changed clipboard after background conversion has begun.

Native must send exactly one final result using the matching `requestId`:

```js
const helper = window.excalidrawZHelper;
// Conversion succeeded. Return every image intended for this paste, in order.
helper.completeNativePaste({
  requestId,
  status: "success",
  images: [
    {
      mimeType: "image/png",
      dataURL: "data:image/png;base64,...",
      name: "clipboard.png", // optional
    },
  ],
});

// Alternative: Native does not handle this clipboard content.
helper.completeNativePaste({ requestId, status: "unhandled" });

// Alternative: Native attempted handling but conversion failed.
helper.completeNativePaste({
  requestId,
  status: "error",
  message: "Image conversion failed.",
});
```

- This is one request and one final response, not a separate accept/complete handshake. `unhandled` resumes Excalidraw's original behavior, including its unsupported-type error. `error`, invalid PNG results, and the fixed 15-second timeout show an error without retrying or silently falling back. Return `unhandled` promptly when Native has no suitable image; do not leave a request unanswered.
- `success.images` must be nonempty. Return actual PNG bytes with `mimeType: "image/png"` and the base64 data-URL prefix shown above, not a file URL, JPEG, or original HEIC bytes with a changed MIME label. For HDR sources, Native is responsible for HDR-to-SDR tone mapping, sRGB color conversion, orientation, alpha, and preserving bitmap resolution without unnecessary resizing. Returning PNG alone does not imply tone mapping. The regular editor resizing/file-size limits still apply after conversion.
- `completeNativePaste` returns `{ accepted: true }` when a matching valid result is consumed, not when the image has finished rendering. Unknown, duplicate, expired, invalid, or cancelled results return `{ accepted: false, reason }`. Invalid results also settle the pending paste as an error. Native must not separately insert the image, synthesize another paste/drop, or call `loadImageBuffer`; JS inserts the returned files once through the existing image/selection/undo path.
- Enabled requests occur only for unsupported image files (including HEIC/HEIF names without a usable MIME type) or otherwise empty file pastes. Supported images, text, Excalidraw elements, mixed HTML content without an unsupported file, plain paste, and existing parse errors retain their original paths. The image tool must be enabled and the existing editor focus/interaction guards must pass. This does not add HEIC support to file opening, dropping, or the file picker.
- Capture event types, file identity, and scene coordinates before awaiting. Native replies insert at that original scene position even if the pointer or camera moves. A newer paste, scene reset, Native file-load start, `clearCanvas`, unmount, capability disable, or changed `currentFileId` invalidates the old request. Late results cannot insert into a new document. No extra public Excalidraw API or core image format is added.
- Bridge implementation: `excalidraw-app/excalidrawZ/nativePaste.ts` line 11 (document/request lifetime), line 99 (preflight), and line 197 (completion/PNG validation). Public helper exports: `excalidraw-app/excalidrawZ/index.js` line 678; TypeScript contract: `packages/excalidraw/global.d.ts` line 61 and line 140. Following upstream's clipboard extraction, `packages/excalidraw/components/App.clipboard.ts` line 122 preserves the insertion position and line 357 captures the preflight context. Pending-request cancellation remains in `packages/excalidraw/components/App.tsx` lines 3782/4138/11230 and the Native load/clear paths in `excalidraw-app/excalidrawZ/load+save.js` line 223 and `excalidraw-app/excalidrawZ/clearCanvas.js` line 38.
- Upstream integration is limited to three core production files: `packages/excalidraw/components/App.clipboard.ts` line 46 imports the preflight and line 387 awaits it; `packages/excalidraw/components/App.tsx` line 378 imports only request cancellation for reset/unmount/import; `packages/excalidraw/global.d.ts` line 61 and line 140 declare only ExcalidrawZ-specific bridge types/APIs. Do not restore the old paste methods in `App.tsx`: events and paste actions now dispatch through `app.clipboard`, so the Native hook must live there. Request state, Native messaging, timeout handling, and PNG validation remain in `excalidraw-app/excalidrawZ/nativePaste.ts`. Native preflight does not modify the official format registry, clipboard parser, renderer, image decoder, or public `ExcalidrawImperativeAPI`; converted PNGs reuse the existing insertion/undo behavior, including upstream's render-environment handling.
- Tests: `excalidraw-app/excalidrawZ/nativePaste.test.ts` line 74 covers opt-in, ordinary clipboard paths, unsupported formats, PNG validation, success/decline/errors/timeouts, ownership, cancellation, stale/duplicate replies, and reply/reset races. `packages/excalidraw/tests/image.test.tsx` line 189 covers the real paste-to-image integration, saved scene position, file data, one-step undo/redo, error fallback, and reset/clear/file-change cancellation. Native clipboard reading and HDR conversion require App-side integration testing.

### Native Local Viewer

The Native Viewer uses its own plain WebSocket connection, separate from the editor's online collaboration connection. The App supplies the transport URL and relays opaque text messages between an editor and Viewer in the same session. The Web module owns protocol version 1; Native does not need to encode scenes, convert camera coordinates, or implement element merging.

```js
const helper = window.excalidrawZHelper;
if (helper.localViewerProtocolVersion !== 1) {
  throw new Error("Local Viewer is not supported by these Web resources");
}
await helper.startLocalViewerSession({
  role: "viewer", // "editor" in the editor WebView
  sessionId: "session-uuid",
  transportURL: "ws://127.0.0.1:8486/viewer/session-uuid/viewer",
  followCamera: true,
  pointerAppearance: { visible: true, color: null }, // Viewer only
});
helper.setLocalViewerPointerAppearance({
  sessionId: "session-uuid",
  visible: true,
  color: "#ff3b30", // null restores the default
});
// Viewer only, after both editor and Viewer start calls have completed:
await helper.waitForLocalViewerReady({ sessionId: "session-uuid" });
helper.setLocalViewerFollowing(false);
helper.stopLocalViewerSession("session-uuid");
```

- Native's existing document-start bootstrap, `window.__excalidrawZLocalViewer = true`, configures Viewer read-only mode and storage isolation before React mounts. Call session APIs after the helper-ready notification. `start` resolves after scene event subscriptions are installed and WebSocket connects, not after the first remote scene paints. Initial connection failure/10-second timeout rejects. Either peer may connect first. After connecting once, disconnected transports reconnect automatically and request a fresh full scene.
- `waitForLocalViewerReady({ sessionId }): Promise<void>` separately waits for the active Viewer's first snapshot, referenced files, image decoding, scene fonts, initial camera application, React commit, and two animation frames for throttled canvas drawing to paint. An empty scene also completes. An already-ready session resolves immediately; editor roles, mismatched IDs, stopped/replaced sessions, and resource failures reject. Pending waits and paint frames are cancelled on stop/replacement, and late old completions are ignored. A temporary disconnect before readiness retries against the reconnect snapshot. This is a one-time readiness barrier per session, not a barrier for each later delta/reconnect. It does not alter `start`, protocol version 1, or the WebSocket schema; Native can feature-detect the new helper before calling it.
- Follow defaults to `true` for Viewer. Camera bounds and scene updates are coalesced per animation frame. Viewer fits the editor's visible scene bounds using its own dimensions/UI offsets, including on resize. With following off, pan/zoom is independent while content keeps syncing; editing remains disabled.
- Initial/reconnect snapshots include all referenced image/PDF data. Subsequent updates include changed elements/files and scene display settings (theme, background, grid). Files come from the live API first, with IndexedDB fallback. Viewer-local file IDs prevent old image-cache collisions; editor data is not rewritten. Pointer/laser updates reuse Excalidraw's collaborator renderer without a username label (`excalidraw-app/excalidrawZ/localViewer.ts` line 797); online collaborators' labels are unchanged.
- Viewer `pointerAppearance` defaults to `{ visible: true, color: null }` and is applied before the first pointer. `setLocalViewerPointerAppearance({ sessionId, visible, color })` accepts `#RRGGBB` or `null` for the default color. Hiding removes only this session's cursor and laser trails while retaining the latest received pointer; showing restores it without waiting for another move. Color changes also affect existing laser trails. Stale session IDs, stopped sessions, and editor roles are ignored. Preferences survive full initialization/reconnect within a session, are display-only, and are not saved to files, history, or the transport protocol. Native owns persistence and supplies preferences on a new `start` (`excalidraw-app/excalidrawZ/localViewer.ts` line 146, line 538, line 789, and line 958).
- Keep the same scene-sync performance model as online Collab: scan scene versions to select changed elements and reuse official `restoreElements`/`reconcileElements`, rather than introducing a separate merge algorithm or field-level patch protocol. Local pointer moves send immediately without the online Collab's 33ms throttle (`excalidraw-app/excalidrawZ/localViewer.ts` line 688); pointer down/up remain immediate, and leave/blur clears the cursor. Sending still checks the current session and socket state, so stopped/replaced sessions and disconnected sockets cannot send stale pointers. Large initial/reconnect snapshots still serialize referenced media in one message; this is not a guarantee of constant-time synchronization for arbitrarily large documents.
- A new `start` replaces the old session. `stop` only matches the active session ID, releases its transport/listeners/timers, and ignores late messages/results. The stopped Viewer retains its last scene, stays read-only, and keeps browser persistence/tab synchronization disabled. Starting as `editor` restores normal editor behavior; closing the WebView also releases the persistence lock.
- Editor saves and online collaboration remain on their existing paths. Viewer cancels pending browser saves and skips browser/tab-sync and Native state-save broadcasts, so mirrored content cannot overwrite an editor's browser document.
- Implementation: `excalidraw-app/excalidrawZ/localViewer.ts` line 25 (version), line 159 (event subscriptions), line 384 (restore/reconcile and local file IDs), line 595 (incremental transmission), line 702 (readiness waits), and line 993 (helper attachment). Exports: `excalidraw-app/excalidrawZ/index.js` line 712 and `packages/excalidraw/global.d.ts` line 73; readiness: line 716 and line 84; pointer appearance setter: line 718 and line 86 respectively. App integration: `excalidraw-app/App.tsx` line 411 and line 1368; browser-save isolation: `excalidraw-app/data/LocalData.ts` line 115. Online Collab's connection, protocol, and merge flow are unchanged.
- Readiness stays in `excalidraw-app/excalidrawZ/sceneReady.ts` line 40. It awaits the existing image-cache promises (no second decode), official scene-font loading, a render commit, and cancellable animation frames. The only new core wiring is the private `_excalidrawZ.waitForSceneReady` entry in `packages/excalidraw/components/App.tsx` line 537 and line 895, outside the official `ExcalidrawImperativeAPI`; no loading/reset/history behavior changes are made.
- Minimal core renderer changes: `packages/excalidraw/clients.ts` line 92 honors the existing `Collaborator.color.background` field for cursor colors, falling back to the original default. `packages/excalidraw/laserTrails.ts` line 15 and line 82 keep the latest collaborator map; line 102 reads its current laser color every paint instead of capturing an old collaborator object. The supplied map is used because `updateScene` updates trails before React commits appState. No Native-specific collaborator types or rendering branches are added; the editor's local laser remains unchanged.
- Tests: `excalidraw-app/excalidrawZ/localViewer.test.ts` line 218 covers connection order; line 268 through line 428 cover readiness, empty scenes, late media, failures, reconnect, stop/replacement, and helper detach; line 444 covers existing sync behavior; line 682 covers immediate pointers; line 740, line 838, and line 907 cover pointer preferences and isolation. `excalidraw-app/excalidrawZ/sceneReady.test.ts` line 57 covers fonts/in-flight images, commit/paint ordering, cancellation cleanup, and decode errors. `excalidraw-app/tests/localViewer.test.tsx` line 84 checks actual pointer/laser rendering; line 190 and line 230 verify empty-canvas/camera readiness and delayed image decoding/drawing through the real App; line 301 covers bootstrap, with read-only/navigation and image hydration below.
- Build Web resources with `pnpm build`; Native's bundled resource directory is `ExcalidrawZ/Resources/excalidraw-latest` in the App repository. Swift Viewer integration and the relay do not need to know the wire-message schema.

### PDF Support

Uses browser native PDF rendering with **zero external dependencies**.

- Add PDF MIME type constant in `packages/common/src/constants.ts` line 254.
- Define `ExcalidrawPdfElement` type in `packages/element/src/types.ts` line 163-173.
  - Properties: `fileId`, `status`, `currentPage`, `totalPages`.
- Add PDF element to union type in `packages/element/src/types.ts` line 236.
- Create `newPdfElement()` factory function in `packages/element/src/newElement.ts` line 552-569.
- Add PDF type checks in `packages/element/src/typeChecks.ts`:
  - Import types at line 19-20.
  - Add `isPdfElement()` function at line 49-53.
  - Add `isInitializedPdfElement()` function at line 55-59.
  - Add PDF case to element type switch at line 281.
- Add PDF placeholder rendering in `packages/element/src/renderElement.ts` line 519-541.
- Add PDF to renderElement switch in `packages/element/src/renderElement.ts` line 884.
- Add PDF to generateRoughOptions in `packages/element/src/shape.ts` line 240-244.
- Add PDF to generateElementShape in `packages/element/src/shape.ts` line 827 (returns null, no shape needed).
- Add PDF SVG export in `packages/excalidraw/renderer/staticSvgScene.ts` line 179-211 (renders placeholder).
- Extend BinaryFileData type to support PDF in `packages/excalidraw/types.ts` line 115.
- Exclude PDF from image cache in `packages/element/src/image.ts` line 56.
- Add PDF to collision detection in `packages/element/src/collision.ts`:
  - Import `isPdfElement` at line 45.
  - Add PDF to `shouldTestInside` at line 90 (makes entire PDF area draggable, not just edges).
  - Add PDF to line intersection test at line 229.
- Integrate PDF rendering in `packages/excalidraw/components/App.tsx`:
  - Import `PDF_MIME_TYPE` and `ExcalidrawPdfElement` at line 43 and line 286.
  - Add PDF to `renderEmbeddables()` at line 1807-2112:
    - Include `isPdfElement(el)` in the filter at line 1776.
    - Update the type assertion to include `ExcalidrawPdfElement` at line 1771.
    - Render the PDF iframe from `this.files[element.fileId]?.dataURL` in `renderPdf()` at line 2195-2263.
    - **Benefits**: Automatic position updates on scroll/zoom, unified architecture with embeddables.
- Create PDF loading utilities at `excalidraw-app/excalidrawZ/pdf.js`:
  - `loadPDFViewer(pdfData, options)` - Load PDF as interactive viewer element.
    - Creates single PDF element with browser native rendering.
    - Options: `x`, `y`, `width`, `height`, `totalPages`.
  - `loadPDFTiles(pages, options)` - Load PDF as tiled images (all pages rendered separately).
    - Dispatches single `excalidrawz:createImageElements` event with all pages.
    - Options:
      - `x`, `y` (default: undefined) - Starting position. If undefined, auto-finds empty space.
      - `gap` (default: 20) - Gap between pages.
      - `direction` (default: "vertical") - Layout direction ("vertical" or "horizontal").
      - `itemsPerLine` (default: undefined) - Number of items per row/column before wrapping. If undefined, no wrapping.
      - `autoScroll` (default: true) - Auto scroll viewport to inserted images.
    - Pages format: `Array<{imageData: Blob|ArrayBuffer|string, width: number, height: number}>`.
    - **Smart features** (implemented in event handler):
      - Auto-finds empty space: If canvas has content, places PDF to the right; if empty, centers in viewport.
      - Auto-scrolls viewport to show inserted content using `excalidrawAPI.setViewport()` with smooth animation.
      - Grid layout with wrapping: Use `itemsPerLine` to create multi-column (vertical) or multi-row (horizontal) layouts.
      - Batch insertion for better performance.
    - **Use case**: PDF rendering done on Swift side, JS side only handles image insertion.
- Event listeners in `excalidraw-app/App.tsx`:
  - `excalidrawz:createPdfElement` at line 677-734: Creates PDF viewer element.
  - `excalidrawz:createImageElements` at line 831-988: Batch creates image elements (for PDF pages) with smart positioning, grid layout, and auto-scroll (line 969-974 uses `setViewport`).
- Expose PDF APIs in `excalidraw-app/excalidrawZ/index.js` line 689-691:
  - `window.excalidrawZHelper.loadPDFTiles(pages, { x, y, gap, direction, itemsPerLine, autoScroll })`
  - `window.excalidrawZHelper.loadPDFViewer(pdfData, { x, y, width, height, totalPages })`
  - `window.excalidrawZHelper.handlePDFDrop(file, sceneX, sceneY)` - Handle PDF file drop (sends to Swift via `sendMessage`)
- PDF drag & drop support in `packages/excalidraw/components/App.tsx` line 13279-13296:
  - Detects PDF file drops (checks `file?.type === PDF_MIME_TYPE`)
  - Calls `window.excalidrawZHelper.handlePDFDrop()` to send PDF data to Swift side
  - PDF data sent includes: fileName, fileSize, base64Data, sceneX, sceneY
  - Implementation in `excalidraw-app/excalidrawZ/pdf.js` line 220-248: `handlePDFDrop()` function

**Dependencies**: None.

- For `loadPDFViewer`: Page count must be provided by caller.
- For `loadPDFTiles`: PDF rendering (to images) must be done by caller (e.g., Swift side).

**Persistence**: PDF files are persisted to IndexedDB and restored correctly.

- `excalidraw-app/data/FileManager.ts`:
  - Line 100-102: Modified `saveFiles()` to handle both image and PDF elements.
  - Line 182-183: Modified `shouldPreventUnload()` to check both image and PDF elements.
  - Line 207-215: Added `shouldUpdatePdfElementStatus()` helper for PDF element status updates.
- `packages/excalidraw/data/restore.ts`:
  - Line 314-320: Added `case "pdf"` in `restoreElement()` to restore PDF elements with `status`, `fileId`, `currentPage`, and `totalPages` properties.
- `excalidraw-app/App.tsx` line 887-888: Updated status checking to include PDF elements.
- `excalidraw-app/collab/Portal.tsx` line 125-126: Updated collab status checking to include PDF elements.

### Native Viewport Insets

- Add native safe-area bridge in `excalidraw-app/excalidrawZ/viewport.js` line 1-43:
  - `window.excalidrawZHelper.setNativeViewportInsets({ top, right, bottom, left })`
  - `window.excalidrawZHelper.getNativeViewportInsets()`
  - Stores normalized non-negative inset values, updates `nativeViewportInsets`, overrides CSS safe-area vars `--sat`, `--sar`, `--sab`, `--sal`, and dispatches `excalidrawz:nativeViewportInsetsChanged`.
- Import the viewport bridge in `excalidraw-app/excalidrawZ/index.js` line 50-52 and expose the native inset APIs on `window.excalidrawZHelper` line 647-649.
- Include native insets in editor UI camera offsets in `packages/excalidraw/components/App.viewport.ts` line 502-620 so `setViewport` avoids Swift-provided safe areas.
- Declare the helper API in `packages/excalidraw/global.d.ts` line 68-90.

### Native EyeDropper Bridge

- Add the opt-in Native color sampling bridge in `excalidraw-app/excalidrawZ/eyeDropper.js` line 1-125 and expose `setNativeEyeDropperEnabled()`, `getNativeEyeDropperEnabled()`, and `completeNativeEyeDropper()` from `window.excalidrawZHelper` in `excalidraw-app/excalidrawZ/index.js` line 95-100 and line 665-669.
- `packages/excalidraw/components/EyeDropper.tsx` line 103-137 contains one optional ExcalidrawZ hook at the color acquisition boundary and resolves it from `app.ownerWindow`. When Native mode is disabled, invalid, or unavailable, Excalidraw keeps its upstream canvas-only eyedropper behavior. The official color application, element updates, and undo handling remain unchanged.
- After `setNativeEyeDropperEnabled(true)`, opening Excalidraw's eyedropper sends `requestNativeEyeDropper` with `{ requestId, colorPickerType, theme }`. Complete it with `completeNativeEyeDropper({ requestId, color: "#RRGGBB" })`, or cancel with `completeNativeEyeDropper({ requestId, cancelled: true })`. Native colors must be six-digit sRGB hex values.
- If Excalidraw closes or supersedes a pending picker, it sends `cancelNativeEyeDropper` with the same `requestId`. Native mode intentionally does not subscribe to Excalidraw's `window.blur` cancellation because presenting a system picker may blur the WebView.
- The first bridge version commits only the final Native color; it does not stream preview colors. Dark-theme results pass through Excalidraw's existing dark-mode color conversion before the official `onSelect` callback.
- Declare the public and private hook contracts in `packages/excalidraw/global.d.ts` line 45-59 and line 107-128, and cover request pairing, cancellation, validation, fallback, and core delegation in `excalidraw-app/excalidrawZ/eyeDropper.test.js` line 1-132 and `packages/excalidraw/tests/eyeDropper.test.tsx` line 91-134.

### Transparent Canvas Overlay

- Add reversible `window.excalidrawZHelper.setCanvasTransparent(enabled)` in `excalidraw-app/excalidrawZ/canvasPreferences.js` line 5-16 and line 183-251, and expose it from `excalidraw-app/excalidrawZ/index.js`.
- Add async `window.excalidrawZHelper.prepareCanvas(options)` in `excalidraw-app/excalidrawZ/prepareCanvas.js`. It coordinates optional scene reset, non-undoable appState initialization, transparent WebView mode, active-tool selection, and a final history clear without modifying Excalidraw core. Callers must await the returned Promise. After `resetScene()`, it waits for React to commit before force-applying transparency, then validates the returned `transparent` value against live `api.getAppState().viewBackgroundColor`. The API is exposed from `excalidraw-app/excalidrawZ/index.js` and declared in `packages/excalidraw/global.d.ts`.
- Add async `window.excalidrawZHelper.clearCanvas({ clearHistory })` in `excalidraw-app/excalidrawZ/clearCanvas.js`. It clears elements and element-backed selection/editing state through `updateScene()` without calling `resetScene()`, preserving the active tool and lock, drawing styles, viewport, transparent background, and all unrelated appState. With `clearHistory: true`, the clear is not captured as an undo step, history is cleared, and the Promise resolves after the next paint. The API is exposed from `excalidraw-app/excalidrawZ/index.js`, declared in `packages/excalidraw/global.d.ts`, and covered by `excalidraw-app/excalidrawZ/clearCanvas.test.js`.
- Enabling the mode stores the current `viewBackgroundColor`, applies Excalidraw's supported `"transparent"` canvas background with `CaptureUpdateAction.NEVER`, and makes the surrounding document surface transparent. Disabling restores the stored canvas background.
- Add the `excalidrawz-transparent-canvas` document class styling in `excalidraw-app/index.scss` line 3-12 so the dark-mode `html` background cannot remain behind an otherwise transparent canvas.
- Declare the API in `packages/excalidraw/global.d.ts` line 73-77. Native integrations must also configure the WebView itself as non-opaque with clear WebView and scroll-view backgrounds; JavaScript cannot make the native compositing layer transparent.

### Screen Annotation Documents

- Implement the raw/bitmap screen-annotation document bridge in `excalidraw-app/excalidrawZ/screenAnnotation.js`:
  - `window.excalidrawZHelper.createScreenAnnotationDocument(options)` converts `selectionRect` (preferred) or `viewportRect` from WebView/client coordinates through Excalidraw's coordinate utilities. It creates a local `(0, 0)` frame at the capture area's scene size, keeps the original-resolution screenshot file, places a locked screenshot image at the bottom, and translates intersecting editable elements and their binding dependencies without scaling their dimensions or points.
  - `mode: "bitmap"` creates the same marked frame/document protocol but includes only the supplied final-render screenshot image, without collecting live canvas annotations. `selectionRect ?? viewportRect` provides the logical frame/image-element dimensions, while the original PNG/JPEG pixels and MIME type remain unchanged in `files`.
  - Bitmap `image.width` / `image.height` describe source pixels only. Frame and image-element width/height use the logical capture rect directly; only the rect origin goes through viewport-to-scene conversion. The removed `flattened` mode is rejected.
  - `window.excalidrawZHelper.insertScreenAnnotationDocument(document, options)` duplicates the document through Excalidraw's native duplication pipeline, remaps element/group/frame/binding IDs, resolves binary-file ID conflicts, and lays variable-size frames out in rows without scaling frame contents. It applies all inserted elements with one capture update.
- Expose both methods from `excalidraw-app/excalidrawZ/index.js` line 47-50 and line 646-647, and declare their host contract in `packages/excalidraw/global.d.ts` line 1-129.
- `viewportRect` is in WebView CSS/client pixels. Do not subtract native safe-area insets in Swift: they only pad editor controls, while Excalidraw's `offsetLeft`, `offsetTop`, `scrollX`, `scrollY`, and `zoom` are applied by the coordinate conversion.
- Add focused bridge coverage in `excalidraw-app/excalidrawZ/screenAnnotation.test.js` for raw coordinate conversion/dependency preservation, Retina pixel-versus-scene sizing, bitmap-only documents, consecutive bitmap creation, PNG/JPEG preservation, ID and binding remapping, file conflicts, variable-size placement, and single-capture insertion.

### Tool Lock Unlock Behavior

- Update `packages/excalidraw/components/App.tsx` line 5232-5276 so `toggleLock()` only toggles `activeTool.locked`; unlocking preserves the currently selected tool instead of switching back to the preferred selection tool.
- Add regression coverage in `packages/excalidraw/tests/selection.test.tsx` line 1362-1377 to ensure unlocking keeps the current drawing tool active.

### Math Image Editing

- Add ExcalidrawZ math metadata helpers in `packages/element/src/excalidrawZ.ts` line 1-38:
  - Treats image elements tagged with `customData.excalidrawZ.type === "math"` as semantic math images.
  - Enables a math-specific dark-mode color filter from the math tag and current theme, without depending on image cache MIME metadata.
- Export the helper from `packages/element/src/index.ts` line 79 so UI integrations can share the same predicate.
- Add `applyDarkModeFilterToRGB()` in `packages/common/src/colors.ts` line 113-132 so canvas image pixels can reuse the same `invert(93%) hue-rotate(180deg)` formula as `DARK_THEME_FILTER`; the shared constants also support upstream's reverse dark-mode transform, with unit coverage in `packages/common/src/colors.test.ts`.
- Apply the math color filter in canvas image rendering with a small pixel canvas fallback at `packages/element/src/renderElement.ts` line 388-463, then use it from the image draw path at line 549-560.
- Apply the same CSS filter in static SVG export at `packages/excalidraw/renderer/staticSvgScene.ts` line 557-565.
- Add unit coverage in `packages/element/tests/excalidrawZ.test.ts` line 1-60 for math tag detection and dark-theme filtering.
- Add math image helper APIs in `excalidraw-app/excalidrawZ/math.js`:
  - `createMathImage()` at line 153-217 builds a tagged image element plus the matching SVG binary file map.
  - `insertMathImage()` at line 230-245 inserts the tagged formula image through the normal placement pipeline.
  - `updateMathImage()` at line 258-308 replaces an existing formula image with a fresh file id so Excalidraw's non-replacing `addFiles()` behavior does not keep stale SVG data.
- Expose the math image APIs on `window.excalidrawZHelper` in `excalidraw-app/excalidrawZ/index.js` line 29 and line 436-439.
- Add a generic hover action overlay in `packages/excalidraw/components/ElementHoverActions.tsx` line 1-156. The first registered action is math image editing, which sends `requestEditMathImage` through `window.excalidrawZHelper.sendMessage` and renders outside the element's top-right bounds.
- Track, retain, and render hover actions from `packages/excalidraw/components/App.tsx` line 2087-2173 and line 2864. The retention margin keeps externally positioned action buttons clickable while the pointer moves from the element to the button.
- Add hover action styling in `packages/excalidraw/css/styles.scss` line 843-872.

### Insert Focus Modes

- Add `focusElements()` in `excalidraw-app/excalidrawZ/camera.js` line 182-223 to focus element IDs in three modes:
  - `"center"` centers the camera on the target elements while preserving the current zoom.
  - `"fitContent"` and `"fitViewport"` keep the existing zoom-to-fit behavior surfaces.
- Keep camera bridge viewport operations on `setViewport()` in `excalidraw-app/excalidrawZ/camera.js` line 76-80, line 124-145, line 158-163, and line 201-221, translating legacy bridge options into `animation` and `offsets`.
- Expose `focusElements()` on `window.excalidrawZHelper` in `excalidraw-app/excalidrawZ/index.js` line 71 and line 708.
- Extend `insertElements()` focus handling in `excalidraw-app/excalidrawZ/placement.js` line 111-122 and line 137-159 so callers can pass `focus: "center"` or `focus: { mode: "center" }`; `focus: true` remains the existing animated fit-to-viewport behavior.

### Skeleton Text Boxes

- Normalize standalone text skeletons with explicit `width` / `height` in `excalidraw-app/excalidrawZ/creators.js` line 42-106 after `convertToExcalidrawElements()` runs.
- Treat explicit text `width` as a fixed text box by default (`autoResize: false` unless the skeleton explicitly sets `autoResize: true`), preserve skeleton `(x, y)` as top-left, and rewrap text through Excalidraw's text wrapping helpers. This keeps centered titles and emoji/CJK fallback text from inheriting unstable measured widths.

### Pencil Interaction Mode

- Keep the one-finger policy API in `excalidraw-app/excalidrawZ/interaction.js` line 41-104 and expose it on `window.excalidrawZHelper` from `excalidraw-app/excalidrawZ/index.js` line 2-9 and line 661-671. `setPointerInputPolicy({ oneFingerAction })` and legacy `togglePencilInterationMode(mode)` both support `select` / `move` / `none`; `pan` is accepted as an alias for `move`, and numeric modes map as `0 = select`, `1 = move`, `2 = none`.
- Apply the one-finger behavior in `excalidraw-app/excalidrawZ/interaction.js` line 167-198: `select` switches touch input to the selection tool, `move` sends synthetic Space keydown/keyup with `bubbles: true` and `cancelable: true` for space-drag panning, and `none` leaves finger events untouched.
- Keep a thin ExcalidrawZ pointer input hook that only observes events: `excalidraw-app/excalidrawZ/interaction.js` line 121-128 and line 186-198 forwards document pointer phases, `excalidraw-app/excalidrawZ/index.js` line 679 exposes `_pointerInputHook`, and `packages/excalidraw/components/App.tsx` line 3974-3977, line 4056-4062, line 5265-5282, line 7915, line 8694, line 9164, and line 9207 wires and invokes the hook through `ownerWindow` while ignoring return values. The hook does not call `preventDefault()`, stop propagation, release pointer capture, switch tools, or mutate pan state.
- Add `window.excalidrawZHelper.clearPreviousSelection()` in `excalidraw-app/excalidrawZ/elements.js` line 337-348 and expose it from `excalidraw-app/excalidrawZ/index.js` line 116 and line 758. It clears only Excalidraw's cached `previousSelectedElementIds`, leaving the current selection unchanged, so a host that explicitly deselects elements when entering edit mode can prevent a later touch pan/zoom gesture from restoring them. The helper is declared in `packages/excalidraw/global.d.ts` line 167.

### Freehand Auto-Close

- After the helper is ready, Swift can call `window.excalidrawZHelper.setFreehandAutoCloseEnabled(enabled)` (`excalidraw-app/excalidrawZ/index.js` line 712; `packages/excalidraw/global.d.ts` line 124). The current editor defaults to `true`; only Swift persists the preference.
- Capture the preference at the start of each freehand stroke (`excalidraw-app/excalidrawZ/freehandAutoClose.ts` line 19; `packages/excalidraw/components/App.tsx` line 8638). When disabled, `packages/excalidraw/actions/actionFinalize.tsx` line 333 skips endpoint snapping and keeps the captured points and pressures. Existing strokes, lines, polylines, and the default browser behavior are unchanged.

### State Change Bridge

- Change `onStateChanged` to split content/appState dirty tracking in `excalidraw-app/excalidrawZ/index.js` line 189-323 and line 341-405:
  - Sends revision, dirty flag, `contentDirty`, `appStateDirty`, full `appState`, element counts, file element count, appState size, and current file id.
  - Avoids sending full `elements`, `dataString`, and image file data through the WebKit bridge on every edit; hosts should pull content only when `contentDirty` is true.
  - Suppresses dirty broadcasts during file loads through `_beginStateChangeSuppression` at line 271-286, skips per-change signature work while suppressed, resets the watcher baseline after load, and uses a suppression generation to ignore stale throttled callbacks at line 350-356 and line 398-404.
  - Keeps performance probes for the lightweight event and stores the latest revision on `window.excalidrawZHelper.lastStateChangeRevision` at line 607-611.
- Keep full document transfer as an explicit pull via `getCurrentFileSnapshot()` in `excalidraw-app/excalidrawZ/load+save.js` line 439-453. The snapshot includes `revision` so the host can match it to the latest dirty notification, and it no longer returns `dataString` to avoid synchronously stringifying large scenes before crossing the WebKit bridge.
- Optimize snapshot file lookup in `excalidraw-app/excalidrawZ/indexdb+.js` line 75-135 by collecting scene `fileId`s and reading only those files from IndexedDB instead of loading all stored files and filtering afterward.
- Summarize `onStateChanged` bridge logs in `excalidraw-app/excalidrawZ/message.js` line 1-76 so console logging stays small while preserving the actual message sent to the host.

### Native Scene Overview Cache

- `excalidraw-app/excalidrawZ/overviewCanvasCache.ts` line 308 reuses one bounded scene raster across nearby camera zooms and pans in Native scene storage mode. It prewarms scenes with at least 2,000 elements, regardless of element type. The raster fits within 4,096 pixels per side and 32 MiB of RGBA pixels. It can be rescaled at up to 35% settled zoom and 55% during a zoom gesture, subject to the raster's resolution.
- The overview reuses the layered static scene painter in `packages/excalidraw/renderer/staticScene.ts` line 365, including layer order, bound text, frame clipping, links, and embeddable placeholders. The background and grid are painted at the live zoom (`excalidraw-app/excalidrawZ/overviewCanvasCache.ts` line 197); DOM overlays remain live. Remote transforms invalidate the cache and render live (line 712 of `staticScene.ts`). Active edits, exports, and the regular website use the normal renderer. This does not change elements or saved files.
- Bounds and painting run in 5 ms slices between elements (`excalidraw-app/excalidrawZ/overviewCanvasCache.ts` lines 71 and 258). The live renderer remains in use until the overview is ready. The static canvas passes its scene nonce from `packages/excalidraw/components/canvases/StaticCanvas.tsx` line 135 and cancels work on unmount (line 109). Scene, theme, device-scale, and display changes invalidate the raster; panning does not.
- Overview construction reuses a scratch bitmap (limited to 8 MiB of RGBA pixels) instead of populating Excalidraw's per-element bitmap cache (`packages/element/src/renderElement.ts` line 869). It is released when the build finishes or is cancelled. For scenes with frame outlines or clipping, use the current zoom for screen-sized frame geometry and only reuse a raster at another zoom during the gesture. Once settled, live drawing remains exact while the raster is rebuilt (`excalidraw-app/excalidrawZ/overviewCanvasCache.ts` line 291).
- Regression tests in `excalidraw-app/excalidrawZ/overviewCanvasCache.test.ts` cover prewarming, zoom reuse, invalidation, fallback, and a large flowchart with no pen strokes, plus isolated scratch rendering (line 312), remote transform bypass (line 358), and settled frame geometry (line 384).
- Safari desktop `gesturechange` in `packages/excalidraw/components/App.tsx` line 6290 marks intermediate zoom frames for bitmap reuse and uses the same idle reset as Ctrl+wheel. The direct touchscreen pinch path is unchanged. `packages/excalidraw/tests/wheel.test.tsx` line 133 covers the desktop gesture and its idle reset.

### Viewport Image Export

- Add Promise-only `window.excalidrawZHelper.exportViewportToBlob(source?)` in `excalidraw-app/excalidrawZ/export.js` line 235-361 and expose it from `excalidraw-app/excalidrawZ/index.js` line 28-32 and line 615-617.

- `source` may contain `{ elements, appState, files }`; when present, the helper renders that snapshot in an offscreen canvas without mutating the live scene. When omitted, it exports the current live scene.
- Render the source viewport through Excalidraw's static renderer instead of DOM screenshotting, using helper-side canvas limit clamping and viewport element filtering in `excalidraw-app/excalidrawZ/export.js` line 42-114.
- Return `{ blobData, width, height, actualScale, scaleClamped, elementCount, fileCount, mimeType }` directly to the caller; no legacy `id` callback event is supported.
- The first version intentionally has no public export-style options: it reads viewport size, camera, zoom, theme, and background from the source `appState`, uses PNG output, and fixes scale at 1x except for safety clamping when WebKit canvas limits would be exceeded.
- Do not expose grid rendering for viewport export; the helper passes `renderGrid: false` at `excalidraw-app/excalidrawZ/export.js` line 337-346 to match Excalidraw image export behavior.
- Forward `options.exportingFrame` through `window.excalidrawZHelper.exportElementsToBlob()` in `excalidraw-app/excalidrawZ/export.js` line 131-190. The matching frame is removed from rendered elements while remaining the official export bounds, so Native frame previews are clipped to the exact frame size without drawing its outline. Cover the bridge contract in `excalidraw-app/excalidrawZ/export.test.js`.

### Native PNG Export

- Feature-detect `window.excalidrawZHelper.startNativePngExport` (`excalidraw-app/excalidrawZ/index.js` line 617; types in `packages/excalidraw/global.d.ts` line 87). The legacy `exportElementsToBlob` remains unchanged. Register the Native message handler before starting.
- On selection or scale changes, feature-detect and await `measureNativePngExport({ elements, options: { exportScale, exportingFrame } })` (`excalidraw-app/excalidrawZ/nativePngExport.ts` line 224). Pass the same snapshot as the planned export and use only the latest result. It returns `{ width, height, isLarge, canExport }` using the raster size calculation in `packages/excalidraw/scene/export.ts` line 918, without rendering, decoding images, or producing a PNG. `isLarge` marks output above 1 billion pixels, independent of the longest edge. `canExport` checks the encoder's hard size limits and never clamps the reported dimensions. If both are true, set `allowLargeScene: true` when the user saves.
- Call `startNativePngExport({ exportID, elements, files, options })` (`excalidraw-app/excalidrawZ/nativePngExport.ts` line 238). Pass all elements or the desired selection, along with referenced files. Options are `exportScale`, `exportEmbedScene`, `withBackground`, `viewBackgroundColor`, `exportWithDarkMode`, `exportingFrame`, and optional `allowLargeScene` for a confirmed large drawing. Default scale is `1`; the requested scale is never clamped. The synchronous result is `{ accepted: true, exportID }` or `{ accepted: false, exportID, code }` (invalid ID, duplicate ID, or unavailable Native bridge). A rejected start does not emit an event.
- Receive events through the `excalidrawZ` message handler. `nativePngExportProgress` carries `{ exportID, progress, width, height }`, with `progress` in `0...1`. Wait for `nativePngExportFinished` with `{ exportID, width, height, totalBytes, mimeType, maxChunkBytes }` before reading. `nativePngExportFailed` carries `{ exportID, code, message, width?, height? }`; `PNG_TOO_LARGE` includes the target dimensions so the host can offer a lower scale. `nativePngExportCancelled` carries `{ exportID }`. An accepted export produces at most one terminal event.
- While encoding, call `cancelNativePngExport(exportID)` (line 273) to abort and release the job. The encoder stops between tiles and bands and terminates its Worker (`packages/excalidraw/scene/tiledPng.ts` line 224). Progress of `1` is not a terminal state: PNG assembly and editable scene metadata may still be pending. Cancellation cannot preempt synchronous drawing or metadata compression already running in the current JS task.
- After completion, call `await readNativePngExportChunk(exportID, offset, length)` (line 285) with a zero-based byte offset and `length` at most `maxChunkBytes` (currently 256 KiB). The result `{ exportID, offset, length, base64 }` uses the actual returned byte count, including a short final block. Decode and append each block to the Native temporary file, then call `releaseNativePngExport(exportID)` (line 313). Also release on Native read failure or cancellation after completion. No full PNG is Base64-encoded across the bridge.
- Regression coverage: `excalidraw-app/excalidrawZ/nativePngExport.test.ts` line 57 covers a PNG wider than 16,384 px with an embedded image and a scene round-trip, as well as preflight limits and cancellation/retry. `packages/excalidraw/tests/scene/tiledPng.test.ts` line 503 covers cancellation while waiting for a Worker band; line 542 covers local compression failure while drawing the next band.

### Current File Save Stream

- `window.excalidrawZHelper.requestCurrentFileSaveStream(options)` lives in `excalidraw-app/excalidrawZ/saveStream.js` line 370 and is exposed with `cancelCurrentFileSaveStream(streamId)` from `excalidraw-app/excalidrawZ/index.js` line 623. Both are declared in `packages/excalidraw/global.d.ts` line 126.
- The API returns `{ supported: true }` immediately, then sends ordered native messages through `sendMessage`:
  - `currentFileSaveStreamStarted` with `streamId`, `revision`, `elementCount`, `fileCount`, and `totalBytes`.
  - `currentFileSaveStreamChunk` with `streamId`, sequential `index`, and base64-encoded bytes.
  - `currentFileSaveStreamFinished` with the same summary fields plus `sha256`, or `currentFileSaveStreamFailed` with `message`.
- Chunk bytes concatenate into a UTF-8 JSON document with shape `{ elements, appState, files }`; `revision`, byte count, and hash are stream metadata only.
- Manual saves keep the original one-shot serialization and 1 KB...1 MB chunk range (64 KB default). Scheduled autosaves opt in with `deferWhileDrawing: true`; `excalidraw-app/excalidrawZ/saveStream.js` line 207 serializes and encodes in short tasks with a 5 ms time budget and at most 64 KB per message. SHA-256 still covers the concatenated bytes.
- Autosaves are interrupted by a new canvas pointer, a scene update (private bridge in `packages/excalidraw/components/App.tsx` line 800), or a file load (`excalidraw-app/excalidrawZ/load+save.js` line 186). `cancelCurrentFileSaveStream(streamId)` explicitly cancels an active autosave and returns `{ cancelled: boolean }`; it does not cancel manual saves. Deferred streams send `currentFileSaveStreamFailed` with `{ streamId, code: "autosaveDeferred", message }` exactly once, potentially before `Started`. The host must discard any partial bytes, keep the pending revision dirty, and retry on its autosave schedule instead of requesting a direct snapshot.
- `excalidraw-app/excalidrawZ/saveStream.test.js` covers interruption before and after chunks, encoding and SHA-256, file loads, and the manual path.

### Referenced File Snapshots

- Resolve snapshot files through `excalidraw-app/excalidrawZ/referencedFiles.js`: collect only `fileId` values referenced by the current elements, prefer files from the live `api.getFiles()` dictionary, and query IndexedDB only for missing references.
- Use the same resolver in `getCurrentFileSnapshot()` in `excalidraw-app/excalidrawZ/load+save.js` line 440 and in `requestCurrentFileSaveStream({ includeFiles: true })` in `excalidraw-app/excalidrawZ/saveStream.js`. This preserves files added through `api.addFiles()` before IndexedDB catches up while excluding stale, unreferenced files.
- Cover live-only files, IndexedDB fallback, and unreferenced-file filtering in `excalidraw-app/excalidrawZ/load+save.snapshot.test.js`.

### File Load Completion

- Load Native files directly through `window.excalidrawZHelper.loadFileBuffer(buffer, fileId, requestId)` in `excalidraw-app/excalidrawZ/load+save.js` line 299. Success still returns `{ requestId, fileId, elementCount, durationMs }` and means the scene was applied, not that it has been painted. Parsing, referenced-file lookup, normalization, restore, supersession, and timeout failures reject the Promise.
- The request registry in `excalidraw-app/excalidrawZ/load+save.js` line 49 supersedes older loads before they can apply a scene. The 30-second timeout remains a real failure and reports the stalled stage. Native loading does not use synthetic drop events or `excalidrawz:fileLoadDone`.
- The private `_api._excalidrawZ.applyFileScene()` bridge in `packages/excalidraw/components/App.tsx` line 11652 commits the scene, files, and undo baseline synchronously. The helper updates `currentFileId` in the same commit before observers run (`excalidraw-app/excalidrawZ/load+save.js` line 274). No delayed history reset runs after the commit.
- Image decoding starts on apply but does not block `loadFileBuffer()`. For presentation readiness, use the separate abortable `_api._excalidrawZ.waitForSceneReady()` (`excalidraw-app/excalidrawZ/sceneReady.ts` line 40), which still waits for resources and paint. A hidden WebView can finish loading without producing a frame.
- Regression coverage checks load completion with RAF suspended and first-edit undo (`packages/excalidraw/tests/excalidrawZFileLoad.test.tsx` line 26), plus load identity, supersession, and staged timeout (`excalidraw-app/excalidrawZ/load+save.snapshot.test.js`).
- The Native `loadFileBuffer()` signature is declared in `packages/excalidraw/global.d.ts` line 133. The private `_excalidrawZ` bridge is intentionally excluded from the public `ExcalidrawImperativeAPI` type.

### ExcalidrawZ File AppState

- Keep ExcalidrawZ's intentional `APP_STATE_STORAGE_CONF` divergence from upstream in `packages/excalidraw/appState.ts` line 155-251:
  - Upstream Excalidraw treats these as non-exported browser state. ExcalidrawZ treats them as file state because Native save/load depends on them surviving `cleanAppStateForExport()`.
  - Do not restore these fields to upstream `export: false` during merges unless the Native save/load contract is changed at the same time.
  - Persist current drawing defaults as per-file settings: `currentItemBackgroundColor`, `currentItemEndArrowhead`, `currentItemFillStyle`, `currentItemFontFamily`, `currentItemFontSize`, `currentItemRoundness`, `currentItemArrowType`, `currentItemOpacity`, `currentItemRoughness`, `currentItemStrokeVariability`, `currentItemStartArrowhead`, `currentItemStrokeColor`, `currentItemStrokeStyle`, `currentItemStrokeWidthKey`, and `currentItemTextAlign`.
  - Note the upstream field is now `currentItemStrokeWidthKey`; do not reintroduce the old `currentItemStrokeWidth` storage config entry.
  - Keep ExcalidrawZ user settings aligned with this field rename in `excalidraw-app/excalidrawZ/userSettings.js` line 7-40: emit `currentItemStrokeWidthKey`, preserve `currentItemStrokeWidth` only as a legacy fallback when the key field is missing.
  - Persist viewport camera state as file state: `scrollX`, `scrollY`, and `zoom`.
  - Other transient appState fields are still stripped by `cleanAppStateForExport()`.
  - `.excalidraw` file loads in `packages/excalidraw/data/blob.ts` line 170-181 continue to auto-center only when the imported file does not provide a complete scroll position.

### Cloudflare Deployment

- Deploy the Vite application as a Cloudflare Worker with Static Assets through `wrangler.jsonc`:
  - Static output is read from `excalidraw-app/build`.
  - `not_found_handling: "single-page-application"` keeps direct routes such as `/excalidraw-plus-export` working.
  - No Worker entry point is used; the deployment serves only static assets.
- Keep production builds platform-independent through `scripts/build-app.js`. It resolves `VITE_APP_GIT_SHA` from common Cloudflare, Netlify, Vercel, and CI variables, then falls back to the current Git commit.
- Use `pnpm preview:cloudflare` for a local built-assets preview and `pnpm deploy:cloudflare` for a local build and deployment.
- For Cloudflare Git Builds, use repository root `/`, Node.js 22.13 or newer, build command `pnpm build`, and deploy command `pnpm exec wrangler deploy --config wrangler.jsonc`. Set the production branch to `ExcalidrawZ-core`; the repository default `master` branch does not contain ExcalidrawZ's deployment configuration.
- Before switching domains, allow the Cloudflare preview/custom domain in Firebase and external backend/WebSocket origin policies. Keeping the existing custom domain avoids Native host URL changes.

### Upstream sync — 2026-09-14

- Integrate upstream `e1bb9ff8..afa3a653f` through origin master `9e75060e1`, including bound-arrow text dragging, sticky notes, element creation timestamps, device-pixel snapping, dropdown dismissal, translations, and dark-mode canvas performance.
- Combine sticky-note canvas rendering with ExcalidrawZ's math-image filter and PDF placeholders in `packages/element/src/renderElement.ts` lines 329, 456, and 603. Read image-filter and cached-bitmap pixel ratios from their canvas owner documents at lines 340 and 778.
- Preserve PDF skeleton conversion while adopting upstream constructors and sticky-note geometry normalization in `packages/element/src/transform.ts` line 686.
- Keep per-file drawing defaults and camera state, and persist the new sticky-note stroke/background colors in `packages/excalidraw/appState.ts` line 190. Imported files retain complete saved scroll coordinates; files missing either coordinate center on the restored visible elements in `packages/excalidraw/data/blob.ts` line 161.
- Read selection colors through the mounted element's owner window in `packages/excalidraw/renderer/helpers.ts` line 13, retaining host CSS overrides for editors mounted in another document.
- Retain host-owned Cmd/Ctrl+F, conditional Native library handoff, Native viewport behavior, and the existing async file-load bridge. Regression coverage for camera/default round trips and restored-element centering is in `packages/excalidraw/tests/excalidrawZFileState.test.ts` line 11; owner-document coverage is in `packages/excalidraw/tests/crossDocument.test.tsx`.

### Upstream sync — 2026-09-28

- Integrate upstream `97c68dd37..438d89861` through origin master `740352c8b`. Because the 2026-09-21 draft PR is still open, this core merge also includes its five earlier upstream commits. The new range adds file-drop scene merging, text-tool interactions, library/font top picks, compact styling, and viewport fixes.
- Keep the upstream pan session and clear ExcalidrawZ hover actions while navigating in `packages/excalidraw/components/App.tsx` line 8251. Native pointer-cancel observation remains in the same file near line 9457, alongside upstream gesture cleanup.
- Preserve the ExcalidrawZ atomic file loader for the Native bridge while using upstream undoable replacement for regular web imports and Shift-drop insertion in `packages/excalidraw/components/App.tsx` line 13621. Saved camera restoration still runs through the Native file bridge and the restored app state.
- Use upstream customizable font top picks with ExcalidrawZ font-family values in `packages/excalidraw/components/FontPicker/FontPicker.tsx` line 63. Native font/menu options are optional and read from the editor owner window in `packages/excalidraw/components/FontPicker/FontPickerList.tsx` line 181 and `packages/excalidraw/components/LayerUI.tsx` line 256.
- Preserve ExcalidrawZ lock-toggle notifications and host-owned Cmd/Ctrl+S behavior in `packages/excalidraw/components/App.tsx` line 5486 and `packages/excalidraw/wysiwyg/textWysiwyg.test.tsx` line 970. The text tests reset the global Native pencil session between cases so touch gestures are tested independently.
- Regression tests for file drops and saved camera state are in `packages/excalidraw/tests/fileDrop.test.tsx` line 190 and `packages/excalidraw/tests/excalidrawZFileState.test.ts` line 11.

### Upstream sync — 2026-10-19

- Integrate twenty-one upstream commits from `438d89861..e1b7aacb3` through origin master `afef2040a`. This includes the 2026-10-05 and 2026-10-12 upstream changes whose core integrations were interrupted before publication. Upstream extracts clipboard, text editing, and selection handling into separate `App.*` modules, and improves duplication, crop editing, and wrapping.
- Adopt upstream's `exportScene` API while retaining the Native PNG, JPEG, SVG, and alternate-format export bridge in `excalidraw-app/excalidrawZ/export.js`. The bridge keeps scene embedding, background/theme options, frame export, scale clamping for WebKit, and host message responses. Tests in `excalidraw-app/excalidrawZ/export.test.js` cover the new API handoff.
- Preserve the ExcalidrawZ local viewer session APIs from the core base, hover actions and Native pointer hooks in `packages/excalidraw/components/App.tsx`, host-owned Cmd/Ctrl+F and Cmd/Ctrl+S, and Native file/PDF/library handling with saved-camera restore. Read Native viewport insets from the editor owner window in `packages/excalidraw/components/App.viewport.ts` near line 615, with cross-document regression coverage in `packages/excalidraw/tests/crossDocument.test.tsx`.

### Upstream sync — 2026-10-26

- Integrate six upstream commits from `e1b7aacb3..b7de45e88` through origin master `f4ddaf27d`. The range completes cross-document rendering ownership, adds Instagram embeds and worker export-font loading, improves storage quota errors, lazy-loads Firebase and Mermaid, and refines short arrowheads.
- Keep ExcalidrawZ's math-image dark-mode filter and PDF placeholder while adopting upstream's renderer environment and saved-context structure in `packages/element/src/renderElement.ts` near lines 400 and 650. The math filter creates its temporary canvas through the render environment; text canvas attachment uses its owner document near line 780.
- Retain ExcalidrawZ's disabled automatic pen-mode activation in `packages/excalidraw/components/App.tsx` near line 7940; the Native-controlled pen path remains in `togglePenMode` near line 5078. Retain Native viewport insets and cross-document selection-color coverage in `packages/excalidraw/components/App.viewport.ts` near line 634 and `packages/excalidraw/tests/crossDocument.test.tsx` near lines 220 and 370.
- Keep ExcalidrawZ's deliberate PWA/Sitemap exclusions in `excalidraw-app/vite.config.mts` near line 140 while adopting upstream's stable bundler-helper chunk near line 120. The upstream PWA-only lazy-chunk bookkeeping is not needed without a service worker.

### Upstream sync — 2026-11-02

- Integrate eleven upstream commits from `b7de45e88..8bcdca452` through origin master `cd09c3c3f`. They update Mermaid to version 3 with Pele layout, improve flowchart navigation and arrow routing, refine transform and binding behavior, and add upstream bundle/performance statistics.
- Keep ExcalidrawZ's Native import, camera restore, viewport insets, bridge, host-owned search, and math/PDF rendering while adopting upstream's host-aware label measurement in `packages/excalidraw/components/App.tsx` near line 5322, restored-element cleanup in `packages/excalidraw/data/restore.ts` near line 536, and CPU-backed PNG export in `packages/excalidraw/scene/export.ts` near line 873.
- The application still excludes upstream's PWA and Sitemap configuration in `excalidraw-app/vite.config.mts`; Mermaid service-worker chunk precaching is therefore inactive in ExcalidrawZ. Upstream's performance mark and build SHA use the mounted root's owner window in `excalidraw-app/index.tsx` near line 9.
- Merge the new Mermaid dependency with ExcalidrawZ's existing `elkjs`, `idb-keyval`, and `wrangler` dependencies in `yarn.lock`; the resolved lockfile retains both upstream and ExcalidrawZ package requirements.

### Upstream sync — 2026-11-09

- Integrate four upstream commits from `8bcdca452..701b901a0` through origin master `a8a6fafd5`. This updates Mermaid to 3.6.0 with elbow flowcharts, Gantt, quadrant charts, and timelines; fixes frame-arrow clipping; and updates the SDK documentation redirects.
- Adopt upstream's frame-arrow movement and clipping behavior in `packages/excalidraw/components/App.tsx` near lines 5686 and 6361 and `packages/excalidraw/renderer/staticSvgScene.ts` near line 86. Native viewport insets, saved camera restore, file/library bridges, host-owned search, and math/PDF rendering remain in the ExcalidrawZ core base.
- Pass the shared Mermaid conversion configuration to clipboard imports in `packages/excalidraw/components/App.clipboard.ts` near line 218, matching the Mermaid 3.6.0 dependency in `packages/excalidraw/package.json` near line 91.
- Prune unused lock entries left after the Mermaid upgrade without changing the resolved dependency tree. `yarn.lock` keeps `@excalidraw/mermaid-to-excalidraw@3.6.0` (line 1654) and `pele@1.13.0` (line 7918).

### Upstream sync — 2026-11-23

- Integrate nine new upstream commits from `82190fb28..9c2e462ec` through origin master `fc063f9b1`. Because the November 16 integration has not yet reached ExcalidrawZ-core, this merge also includes its seven earlier commits from `701b901a0..82190fb28`: the minimap, zoom menu, and text resizing/wrapping changes. This week's range improves cross-document color-picker focus, large-group frame dragging, text-editor lifetime and external updates, and flowchart navigation.
- Preserve the ExcalidrawZ imperative file-scene API alongside upstream's UI configuration in `packages/excalidraw/components/App.tsx` near line 485. Native `ui={false}`, saved-camera restore, viewport insets, file/library bridges, host-owned search, and math/PDF rendering remain in the core base. The minimap Worker and timing use the editor owner window in `packages/excalidraw/components/Minimap/minimap-controller.chunk.ts` near lines 106 and 359.
- Keep ExcalidrawZ's PWA/Sitemap exclusion in `excalidraw-app/vite.config.mts` and its deleted `public/robots.txt`; upstream's service-worker fallback, sitemap, and robots changes target the public Excalidraw website. The new route for cloud export remains in `excalidraw-app/app_routes.ts` near line 9 and `vercel.json`.
- Adopt upstream's window-blur and external scene-update handling for text editing in `packages/excalidraw/wysiwyg/textWysiwyg.tsx` near lines 1220 and 1453, with cross-document focus coverage in `packages/excalidraw/tests/crossDocument.test.tsx` near line 79.

### Native scene storage (2026-11-23)

- The native editor sets `window.__excalidrawZNativeSceneStorage = true` before startup. `excalidraw-app/data/LocalData.ts` (line 91) skips writing scene elements and their browser sync version; `excalidraw-app/data/localStorage.ts` (line 45) skips reading browser scene elements. Browser `appState` and IndexedDB media caching remain enabled, and the legacy scene key is left untouched.
- `excalidraw-app/App.tsx` skips initial cache pruning before the native document's file references are known (line 617), prevents hash navigation from falling back to a browser scene while still handling explicit import links (line 642), and skips cross-tab scene updates while retaining media sync (line 690). Without the flag, browser behavior is unchanged. Regression coverage starts at `excalidraw-app/tests/nativeSceneStorage.test.tsx` line 50.

### Native scene file drop

- `packages/excalidraw/components/App.tsx` hides the browser file-drop overlay in the native host (line 2761) and forwards dropped `.excalidraw` files instead of replacing or merging the active scene (line 11194). JSON files recognized as Excalidraw scenes are also forwarded (line 11484). Native PNG/SVG drops insert images even when they contain embedded scene data.
- `excalidraw-app/excalidrawZ/load+save.js` (line 624) posts `{ event: "onDropExcalidrawFile", data: { fileName, fileSize, dataString } }` over the existing WebKit bridge. `fileSize` is in bytes; `dataString` is the original file decoded as UTF-8. The host validates the file and chooses where to open or import it. No reply is required, and the Web canvas and current file ID are unchanged even if delivery fails.

### Native file drop notifications

- After adding both message handlers, call `window.excalidrawZHelper.setNativeFileDropNotificationsEnabled(true)` (`excalidraw-app/excalidrawZ/index.js` line 630). Notifications are off by default. Only native canvas file drops are tracked, not text or simulated image imports.
- `excalidraw-app/excalidrawZ/nativeFileDrop.ts` (line 71) sends `onFileDropStarted` before reading file contents. Its `data` is `{ dropId, files: [{ fileName, fileSize, mimeType }], sceneX, sceneY }`. `files` may be empty when WebKit supplies no metadata. `dropId` is per drop, not per file. Coordinates are captured in scene units at drop time.
- `onFileDropFinished` has `data: { dropId, status, message? }`. Web reports `handled`, `ignored`, `failed`, `cancelled`, or `forwarded`. `forwarded` only means Web posted the payload; Swift owns completion. When notifications are enabled, `onDropPDF`, `onDropExcalidrawFile`, and `onLoadLibrary` carry the same `data.dropId`. No acknowledgement is required.
- The host can call `window.excalidrawZHelper.cancelNativeFileDrop(dropId)` (`excalidraw-app/excalidrawZ/index.js` line 632). `{ cancelled: true }` means Web accepted cancellation and emits `onFileDropFinished` with `status: "cancelled"`. `{ cancelled: false }` means the drop is no longer pending in Web or the ID is unknown. Swift should still cancel its own work and discard a late payload for that ID. Cancellation aborts active file readers; image decode or other work that cannot be interrupted is discarded before insertion (`packages/excalidraw/components/App.tsx` line 11064), leaving no placeholders or undo entries.
- PDF drop encoding uses the browser's async data URL reader instead of a JS byte loop (`excalidraw-app/excalidrawZ/pdf.js` line 235). The existing `base64Data` format is unchanged. Drop ordering and compatibility coverage starts at `packages/excalidraw/tests/fileDrop.test.tsx` line 287, and cancellation coverage at line 463.

### Upstream sync — 2026-11-30

- Integrate eight upstream commits from `9c2e462ec..a0d99e719` through origin master `d86957f53`. Keep the ExcalidrawZ integration notes in this README and link to the refreshed upstream documentation above.
- Plain multiline text pastes as one element with a toast action to split it. The choice can be remembered in app state. See `packages/excalidraw/components/App.clipboard.ts` near lines 445 and 669. Toast creation and cancellation use the mounted element's window in `packages/excalidraw/components/Toast.tsx` near lines 56 and 63.
- Add Alt inline binding for elbow arrows in `packages/excalidraw/components/App.tsx` near line 5556, keep groups intact during drags inside the same frame in `packages/excalidraw/components/App.selectionTool.ts` near line 1196, and free the WebAssembly result after subsetting export fonts in `packages/excalidraw/subset/woff2/woff2-loader.ts` near line 21.

### Upstream sync — 2026-12-07

- Integrate twelve upstream commits from `a0d99e719..4ad1c828a` through origin master `611f69c15`. The range adds editor UI regions, font providers, recent commands, display scale for image export, retries for Mermaid chunk loading, and the vendored `@excalidraw/sloppy` renderer.
- Adopt the pnpm workspace and Node 22.13 minimum in `package.json` near line 4 and `pnpm-workspace.yaml` near line 1. The app declares its Native Mermaid, Sloppy, ELK, and IndexedDB dependencies directly, and the Cloudflare scripts in `package.json` near line 80 use pnpm. `excalidraw-app/vite.config.mts` keeps the fork's PWA and sitemap exclusions.
- Allow the locked `workerd` version to install its platform binary for Wrangler in `pnpm-workspace.yaml` near line 25.
- Keep Native chrome hidden in the new regions while retaining stats and the configured zoom and minimap controls. See `packages/excalidraw/components/LayerUI.tsx` near lines 270 and 606. The region resize and command palette callbacks use the owning window or document.
- Keep saved font ID 1 for ExcalidrawZ Mixed. Virgil has its own ID 11, and the old CSS-style `font: "20px Virgil"` field still restores as Excalifont. Native system fonts keep the names provided by the host in `excalidraw-app/excalidrawZ/font.js` near line 7 and `packages/excalidraw/components/FontPicker/useFontCatalog.tsx` near line 312. Provider fonts use upstream's separate resolution path.
- Preserve the Native paste and drop handoff, scene storage ownership, host search, viewport insets, and saved camera. `excalidraw-app/excalidrawZ/sceneReady.ts` near line 56 uses the new font loader for the separate resource and paint wait, while `packages/excalidraw/components/App.tsx` near line 11529 still acknowledges Native file application without waiting for paint.

### Upstream sync, 2026-12-14

- Integrate 20 upstream commits from `4ad1c828a..3eeb6026b` through origin master `7c7913914`. The range adds smoother collaborator cursors and transforms, a compact collaboration message format, context menu submenus, toolbar folding by priority, and ellipse arcs.
- Route both collaboration message formats through the upstream handler in `excalidraw-app/collab/Collab.tsx` near line 750. Native still receives scene and collaborator updates, including the latest pointer and button. The cursor stream stays outside React collaborator state. See the bridge near lines 1297 and 1503 and its test in `excalidraw-app/tests/collabPointers.test.tsx` near line 131.
- Keep the new context menu controller in `packages/excalidraw/components/App.contextMenu.tsx` near line 68 and retain Native file application in `packages/excalidraw/components/App.tsx` near line 11593. PDF embeds keep iOS pointer interaction near line 2010 and the rectangular hit tests in `packages/element/src/collision.ts` near line 656 and `packages/element/src/distance.ts` near line 49.
- Keep host-owned Cmd/Ctrl+F, Native file and library handoff, viewport insets, and saved camera. `packages/excalidraw/tests/export.test.tsx` near line 171 decodes an exported SVG and checks the saved pan and zoom.
- Use the live editor state for Native pen tool switching in `excalidraw-app/excalidrawZ/interaction.js` near line 5. Pen input before initialization is safe even when browser storage has no saved scene.

### Upstream sync, 2026-12-21

- Integrate 10 upstream commits from `3eeb6026b..9743fa54f` through origin master `fbc4d7d90`. The range includes the redesigned image export dialog, tiled PNG encoding with cancellation, and fixes for selection, frame deletion, and arrow binding.
- Keep the Native Mermaid and Sloppy dependencies alongside the updated username generator in `excalidraw-app/package.json` near line 35. The lockfile retains the fork's dependency graph and PWA exclusions.
- Preserve camera metadata in SVG and in the upstream tiled PNG path. See `packages/excalidraw/tests/export.test.tsx` near line 188 and `packages/excalidraw/tests/scene/tiledPng.test.ts` near line 565. Background exports check the original scene before updating its file handle in `packages/excalidraw/components/App.tsx` near line 2974. Native file application near line 11640 resets that scene and acknowledges the host.
- Keep focus and timers in the dialog's owning document and window in `packages/excalidraw/components/Dialog.tsx` near line 55, including when the editor is embedded in another window.

### Upstream sync, 2026-12-28

- Integrate three upstream commits from `9743fa54f..65d0ecd90` through origin master `b5ab810f1`. The range isolates generated iframe content, smooths the lasso outline, and avoids static canvas redraws while drawing a new line.
- Keep Native PDF rendering and iOS interaction in `packages/excalidraw/components/App.tsx` near line 2096. Generated content uses the upstream sandbox and policy in the same render block. Regular approved embeds retain their own rendering path. The PDF regression is in `packages/excalidraw/tests/embeddable.test.tsx` near line 342.
- Keep Native zoom rendering and tiled PNG export alongside the upstream drawing changes. See `packages/excalidraw/components/canvases/StaticCanvas.tsx` near line 121 and `excalidraw-app/excalidrawZ/nativePngExport.ts` near line 96. Native file application and acknowledgement remain in `packages/excalidraw/components/App.tsx` near line 11779.
