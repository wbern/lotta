import type { DatabaseService } from '../db/database-service.ts'
import { getUndoManager } from '../db/undo-provider.ts'
import { type BroadcastAffects, dispatchBroadcast } from './broadcast-hook.ts'
import { getCurrentActor } from './peer-actor.ts'

let instance: DatabaseService | null = null
let pendingAtomicSave: Promise<unknown> | undefined
const pendingRegularSaves = new Set<Promise<unknown>>()

export function setDatabaseService(service: DatabaseService): void {
  instance = service
}

export function getDatabaseService(): DatabaseService {
  if (!instance) {
    throw new Error('DatabaseService not initialized. Call setDatabaseService() first.')
  }
  return instance
}

function withActor(detail: string, actor: string | null): string {
  if (!actor) return detail
  if (!detail) return actor
  return `${detail} · ${actor}`
}

export function withSave<T>(
  fn: (service: DatabaseService) => T,
  label: string,
  detail: string | ((result: T) => string),
  affects?: BroadcastAffects | ((result: T) => BroadcastAffects),
  options?: { atomic: boolean },
): Promise<T> {
  const actor = getCurrentActor()
  async function save(): Promise<T> {
    const service = getDatabaseService()
    const result = options?.atomic ? await service.saveAtomically(fn) : fn(service)
    if (!options?.atomic) await service.save()
    const resolvedDetail = typeof detail === 'function' ? detail(result) : detail
    try {
      await getUndoManager().pushState(label, withActor(resolvedDetail, actor))
    } catch (e) {
      console.error('Undo snapshot failed:', e)
    }
    if (affects) {
      const resolved = typeof affects === 'function' ? affects(result) : affects
      void dispatchBroadcast(resolved).catch((e) => console.warn('P2P broadcast failed:', e))
    }
    return result
  }

  if (options?.atomic) {
    // Let preceding writes persist and finish their snapshots before staging a new copy.
    const preceding = [...pendingRegularSaves]
    if (pendingAtomicSave) preceding.push(pendingAtomicSave)
    const result = preceding.length > 0 ? Promise.allSettled(preceding).then(save) : save()
    pendingAtomicSave = result
    function clearAtomic() {
      if (pendingAtomicSave === result) pendingAtomicSave = undefined
    }
    void result.then(clearAtomic, clearAtomic)
    return result
  }

  const result = pendingAtomicSave ? pendingAtomicSave.then(save, save) : save()
  pendingRegularSaves.add(result)
  const clearRegular = () => pendingRegularSaves.delete(result)
  void result.then(clearRegular, clearRegular)
  return result
}
