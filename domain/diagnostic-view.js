export function diagnosticPixels(result, mode, limit) {
  const pixels = new Uint8ClampedArray(result.rgba.length);
  result.alpha.forEach((alpha, i) => {
    const shade = Math.round(alpha * 255);
    const error = Math.min(1, result.errors[i] / limit);
    const color = mode === 'alpha' ? [shade, shade, shade] : [28 + 227 * error, 35 + 80 * error, 52 - 24 * error];
    pixels.set([...color, 255], 4 * i);
  });
  return pixels;
}
