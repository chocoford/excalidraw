import rough from "roughjs/bin/rough";

import { FRAME_STYLE } from "@excalidraw/common";
import { getElementBounds, isFrameLikeElement } from "@excalidraw/element";

import type { StaticSceneRenderConfig } from "@excalidraw/excalidraw/scene/types";

const MAX_OVERVIEW_ZOOM = 0.35;
const MAX_GESTURE_ZOOM = 0.55;
const MAX_OVERVIEW_UPSCALE = 1.25;
const MAX_GESTURE_UPSCALE = 1.75;
const MIN_ELEMENTS = 2_000;
const MAX_CACHE_PIXELS = 8_388_608; // At most 32 MiB for the scene bitmap.
const MAX_CACHE_SIDE = 4096;
const RASTER_PADDING = 8;
const BUILD_SLICE_MS = 5;
const PREWARM_DELAY_MS = 450;

type DrawScene = (
  config: StaticSceneRenderConfig,
  buildingOverview?: boolean,
) => Generator<void, void, unknown>;

type Overview = {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  zoom: number;
  frameStyleZoom: number | null;
};

type Entry = {
  latest: StaticSceneRenderConfig;
  ownerWindow: Window;
  drawScene: DrawScene;
  fileId?: string;
  timer?: number;
  frame?: number;
  job?: ReturnType<typeof buildOverview>;
  overview?: Overview;
};

const entries = new WeakMap<HTMLCanvasElement, Entry>();
const prewarmedFiles = new WeakMap<HTMLCanvasElement, string | undefined>();

export const cancelOverview = (canvas: HTMLCanvasElement) => {
  const entry = entries.get(canvas);
  if (!entry) {
    return;
  }
  entries.delete(canvas);
  stopScheduledWork(entry);
  entry.job?.return(undefined);
  clearRaster(entry);
};

const clearRaster = (entry: Entry) => {
  if (entry.overview) {
    entry.overview.canvas.width = 0;
    entry.overview = undefined;
  }
};

const stopScheduledWork = (entry: Entry) => {
  entry.ownerWindow.clearTimeout(entry.timer);
  entry.timer = undefined;
  if (entry.frame !== undefined) {
    entry.ownerWindow.cancelAnimationFrame(entry.frame);
    entry.frame = undefined;
  }
};

function* buildOverview(
  entry: Entry,
): Generator<void, Overview | undefined, unknown> {
  const config = entry.latest;
  const { canvas, scale, elementsMap, appState, renderConfig } = config;
  const visibleElements = [];
  const { enabled, clip, outline } = appState.frameRendering;
  let hasStyledFrame = false;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of elementsMap.values()) {
    // The bounds omit paint outside the geometry, such as ink and link icons.
    const padding = Math.max(element.strokeWidth * 5, element.link ? 24 : 0);
    const [x1, y1, x2, y2] = getElementBounds(element, elementsMap);
    left = Math.min(left, x1 - padding);
    top = Math.min(top, y1 - padding);
    right = Math.max(right, x2 + padding);
    bottom = Math.max(bottom, y2 + padding);
    hasStyledFrame ||=
      enabled && (clip || outline) && isFrameLikeElement(element);
    visibleElements.push(element);
    yield;
  }

  // Use the latest camera after the bounds pass, not the zoom at prewarm start.
  const frameStyleZoom = hasStyledFrame
    ? Math.min(entry.latest.appState.zoom.value, MAX_OVERVIEW_ZOOM)
    : null;
  if (frameStyleZoom && outline) {
    const margin = FRAME_STYLE.strokeWidth / frameStyleZoom;
    left -= margin;
    top -= margin;
    right += margin;
    bottom += margin;
  }

  const sceneWidth = right - left;
  const sceneHeight = bottom - top;
  if (
    !Number.isFinite(sceneWidth + sceneHeight) ||
    sceneWidth <= 0 ||
    sceneHeight <= 0
  ) {
    return;
  }

  // Choose one backing resolution for the scene, rather than rebuilding at
  // each camera zoom. Leave room for frame outlines and rounding.
  const maxContentSide = MAX_CACHE_SIDE - 2 * RASTER_PADDING - 2;
  const deviceZoom = Math.min(
    MAX_OVERVIEW_ZOOM * scale,
    maxContentSide / sceneWidth,
    maxContentSide / sceneHeight,
    Math.sqrt(MAX_CACHE_PIXELS / (sceneWidth * sceneHeight)) * 0.99,
  );
  const x = Math.floor(left * deviceZoom) - RASTER_PADDING;
  const y = Math.floor(top * deviceZoom) - RASTER_PADDING;
  const width = Math.ceil(right * deviceZoom) - x + RASTER_PADDING;
  const height = Math.ceil(bottom * deviceZoom) - y + RASTER_PADDING;
  const zoom = deviceZoom / scale;
  if (
    !(zoom > 0) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_CACHE_SIDE ||
    height > MAX_CACHE_SIDE ||
    width * height > MAX_CACHE_PIXELS
  ) {
    return;
  }
  const raster = canvas.ownerDocument.createElement("canvas");
  raster.width = width;
  raster.height = height;
  if (!raster.getContext("2d")) {
    return;
  }
  const scratchCanvas = canvas.ownerDocument.createElement("canvas");
  let complete = false;
  try {
    yield* entry.drawScene(
      {
        ...config,
        canvas: raster,
        rc: rough.canvas(raster),
        visibleElements,
        appState: {
          ...appState,
          width: width / scale,
          height: height / scale,
          zoom: { value: zoom as typeof appState.zoom.value },
          scrollX: -x / deviceZoom,
          scrollY: -y / deviceZoom,
          shouldCacheIgnoreZoom: true,
        },
        renderConfig: {
          ...renderConfig,
          overview: { scratchCanvas, frameStyleZoom: frameStyleZoom ?? zoom },
        },
      },
      true,
    );
    complete = true;
    return { canvas: raster, x, y, zoom, frameStyleZoom };
  } finally {
    scratchCanvas.width = 0;
    if (!complete) {
      raster.width = 0;
    }
  }
}

const canPaintOverview = (
  { zoom, shouldCacheIgnoreZoom: gesture }: StaticSceneRenderConfig["appState"],
  rasterZoom: number,
) =>
  zoom.value <= (gesture ? MAX_GESTURE_ZOOM : MAX_OVERVIEW_ZOOM) &&
  zoom.value / rasterZoom <=
    (gesture ? MAX_GESTURE_UPSCALE : MAX_OVERVIEW_UPSCALE);

const needsSettledFrameRaster = (
  appState: StaticSceneRenderConfig["appState"],
  overview: Overview,
) =>
  !appState.shouldCacheIgnoreZoom &&
  overview.frameStyleZoom !== null &&
  overview.frameStyleZoom !== appState.zoom.value;

const paintOverview = (
  config: StaticSceneRenderConfig,
  overview: Overview,
  drawScene: DrawScene,
) => {
  const { canvas, appState, scale } = config;
  const zoom = appState.zoom.value;
  const ratio = zoom / overview.zoom;
  if (
    !canPaintOverview(appState, overview.zoom) ||
    needsSettledFrameRaster(appState, overview)
  ) {
    return false;
  }

  const x = Math.round(appState.scrollX * zoom * scale);
  const y = Math.round(appState.scrollY * zoom * scale);
  if (!Number.isFinite(x + y)) {
    return false;
  }
  // Keep the background and grid pixel-aligned at the actual viewport zoom.
  drawScene({ ...config, visibleElements: [] }).next();
  const context = canvas.getContext("2d")!;
  context.save();
  try {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.imageSmoothingEnabled = true;
    context.drawImage(
      overview.canvas,
      overview.x * ratio + x,
      overview.y * ratio + y,
      overview.canvas.width * ratio,
      overview.canvas.height * ratio,
    );
  } finally {
    context.restore();
  }
  return true;
};

const advanceOverview = (entry: Entry, deadline: number) => {
  const job = entry.job!;
  try {
    do {
      const result = job.next();
      if (result.done) {
        entry.job = undefined;
        entry.overview = result.value;
        if (entry.overview) {
          prewarmedFiles.set(entry.latest.canvas, entry.fileId);
        }
        return;
      }
    } while (entry.ownerWindow.performance.now() < deadline);
  } catch (error) {
    // A failed preview must not interfere with the normal renderer.
    entry.job = undefined;
    console.warn("[ExcalidrawZ] Overview raster unavailable", error);
  }
};

const scheduleOverview = (entry: Entry, delay: number) => {
  const { ownerWindow, latest } = entry;
  const { canvas } = latest;
  const step = () => {
    if (entries.get(canvas) !== entry) {
      return;
    }
    if (
      !canvas.isConnected ||
      canvas.ownerDocument.defaultView !== ownerWindow
    ) {
      cancelOverview(canvas);
      return;
    }
    entry.frame = undefined;
    advanceOverview(entry, ownerWindow.performance.now() + BUILD_SLICE_MS);
    if (entry.job) {
      entry.frame = ownerWindow.requestAnimationFrame(step);
    } else if (entry.overview && !refreshSettledFrameRaster(entry)) {
      paintOverview(entry.latest, entry.overview, entry.drawScene);
    }
  };
  const requestFrame = () => {
    entry.timer = undefined;
    entry.frame = ownerWindow.requestAnimationFrame(step);
  };
  if (delay) {
    entry.timer = ownerWindow.setTimeout(requestFrame, delay);
  } else {
    requestFrame();
  }
};

const refreshSettledFrameRaster = (entry: Entry): boolean => {
  const { overview, latest } = entry;
  if (
    !overview ||
    !canPaintOverview(latest.appState, overview.zoom) ||
    !needsSettledFrameRaster(latest.appState, overview)
  ) {
    return false;
  }
  // Live drawing remains exact while the single scene bitmap is rebuilt.
  clearRaster(entry);
  entry.job = buildOverview(entry);
  scheduleOverview(entry, 0);
  return true;
};

/** Prewarm a bounded scene raster and reuse it across nearby camera zooms. */
export const tryRenderOverview = (
  config: StaticSceneRenderConfig,
  drawScene: DrawScene,
): boolean => {
  const { canvas, canvasNonce, appState, renderConfig, scale, elementsMap } =
    config;
  const ownerWindow = canvas?.ownerDocument?.defaultView;
  if (ownerWindow?.__excalidrawZNativeSceneStorage !== true) {
    return false;
  }

  if (
    !canvasNonce ||
    !(scale > 0) ||
    !(appState.zoom.value > 0) ||
    !Number.isFinite(scale + appState.zoom.value) ||
    elementsMap.size < MIN_ELEMENTS ||
    elementsMap.size !== config.allElementsMap.size ||
    appState.openDialog ||
    appState.frameToHighlight ||
    appState.croppingElementId ||
    appState.selectedElementsAreBeingDragged ||
    Object.keys(appState.selectedElementIds).length > 0 ||
    renderConfig.isExporting ||
    renderConfig.clipToFrame ||
    renderConfig.elementRenderOverrides?.size ||
    renderConfig.elementsPendingErasure.size ||
    renderConfig.pendingFlowchartNodes?.length ||
    !canvas.width ||
    !canvas.height
  ) {
    cancelOverview(canvas);
    return false;
  }

  const fileId = ownerWindow.excalidrawZHelper?.currentFileId;
  let entry = entries.get(canvas);
  const previous = entry?.latest;
  const buildNow =
    appState.zoom.value <=
      (appState.shouldCacheIgnoreZoom ? MAX_GESTURE_ZOOM : MAX_OVERVIEW_ZOOM) &&
    config.visibleElements.length >= MIN_ELEMENTS;
  if (
    !entry ||
    !previous ||
    entry.ownerWindow !== ownerWindow ||
    entry.fileId !== fileId ||
    previous.canvasNonce !== canvasNonce ||
    previous.scale !== scale ||
    previous.renderConfig.theme !== renderConfig.theme ||
    previous.renderConfig.renderEnvironment !==
      renderConfig.renderEnvironment ||
    previous.renderConfig.renderLinks !== renderConfig.renderLinks ||
    previous.appState.viewBackgroundColor !== appState.viewBackgroundColor ||
    previous.appState.frameRendering.enabled !==
      appState.frameRendering.enabled ||
    previous.appState.frameRendering.clip !== appState.frameRendering.clip ||
    previous.appState.frameRendering.outline !== appState.frameRendering.outline
  ) {
    cancelOverview(canvas);
    // Do not keep rebuilding a speculative overview between strokes at normal
    // zoom. After prewarming a file once, rebuild when returning to overview.
    if (
      appState.zoom.value > MAX_GESTURE_ZOOM &&
      prewarmedFiles.has(canvas) &&
      prewarmedFiles.get(canvas) === fileId
    ) {
      return false;
    }
    entry = {
      latest: config,
      ownerWindow,
      drawScene,
      fileId,
    };
    entry.job = buildOverview(entry);
    entries.set(canvas, entry);
    scheduleOverview(entry, buildNow ? 0 : PREWARM_DELAY_MS);
  } else {
    entry.latest = config;
    if (entry.timer !== undefined && buildNow) {
      ownerWindow.clearTimeout(entry.timer);
      scheduleOverview(entry, 0);
    }
  }

  return (
    !refreshSettledFrameRaster(entry) &&
    !!entry.overview &&
    paintOverview(config, entry.overview, drawScene)
  );
};
