/**
 * HarborRPG quest gating helpers — catalog lives in harborRpgData.ts.
 */
import {
  harborRpgQuestById,
  type HarborRpgQuestId,
} from './harborRpgData'
import type { HarborRpgBag } from './harborRpgProgress'

export function harborRpgQuestClaimed(
  bag: HarborRpgBag,
  id: HarborRpgQuestId,
): boolean {
  return bag.quests.some((q) => q.id === id && q.claimed)
}

/** True when all `requires` quests are claimed (or none). */
export function harborRpgQuestUnlocked(
  bag: HarborRpgBag,
  questId: HarborRpgQuestId,
): boolean {
  const def = harborRpgQuestById(questId)
  if (!def) return false
  const req = 'requires' in def ? def.requires : undefined
  if (!req) return true
  return req.every((id) => harborRpgQuestClaimed(bag, id as HarborRpgQuestId))
}

