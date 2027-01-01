import type { RunDetails, RunSummary } from '../api'

export type ShowcaseModel = RunSummary & { source: string; source_name: string; splats: { file: string; version: string; splat_count: number } | null }

const root = `${import.meta.env.BASE_URL}models`
// Pictures are already packed, and the vehicle list is small.
const packed = (path: string) => !/\.jpg$|^vehicles\//.test(path)

const list = fetch(`${root}/models.json`).then((response) => {
  if (!response.ok) throw new Error(`The model list could not load (${response.status})`)
  return response.json() as Promise<ShowcaseModel[]>
})
list.catch(() => undefined)

export const models = () => list

/** The part of the website's api that the shared components use, answered from static files. */
export const api = {
  run: async (runId: string): Promise<RunDetails> => {
    const run = (await list).find((item) => item.run_id === runId)
    if (!run) throw new Error('This model is not part of the showcase.')
    return { run, manifest: {} }
  },
  runArtifact: (runId: string, path: string) => `${root}/${runId}/${path}${packed(path) ? '.gz' : ''}`,
}
