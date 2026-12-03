import { vi } from "vitest";

import { pointFrom } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";

import { actionFinalize } from "../actions";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, GlobalTestState, render } from "./test-utils";

const { h } = window;

const beginStroke = () => {
  const canvas = GlobalTestState.interactiveCanvas;
  const pen = { pointerType: "pen", pointerId: 1, isPrimary: true };
  fireEvent.pointerDown(canvas, {
    ...pen,
    buttons: 1,
    clientX: 40,
    clientY: 40,
    pressure: 0.25,
  });
  fireEvent.pointerMove(canvas, {
    ...pen,
    buttons: 1,
    clientX: 80,
    clientY: 60,
    pressure: 0.75,
  });
  return () => {
    fireEvent.pointerUp(canvas, {
      ...pen,
      clientX: 43,
      clientY: 44,
      pressure: 0,
    });
    return h.elements.at(-1);
  };
};

describe("ExcalidrawZ freehand auto-close", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
    vi.stubGlobal("excalidrawZHelper", {
      ...window.excalidrawZHelper,
      _api: h.app.api,
      pencilConnected: true,
      pencilInterationMode: 1,
      inPencilMode: true,
    });
    act(() => h.app.setActiveTool({ type: "freedraw" }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("defaults to snapping and preserves the raw pen points and pressures when disabled", () => {
    expect(h.state.zoom.value).toBe(1);
    const firstStroke = beginStroke()();
    const closedPoints = [
      [0, 0],
      [40, 20],
      [0, 0],
    ];
    expect(firstStroke).toMatchObject({ points: closedPoints });

    window.excalidrawZHelper!.setFreehandAutoCloseEnabled(false);
    expect(beginStroke()()).toMatchObject({
      points: [
        [0, 0],
        [40, 20],
        [3, 4],
      ],
      pressures: [0.25, 0.75, 0],
      simulatePressure: false,
    });

    window.excalidrawZHelper!.setFreehandAutoCloseEnabled(true);
    expect(beginStroke()()).toMatchObject({ points: closedPoints });
    expect(h.elements[0]).toMatchObject({ points: closedPoints });
    expect(h.elements[1]).toMatchObject({
      points: [
        [0, 0],
        [40, 20],
        [3, 4],
      ],
    });
  });

  it("applies a mid-stroke change only to the next stroke", () => {
    const finishFirstStroke = beginStroke();
    window.excalidrawZHelper!.setFreehandAutoCloseEnabled(false);
    expect(finishFirstStroke()).toMatchObject({
      points: [
        [0, 0],
        [40, 20],
        [0, 0],
      ],
    });

    const finishSecondStroke = beginStroke();
    window.excalidrawZHelper!.setFreehandAutoCloseEnabled(true);
    expect(finishSecondStroke()).toMatchObject({
      points: [
        [0, 0],
        [40, 20],
        [3, 4],
      ],
    });
  });

  it("does not change snapping in another editor", async () => {
    window.excalidrawZHelper!.setFreehandAutoCloseEnabled(false);
    await render(<Excalidraw />);
    act(() => h.app.setActiveTool({ type: "freedraw" }));

    expect(beginStroke()()).toMatchObject({
      points: [
        [0, 0],
        [40, 20],
        [0, 0],
      ],
    });
  });

  it.each([
    { middle: [], end: [3, 4], polygon: false },
    {
      middle: [
        [40, 20],
        [30, 50],
      ],
      end: [0, 0],
      polygon: true,
    },
  ])(
    "keeps line finalization unchanged (polygon: $polygon)",
    ({ middle, end, polygon }) => {
      window.excalidrawZHelper!.setFreehandAutoCloseEnabled(false);
      const line = API.createElement({
        type: "line",
        points: [[0, 0], ...middle, [3, 4]].map(([x, y]) =>
          pointFrom<LocalPoint>(x, y),
        ),
      });
      API.updateScene({ elements: [line], appState: { multiElement: line } });

      act(() => h.app.actionManager.executeAction(actionFinalize));

      expect(h.elements[0]).toMatchObject({
        points: [[0, 0], ...middle, end],
        polygon,
      });
    },
  );
});
