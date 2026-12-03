export function inspectPixel(result, x, y) {
  const index = y * result.width + x;
  return { x, y, alpha: result.alpha[index], rgb: Array.from(result.rgba.subarray(index * 4, index * 4 + 3)), error: result.errors[index] };
}
