import type { GraphEdge, GraphNode } from './graph'

export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Bounds = Point & Size
export type Camera = Point & { scale: number }
export const cardWidth = 270

export function fitCamera(box: Bounds, size: Size, limit = 1): Camera {
  const scale = Math.max(.01, Math.min(limit, (size.width - 32) / box.width, (size.height - 32) / box.height))
  return { scale, x: size.width / 2 - (box.x + box.width / 2) * scale,
    y: size.height / 2 - (box.y + box.height / 2) * scale }
}

export function zoomAt(camera: Camera, factor: number, anchor: Point, min: number) {
  const scale = Math.min(2, Math.max(min, camera.scale * factor))
  const move = (origin: number, pivot: number) => pivot - (pivot - origin) * scale / camera.scale
  return { scale, x: move(camera.x, anchor.x), y: move(camera.y, anchor.y) }
}

export function nodeBounds(points: Point[], height: number): Bounds {
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x + cardWidth, height: Math.max(...ys) - y + height }
}

type Area = Bounds & { name: string; nodes: GraphNode[]; bugs: number }

function place(nodes: GraphNode[], height: number, vertical: boolean) {
  const groups = new Map<string, GraphNode[]>()
  for (const node of nodes) {
    const area = node.area || ''
    if (!groups.has(area)) groups.set(area, [])
    groups.get(area)!.push(node)
  }
  const areas: Area[] = []
  const positions = new Map<string, Point>()
  const cols = Math.max(1, Math.round(Math.sqrt(groups.size * (vertical ? .58 : 1.3))))
  const pad = 52
  const header = 88
  const gap = 90
  const dx = cardWidth + 104
  const dy = height + 78
  const cells = Array.from(groups, ([name, members], i) => {
    const count = members.length
    const columns = Math.min(count, vertical ? Math.ceil(Math.sqrt(count * .55)) : Math.ceil(Math.sqrt(count * 1.25)))
    const rows = Math.ceil(count / columns)
    return { name, nodes: members, columns, col: i % cols, row: Math.floor(i / cols),
      width: columns * dx - 104 + pad * 2, height: rows * dy - 78 + pad + (name ? header : pad),
      bugs: members.reduce((sum, n) => sum + n.visits.filter(v => v.failure).length, 0) }
  })
  const widths: number[] = []
  const heights: number[] = []
  for (const cell of cells) {
    widths[cell.col] = Math.max(widths[cell.col] || 0, cell.width)
    heights[cell.row] = Math.max(heights[cell.row] || 0, cell.height)
  }
  const start = (sizes: number[], before: number) => sizes.slice(0, before).reduce((x, w) => x + w + gap, 0)
  for (const cell of cells) {
    const x = start(widths, cell.col) + (widths[cell.col] - cell.width) / 2
    const y = start(heights, cell.row) + (heights[cell.row] - cell.height) / 2
    if (cell.name) areas.push({ ...cell, x, y })
    // A serpentine walk keeps consecutive captures adjacent even at a row break.
    cell.nodes.forEach((node, i) => {
      const row = Math.floor(i / cell.columns)
      const col = row % 2 ? cell.columns - 1 - i % cell.columns : i % cell.columns
      positions.set(node.id, { x: x + pad + col * dx, y: y + (cell.name ? header : pad) + row * dy })
    })
  }
  return { areas, positions, width: start(widths, widths.length) - gap, height: start(heights, heights.length) - gap }
}

function route(a: Point, b: Point, height: number, cross: boolean) {
  const w = cardWidth
  const ax = a.x + w / 2, ay = a.y + height / 2
  const bx = b.x + w / 2, by = b.y + height / 2
  const dx = Math.sign(bx - ax), dy = Math.sign(by - ay)
  if (!dx && !dy) return { path: `M${ax - 60},${a.y} c0,-54 120,-54 120,-5`, x: ax, y: a.y - 36 }
  if (!cross && !dx && Math.abs(by - ay) <= height + 78) {
    const x = ax - 40 * dy
    return { path: `M${x},${ay + dy * height / 2} V${by - dy * (height / 2 + 6)}`, x, y: (ay + by) / 2 }
  }
  if (!cross && !dy && Math.abs(bx - ax) <= w + 104) {
    const y = ay + dx * 24
    return { path: `M${ax + dx * w / 2},${y} H${bx - dx * (w / 2 + 6)}`, x: (ax + bx) / 2, y }
  }
  // Bend into a nearby track rather than reserving a global return gutter per cycle.
  if (Math.abs(ax - bx) >= Math.abs(ay - by)) {
    const x1 = ax + dx * 55, x2 = bx - dx * 55
    const dir = dy || dx
    const y1 = ay + dir * height / 2, y2 = by + (dy ? -dir : dir) * (height / 2 + 6)
    const track = dy ? (y1 + y2) / 2 : y1 + dir * 46
    return { path: `M${x1},${y1} C${x1},${track} ${x2},${track} ${x2},${y2}`,
      x: (x1 + x2) / 2, y: (y1 + y2 + 6 * track) / 8 }
  }
  const dir = dx || dy
  const x1 = ax + dir * w / 2, x2 = bx + (dx ? -dir : dir) * (w / 2 + 6)
  const track = dx ? (x1 + x2) / 2 : x1 + dir * 56
  return { path: `M${x1},${ay} C${track},${ay} ${track},${by} ${x2},${by}`,
    x: (x1 + x2 + 6 * track) / 8, y: (ay + by) / 2 }
}

function placeLabels(grid: ReturnType<typeof place>, height: number, lines: (Point & { actions: GraphEdge[] })[]) {
  // The 100×28 action pills have 4px gaps. Keep the recorded path fixed and move only its label stack.
  const halfWidth = 52
  const occupied = [...grid.positions.values()].map(point => ({ ...point, width: cardWidth, height }))
    .sort((a, b) => a.x - b.x)
  for (const line of lines) {
    const halfHeight = 16 * line.actions.length
    const anchor = { x: line.x, y: line.y }
    let best = Infinity
    function scan(y: number) {
      if (y < halfHeight || y + halfHeight > grid.height) return
      let left = halfWidth
      function consider(right: number) {
        if (left > right) return
        const x = Math.max(left, Math.min(right, anchor.x))
        const distance = Math.hypot(x - anchor.x, y - anchor.y)
        if (distance >= best) return
        best = distance
        line.x = x
        line.y = y
      }
      for (const box of occupied) {
        if (box.x - halfWidth > anchor.x + best) break
        if (box.y >= y + halfHeight || box.y + box.height <= y - halfHeight) continue
        consider(box.x - halfWidth)
        left = Math.max(left, box.x + box.width + halfWidth)
      }
      consider(grid.width - halfWidth)
    }
    scan(anchor.y)
    for (let offset = 32; offset < best && offset < grid.height; offset += 32) {
      scan(anchor.y - offset)
      scan(anchor.y + offset)
    }
    const x = line.x - halfWidth
    const at = occupied.findIndex(box => box.x > x)
    occupied.splice(at < 0 ? occupied.length : at, 0,
      { x, y: line.y - halfHeight, width: halfWidth * 2, height: halfHeight * 2 })
  }
}

export function journeyLayout(nodes: GraphNode[], edges: GraphEdge[], size: Size, desktop: boolean) {
  const vertical = size.height > size.width * .9
  const tablet = desktop && vertical && size.width <= 1024
  const height = nodes.length > 12 ? 184 : tablet ? 150 : desktop ? 208 : 184
  const grid = place(nodes, height, vertical)
  const groups = new Map<string, GraphEdge[]>()
  const areas = new Map(nodes.map(n => [n.id, n.area]))
  for (const edge of edges) {
    const key = `${edge.from}:${edge.to}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(edge)
  }
  const lines = Array.from(groups.values(), actions => {
    const edge = actions[0]
    const cross = areas.get(edge.from) !== areas.get(edge.to)
    return { edge, actions, cross, ...route(grid.positions.get(edge.from)!, grid.positions.get(edge.to)!, height, cross) }
  })
  placeLabels(grid, height, lines)
  const plan = { ...grid, lines, x: 0, y: 0 }
  const overview = fitCamera(plan, size)
  // On a phone a 100-screen fit reduces a screen to ~17px. Start at a readable area, keeping Fit all available.
  const first = plan.areas[0]
  const initial = !desktop && first && overview.scale < .19 ?
    fitCamera(first, size, .32) : overview
  return { plan, height, vertical, initial, fit: overview.scale }
}
