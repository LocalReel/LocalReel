// Shared by the browser, desktop and Android. Keep in sync with localreel_package::flow.
export type FlowControl = 'toggle' | 'rewind' | 'forward'
export type FlowTarget = 'start' | 'detail'
export interface FlowSection {
  bind: 'series' | 'recent'
  layout: 'grid' | 'list'
  select: 'detail' | 'play' | 'none'
}
export interface MediaFlow {
  id: string
  flow: 1
  start: 'library' | 'home'
  browse: FlowSection[]
  detail?: ('title' | 'episodes')[]
  watch?: {
    presentation: 'inline' | 'fullscreen'
    controls: FlowControl[]
    back: FlowTarget
    ended: FlowTarget
  }
}

function fields(v: unknown, keys: string[]): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    && Object.keys(v).every(key => keys.includes(key))
}

function ordered(v: unknown, choices: string[], required: string) {
  return Array.isArray(v) && v.length <= choices.length && v.includes(required)
    && new Set(v).size === v.length && v.every(item => choices.includes(item))
}

export function parseMediaFlow(input: unknown, component: string): MediaFlow | null {
  if (!fields(input, ['id', 'flow', 'start', 'browse', 'detail', 'watch'])
    || input.id !== component || input.flow !== 1
    || (input.start !== 'home' && input.start !== 'library')
    || !Array.isArray(input.browse) || !input.browse.length || input.browse.length > 2) return null
  let detail = false
  let direct = false
  const sources = new Set<string>()
  for (const section of input.browse) {
    if (!fields(section, ['bind', 'layout', 'select'])
      || (section.layout !== 'list' && section.layout !== 'grid')
      || (section.bind !== 'series' && section.bind !== 'recent')
      || sources.has(section.bind)) return null
    sources.add(section.bind)
    if (section.bind === 'series' && section.select === 'detail') detail = true
    else if (section.bind === 'recent' && section.select === 'play') direct = true
    else if (section.select !== 'none') return null
  }
  if (detail !== ('detail' in input)
    || (detail && !ordered(input.detail, ['title', 'episodes'], 'episodes'))) return null
  if ('watch' in input) {
    const player = input.watch
    const target = (v: unknown) => v === 'start' || (!direct && v === 'detail')
    if ((!direct && !detail) || !fields(player, ['presentation', 'controls', 'back', 'ended'])
      || (player.presentation !== 'inline' && player.presentation !== 'fullscreen')
      || !ordered(player.controls, ['toggle', 'rewind', 'forward'], 'toggle')
      || !target(player.back) || !target(player.ended)) return null
  } else if (direct) return null
  return input as unknown as MediaFlow
}
