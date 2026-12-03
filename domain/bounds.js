export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export function validateSize(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 1024 || height > 1024) throw new Error('图像宽高须在 1–1024 像素之间');
}
