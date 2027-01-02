import { useEffect, useId, useRef, type JSX } from 'react'
import './cat.css'
import { onFrame, useFrames } from './frames.ts'

export type Mood = 'idle' | 'listen' | 'write' | 'think' | 'search' | 'speak' | 'done' | 'rest' | 'oops' | 'catch' | 'wave'

export function Cat(p: { mood?: Mood; level?: () => number; className?: string; size?: number; pace?: number }): JSX.Element {
  const mood = p.mood ?? 'idle'
  const ref = useRef<SVGSVGElement>(null)
  const id = useId()
  const coat = `url(#${id})`
  const level = p.level
  const now = useRef(level)
  now.current = level
  const pace = p.pace ?? (p.size && p.size < 80 ? 2 : 1)
  useFrames(ref, pace, mood)
  useEffect(() => {
    const svg = ref.current
    if (!svg || !level || (mood !== 'listen' && mood !== 'speak')) return
    let shown = ''
    const off = onFrame((_, n) => {
      if (n % pace) return
      const next = Math.max(0, Math.min(1, now.current?.() || 0)).toFixed(1)
      if (next !== shown) svg.style.setProperty('--level', shown = next)
    })
    return () => { off(); svg.style.removeProperty('--level') }
  }, [mood, !!level, pace])
  return <svg ref={ref} className={['cat-svg', p.className].filter(Boolean).join(' ')} data-mood={mood} data-meter={!!level} viewBox="0 0 512 512" aria-hidden="true" style={{ width: p.size ?? '100%', height: p.size ?? '100%' }} strokeLinecap="round" strokeLinejoin="round">
<defs><linearGradient id={id} x2="0.8" y2="1"><stop stopColor="#ffa854"/><stop offset=".7" stopColor="#ffbb73"/><stop offset="1" stopColor="#ffad5e"/></linearGradient></defs>
<g className="cat-drawing">
<g className="cat-tail"><path d="M348 358 Q381 347 398 304 C425 239 492 269 466 321 Q436 378 361 389Z" fill={coat} stroke="#401e0c" strokeWidth="8"/><path d="M402 297 Q421 285 450 330 L441 343 Q427 319 395 313Z M383 336 Q408 329 422 358 L405 369 Q401 350 372 350Z" fill="#cf691e" stroke="#401e0c" strokeWidth="0"/></g>
<g className="cat-body"><path d="M164 295 Q119 318 122 391 Q238 446 377 388 Q378 317 326 291Z" fill={coat} stroke="#401e0c" strokeWidth="9"/><ellipse cx="247" cy="377" rx="68" ry="57" fill="#ffe9ce" stroke="#401e0c" strokeWidth="0"/></g><path d="M78 375 Q148 341 245 372 Q334 343 418 371 L444 453 Q447 466 434 467 L318 467 L318 485 L303 475 L288 485 L288 467 L251 468 Q243 476 232 468 L68 468 Q53 468 58 452Z" fill="#008c8b" stroke="#401e0c" strokeWidth="8"/><path d="M289 454 H317 V483 L304 475 L289 484Z" fill="#ff907b" stroke="#401e0c" strokeWidth="4"/>
<g className="cat-pages"><path d="M86 371 Q175 335 244 373 Q310 336 409 363 L425 446 Q307 411 245 456 Q177 419 76 447Z" fill="#fff0db" stroke="#401e0c" strokeWidth="7"/><path d="M244 374 V453 M80 438 Q180 406 241 448 M248 448 Q310 403 422 438" fill="none" stroke="#401e0c" strokeWidth="4"/>
<g className="cat-lines">
<g className="cat-line cat-n0"><path d="M108 399 h102" fill="none" stroke="#401e0c" strokeWidth="4"/></g>
<g className="cat-line cat-n1"><path d="M108 411 h102" fill="none" stroke="#401e0c" strokeWidth="4"/></g>
<g className="cat-line cat-n2"><path d="M108 423 h102" fill="none" stroke="#401e0c" strokeWidth="4"/></g></g>
<g className="cat-pose cat-check"><path d="M196 392 L231 425 L318 353" fill="none" stroke="#008c8b" strokeWidth="16" pathLength="1"/></g>
<g className="cat-pose cat-turn"><path d="M245 450 Q273 407 399 421 L404 368 Q299 347 245 375Z" fill="#fff0db" stroke="#401e0c" strokeWidth="4"/></g></g>
<g className="cat-upper">
<g className="cat-pose cat-listen-limb"><path d="M150 340 Q108 322 92 266" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M170 338 L150 340 Q108 322 92 266" fill="none" stroke="#ffb364" strokeWidth="41"/></g>
<g className="cat-pose cat-think-limb"><path d="M136 342 Q198 319 194 328 Q208 307 223 328 Q233 279 177 312 Q191 335 136 342Z" fill={coat} stroke="#401e0c" strokeWidth="7"/></g>
<g className="cat-pose cat-search-limb"><path d="M136 342 Q127 319 123 306 Q137 285 152 306 Q162 279 177 312 Q191 335 136 342Z" fill={coat} stroke="#401e0c" strokeWidth="7"/></g>
<g className="cat-pose cat-oops-limb"><path d="M150 346 Q112 346 84 324" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M170 344 L150 346 Q112 346 84 324" fill="none" stroke="#ffb364" strokeWidth="41"/></g>
<g className="cat-pose cat-wave-limb"><path d="M150 342 Q104 332 82 288" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M170 340 L150 342 Q104 332 82 288" fill="none" stroke="#ffb364" strokeWidth="41"/></g>
<g className="cat-pose cat-catch-limb"><path d="M150 348 Q112 348 76 318" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M350 348 Q388 348 424 318" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M170 346 L150 348 Q112 348 76 318" fill="none" stroke="#ffb364" strokeWidth="41"/><path d="M330 346 L350 348 Q388 348 424 318" fill="none" stroke="#ffb364" strokeWidth="41"/></g>
<g className="cat-pose cat-done-limb"><path d="M150 342 Q104 332 80 284" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M350 342 Q396 332 420 284" fill="none" stroke="#401e0c" strokeWidth="54"/><path d="M170 340 L150 342 Q104 332 80 284" fill="none" stroke="#ffb364" strokeWidth="41"/><path d="M330 340 L350 342 Q396 332 420 284" fill="none" stroke="#ffb364" strokeWidth="41"/></g>
<g className="cat-pose cat-writing-arm"><path d="M153 323 Q124 328 65 352" fill="none" stroke="#401e0c" strokeWidth="38"/><path d="M153 323 Q124 328 65 352" fill="none" stroke="#ffb364" strokeWidth="26"/></g>
<g className="cat-head">
<g className="cat-ear cat-left"><path d="M119 155 Q98 101 124 46 Q143 7 204 76 L198 115Z" fill={coat} stroke="#401e0c" strokeWidth="8"/><path d="M130 124 Q120 92 139 57 Q150 43 185 84Z" fill="#ffe9ce" stroke="#401e0c" strokeWidth="0"/><path d="M136 111 Q135 88 146 67 Q158 62 175 86Z" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/></g>
<g transform="translate(517 14) scale(-1 1)">
<g className="cat-ear cat-right"><path d="M119 155 Q98 101 124 46 Q143 7 204 76 L198 115Z" fill={coat} stroke="#401e0c" strokeWidth="8"/><path d="M130 124 Q120 92 139 57 Q150 43 185 84Z" fill="#ffe9ce" stroke="#401e0c" strokeWidth="0"/><path d="M136 111 Q135 88 146 67 Q158 62 175 86Z" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/></g></g><path d="M115 173 Q134 84 240 77 Q341 67 388 153 Q421 231 368 282 Q324 330 236 324 Q157 328 119 279 Q89 238 115 173Z" fill={coat} stroke="#401e0c" strokeWidth="8"/><path d="M133 264 Q165 226 217 242 Q242 232 270 248 Q323 238 350 274 Q321 319 239 319 Q168 321 133 264Z" fill="#ffe9ce" stroke="#401e0c" strokeWidth="0"/><path d="M207 88 Q201 124 206 144 Q215 164 226 125 L235 84Z M248 82 Q237 137 244 164 Q253 183 274 88Z M291 90 Q278 131 281 148 Q288 165 315 99Z M117 167 Q151 169 162 185 Q165 197 111 184Z M111 196 Q150 199 153 211 Q152 221 108 213Z M380 181 Q350 181 332 202 Q327 213 386 199Z M387 212 Q351 212 342 229 Q344 237 386 225Z" fill="#cf691e" stroke="#401e0c" strokeWidth="0"/><path d="M126 223 Q143 223 156 234 M125 241 Q142 237 153 245 M130 258 L151 252 M315 255 Q329 247 347 251 M318 267 Q333 260 348 266 M316 275 L336 281" fill="none" stroke="#401e0c" strokeWidth="4"/><ellipse cx="165" cy="256" rx="15" ry="13" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="304" cy="269" rx="15" ry="13" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/>
<g className="cat-eyes">
<g className="cat-gaze">
<g className="cat-blink"><ellipse cx="189" cy="231" rx="14" ry="18" fill="#401e0c" stroke="#401e0c" strokeWidth="0"/><ellipse cx="193" cy="225" rx="4.5" ry="6" fill="#fffaf4" stroke="#401e0c" strokeWidth="0"/>
<g className="cat-right-eye"><ellipse cx="282" cy="243" rx="14" ry="18" fill="#401e0c" stroke="#401e0c" strokeWidth="0"/><ellipse cx="286" cy="237" rx="4.5" ry="6" fill="#fffaf4" stroke="#401e0c" strokeWidth="0"/></g></g></g></g>
<g className="cat-pose cat-smile"><path d="M173 233 Q186 211 201 231 M266 245 Q280 223 296 244" fill="none" stroke="#401e0c" strokeWidth="6"/></g>
<g className="cat-pose cat-closed"><path d="M173 229 Q186 243 201 232 M266 240 Q280 254 295 243" fill="none" stroke="#401e0c" strokeWidth="5"/></g>
<g className="cat-pose cat-wink"><path d="M266 245 Q280 225 296 244" fill="none" stroke="#401e0c" strokeWidth="6"/></g>
<g className="cat-brow cat-left"><path d="M178 185 Q187 176 198 183" fill="none" stroke="#401e0c" strokeWidth="4"/></g>
<g className="cat-brow cat-right"><path d="M283 194 Q294 188 303 201" fill="none" stroke="#401e0c" strokeWidth="4"/></g><path d="M223 250 Q233 244 245 251 Q246 256 236 262 Q229 262 223 250Z" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/>
<g className="cat-pose cat-worry"><path d="M209 276 q7 -13 16 -3 t17 0 t15 3" fill="none" stroke="#401e0c" strokeWidth="6"/></g><g className="cat-pose cat-glints" fill="#fffaf4"><path d="m182 221 4 7 7 3 -7 3 -4 8 -3 -8 -7 -3 7 -3z M275 233 l4 7 7 3 -7 3 -4 8 -3 -8 -7 -3 7 -3z"/></g><g className="cat-mouth"><path d="M210 266 Q215 283 234 265 Q246 285 258 270" fill="none" stroke="#401e0c" strokeWidth="5"/></g>
<g className="cat-pose cat-talk"><ellipse cx="237" cy="281" rx="18" ry="20" fill="#401e0c" stroke="#401e0c" strokeWidth="0"/><ellipse cx="239" cy="291" rx="11" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/></g>
<g className="cat-phones"><path d="M116 147 C176 36 332 42 388 158 L370 173 C320 71 193 67 132 161Z" fill="#008c8b" stroke="#401e0c" strokeWidth="7"/><path d="M129 138 C196 41 325 56 378 149" fill="none" stroke="#0dbdb6" strokeWidth="4"/><path d="M109 144 Q119 123 132 134 L141 147 L123 166Z" fill="#333649" stroke="#401e0c" strokeWidth="5"/><path d="M120 150 Q94 137 77 170 Q55 220 80 245 Q95 260 114 247Z" fill="#0dbdb6" stroke="#401e0c" strokeWidth="6"/><path d="M126 149 Q148 148 137 181 Q124 202 121 235 Q120 257 103 249 Q83 243 92 199 Q102 155 126 149Z" fill="#333649" stroke="#401e0c" strokeWidth="6"/><path d="M93 166 Q84 176 81 189" fill="none" stroke="#edfffa" strokeWidth="7"/>
<g transform="translate(489 16) scale(-1 1)"><path d="M109 144 Q119 123 132 134 L141 147 L123 166Z" fill="#333649" stroke="#401e0c" strokeWidth="5"/><path d="M120 150 Q94 137 77 170 Q55 220 80 245 Q95 260 114 247Z" fill="#0dbdb6" stroke="#401e0c" strokeWidth="6"/><path d="M126 149 Q148 148 137 181 Q124 202 121 235 Q120 257 103 249 Q83 243 92 199 Q102 155 126 149Z" fill="#333649" stroke="#401e0c" strokeWidth="6"/><path d="M93 166 Q84 176 81 189" fill="none" stroke="#edfffa" strokeWidth="7"/></g><path d="M388 251 Q373 290 298 298" fill="none" stroke="#401e0c" strokeWidth="12"/><path d="M388 251 Q373 290 298 298" fill="none" stroke="#616176" strokeWidth="5"/><ellipse cx="284" cy="299" rx="19" ry="12" fill="#333649" stroke="#401e0c" strokeWidth="4"/></g><g className="cat-pose cat-lens"><path d="M164 266 L134 312" fill="none" stroke="#401e0c" strokeWidth="13"/><ellipse cx="187" cy="226" rx="54" ry="54" fill="#c7fff33a" stroke="#401e0c" strokeWidth="7"/><ellipse cx="186" cy="225" rx="24" ry="30" fill="#401e0c" stroke="#401e0c" strokeWidth="0"/><ellipse cx="190" cy="219" rx="8" ry="9" fill="#fffaf4" stroke="#401e0c" strokeWidth="0"/><path d="M146 214 Q150 196 169 190" fill="none" stroke="white" strokeWidth="4"/></g>
</g>
<g className="cat-pose cat-neck"><path d="M135 334 Q229 379 350 337" fill="none" stroke="#401e0c" strokeWidth="22"/><path d="M135 334 Q229 379 350 337" fill="none" stroke="#008c8b" strokeWidth="12"/><g fill="#0dbdb6" stroke="#401e0c" strokeWidth="6"><rect x="103" y="318" width="55" height="42" rx="15" transform="rotate(22 145 344)"/><rect x="331" y="319" width="55" height="42" rx="15" transform="rotate(-18 342 345)"/></g></g>
<g className="cat-arm cat-al">
<g className="cat-hand">
<g className="cat-pencil"><g transform="scale(1.32)"><path d="M-24 -81 L-9 -90 L54 -8 L58 14 L38 3Z" fill="#ffcc30" stroke="#401e0c" strokeWidth="5"/><path d="M-24 -81 L-32 -92 Q-36 -101 -25 -107 Q-13 -115 -8 -103 L-2 -94Z" fill="#ff907b" stroke="#401e0c" strokeWidth="5"/><path d="M-25 -85 L-7 -98 L0 -88 L-19 -75Z" fill="#ffe9ce" stroke="#401e0c" strokeWidth="3"/><path d="M37 -1 L52 -9 L58 14Z" fill="#ffe9ce" stroke="#401e0c" strokeWidth="3"/><path d="M50 9 L56 4 L58 14Z" fill="#401e0c" stroke="#401e0c" strokeWidth="0"/></g></g><path d="M0 0 C-15 -24 -8 -47 10 -58 Q31 -73 49 -54 Q73 -31 54 -7 Q47 3 35 0 Q25 10 14 3 Q6 6 0 0Z" fill={coat} stroke="#401e0c" strokeWidth="6"/><path d="M10 -55 Q12 -44 29 -42 Q30 -50 22 -61Z M20 1 Q19 -9 12 -13 M38 -1 Q38 -11 30 -16" fill="none" stroke="#401e0c" strokeWidth="3"/>
<g className="cat-pose cat-pads"><ellipse cx="20" cy="-30" rx="12" ry="10" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="6" cy="-45" rx="5" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="20" cy="-51" rx="5" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="35" cy="-46" rx="5" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/></g></g></g>
<g className="cat-arm cat-ar">
<g className="cat-hand"><path d="M0 0 C-15 -24 -8 -47 10 -58 Q31 -73 49 -54 Q73 -31 54 -7 Q47 3 35 0 Q25 10 14 3 Q6 6 0 0Z" fill={coat} stroke="#401e0c" strokeWidth="6"/><path d="M10 -55 Q12 -44 29 -42 Q30 -50 22 -61Z M20 1 Q19 -9 12 -13 M38 -1 Q38 -11 30 -16" fill="none" stroke="#401e0c" strokeWidth="3"/>
<g className="cat-pose cat-pads"><ellipse cx="20" cy="-30" rx="12" ry="10" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="6" cy="-45" rx="5" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="20" cy="-51" rx="5" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/><ellipse cx="35" cy="-46" rx="5" ry="6" fill="#ff907b" stroke="#401e0c" strokeWidth="0"/></g></g></g></g>
<g className="cat-pose cat-dots">
<g className="cat-dot cat-d0"><ellipse cx="371" cy="48" rx="17" ry="17" fill="#ffe9ce" stroke="#401e0c" strokeWidth="5"/></g>
<g className="cat-dot cat-d1"><ellipse cx="417" cy="25" rx="20" ry="20" fill="#ffe9ce" stroke="#401e0c" strokeWidth="5"/></g>
<g className="cat-dot cat-d2"><ellipse cx="471" cy="4" rx="23" ry="23" fill="#ffe9ce" stroke="#401e0c" strokeWidth="5"/></g></g>
<g className="cat-pose cat-waves"><path d="M57 174 Q43 192 49 215 M41 165 Q23 189 30 218 M438 189 Q452 207 446 230 M455 180 Q473 205 466 233" fill="none" stroke="#0dbdb6" strokeWidth="11"/></g>
<g className="cat-pose cat-bubble"><path d="M408 253 Q408 234 428 234 H480 Q500 234 500 253 V278 Q500 296 480 296 H435 L402 310 L411 287 Q408 283 408 275Z" fill="#fff0db" stroke="#401e0c" strokeWidth="6"/>
<g className="cat-bar cat-b0"><path d="M431 255 V275" stroke="#008c8b" strokeWidth="9"/></g><g className="cat-bar cat-b1"><path d="M454 245 V285" stroke="#008c8b" strokeWidth="9"/></g><g className="cat-bar cat-b2"><path d="M477 252 V278" stroke="#008c8b" strokeWidth="9"/></g></g>
<g className="cat-pose cat-sleep"><g className="cat-z cat-z0"><text x="352" y="172" fontSize="68" fontFamily="sans-serif" fontWeight="900" fill="#008c8b" stroke="#401e0c" strokeWidth="2">z</text></g><g className="cat-z cat-z1"><text x="390" y="124" fontSize="82" fontFamily="sans-serif" fontWeight="900" fill="#008c8b" stroke="#401e0c" strokeWidth="2">z</text></g><g className="cat-z cat-z2"><text x="435" y="75" fontSize="95" fontFamily="sans-serif" fontWeight="900" fill="#008c8b" stroke="#401e0c" strokeWidth="2">z</text></g></g>
<g className="cat-pose cat-sweat"><path d="M325 122 Q285 176 315 183 Q349 189 325 122Z" fill="#91e4de" stroke="#401e0c" strokeWidth="3"/></g>
<g className="cat-pose cat-plug"><path d="M78 221 C51 236 105 365 58 349 Q27 345 43 300" fill="none" stroke="#401e0c" strokeWidth="5"/>
<g transform="translate(43 301) rotate(-17) scale(1.6)"><path d="M-8 0 V-23 H9 V0Z" fill="#333649" stroke="#ffe9ce" strokeWidth="3"/><path d="M0 -24 V-38" fill="none" stroke="#aaa8a7" strokeWidth="7"/></g></g>
<g className="cat-pose cat-stars">
<g transform="translate(26 104) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#ff907b" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(78 65) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#ffcc30" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(219 21) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#cf691e" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(270 5) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#0dbdb6" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(435 53) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#ff907b" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(488 94) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#ffcc30" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(-5 136) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#cf691e" stroke="#401e0c" strokeWidth="2"/></g><g transform="translate(506 143) rotate(0)"><path d="M0 -11 L4 -4 L12 0 L4 4 L0 12 L-4 4 L-12 0 L-4 -4Z" fill="#0dbdb6" stroke="#401e0c" strokeWidth="2"/></g></g></g>
  </svg>
}
