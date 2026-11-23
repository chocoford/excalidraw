import { vi } from "vitest";

import { getElementAbsoluteCoords } from "@excalidraw/element";

import { getLinkHandleFromCoords } from "../components/hyperlink/helpers";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer } from "./helpers/ui";
import { render } from "./test-utils";

import type { ExcalidrawProps } from "../types";

const { h } = window;
const mouse = new Pointer("mouse");

const clickLinkIcon = (url: string) => {
  const rect = API.createElement({
    type: "rectangle",
    x: 20,
    y: 20,
    width: 120,
    height: 90,
  });
  API.setElements([rect]);
  API.updateElement(rect, { link: url });

  const element = API.getElement(rect);
  const [x1, y1, x2, y2] = getElementAbsoluteCoords(
    element,
    h.app.scene.getNonDeletedElementsMap(),
  );
  const [x, y, width, height] = getLinkHandleFromCoords(
    [x1, y1, x2, y2],
    element.angle,
    h.state,
  );
  mouse.moveTo(x + width / 2, y + height / 2);
  mouse.clickAt(x + width / 2, y + height / 2);
};

afterEach(() => vi.restoreAllMocks());

it.each([
  { url: "things:///show?id=abc%2F123", target: "_blank" },
  { url: "https://example.com/path?value=1", target: "_blank" },
  { url: "/local-path", target: "_self" },
])(
  "opens the link icon's complete $url in $target",
  async ({ url, target }) => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const onLinkOpen = vi.fn();
    await render(<Excalidraw onLinkOpen={onLinkOpen} />);

    clickLinkIcon(url);

    expect(onLinkOpen).toHaveBeenCalledTimes(1);
    expect(onLinkOpen.mock.calls[0][0]).toMatchObject({ link: url });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(url, target, "noopener,noreferrer");
  },
);

it("does not open the link when onLinkOpen prevents the default action", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const onLinkOpen: NonNullable<ExcalidrawProps["onLinkOpen"]> = (
    _element,
    event,
  ) => event.preventDefault();
  await render(<Excalidraw onLinkOpen={onLinkOpen} />);

  clickLinkIcon("things:///show?id=abc%2F123");

  expect(open).not.toHaveBeenCalled();
});
