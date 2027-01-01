/** Reads one file of a run, unpacking it when needed. */
export async function readArtifact(url: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Artifact request failed (${response.status})`)
  if (!/\.gz(\?|$)/.test(url)) return response
  // The static showcase stores packed files. Some hosts unpack them on the way, so check the bytes first.
  const data = await response.arrayBuffer()
  const mark = new Uint8Array(data, 0, 2)
  if (mark[0] !== 0x1f || mark[1] !== 0x8b) return new Response(data)
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')))
}
