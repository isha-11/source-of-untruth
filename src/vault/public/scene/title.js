// Paints the big title on a canvas of its own. The last shader pass sets it into the scene, behind cloud and door.
const FONT = 'Unbounded';
const WEIGHT = 500;
const LETTER_SPACING = -0.045;
const WORD_SPACING = 0.07;
const LINE_HEIGHT = 0.9;
const BASELINE = 0.78;
const LARGEST = 400;
const TALLEST_LINE = { wide: 0.28, phone: 0.13 };

export const TITLE_FONT = `${WEIGHT} 80px ${FONT}`;

/** A title for `scene.setTitle`: its lines and its place, each for a wide screen and for a phone. */
export const placeTitle = (lines, place) => ({
  wide: { lines: lines.wide, ...place.wide }, phone: { lines: lines.phone, ...place.phone },
});

/** `lines` fill at most `width` of the canvas, centred on `middle`, both as shares of its size. */
export function paintTitle(canvas, { lines, middle, width, phone }) {
  const pen = canvas.getContext('2d');
  pen.clearRect(0, 0, canvas.width, canvas.height);
  if (lines.length === 0) return;
  pen.fillStyle = '#fff';
  pen.textAlign = 'center';
  pen.textBaseline = 'alphabetic';
  const setSize = (size) => {
    pen.font = `${WEIGHT} ${size}px "${FONT}", "Helvetica Neue", sans-serif`;
    if ('letterSpacing' in pen) pen.letterSpacing = `${size * LETTER_SPACING}px`;
    if ('wordSpacing' in pen) pen.wordSpacing = `${size * WORD_SPACING}px`;
  };
  setSize(LARGEST);
  const widest = Math.max(...lines.map((line) => pen.measureText(line).width));
  const tallest = canvas.height * (phone ? TALLEST_LINE.phone : TALLEST_LINE.wide) / LINE_HEIGHT;
  const size = Math.min(LARGEST * canvas.width * width / widest, tallest);
  setSize(size);
  const lineHeight = size * LINE_HEIGHT;
  const top = canvas.height * middle - (lineHeight * lines.length) / 2 + size * BASELINE;
  lines.forEach((line, i) => pen.fillText(line, canvas.width / 2 - size * 0.02, top + i * lineHeight));
}
