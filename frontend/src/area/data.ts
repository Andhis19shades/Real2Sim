import { VectorTile, type VectorTileLayer, classifyRings } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { PMTiles } from 'pmtiles'

/** Half the width of the square area that is built around the visitor, in metres. */
export const HALF = 350
/** The picture reaches this far past the ground's edge, so roofs that stick out still have one. */
const MARGIN = 60
export const UNKNOWN_HEIGHT = 6
const FLOOR_HEIGHT = 3
const EARTH = 40075016.686
const BUCKET = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com'
// Visible in the built page by design. It must be limited to this site's address in the ArcGIS account.
const ARCGIS_KEY = import.meta.env.VITE_ARCGIS_KEY

export type Place = { latitude: number; longitude: number; accuracy: number }
type Point = { x: number; y: number }
export type Building = { id: string; polygons: Point[][][]; bottom: number; top: number; source: 'map' | 'estimate' | 'unknown' }
export type Ground = { size: number; heights: Float32Array }
export type Picture = { canvas: HTMLCanvasElement; sharp: boolean; roads: boolean; half: number; credit: string; link: string }

const project = (place: Place) => ({
  x: (place.longitude + 180) / 360,
  y: (1 - Math.asinh(Math.tan(place.latitude * Math.PI / 180)) / Math.PI) / 2,
})
const metresPerWorld = (place: Place) => EARTH * Math.cos(place.latitude * Math.PI / 180)

async function request(url: string, signal: AbortSignal): Promise<Response> {
  const send = () => fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), credentials: 'omit' })
  // One dropped connection should not lose the picture or the ground.
  const response = await send().catch((error: unknown) => {
    if (signal.aborted) throw error
    return send()
  })
  if (!response.ok) throw new Error(`Map request failed (${response.status})`)
  return response
}

const loadImage = async (url: string, signal: AbortSignal) => createImageBitmap(await (await request(url, signal)).blob())

/** Tiles of one zoom level that cover the square of the given half width around the place. */
function cover(place: Place, zoom: number, half: number) {
  const scale = 2 ** zoom
  const centre = project(place)
  const reach = half / metresPerWorld(place) * scale
  const left = centre.x * scale - reach
  const top = centre.y * scale - reach
  const tiles: Array<{ x: number; y: number }> = []
  for (let y = Math.max(0, Math.floor(top)); y <= Math.min(scale - 1, Math.floor(top + 2 * reach)); y += 1) {
    for (let x = Math.floor(left); x <= Math.floor(left + 2 * reach); x += 1) tiles.push({ x, y })
  }
  return { left, top, span: 2 * reach, tiles, wrap: (x: number) => ((x % scale) + scale) % scale }
}

export async function loadPicture(place: Place, signal: AbortSignal): Promise<Picture> {
  const sharp = Boolean(ARCGIS_KEY)
  const zoom = sharp ? 19 : 14
  const half = HALF + MARGIN
  const { left, top, span, tiles, wrap } = cover(place, zoom, half)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = sharp ? 3072 : 2048
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser could not prepare the picture.')
  context.imageSmoothingQuality = 'high'
  const pixels = canvas.width / span
  const address = (z: number, x: number, y: number) => sharp
    ? `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false&token=${encodeURIComponent(ARCGIS_KEY!)}`
    : `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`
  const loaded = new Map<string, Promise<ImageBitmap>>()
  const tile = (z: number, x: number, y: number) => {
    const url = address(z, x, y)
    if (!loaded.has(url)) loaded.set(url, loadImage(url, signal))
    return loaded.get(url)!
  }
  let drawn = 0
  await Promise.all(tiles.map(async ({ x, y }) => {
    // Some places have no picture at the closest zoom, so use the matching part of a wider one.
    for (let up = 0; up <= (sharp ? 3 : 0); up += 1) {
      const parts = 2 ** up
      const column = wrap(x)
      const image = await tile(zoom - up, Math.floor(column / parts), Math.floor(y / parts)).catch(() => null)
      if (signal.aborted) return
      if (!image) continue
      const side = image.width / parts
      const x0 = Math.round((x - left) * pixels)
      const y0 = Math.round((y - top) * pixels)
      context.drawImage(image, column % parts * side, y % parts * side, side, side, x0, y0, Math.round((x + 1 - left) * pixels) - x0, Math.round((y + 1 - top) * pixels) - y0)
      drawn += 1
      return
    }
  }))
  loaded.forEach((image) => image.then((value) => value.close(), () => undefined))
  signal.throwIfAborted()
  if (drawn < tiles.length) throw new Error('The satellite picture could not load.')
  if (sharp) return { canvas, sharp, roads: false, half, credit: 'Powered by Esri. Imagery: Esri, Vantor, Earthstar Geographics, and the GIS User Community', link: 'https://www.esri.com' }
  const picture: Picture = { canvas, sharp, roads: false, half, credit: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)', link: 'https://cloudless.eox.at' }
  await drawRoads(picture, place, signal).catch(() => undefined)
  signal.throwIfAborted()
  return picture
}

export async function loadGround(place: Place, signal: AbortSignal): Promise<Ground> {
  const zoom = 14
  const { left, top, span, tiles, wrap } = cover(place, zoom, HALF)
  const columns = tiles.map((item) => item.x)
  const rows = tiles.map((item) => item.y)
  const firstX = Math.min(...columns)
  const firstY = Math.min(...rows)
  const canvas = document.createElement('canvas')
  canvas.width = (Math.max(...columns) - firstX + 1) * 256
  canvas.height = (Math.max(...rows) - firstY + 1) * 256
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('This browser could not read the ground height.')
  await Promise.all(tiles.map(async ({ x, y }) => {
    const image = await loadImage(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${wrap(x)}/${y}.png`, signal)
    context.drawImage(image, (x - firstX) * 256, (y - firstY) * 256)
    image.close()
  }))
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const at = (x: number, y: number) => {
    const offset = 4 * (Math.min(canvas.height - 1, Math.max(0, y)) * canvas.width + Math.min(canvas.width - 1, Math.max(0, x)))
    return data[offset] * 256 + data[offset + 1] + data[offset + 2] / 256 - 32768
  }
  const size = 65
  const heights = new Float32Array(size * size)
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const x = (left + span * column / (size - 1) - firstX) * 256 - 0.5
      const y = (top + span * row / (size - 1) - firstY) * 256 - 0.5
      const x0 = Math.floor(x)
      const y0 = Math.floor(y)
      const upper = at(x0, y0) * (1 - x + x0) + at(x0 + 1, y0) * (x - x0)
      const lower = at(x0, y0 + 1) * (1 - x + x0) + at(x0 + 1, y0 + 1) * (x - x0)
      heights[row * size + column] = upper * (1 - y + y0) + lower * (y - y0)
    }
  }
  // The 30 m satellite heights include roofs and trees, which would show as lumps. Averaging over
  // about 60 m hides them and keeps real hills.
  let smooth = heights
  for (let pass = 0; pass < 2; pass += 1) {
    const source = smooth
    smooth = source.map((_, index) => {
      const row = Math.floor(index / size)
      const column = index % size
      let sum = 0
      let used = 0
      for (let r = Math.max(0, row - 3); r <= Math.min(size - 1, row + 3); r += 1) {
        for (let c = Math.max(0, column - 3); c <= Math.min(size - 1, column + 3); c += 1) {
          sum += source[r * size + c]
          used += 1
        }
      }
      return sum / used
    })
  }
  return { size, heights: smooth }
}

// Old releases are deleted after a month or two, so ask which one is newest.
let release: Promise<string> | null = null
function newestRelease(signal: AbortSignal): Promise<string> {
  release ??= request(`${BUCKET}/?list-type=2&prefix=tiles/&delimiter=/`, signal).then((response) => response.text()).then((listing) => {
    const newest = [...listing.matchAll(/<Prefix>tiles\/(\d{4}-\d\d-\d\d\.\d+)\/<\/Prefix>/g)].map((match) => match[1]).sort().pop()
    if (!newest) throw new Error('The map data could not be found.')
    return newest
  }).catch((error: unknown) => {
    release = null
    throw error
  })
  return release
}

/** Reads one theme of the open map around the place, tile by tile. */
async function readMap(theme: 'buildings' | 'transportation', place: Place, half: number, signal: AbortSignal,
  read: (layers: Record<string, VectorTileLayer>, x: number, y: number, left: number, top: number, span: number) => void) {
  const archive = new PMTiles(`${BUCKET}/tiles/${await newestRelease(signal)}/${theme}.pmtiles`)
  const limited = AbortSignal.any([signal, AbortSignal.timeout(45000)])
  const { maxZoom } = await archive.getHeader()
  const { left, top, span, tiles, wrap } = cover(place, maxZoom, half)
  await Promise.all(tiles.map(async ({ x, y }) => {
    const packed = await archive.getZxy(maxZoom, wrap(x), y, limited)
    if (packed) read(new VectorTile(new PbfReader(new Uint8Array(packed.data))).layers, x, y, left, top, span)
  }))
}

// Line widths in metres. They only make the map readable; real widths are not in the data.
const ROADS: Record<string, number> = { motorway: 14, trunk: 13, primary: 12, secondary: 10, tertiary: 8, residential: 6, living_street: 6, unclassified: 6, pedestrian: 5, service: 4, unknown: 4, track: 3 }

/** Draws the mapped roads on a coarse picture, where they cannot be seen. */
async function drawRoads(picture: Picture, place: Place, signal: AbortSignal) {
  const context = picture.canvas.getContext('2d')
  if (!context) return
  const lines: Array<{ width: number; path: Path2D }> = []
  await readMap('transportation', place, picture.half, signal, ({ segment }, x, y, left, top, span) => {
    const pixels = picture.canvas.width / span
    for (let index = 0; index < (segment?.length ?? 0); index += 1) {
      const feature = segment.feature(index)
      const width = ROADS[String(feature.properties.class)]
      if (feature.properties.subtype !== 'road' || !width) continue
      const path = new Path2D()
      for (const line of feature.loadGeometry()) {
        line.forEach((point, step) => path[step ? 'lineTo' : 'moveTo']((x + point.x / segment.extent - left) * pixels, (y + point.y / segment.extent - top) * pixels))
      }
      lines.push({ width: width * picture.canvas.width / (2 * picture.half), path })
    }
  })
  signal.throwIfAborted()
  context.lineCap = context.lineJoin = 'round'
  context.strokeStyle = '#d9d4c8'
  for (const line of lines.sort((a, b) => a.width - b.width)) {
    context.lineWidth = line.width
    context.stroke(line.path)
  }
  picture.roads = lines.length > 0
}

export async function loadBuildings(place: Place, signal: AbortSignal): Promise<Building[]> {
  const result: Building[] = []
  await readMap('buildings', place, HALF, signal, (layers, x, y, left, top, span) => {
    const metres = 2 * HALF / span
    for (const name of ['building', 'building_part']) {
      const layer = layers[name]
      for (let index = 0; index < (layer?.length ?? 0); index += 1) {
        const feature = layer.feature(index)
        const { properties } = feature
        // A building that is mapped in parts is drawn from its parts.
        if (feature.type !== 3 || properties.is_underground === true || (name === 'building' && properties.has_parts === true)) continue
        const rings = feature.loadGeometry().map((ring) => ring.map((point) => ({
          x: (x + point.x / layer.extent - left) * metres - HALF,
          y: HALF - (y + point.y / layer.extent - top) * metres,
        })))
        const outline = rings[0]
        if (!outline?.length) continue
        const middle = outline.reduce((sum, point) => ({ x: sum.x + point.x / outline.length, y: sum.y + point.y / outline.length }), { x: 0, y: 0 })
        if (Math.abs(middle.x) > HALF || Math.abs(middle.y) > HALF) continue
        const height = Number(properties.height) || Number(properties.num_floors) * FLOOR_HEIGHT || 0
        const bottom = Number(properties.min_height) || Number(properties.min_floor) * FLOOR_HEIGHT || 0
        const known = height > bottom
        result.push({ id: String(properties.id ?? `${x}/${y}/${name}/${index}`), polygons: classifyRings(rings as never) as Point[][][], bottom: known ? bottom : 0, top: known ? height : UNKNOWN_HEIGHT, source: known ? 'map' : 'unknown' })
      }
    }
  })
  return result
}
