export function resizeColumns(start, width, delta, direction) {
  if (direction === "w") {
    const end = start + width;
    const nextStart = Math.max(1, Math.min(end - 2, start + delta));
    return { start: nextStart, width: end - nextStart };
  }
  return { start, width: Math.max(2, Math.min(13 - start, width + delta)) };
}
