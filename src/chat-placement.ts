type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
export type DockCorner = "bottom-right" | "bottom-left";

export function placeChat(
  pointer: Point,
  area: Rect,
  requested: { width: number; height: number },
) {
  const margin = 8,
    gap = 12;
  const width = Math.min(requested.width, Math.max(1, area.width - margin * 2));
  const height = Math.min(
    requested.height,
    Math.max(1, area.height - margin * 2),
  );
  const above =
    pointer.y + gap + height > area.y + area.height - margin &&
    pointer.y - area.y > area.y + area.height - pointer.y;
  const left = pointer.x + gap + width > area.x + area.width - margin;
  const x = Math.max(
    area.x + margin,
    Math.min(
      left ? pointer.x - gap - width : pointer.x + gap,
      area.x + area.width - width - margin,
    ),
  );
  const y = Math.max(
    area.y + margin,
    Math.min(
      above ? pointer.y - gap - height : pointer.y + gap,
      area.y + area.height - height - margin,
    ),
  );
  return {
    bounds: {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    },
    above,
    left,
  };
}

export function dockChatAway(
  area: Rect,
  requested: { width: number; height: number },
  avoid?: Rect,
  preferredCorner: DockCorner = "bottom-right",
) {
  const margin = 16,
    pad = 48;
  const width = Math.min(requested.width, Math.max(1, area.width - margin * 2));
  const height = Math.min(
    requested.height,
    Math.max(1, area.height - margin * 2),
  );
  const corners: Record<
    DockCorner,
    { x: number; y: number; above: boolean; left: boolean; corner: DockCorner }
  > = {
    "bottom-right": {
      x: area.x + area.width - width - margin,
      y: area.y + area.height - height - margin,
      above: true,
      left: true,
      corner: "bottom-right",
    },
    "bottom-left": {
      x: area.x + margin,
      y: area.y + area.height - height - margin,
      above: true,
      left: false,
      corner: "bottom-left",
    },
  };
  const primary = corners[preferredCorner] || corners["bottom-right"];
  const alternate =
    preferredCorner === "bottom-left"
      ? corners["bottom-right"]
      : corners["bottom-left"];

  let chosen = primary;
  if (avoid) {
    const ax1 = avoid.x - pad,
      ay1 = avoid.y - pad,
      ax2 = avoid.x + avoid.width + pad,
      ay2 = avoid.y + avoid.height + pad;
    const overlapOf = (c: { x: number; y: number }) =>
      Math.max(0, Math.min(c.x + width, ax2) - Math.max(c.x, ax1)) *
      Math.max(0, Math.min(c.y + height, ay2) - Math.max(c.y, ay1));
    const primaryOverlap = overlapOf(primary);
    const alternateOverlap = overlapOf(alternate);
    // Stay in preferredCorner unless the helper cursor enters it; then flip to the opposite bottom corner.
    if (primaryOverlap > 0 && alternateOverlap < primaryOverlap) {
      chosen = alternate;
    }
  }

  return {
    bounds: {
      x: Math.round(chosen.x),
      y: Math.round(chosen.y),
      width: Math.round(width),
      height: Math.round(height),
    },
    above: chosen.above,
    left: chosen.left,
    corner: chosen.corner,
  };
}
