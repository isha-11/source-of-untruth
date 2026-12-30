// The window's size, and the camera's view of the scene in it: from pixels to places and back.
const PHONE_WIDTH = 820;
const PHONE_VIEW = { zoom: 1.46, lift: 0.12 };
const WIDE_VIEW = { zoom: 1, lift: 0 };

/** Half of what the camera sees at a distance of 1, up and down. */
export const LENS = Math.tan(29 * Math.PI / 180);

/** `position` returns where the camera is now, as `[x, y, z]`. */
export function createCamera(canvas, position) {
  const size = { width: 1, height: 1, portrait: false };
  const view = () => (size.portrait ? PHONE_VIEW : WIDE_VIEW);

  function measure() {
    size.width = canvas.clientWidth || innerWidth;
    size.height = canvas.clientHeight || innerHeight;
    size.portrait = size.width < PHONE_WIDTH;
  }
  measure();

  return {
    size,
    view,
    measure,
    /** The place `depth` ahead of the camera that shows at `x` and `y`, both shares of the window. */
    rayAt(x, y, depth) {
      const reach = LENS * view().zoom * depth;
      const [cameraX, cameraY, cameraZ] = position();
      return [
        (x * 2 - 1) * (size.width / size.height) * reach + cameraX,
        (1 - y * 2 - view().lift) * reach + cameraY,
        depth + cameraZ,
      ];
    },
    /** The pixel where a place in the scene shows. */
    project([x, y, z]) {
      const [cameraX, cameraY, cameraZ] = position();
      const reach = (z - cameraZ) * LENS * view().zoom;
      return [
        ((x - cameraX) / (reach * size.width / size.height) + 1) / 2 * size.width,
        (1 - view().lift - (y - cameraY) / reach) / 2 * size.height,
      ];
    },
    /** A pixel in the units the shaders call `uv`. */
    shaderPoint(x, y) {
      const { zoom, lift } = view();
      return [
        (x / size.width * 2 - 1) * (size.width / size.height) * zoom, (1 - 2 * y / size.height - lift) * zoom,
      ];
    },
    pixelsPerUnit: (depth) => size.height / (2 * LENS * view().zoom * depth),
  };
}
