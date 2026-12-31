import { useApp } from '../app/app.ts'
import type { Suggestion } from '../core/suggest.ts'

export function Suggested({ list }: { list: Suggestion[] }) {
  const app = useApp()
  return list.map(x => <div className="asking" key={x.word}>
    <p>{x.heard.length ? `「${x.heard.join('」「')}」以后都自动改成「${x.word}」？` : `把「${x.word}」加进词库？`}<small>{x.meetings.length} 场会{x.heard.length ? '改过' : '出现过'}</small></p>
    <button type="button" onClick={() => app.takeWord(x)}>{x.heard.length ? '以后都改' : '加进去'}</button>
    <button type="button" onClick={() => app.skipWord(x)}>不用</button>
  </div>)
}
