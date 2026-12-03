export function summarize(errors, threshold) {
  let total = 0;
  let max = 0;
  let flagged = 0;
  for (const error of errors) {
    total += error;
    max = Math.max(error, max);
    if (error > threshold) flagged += 1;
  }
  return { average: total / errors.length, max, flagged, total: errors.length };
}
