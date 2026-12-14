import assert from 'node:assert/strict'
import test from 'node:test'
import { draw, readTheme } from './draw.ts'
import { outlineColors, type GraphOverlay } from './overlay.ts'

const bubbles = ['a', 'b', 'c'].map((id, index) => ({
  id,
  label: id,
  x: 100 * (index + 1),
  y: 50,
  radius: 10,
}))

function render(k: number, relations = new Set<string>(), overlay?: GraphOverlay) {
  const labels: {
    label: string
    font: string
    x: number
    y: number
    outline: number
    color: string
    alpha: number
  }[] = []
  const boxes: { x: number; y: number; width: number; height: number; color: string }[] = []
  const strokes: { color: string; dashed: boolean; width: number; path: number[] }[] = []
  let dashed = false
  let path: number[] = []
  const context = {
    canvas: { width: 800, height: 600 },
    font: '',
    lineWidth: 0,
    fillStyle: '',
    globalAlpha: 1,
    fillRect: (x: number, y: number, width: number, height: number) => {
      boxes.push({ x, y, width, height, color: context.fillStyle as string })
    },
    beginPath: () => (path = []),
    save: () => {},
    restore: () => {},
    moveTo: (x: number, y: number) => path.push(x, y),
    lineTo: () => {},
    arc: (_x: number, _y: number, _radius: number, start: number, end: number) =>
      path.push(start / Math.PI, end / Math.PI),
    fill: () => {},
    stroke: () =>
      strokes.push({
        color: context.strokeStyle as string,
        dashed,
        width: context.lineWidth,
        path: path.map((value) => Math.round(value * 1000) / 1000),
      }),
    setLineDash: (segments: number[]) => (dashed = segments.length > 0),
    strokeText: () => {},
    fillText: (label: string, x: number, y: number) => {
      labels.push({
        label,
        font: context.font,
        x,
        y,
        outline: context.lineWidth,
        color: context.fillStyle as string,
        alpha: context.globalAlpha,
      })
    },
    measureText: (label: string) => ({ width: label.length * parseFloat(context.font) * 0.6 }),
  } as unknown as CanvasRenderingContext2D
  draw(
    context,
    {
      bubbles,
      lines: [{ id: 'a-b', predicate: 'p', source: bubbles[0], target: bubbles[1] }],
      labels: new Map([['p', 'relates to']]),
    },
    { ...readTheme((token) => token), 'font-sans': 'sans-serif' },
    { x: 0, y: 0, k },
    { concepts: new Set(['a']), relations, hovered: 'b' },
    overlay,
  )
  return { labels, boxes, strokes }
}

test('all labels and backgrounds shrink with zoom and stop growing at natural size', () => {
  for (const [k, scale] of [
    [0.5, 0.5],
    [1, 1],
    [4, 1],
  ]) {
    const { labels, boxes } = render(k)
    assert.deepEqual(
      labels.map(({ font }) => font),
      [
        `600 ${12 * scale}px sans-serif`,
        `400 ${12 * scale}px sans-serif`,
        `400 ${12 * scale}px sans-serif`,
        `${11 * scale}px sans-serif`,
      ],
    )
    assert.equal(labels[0].y, 60 * k + 4 * scale)
    assert.equal(labels[0].outline, 4 * scale)
    assert.deepEqual(boxes.slice(1), [
      {
        x: 150 * k - 39 * scale,
        y: 50 * k - 9 * scale,
        width: 78 * scale,
        height: 18 * scale,
        color: 'canvas',
      },
    ])
  }
})

test('selected and hovered labels stay visible at distant zoom without changing their scale', () => {
  assert.deepEqual(
    render(0.25).labels.map(({ label, font }) => [label, font]),
    [
      ['a', '600 3px sans-serif'],
      ['b', '400 3px sans-serif'],
      ['relates to', '2.75px sans-serif'],
    ],
  )
})

test('selected relation labels use the foreground color', () => {
  for (const [relations, color, alpha] of [
    [new Set<string>(), 'muted-foreground', 0.9],
    [new Set(['a-b']), 'foreground', 1],
  ] as const) {
    const { labels } = render(1, relations)
    assert.deepEqual(
      labels
        .filter(({ label }) => label === 'relates to')
        .map((label) => [label.color, label.alpha]),
      [[color, alpha]],
    )
  }
})

test('the overlay dims concepts outside its focus, splits shared rings and lanes by map and dashes unmapped ones', () => {
  const { labels, strokes } = render(1, undefined, {
    focus: new Set(['a', 'c']),
    outlines: [
      { id: 'urn:one', color: 'one', members: new Set(['a', 'b']) },
      { id: 'urn:two', color: 'two', members: new Set(['a', 'b', 'c']) },
    ],
    unmapped: new Set(['b']),
  })
  assert.deepEqual(
    labels.slice(0, 3).map(({ label, alpha }) => [label, alpha]),
    [
      ['a', 1],
      ['b', 0.15],
      ['c', 0.4],
    ],
  )
  assert.deepEqual(
    strokes.flatMap(({ color, width, path }) =>
      color === 'one' || color === 'two' ? [[color, width, path]] : [],
    ),
    [
      ['one', 3, [100, 48.5]],
      ['two', 3, [100, 51.5]],
      ['one', 6, [-0.5, 0.5]],
      ['two', 6, [0.5, 1.5]],
      ['one', 6, [-0.5, 0.5]],
      ['two', 6, [0.5, 1.5]],
      ['two', 6, [-0.5, 1.5]],
    ],
  )
  assert.equal(strokes.filter(({ dashed }) => dashed).length, 1)
})

test('zoomed out, lanes keep a minimum width so the relation line never covers one', () => {
  const { strokes } = render(0.3, undefined, {
    focus: null,
    outlines: ['one', 'two', 'three'].map((color) => ({
      id: `urn:${color}`,
      color,
      members: new Set(['a', 'b']),
    })),
    unmapped: new Set(),
  })
  assert.deepEqual(
    strokes.slice(0, 3).map(({ color, width, path }) => [color, width, path]),
    [
      ['one', 1.5, [30, 13.5]],
      ['two', 1.5, [30, 15]],
      ['three', 1.5, [30, 16.5]],
    ],
  )
})

test('highlighted maps get distinct colors, at least a quarter turn apart up to four', () => {
  const ids = Array.from({ length: 9 }, (_, index) => `urn:map:${index}`)
  assert.equal(new Set(outlineColors(ids.slice(0, 8))).size, 8)
  const hue = (color: string) => Number(color.match(/(\d+)\)$/)![1])
  for (let start = 0; start < 6; start++) {
    const spread = outlineColors(ids.slice(start, start + 4)).map(hue)
    for (const [index, a] of spread.entries())
      for (const b of spread.slice(index + 1))
        assert.ok(Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) >= 90, `${a} ${b}`)
  }
  assert.deepEqual(outlineColors(ids.slice(0, 2)), outlineColors(ids).slice(0, 2))
})
