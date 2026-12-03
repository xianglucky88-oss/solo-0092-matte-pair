import { importImage } from './image-import.js';
import { paint } from './canvas-view.js';
export function inputSlot(input, canvas, label, onChange, onError) {
  let sequence = 0;
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const request = ++sequence;
    input.value = '';
    label.textContent = `读取 ${file.name}…`;
    onChange(null);
    try {
      const image = await importImage(file);
      if (request === sequence) {
        label.textContent = file.name;
        paint(canvas, image);
        onChange(image);
      }
    } catch (error) {
      if (request === sequence) {
        label.textContent = '导入失败';
        canvas.width = 0;
        onError(error.message);
      }
    }
  });
  return (image, name) => {
    ++sequence;
    label.textContent = name;
    paint(canvas, image);
    onChange(image);
  };
}
