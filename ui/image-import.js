import { validateSize } from '../domain/bounds.js';
export async function importImage(file) {
  const bitmap = await createImageBitmap(file);
  try {
    validateSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    return { width: canvas.width, height: canvas.height, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data };
  } finally {
    bitmap.close();
  }
}
