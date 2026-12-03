export function paint(canvas, image, pixels = image.pixels) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d').putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
}
