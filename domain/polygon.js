const EDGE = 1e-10;
const MERGE = 1e-12;

const TRIANGLE = [[0, 0], [1, 0], [0, 1]];

export function startPolygon() {
  return TRIANGLE.map(point => [...point]);
}

function clean(points) {
  const result = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (!last || Math.abs(last[0] - point[0]) > MERGE || Math.abs(last[1] - point[1]) > MERGE) result.push(point);
  }
  const first = result[0];
  const last = result[result.length - 1];
  if (result.length > 1 && Math.abs(last[0] - first[0]) <= MERGE && Math.abs(last[1] - first[1]) <= MERGE) result.pop();
  return result;
}

export function clipHalfPlane(polygon, a, b, c) {
  if (polygon.length === 0) return [];
  const side = point => a * point[0] + b * point[1] - c;
  const result = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const point = polygon[i];
    const next = polygon[(i + 1) % polygon.length];
    const here = side(point);
    const there = side(next);
    const inside = here <= EDGE;
    const nextInside = there <= EDGE;
    if (inside) result.push(point);
    if (inside !== nextInside) {
      const ratio = here / (here - there);
      result.push([point[0] + ratio * (next[0] - point[0]), point[1] + ratio * (next[1] - point[1])]);
    }
  }
  return clean(result);
}

export function clipAll(polygon, constraints) {
  let current = polygon;
  for (const [a, b, c] of constraints) {
    current = clipHalfPlane(current, a, b, c);
    if (current.length === 0) return [];
  }
  return current;
}

export function extent(polygon, a, b) {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of polygon) {
    const value = a * x + b * y;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

export function mean(polygon) {
  let x = 0;
  let y = 0;
  for (const candidate of polygon) {
    x += candidate[0];
    y += candidate[1];
  }
  return [x / polygon.length, y / polygon.length];
}

export const triangleConstraints = [[-1, 0, 0], [0, -1, 0], [1, 1, 1]];
