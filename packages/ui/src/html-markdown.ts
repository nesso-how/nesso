import TurndownService from 'turndown'

const wordList = /\bmso-list:\s*l\d+\s+level(\d+)/i
const wordMarker = /\bmso-list:\s*ignore\b/i
const wordPrefix = 'data-nesso-word-list-prefix'
const blocks = 'p, div, h1, h2, h3, h4, h5, h6, li, ul, ol, blockquote, pre, table, hr'

function normalizeWordListItem(item: HTMLElement) {
  const hidden = item.ownerDocument.createElement('template')
  hidden.innerHTML = Array.from(item.childNodes)
    .filter((node): node is Comment => node.nodeType === node.COMMENT_NODE)
    .map((comment) => comment.data)
    .join('')
  const marker = [item, hidden.content]
    .flatMap((container) => Array.from(container.querySelectorAll('[style]')))
    .find((node) => wordMarker.test(node.getAttribute('style') ?? ''))
  const number = marker?.textContent?.trim().match(/^(\d+)[.)]$/)?.[1]
  item.setAttribute(wordPrefix, number ? `${number}. ` : '- ')
  marker?.remove()
}

function wrapContents(element: HTMLElement, tag: string) {
  if (element.parentElement?.closest(tag)) return
  const wrapper = element.ownerDocument.createElement(tag)
  while (element.firstChild) wrapper.appendChild(element.firstChild)
  element.appendChild(wrapper)
}

function normalizeEmphasis(root: HTMLElement | DocumentFragment) {
  root.querySelectorAll<HTMLElement>('b, strong, i, em, [style]').forEach((element) => {
    if (element.closest('pre, code')) return
    const { fontWeight, fontStyle } = element.style ?? {}
    const bold = fontWeight
      ? /^bold(er)?$/.test(fontWeight) || Number(fontWeight) >= 600
      : element.matches('b, strong')
    const italic = fontStyle ? /^(italic|oblique)/.test(fontStyle) : element.matches('i, em')
    if (bold) wrapContents(element, 'strong')
    if (italic) wrapContents(element, 'em')
    if (element.matches('b, strong, i, em')) element.replaceWith(...element.childNodes)
  })
  root.querySelectorAll('strong, em, a').forEach((element) => {
    if (element.querySelector(blocks)) element.replaceWith(...element.childNodes)
  })
  root.querySelectorAll('span, font').forEach((span) => {
    if (!span.closest('pre, code')) span.replaceWith(...span.childNodes)
  })
  root.querySelectorAll('code').forEach((code) => {
    code.textContent = code.textContent ?? ''
  })
  root.querySelectorAll('strong, em, code').forEach((element) => {
    let next = element.nextSibling
    while (next?.nodeName === element.nodeName) {
      while (next.firstChild) element.appendChild(next.firstChild)
      next.parentNode!.removeChild(next)
      next = element.nextSibling
    }
  })
}

const encodeLinkCharacter = (character: string) =>
  character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character)

const isEmphasis = (node: Node | null) => node?.nodeName === 'STRONG' || node?.nodeName === 'EM'
const isText = (node: Node | null): node is Text => !!node && node.nodeType === node.TEXT_NODE
const isWordEdge = (node: Node | null, edge: RegExp) => isText(node) && edge.test(node.data)

function emphasisDelimiter({ previousSibling: before, nextSibling: after }: Node) {
  const adjacent = isEmphasis(before) || isEmphasis(after)
  const intraword = isWordEdge(before, /[\p{L}\p{N}]$/u) || isWordEdge(after, /^[\p{L}\p{N}]/u)
  return adjacent && !intraword ? '_' : '*'
}

function markTask(input: HTMLInputElement) {
  const marker = input.ownerDocument.createTextNode(input.hasAttribute('checked') ? '[x] ' : '[ ] ')
  let next = input.nextSibling
  while (isText(next) && !next.data.trim()) next = next.nextSibling
  if (next?.nodeName === 'P') next.insertBefore(marker, next.firstChild)
  else input.parentNode!.insertBefore(marker, input)
  input.remove()
}

export function htmlMarkdown(root: HTMLElement | DocumentFragment, tasks: boolean) {
  root
    .querySelectorAll('img, script, style, noscript, template, title')
    .forEach((node) => node.remove())
  const styled = Array.from(root.querySelectorAll<HTMLElement>('[style]'))
  if (styled.some((node) => node.nodeName !== 'SPAN' && node.style?.whiteSpace === 'pre'))
    return null
  const wordItems = styled.filter((node) => wordList.test(node.getAttribute('style') ?? ''))
  wordItems.forEach(normalizeWordListItem)
  normalizeEmphasis(root)
  root.querySelectorAll(':is(ul, ol) > :is(ul, ol)').forEach((list) => {
    const item = list.previousElementSibling
    if (item?.nodeName === 'LI') item.appendChild(list)
  })
  root.querySelectorAll('input').forEach((input) => {
    if (tasks && input.type === 'checkbox' && input.closest('li')) markTask(input)
    else input.remove()
  })
  root.querySelectorAll('a[href]').forEach((link) => {
    if (!link.textContent?.trim()) {
      link.replaceWith(...link.childNodes)
      return
    }
    const href = link.getAttribute('href')!.trim()
    link.setAttribute('href', href.replace(/[\s()<>]/g, encodeLinkCharacter))
    link.removeAttribute('title')
  })
  const richElements = root.querySelectorAll('strong, em, code, a[href]:not([href=""]), li')
  const formatted = [...Array.from(richElements), ...wordItems].some(
    (node) => !node.closest('pre') && !!node.textContent?.trim(),
  )
  if (!formatted) return null

  const service = new TurndownService({ bulletListMarker: '-', br: '', preformattedCode: true })
  service.escape = (text) => text
  return service
    .addRule('emphasis', {
      filter: 'em',
      replacement: (content, node) => {
        const delimiter = emphasisDelimiter(node)
        return content.trim() ? delimiter + content + delimiter : ''
      },
    })
    .addRule('unsupportedBlocks', {
      filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'hr', 'pre'],
      replacement: (content, node) =>
        `\n\n${node.nodeName === 'PRE' ? node.textContent : content}\n\n`,
    })
    .addRule('wordList', {
      filter: (node) =>
        wordList.test(node.getAttribute('style') ?? '') && node.hasAttribute(wordPrefix),
      replacement: (content, node) => {
        const level = Number(node.getAttribute('style')?.match(wordList)?.[1]) || 1
        return `\n${'    '.repeat(level - 1)}${node.getAttribute(wordPrefix)}${content.trim()}\n`
      },
    })
    .turndown(root)
    .replace(/\u00a0/g, ' ')
    .replace(/[\t ]+$/gm, '')
    .replace(/^([\t ]*(?:-|\d+\.)[\t ]+\[[ x]\])$/gm, '$1 ')
}
