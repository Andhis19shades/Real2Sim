import * as THREE from 'three'
import { HALF, type Building, type Ground, type Picture } from './data'

/** Height of the ground at a place in the area, from the four nearest measured values. */
export function groundAt(ground: Ground | null, x: number, y: number): number {
  if (!ground) return 0
  const { size, heights } = ground
  const column = Math.min(size - 1.001, Math.max(0, (x + HALF) / (2 * HALF) * (size - 1)))
  const row = Math.min(size - 1.001, Math.max(0, (HALF - y) / (2 * HALF) * (size - 1)))
  const c = Math.floor(column)
  const r = Math.floor(row)
  const upper = heights[r * size + c] * (1 - column + c) + heights[r * size + c + 1] * (column - c)
  const lower = heights[(r + 1) * size + c] * (1 - column + c) + heights[(r + 1) * size + c + 1] * (column - c)
  return upper * (1 - row + r) + lower * (row - r)
}

export function makeGround(ground: Ground | null, picture: Picture | null, texture: THREE.Texture | null): THREE.Mesh {
  const size = ground?.size ?? 2
  const geometry = new THREE.PlaneGeometry(2 * HALF, 2 * HALF, size - 1, size - 1)
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index)
    const y = position.getY(index)
    if (ground) position.setZ(index, ground.heights[index])
    if (picture) uv.setXY(index, (x + picture.half) / (2 * picture.half), (y + picture.half) / (2 * picture.half))
  }
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, color: texture ? 0xffffff : 0x2a3142, toneMapped: false, side: THREE.DoubleSide }))
}

/** Buildings as upright blocks: the picture on the roofs, plain walls. */
export function makeBuildings(buildings: Building[], ground: Ground | null, picture: Picture | null, texture: THREE.Texture | null, color: number): THREE.Group {
  const roof = { position: [] as number[], uv: [] as number[] }
  const wall = { position: [] as number[], normal: [] as number[] }
  // A building cut by a map tile edge arrives in pieces, which must share one base to line up.
  const bases = new Map<string, number>()
  for (const building of buildings) {
    if (!bases.has(building.id)) bases.set(building.id, Math.min(...building.polygons.flat(2).map((point) => groundAt(ground, point.x, point.y))))
    const base = bases.get(building.id)!
    const low = base + building.bottom - (building.bottom ? 0 : 0.5)
    const high = base + building.top
    for (const polygon of building.polygons) {
      // Map rings repeat their first point at the end; the triangulation must not see it twice.
      const rings = polygon.map((ring) => {
        const points = ring.map((point) => new THREE.Vector2(point.x, point.y))
        if (points.length > 1 && points[0].equals(points[points.length - 1])) points.pop()
        return points
      }).filter((ring) => ring.length > 2)
      if (!rings.length) continue
      rings.forEach((ring, index) => { if (THREE.ShapeUtils.isClockWise(ring) !== index > 0) ring.reverse() })
      const flat = rings.flat()
      for (const triangle of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) {
        for (const corner of triangle) {
          const { x, y } = flat[corner]
          roof.position.push(x, y, high)
          roof.uv.push(picture ? (x + picture.half) / (2 * picture.half) : 0, picture ? (y + picture.half) / (2 * picture.half) : 0)
        }
      }
      for (const ring of rings) {
        ring.forEach((a, index) => {
          const b = ring[(index + 1) % ring.length]
          const length = a.distanceTo(b)
          if (length < 0.01) return
          wall.position.push(a.x, a.y, low, b.x, b.y, low, b.x, b.y, high, a.x, a.y, low, b.x, b.y, high, a.x, a.y, high)
          for (let corner = 0; corner < 6; corner += 1) wall.normal.push((b.y - a.y) / length, (a.x - b.x) / length, 0)
        })
      }
    }
  }
  const group = new THREE.Group()
  const roofs = new THREE.BufferGeometry()
  roofs.setAttribute('position', new THREE.Float32BufferAttribute(roof.position, 3))
  roofs.setAttribute('uv', new THREE.Float32BufferAttribute(roof.uv, 2))
  // A coarse picture has no roof detail, so plain roofs are easier to read.
  const pictured = picture?.sharp ? texture : null
  group.add(new THREE.Mesh(roofs, new THREE.MeshBasicMaterial({ map: pictured, color: pictured ? 0xffffff : color, toneMapped: false, side: THREE.DoubleSide })))
  const walls = new THREE.BufferGeometry()
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wall.position, 3))
  walls.setAttribute('normal', new THREE.Float32BufferAttribute(wall.normal, 3))
  group.add(new THREE.Mesh(walls, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })))
  return group
}
