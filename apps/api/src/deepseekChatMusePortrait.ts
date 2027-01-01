/**
 * Muse profile portrait — one image via the same generator as #/chat generate_image.
 * DeepSeek Completions hosts do not serve /v1/images; generateChatImage uses Gemini, then OpenAI.
 */
import type { Response } from 'express'
import { z } from 'zod'
import type { AuthedRequest } from './auth.js'
import { allowChatCallerRate, resolveChatCaller } from './chatGateUnlock.js'
import {
  chatImageConfiguredWith,
  ensureHostedChatImage,
  generateChatImage,
} from './deepseekChatImage.js'
import { loadChatPluginCredentials, type ChatPluginCredentials } from './deepseekChatPluginKeys.js'
import { env } from './env.js'
import type { GuestRequest } from './guest.js'

export const MUSE_PORTRAIT_PROMPT_MAX = 400

const BodySchema = z.object({
  prompt: z.string().trim().min(3).max(MUSE_PORTRAIT_PROMPT_MAX),
})

/** Wrap the user's character description so the result can sit in a circle crop. */
export function musePortraitPrompt(description: string): string {
  const cleaned = description.replace(/\s+/g, ' ').trim().slice(0, MUSE_PORTRAIT_PROMPT_MAX)
  return [
    'Square character portrait for a circular avatar.',
    'One character, facing forward, head and shoulders, simple background, no text, no watermark.',
    `Character: ${cleaned}`,
  ].join(' ')
}

/** POST /api/chat/muse-portrait — Family/Business/admin, or chat gate. */
export async function postDeepseekChatMusePortrait(req: AuthedRequest, res: Response) {
  const caller = await resolveChatCaller(req as GuestRequest, res)
  if (!caller) return

  if (!allowChatCallerRate(res, caller, 'deepseekChatMusePortrait', Math.min(6, env.chatRlPerMin || 6))) {
    return
  }

  const parsed = BodySchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'Describe the character in a few words.', code: 'muse_portrait_invalid' })
    return
  }

  const pluginCreds: ChatPluginCredentials = caller.userId.startsWith('gate:')
    ? {}
    : await loadChatPluginCredentials(caller.userId)

  if (!chatImageConfiguredWith(pluginCreds)) {
    res.status(503).json({
      message:
        'Image generation is not configured. Set GEMINI_API_KEY on the API, or add a key in Plugins → API keys.',
      code: 'muse_portrait_unconfigured',
    })
    return
  }

  try {
    const { image } = await generateChatImage(musePortraitPrompt(parsed.data.prompt), {
      size: '1024x1024',
      pluginCreds,
      apiKey: pluginCreds.image,
      geminiApiKey: pluginCreds.gemini,
    })
    const hosted = await ensureHostedChatImage(image)
    res.json({ ok: true, id: hosted.id, url: hosted.url })
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Portrait generation failed.'
    const unavailable = /\b(401|403|404)\b|not configured|invalid api key|incorrect api key/i.test(raw)
    res.status(502).json({
      message: unavailable
        ? 'Image generation is unavailable. Portraits use the same image service as DeepSeek Chat, and that service did not return a picture.'
        : raw.slice(0, 240),
      code: 'muse_portrait_failed',
    })
  }
}
