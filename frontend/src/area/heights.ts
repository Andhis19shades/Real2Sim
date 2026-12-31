import { fromUrl } from 'geotiff'
import type { Building } from './data'

// Google Open Buildings 2.5D Temporal: building heights estimated from Sentinel-2 satellite pictures,
// for South Asia, South-East Asia, Africa and Latin America. The newest year is 2023.
const BUCKET = 'https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o/'
const YEAR = '2023_06_30'
const TILE = 12500
const CELL = 2
const NO_DATA = -99

type Point = { x: number; y: number }
type Tile = { uris: string[]; affineTransform: { translateX: number; translateY: number } }
/** Estimated height at a place given in metres east and north of the visitor, or null without data. */
export type HeightMap = (point: Point) => number | null

const address = (path: string) => `${BUCKET}${encodeURIComponent(path)}?alt=media`

/** Position in the UTM grid that the height files use. */
export function toUtm(latitude: number, longitude: number, zone: number) {
  const a = 6378137
  const e = 0.00669437999014
  const second = e / (1 - e)
  const phi = latitude * Math.PI / 180
  const n = a / Math.sqrt(1 - e * Math.sin(phi) ** 2)
  const t = Math.tan(phi) ** 2
  const c = second * Math.cos(phi) ** 2
  const l = (longitude - (zone * 6 - 183)) * Math.PI / 180 * Math.cos(phi)
  const m = a * ((1 - e / 4 - 3 * e ** 2 / 64 - 5 * e ** 3 / 256) * phi - (3 * e / 8 + 3 * e ** 2 / 32 + 45 * e ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e ** 2 / 256 + 45 * e ** 3 / 1024) * Math.sin(4 * phi) - 35 * e ** 3 / 3072 * Math.sin(6 * phi))
  return {
    x: 500000 + 0.9996 * n * (l + (1 - t + c) * l ** 3 / 6 + (5 - 18 * t + t ** 2 + 72 * c - 58 * second) * l ** 5 / 120),
    y: 0.9996 * (m + n * Math.tan(phi) * (l ** 2 / 2 + (5 - t + 9 * c + 4 * c ** 2) * l ** 4 / 24)) + (latitude < 0 ? 10000000 : 0),
  }
}

/** Name of the level 2 S2 cell that holds a place. Google sorts the files by these cells. */
export function s2Cell(latitude: number, longitude: number): string {
  const phi = latitude * Math.PI / 180
  const theta = longitude * Math.PI / 180
  const p = [Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi)]
  const axis = [0, 1, 2].reduce((best, index) => Math.abs(p[index]) > Math.abs(p[best]) ? index : best, 0)
  const face = p[axis] < 0 ? axis + 3 : axis
  const [x, y, z] = p
  const [u, v] = [[y / x, z / x], [-x / y, z / y], [-x / z, -y / z], [z / x, y / x], [z / y, -x / y], [-y / z, -x / z]][face]
  const quarter = (value: number) => Math.min(3, Math.floor(4 * (value >= 0 ? 0.5 * Math.sqrt(1 + 3 * value) : 1 - 0.5 * Math.sqrt(1 - 3 * value))))
  const i = quarter(u)
  const j = quarter(v)
  // The Hilbert curve order of the four children, for each of its four orientations.
  const order = [[0, 1, 3, 2], [0, 3, 1, 2], [2, 3, 1, 0], [2, 1, 3, 0]]
  const turn = [1, 0, 0, 3]
  let orientation = face & 1
  let position = face
  for (let bit = 1; bit >= 0; bit -= 1) {
    const step = order[orientation][((i >> bit) & 1) * 2 + ((j >> bit) & 1)]
    position = position * 4 + step
    orientation ^= turn[step]
  }
  // Three face bits, four position bits and a closing 1 fill the first byte.
  return (position * 2 + 1).toString(16).padStart(2, '0')
}

export async function loadHeights(place: { latitude: number; longitude: number }, half: number, signal: AbortSignal): Promise<HeightMap> {
  const zone = Math.floor((place.longitude + 180) / 6) % 60 + 1
  const centre = toUtm(place.latitude, place.longitude, zone)
  // UTM north leans away from true north, by up to a few degrees at the edge of a zone.
  const metresNorth = 100 / 111000
  const ahead = toUtm(place.latitude + metresNorth, place.longitude, zone)
  const lean = Math.atan2(ahead.x - centre.x, ahead.y - centre.y)
  const reach = half * 1.2
  const index = await fetch(address(`v1/manifests/${s2Cell(place.latitude, place.longitude)}_EPSG_32${place.latitude < 0 ? 7 : 6}${String(zone).padStart(2, '0')}_${YEAR}.json`), { signal, credentials: 'omit' })
  if (!index.ok) throw new Error('No height estimates cover this place.')
  const manifest = await index.json() as { uriPrefix: string; tilesets: Array<{ sources: Tile[] }> }
  const tiles = manifest.tilesets.flatMap((set) => set.sources).filter(({ affineTransform: { translateX, translateY } }) =>
    centre.x + reach > translateX && centre.x - reach < translateX + TILE && centre.y - reach < translateY && centre.y + reach > translateY - TILE)
  const grids = await Promise.all(tiles.map(async ({ uris, affineTransform: { translateX, translateY } }) => {
    const path = (manifest.uriPrefix + uris[0]).replace('gs://open-buildings-temporal-data/', '')
    const file = await fromUrl(address(path), { blockSize: 131072 } as never, signal)
    // Read the copy with 2 m cells. The full file has 0.5 m cells but no more real detail.
    for (let level = await file.getImageCount() - 1; level > 0; level -= 1) {
      const image = await file.getImage(level)
      const width = image.getWidth()
      if (Math.abs(width - TILE / CELL) > 2) continue
      const left = Math.max(0, Math.floor((centre.x - reach - translateX) / CELL))
      const top = Math.max(0, Math.floor((translateY - centre.y - reach) / CELL))
      const right = Math.min(width, Math.ceil((centre.x + reach - translateX) / CELL))
      const bottom = Math.min(image.getHeight(), Math.ceil((translateY - centre.y + reach) / CELL))
      if (right <= left || bottom <= top) return null
      const [heights] = await image.readRasters({ samples: [1], window: [left, top, right, bottom], signal }) as unknown as Float32Array[]
      return { heights, columns: right - left, rows: bottom - top, x: translateX + left * CELL, y: translateY - top * CELL }
    }
    return null
  }))
  signal.throwIfAborted()
  return ({ x, y }) => {
    const east = centre.x + x * Math.cos(lean) + y * Math.sin(lean)
    const north = centre.y - x * Math.sin(lean) + y * Math.cos(lean)
    let found: number | null = null
    // Neighbouring files overlap, and the unused part of each is empty.
    for (const grid of grids) {
      if (!grid) continue
      const column = Math.floor((east - grid.x) / CELL)
      const row = Math.floor((grid.y - north) / CELL)
      if (column < 0 || row < 0 || column >= grid.columns || row >= grid.rows) continue
      const value = grid.heights[row * grid.columns + column]
      if (Number.isFinite(value) && value !== NO_DATA) found = Math.max(found ?? 0, value)
    }
    return found
  }
}

const inside = (rings: Point[][], x: number, y: number) => rings.reduce((within, ring) => {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    if (ring[i].y > y !== ring[j].y > y && x < (ring[j].x - ring[i].x) * (y - ring[i].y) / (ring[j].y - ring[i].y) + ring[i].x) within = !within
  }
  return within
}, false)

/** Sorted height estimates inside a building's outline. */
export function heightsInside(polygons: Point[][][], map: HeightMap): { found: number[]; cells: number } {
  const found: number[] = []
  let cells = 0
  for (const rings of polygons) {
    const xs = rings[0].map((point) => point.x)
    const ys = rings[0].map((point) => point.y)
    for (let x = Math.min(...xs) + CELL / 2; x < Math.max(...xs); x += CELL) {
      for (let y = Math.min(...ys) + CELL / 2; y < Math.max(...ys); y += CELL) {
        if (!inside(rings, x, y)) continue
        cells += 1
        const value = map({ x, y })
        if (value !== null && value > 0) found.push(value)
      }
    }
  }
  return { found: found.sort((a, b) => a - b), cells }
}

/** Gives buildings without a mapped height the estimated one, where enough of the building has it. */
export function estimateHeights(buildings: Building[], map: HeightMap): Building[] {
  // A building cut by a map tile edge comes in pieces, which must get one height together.
  const outlines = new Map<string, Point[][][]>()
  for (const { id, polygons, source } of buildings) if (source === 'unknown') outlines.set(id, [...outlines.get(id) ?? [], ...polygons])
  const heights = new Map<string, number>()
  for (const [id, polygons] of outlines) {
    const { found, cells } = heightsInside(polygons, map)
    // The upper quarter, because estimates fade towards the walls. Against 301 Indian buildings with a
    // recorded height or floor count, half of these were within about 3 m.
    if (found.length >= 2 && found.length >= cells * 0.3) heights.set(id, found[Math.floor(found.length * 0.75)])
  }
  return buildings.map((building) => {
    const top = building.source === 'unknown' ? heights.get(building.id) : undefined
    return top === undefined ? building : { ...building, top, source: 'estimate' }
  })
}
