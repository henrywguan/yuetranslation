/**
 * One-shot Ask generation for Muse Feed / Ideas / Goals.
 * Does not append to a chat transcript.
 */
import { streamDeepseekChat } from './api'

export async function generateChatMuseJson(prompt: string): Promise<string> {
  let text = ''
  await streamDeepseekChat([{ role: 'user', content: prompt }], {
    thinking: false,
    search: false,
    chatMode: 'ask',
    plugins: [],
    generateTitle: false,
    onDelta: (delta) => {
      text += delta
    },
    onContentReplace: (next) => {
      text = next
    },
  })
  const trimmed = text.trim()
  if (!trimmed) throw new Error('The model returned an empty reply.')
  return trimmed
}
