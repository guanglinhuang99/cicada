export interface Tag { name: string; attrs: Record<string, string>; kids: Tag[]; text: string }

const plain = (s: string): string => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (_, h, n, k) => (h ? String.fromCodePoint(parseInt(h, 16)) : n ? String.fromCodePoint(Number(n)) : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[k as string]!))

export function readXml(xml: string): Tag {
  const root: Tag = { name: '', attrs: {}, kids: [], text: '' }
  const open = [root]
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<[?!][^>]*>|<\/[^>]+>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g)) {
    const top = open.at(-1)!
    if (m[4] !== undefined) top.text += plain(m[4])
    else if (m[1]) {
      const attrs = Object.fromEntries([...m[2].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(a => [a[1], plain(a[2] ?? a[3])]))
      const tag: Tag = { name: m[1], attrs, kids: [], text: '' }
      top.kids.push(tag)
      if (!m[3]) open.push(tag)
    } else if (m[0].startsWith('</') && open.length > 1) open.pop()
  }
  return root
}

export const kid = (t: Tag | undefined, ...path: string[]): Tag | undefined => path.reduce<Tag | undefined>((x, n) => x?.kids.find(k => k.name === n), t)
export const kids = (t: Tag | undefined, name: string): Tag[] => t?.kids.filter(k => k.name === name) ?? []
