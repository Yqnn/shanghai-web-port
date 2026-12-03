// Classic Mac / SheepShaver display curve.
//
// The atlas and PICT resources store the Mac framebuffer's raw palette values.
// The reference screenshots are display-space captures.  Recover the curve
// from flat reference colours: ivory #FFFCD8 -> #FFFCE3, beige #C9C1A4 ->
// #D8D2BE, green #008800 -> #00A500, shadow #ADA492 -> #ADA493.
export const DISPLAY_GAMMA = 0.6776;

const TO_DISPLAY = new Uint8ClampedArray(256);
const TO_RAW = new Uint8ClampedArray(256);
for (let i = 0; i < 256; i += 1) {
  TO_DISPLAY[i] = Math.round(255 * (i / 255) ** DISPLAY_GAMMA);
  TO_RAW[i] = Math.round(255 * (i / 255) ** (1 / DISPLAY_GAMMA));
}

export function toDisplayChannel(value) {
  return TO_DISPLAY[value & 0xff];
}

export function toRawChannel(value) {
  return TO_RAW[value & 0xff];
}

export function toDisplayRGB([r, g, b]) {
  return [TO_DISPLAY[r], TO_DISPLAY[g], TO_DISPLAY[b]];
}

export function toRawRGB([r, g, b]) {
  return [TO_RAW[r], TO_RAW[g], TO_RAW[b]];
}

export function displayRGB([r, g, b]) {
  return `rgb(${TO_DISPLAY[r]}, ${TO_DISPLAY[g]}, ${TO_DISPLAY[b]})`;
}

/**
 * Return a canvas containing the display-space version of an image.
 *
 * Used for PICT/Flex/cicn-derived images only.  UI colours authored directly
 * in CSS are already display-space and are never passed through this.
 */
export function displayImage(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = frame.data;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    px[i] = TO_DISPLAY[px[i]];
    px[i + 1] = TO_DISPLAY[px[i + 1]];
    px[i + 2] = TO_DISPLAY[px[i + 2]];
  }
  ctx.putImageData(frame, 0, 0);
  return canvas;
}
