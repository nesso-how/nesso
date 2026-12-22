import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { parser, TaskList } from '@lezer/markdown'
import { htmlMarkdown } from '../src/html-markdown.ts'

const require = createRequire(import.meta.url)
const { createDocument } = require('@mixmark-io/domino') as {
  createDocument(): Document
}

function convert(html: string, tasks = false) {
  const template = createDocument().createElement('template')
  template.innerHTML = html
  return htmlMarkdown(template.content, tasks)
}

test('pasted HTML keeps the supported formatting and literal text', () => {
  for (const [html, expected] of [
    [
      '<b>Bold</b> <em>italic</em> <strong><b>once</b></strong> <i>snake_case *x*</i>',
      '**Bold** *italic* **once** *snake_case *x**',
    ],
    [
      '<b>Nes</b><strong>so</strong> <i>it</i><em>alic</em> <code>a</code><code>b</code>',
      '**Nesso** *italic* `ab`',
    ],
    ['<code><strong>literal</strong></code>', '`literal`'],
    ['<code>String("a  b")</code>', '`String("a  b")`'],
    [
      '<a href="https://nesso.how/a (b)">Nesso\nlink</a>',
      '[Nesso link](https://nesso.how/a%20%28b%29)',
    ],
    ['<a href="https://nesso.how/a&nbsp;b">link</a>', '[link](https://nesso.how/a%C2%A0b)'],
    ['<p>Line<br>break <b>x</b></p><p>Next</p>', 'Line\nbreak **x**\n\nNext'],
  ])
    assert.equal(convert(html), expected)
})

test('adjacent pasted emphasis keeps each run styled', () => {
  for (const [html, expected, tree] of [
    [
      '<strong>A<em>B</em></strong><em>C</em>',
      '**A*B***_C_',
      'Paragraph(StrongEmphasis(EmphasisMark,Emphasis(EmphasisMark,EmphasisMark),EmphasisMark),Emphasis(EmphasisMark,EmphasisMark))',
    ],
    [
      '<strong>A</strong><em>C</em>d',
      '**A***C*d',
      'Paragraph(StrongEmphasis(EmphasisMark,EmphasisMark),Emphasis(EmphasisMark,EmphasisMark))',
    ],
  ]) {
    const markdown = convert(html)
    assert.equal(markdown, expected)
    assert.equal(parser.parse(markdown!).toString(), `Document(${tree})`)
  }
})

test('pasted task lists become Markdown tasks only when the editor supports them', () => {
  const html =
    '<ul><li><input type="checkbox" checked> Done</li><li><input type="checkbox">Open</li></ul>'
  assert.equal(convert(html, true), '-   [x] Done\n-   [ ] Open')
  assert.equal(convert(html), '-   Done\n-   Open')
  const nested =
    '<ul><li><input type="checkbox" checked>\n<p>Done</p></li><li><input type="checkbox"></li></ul>'
  const markdown = convert(nested, true)!
  assert.equal(markdown, '-   [x] Done\n\n-   [ ] ')
  assert.equal(
    parser.configure(TaskList).parse(markdown).toString(),
    'Document(BulletList(ListItem(ListMark,Task(TaskMarker)),ListItem(ListMark,Task(TaskMarker))))',
  )
})

test('Google Docs and Word formatting converts from inline styles and list paragraphs', () => {
  const docs =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p><span style="font-weight:700">Bold</span><span style="font-weight:400"> and </span><span style="font-style:italic">italic</span> <span style="font-weight:700;font-style:italic">both</span></p><ul><li><p>One</p></li><ul><li><p>Nested</p></li></ul><li><p>Two</p></li></ul></b>'
  assert.equal(
    convert(docs),
    '**Bold** and *italic* ***both***\n\n-   One\n\n    -   Nested\n\n-   Two',
  )
  const word = `<p style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp; </span></span></span><![endif]><b>Word</b> item<o:p></o:p></p>
<p style='mso-list:l0 level2 lfo1'><b><span style='mso-list:Ignore'>1.<span>&nbsp; </span></span></b>Nested</p><p class=MsoNormal>After&nbsp;<i>it</i></p>`
  assert.equal(convert(word), '- **Word** item\n    1. Nested\n\nAfter *it*')
  const hidden = `<p style="mso-list:l0 level1 lfo1"><!--[if !supportLists]><span style="mso-list:Ignore">3.</span><![endif]-->Three</p>`
  assert.equal(convert(hidden), '3. Three')
})

test('other elements reduce to text and unformatted HTML defers to plain text', () => {
  assert.equal(
    convert(
      '<h1>Title</h1><p><b>x</b> <img src="a.png" alt="A"><script>run()</script><style>p{}</style></p><pre><code>**literal**</code></pre>',
    ),
    'Title\n\n**x**\n\n**literal**',
  )
  assert.equal(
    convert(
      '<p>See <a href="https://nesso.how"><img src="logo.png"></a> and <b>b</b></p><a href="https://nesso.how"><h3>Card</h3><p>Text</p></a><div style="font-weight:bold"><p>A</p><p>B</p></div>',
    ),
    'See and **b**\n\nCard\n\nText\n\nA\n\nB',
  )
  assert.equal(convert('<p>Plain <span>text</span></p><h2>Heading</h2>'), null)
  const editor =
    '<div style="font-family: Menlo;white-space: pre;"><div><span style="font-weight: bold;"># Title</span></div><div><span>  - </span><span style="font-style: italic;">*it*</span></div></div>'
  assert.equal(convert(editor), null)
  assert.equal(
    convert('<p><b>Bold</b><span class="Apple-tab-span" style="white-space:pre">\t</span>item</p>'),
    '**Bold** item',
  )
})
