import { vi } from "vitest";

import { toBrandedType } from "@excalidraw/common";
import {
  Scene,
  elementWithCanvasCache,
  renderElement,
  syncInvalidIndices,
} from "@excalidraw/element";
import { getDefaultAppState } from "@excalidraw/excalidraw/appState";
import { renderStaticScene } from "@excalidraw/excalidraw/renderer/staticScene";
import { getNormalizedZoom } from "@excalidraw/excalidraw/scene/normalize";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { pointFrom } from "@excalidraw/math";
import { rough } from "@excalidraw/sloppy";

import type { StaticSceneRenderConfig } from "@excalidraw/excalidraw/scene/types";
import type { LocalPoint } from "@excalidraw/math";

import { cancelOverview } from "./overviewCanvasCache";

vi.mock("@excalidraw/element", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@excalidraw/element")>()),
  renderElement: vi.fn(),
}));

const makeRenderConfig = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  document.body.append(canvas);
  const strokes = Array.from({ length: 2_100 }, (_, i) =>
    API.createElement({
      type: "freedraw",
      id: `stroke-${i}`,
      x: i * 0.5,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(5, 8)],
      backgroundColor: "transparent",
    }),
  );
  const scene = new Scene(syncInvalidIndices(strokes));
  const config: StaticSceneRenderConfig = {
    canvas,
    canvasNonce: "scene-1",
    rc: rough.canvas(canvas),
    scale: 2,
    visibleElements: scene.getNonDeletedElements(),
    allElementsMap: scene.getNonDeletedElementsMap(),
    elementsMap: toBrandedType<StaticSceneRenderConfig["elementsMap"]>(
      scene.getNonDeletedElementsMap(),
    ),
    appState: {
      ...getDefaultAppState(),
      width: 320,
      height: 240,
      offsetTop: 0,
      offsetLeft: 0,
      zoom: { value: getNormalizedZoom(0.25) },
    },
    renderConfig: {
      scale: 2,
      theme: "light",
      canvasBackgroundColor: "#ffffff",
      embedsValidationStatus: new Map(),
      elementsPendingErasure: new Set(),
      imageCache: new Map(),
      renderGrid: false,
      isExporting: false,
      pendingFlowchartNodes: null,
    },
  };
  return { config, scene, strokes };
};

describe("ExcalidrawZ overview canvas cache", () => {
  let frames: Map<number, FrameRequestCallback>;
  let fixtures: ReturnType<typeof makeRenderConfig>[];
  const createCanvas = () => {
    const fixture = makeRenderConfig();
    fixtures.push(fixture);
    return fixture;
  };
  const runFrame = () => {
    const pending = Array.from(frames.values());
    frames.clear();
    for (const callback of pending) {
      callback(performance.now());
    }
  };
  const finishBuild = () => {
    vi.runAllTimers();
    while (frames.size) {
      runFrame();
    }
  };

  beforeEach(() => {
    frames = new Map();
    fixtures = [];
    let index = 0;
    let timestamp = 0;
    vi.useFakeTimers();
    vi.stubGlobal("__excalidrawZNativeSceneStorage", true);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.set(++index, callback);
      return index;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      frames.delete(id);
    });
    vi.spyOn(performance, "now").mockImplementation(() => timestamp++);
    vi.mocked(renderElement).mockReset();
  });

  afterEach(() => {
    for (const { config } of fixtures) {
      cancelOverview(config.canvas);
      config.canvas.remove();
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("builds in short frames and reuses the same raster while pinching and after settling", () => {
    const { config, strokes } = createCanvas();
    const draw = vi.spyOn(config.canvas.getContext("2d")!, "drawImage");
    renderStaticScene({ ...config, visibleElements: [] });
    vi.runAllTimers();
    while (!vi.mocked(renderElement).mock.calls.length && frames.size) {
      runFrame();
    }
    expect(renderElement).toHaveBeenCalled();
    expect(vi.mocked(renderElement).mock.calls.length).toBeLessThan(
      strokes.length,
    );
    expect(draw).not.toHaveBeenCalled();
    finishBuild();
    expect(renderElement).toHaveBeenCalledTimes(strokes.length);
    const [source, , , width, height] = draw.mock.calls[0];

    const zoomed = {
      ...config.appState,
      zoom: { value: getNormalizedZoom(0.35) },
      scrollX: 20,
      shouldCacheIgnoreZoom: true,
    };
    renderStaticScene({ ...config, appState: zoomed });
    const [sourceAfterZoom, , , widthAfterZoom, heightAfterZoom] =
      draw.mock.calls.at(-1)!;
    expect(sourceAfterZoom).toBe(source);
    expect(widthAfterZoom / width).toBeCloseTo(0.35 / 0.25);
    expect(heightAfterZoom / height).toBeCloseTo(0.35 / 0.25);
    const settled = {
      ...zoomed,
      shouldCacheIgnoreZoom: false,
      scrollX: -3_000,
    };
    renderStaticScene({ ...config, appState: settled, visibleElements: [] });
    expect(draw.mock.calls.at(-1)?.[0]).toBe(source);
    expect(renderElement).toHaveBeenCalledTimes(strokes.length);
    expect(frames.size).toBe(0);
  });

  it("prewarms outside the overview and discards unfinished work on a scene change", () => {
    const { config, strokes } = createCanvas();
    const draw = vi.spyOn(config.canvas.getContext("2d")!, "drawImage");
    const highZoom = {
      ...config,
      visibleElements: [],
      appState: { ...config.appState, zoom: { value: getNormalizedZoom(2) } },
    };
    renderStaticScene(highZoom);
    vi.runAllTimers();
    runFrame();
    expect(frames.size).toBe(1);

    renderStaticScene({ ...highZoom, canvasNonce: "scene-2" });
    expect(frames.size).toBe(0);
    finishBuild();
    expect(renderElement).toHaveBeenCalledTimes(strokes.length);
    expect(draw).not.toHaveBeenCalled();
    renderStaticScene({ ...config, canvasNonce: "scene-2" });
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("starts building immediately at dense zoom without finishing synchronously", () => {
    const { config, strokes } = createCanvas();
    const draw = vi.spyOn(config.canvas.getContext("2d")!, "drawImage");
    const highZoom = {
      ...config,
      visibleElements: [],
      appState: { ...config.appState, zoom: { value: getNormalizedZoom(2) } },
    };
    renderStaticScene(highZoom);
    expect(frames.size).toBe(0);
    renderStaticScene({
      ...config,
      appState: { ...config.appState, shouldCacheIgnoreZoom: true },
    });
    expect(frames.size).toBe(1);
    expect(draw).not.toHaveBeenCalled();
    expect(
      vi
        .mocked(renderElement)
        .mock.calls.every(
          ([, , , , context]) => context.canvas === config.canvas,
        ),
    ).toBe(true);
    vi.mocked(renderElement).mockClear();
    finishBuild();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(renderElement).toHaveBeenCalledTimes(strokes.length);
    expect(frames.size).toBe(0);
  });

  it("keeps the normal path for web mode, exports and active edits", () => {
    const { config } = createCanvas();
    const pendingTimers = vi.getTimerCount();
    vi.stubGlobal("__excalidrawZNativeSceneStorage", false);
    renderStaticScene(config);
    vi.stubGlobal("__excalidrawZNativeSceneStorage", true);
    renderStaticScene({
      ...config,
      renderConfig: { ...config.renderConfig, isExporting: true },
    });
    renderStaticScene({
      ...config,
      appState: {
        ...config.appState,
        selectedElementIds: { "stroke-0": true },
      },
    });
    expect(
      vi
        .mocked(renderElement)
        .mock.calls.every(
          ([, , , , context]) => context.canvas === config.canvas,
        ),
    ).toBe(true);
    expect(vi.getTimerCount()).toBe(pendingTimers);
    expect(frames.size).toBe(0);
  });

  it("caches a flowchart with no strokes, including frame clipping, linked elements, and bound labels", () => {
    const { config, scene } = createCanvas();
    const draw = vi.spyOn(config.canvas.getContext("2d")!, "drawImage");
    const frame = API.createElement({ type: "frame", x: 40, y: 40 });
    const arrow = API.createElement({
      type: "arrow",
      frameId: frame.id,
      boundElements: [{ id: "edge-label", type: "text" }],
    });
    const label = API.createElement({
      type: "text",
      id: "edge-label",
      containerId: arrow.id,
      frameId: frame.id,
    });
    const link = {
      ...API.createElement({ type: "rectangle", frameId: frame.id }),
      link: "https://example.com",
    };
    const image = API.createElement({ type: "image", status: "pending" });
    const iframe = API.createElement({ type: "iframe", x: 150 });
    const nodes = Array.from({ length: 2_000 }, (_, i) =>
      API.createElement({ type: i % 2 ? "ellipse" : "diamond", x: i / 2 }),
    );
    scene.replaceAllElements(
      syncInvalidIndices([label, arrow, iframe, ...nodes, frame, link, image]),
    );
    const elements = scene.getNonDeletedElementsMap();
    const mixed = {
      ...config,
      elementsMap:
        toBrandedType<StaticSceneRenderConfig["elementsMap"]>(elements),
      allElementsMap: elements,
      visibleElements: [],
      renderConfig: { ...config.renderConfig, renderGrid: true },
    };
    renderStaticScene(mixed);
    finishBuild();
    expect(draw).toHaveBeenCalledTimes(1);
    const calls = vi.mocked(renderElement).mock.calls;
    expect(calls.map(([element]) => element.id)).toEqual([
      arrow.id,
      label.id,
      ...nodes.map(({ id }) => id),
      frame.id,
      link.id,
      image.id,
      iframe.id,
    ]);
    const rasterContext = calls[0][4];
    expect(rasterContext.canvas).toBe(draw.mock.calls[0][0]);
    expect(rasterContext.clip).toHaveBeenCalled();

    // Frame settings affect cached pixels even if no scene elements changed.
    renderStaticScene({
      ...mixed,
      appState: {
        ...mixed.appState,
        frameRendering: { ...mixed.appState.frameRendering, clip: false },
      },
    });
    expect(draw).toHaveBeenCalledTimes(1);
    finishBuild();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(draw.mock.calls[1][0]).not.toBe(rasterContext.canvas);
  });

  it("prewarms offscreen shapes using one scratch canvas without populating the live bitmap cache", async () => {
    const actual = await vi.importActual<typeof import("@excalidraw/element")>(
      "@excalidraw/element",
    );
    vi.mocked(renderElement).mockImplementation(actual.renderElement);
    const { config, scene } = createCanvas();
    scene.replaceAllElements(
      syncInvalidIndices(
        Array.from({ length: 2_000 }, (_, i) =>
          API.createElement({ type: "rectangle", x: i / 2, roughness: 0 }),
        ),
      ),
    );
    const nodes = scene.getNonDeletedElements();
    const elements = scene.getNonDeletedElementsMap();
    const sceneConfig = {
      ...config,
      allElementsMap: elements,
      elementsMap:
        toBrandedType<StaticSceneRenderConfig["elementsMap"]>(elements),
    };
    vi.stubGlobal("__excalidrawZNativeSceneStorage", false);
    renderStaticScene({ ...sceneConfig, visibleElements: [nodes[0]] });
    const liveBitmap = elementWithCanvasCache.get(nodes[0]);
    expect(liveBitmap).toBeDefined();

    vi.stubGlobal("__excalidrawZNativeSceneStorage", true);
    vi.mocked(renderElement).mockClear();
    renderStaticScene({ ...sceneConfig, visibleElements: [] });
    finishBuild();
    const calls = vi.mocked(renderElement).mock.calls;
    expect(calls).toHaveLength(nodes.length);
    const scratch = calls[0][5].overview?.scratchCanvas;
    expect(scratch).toBeInstanceOf(HTMLCanvasElement);
    expect(
      calls.every(
        ([, , , , , options]) => options.overview?.scratchCanvas === scratch,
      ),
    ).toBe(true);
    expect(scratch?.width).toBe(0);
    expect(elementWithCanvasCache.get(nodes[0])).toBe(liveBitmap);
    expect(
      nodes.slice(1).every((node) => !elementWithCanvasCache.has(node)),
    ).toBe(true);
  });

  it("draws remote transforms live instead of using a previously cached overview", () => {
    const { config, strokes } = createCanvas();
    const draw = vi.spyOn(config.canvas.getContext("2d")!, "drawImage");
    const offsets = new Map<string, { x: number; y: number }>();
    const sceneConfig = {
      ...config,
      visibleElements: [strokes[0]],
      renderConfig: {
        ...config.renderConfig,
        remoteTransforms: { show: () => ({ offsets, elements: new Map() }) },
      },
    };
    renderStaticScene(sceneConfig);
    finishBuild();
    expect(draw).toHaveBeenCalledTimes(1);
    const raster = draw.mock.calls[0][0] as HTMLCanvasElement;

    offsets.set(strokes[0].id, { x: 25, y: 30 });
    renderStaticScene(sceneConfig);
    expect(raster.width).toBe(0);
    expect(draw).toHaveBeenCalledTimes(1);
    const lastDraw = vi.mocked(renderElement).mock.calls.at(-1)!;
    expect(lastDraw[4].canvas).toBe(config.canvas);
    expect(lastDraw[7]?.offset).toEqual({ x: 25, y: 30 });
  });

  it("reuses the frame raster during zoom and repaints with the settled frame radius", () => {
    const { config, scene, strokes } = createCanvas();
    const frame = API.createElement({ type: "frame", width: 240, height: 240 });
    const child = API.createElement({ type: "rectangle", frameId: frame.id });
    scene.replaceAllElements(syncInvalidIndices([...strokes, frame, child]));
    const elements = scene.getNonDeletedElementsMap();
    const framed = {
      ...config,
      elementsMap:
        toBrandedType<StaticSceneRenderConfig["elementsMap"]>(elements),
      allElementsMap: elements,
      visibleElements: [frame, child],
    };
    const context = config.canvas.getContext("2d")!;
    const draw = vi.spyOn(context, "drawImage");
    renderStaticScene(framed);
    finishBuild();
    const firstRaster = draw.mock.calls[0][0] as HTMLCanvasElement;

    const zoom = getNormalizedZoom(0.1);
    const zoomed = { ...framed.appState, zoom: { value: zoom } };
    renderStaticScene({
      ...framed,
      appState: { ...zoomed, shouldCacheIgnoreZoom: true },
    });
    expect(draw).toHaveBeenCalledTimes(2);
    expect(draw.mock.calls[1][0]).toBe(firstRaster);

    renderStaticScene({ ...framed, appState: zoomed });
    expect(draw).toHaveBeenCalledTimes(2);
    expect(firstRaster.width).toBe(0);
    finishBuild();
    expect(draw).toHaveBeenCalledTimes(3);
    const settledRaster = draw.mock.calls[2][0] as HTMLCanvasElement;
    expect(settledRaster).not.toBe(firstRaster);
    const settledDraw = vi
      .mocked(renderElement)
      .mock.calls.find(
        ([element, , , , context]) =>
          context.canvas === settledRaster && element.id === frame.id,
      );
    expect(settledDraw?.[5].overview?.frameStyleZoom).toBe(zoom);
    renderStaticScene({ ...framed, appState: { ...zoomed, scrollX: 20 } });
    expect(draw.mock.calls[3][0]).toBe(settledRaster);
    expect(frames.size).toBe(0);
  });
});
