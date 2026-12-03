export const difference = (a, b) => a.map((value, i) => value - b[i]);
export const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
export const mean = (a, b) => a.map((value, i) => (value + b[i]) / 2);
