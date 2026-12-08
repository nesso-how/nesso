import type { Bubble } from './layout.ts'

type Point = { x: number; y: number }
const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

function half(points: Point[]) {
  const result: Point[] = []
  for (const point of points) {
    while (result.length >= 2 && turn(result.at(-2)!, result.at(-1)!, point) <= 0) result.pop()
    result.push(point)
  }
  result.pop()
  return result
}

export function outline(bubbles: Bubble[]) {
  const path = new Path2D()
  const radius = 14 + Math.max(...bubbles.map((b) => b.radius))
  const sorted = bubbles.map((b) => ({ x: b.x!, y: b.y! })).sort((a, b) => a.x - b.x || a.y - b.y)
  const points = sorted.filter((p, i) => !i || p.x !== sorted[i - 1].x || p.y !== sorted[i - 1].y)
  if (points.length === 1) path.arc(points[0].x, points[0].y, radius, 0, 2 * Math.PI)
  else {
    const hull = [...half(points), ...half(points.reverse())]
    const normal = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2
    hull.forEach((p, i) => {
      const prev = hull[(i + hull.length - 1) % hull.length],
        next = hull[(i + 1) % hull.length]
      path.arc(p.x, p.y, radius, normal(prev, p), normal(p, next))
    })
  }
  path.closePath()
  const top = points.reduce((a, b) => (a.y <= b.y ? a : b))
  return { path, titlePosition: { x: top.x, y: top.y - radius } }
}
