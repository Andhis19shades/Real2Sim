import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../api'

type Vehicle = { class_name: string; confidence: number }
type MarkedPhoto = { photo: string; marked_image: string; small_image: string; placed_in_3d: boolean; vehicles: Vehicle[] }
type VehicleReport = {
  model: { name: string; source: string }
  photo_count: number
  photos_with_vehicles: number
  photos: MarkedPhoto[]
}

function countVehicles(vehicles: Vehicle[]): string {
  if (!vehicles.length) return 'No vehicles marked'
  const counts = new Map<string, number>()
  vehicles.forEach(({ class_name }) => counts.set(class_name, (counts.get(class_name) ?? 0) + 1))
  const plural = (name: string) => name === 'bus' ? 'buses' : `${name}s`
  return [...counts].map(([name, count]) => `${count} ${count === 1 ? name : plural(name)}`).join(', ')
}

/** The run's own photos with vehicles marked. Shows nothing for runs without vehicle results. */
export default function VehiclePhotos({ runId }: { runId: string }) {
  const [report, setReport] = useState<VehicleReport | null>(null)
  const [index, setIndex] = useState(0)
  useEffect(() => {
    let active = true
    setReport(null)
    fetch(api.runArtifact(runId, 'vehicles/vehicles.json'))
      .then((response) => response.ok ? response.json() as Promise<VehicleReport> : null)
      .then((value) => {
        if (!active || !value?.photos?.length) return
        // Open on the photo with the most vehicles.
        const most = Math.max(...value.photos.map((photo) => photo.vehicles.length))
        setIndex(value.photos.findIndex((photo) => photo.vehicles.length === most))
        setReport(value)
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [runId])
  if (!report) return null

  const photo = report.photos[index]
  const step = (by: number) => setIndex((index + by + report.photos.length) % report.photos.length)
  return <section className="vehicle-photos" aria-labelledby="vehicle-photos-title">
    <div className="section-heading"><div>
      <h2 id="vehicle-photos-title">Vehicles in the same photos</h2>
      <p>Marked by <a href={report.model.source} target="_blank" rel="noreferrer">{report.model.name}</a>, a pre-trained YOLO model. It was not trained in this project, and its boxes can be wrong. Boxes appear in {report.photos_with_vehicles} of {report.photo_count} photos.</p>
    </div></div>
    <figure className="vehicle-photo">
      <img src={api.runArtifact(runId, photo.marked_image)} alt={`${photo.photo}: ${countVehicles(photo.vehicles)}`} />
      <button className="icon-button" aria-label="Previous photo" onClick={() => step(-1)}><ChevronLeft size={20} /></button>
      <button className="icon-button" aria-label="Next photo" onClick={() => step(1)}><ChevronRight size={20} /></button>
      <figcaption><strong>{countVehicles(photo.vehicles)}{photo.vehicles.length ? ' marked' : ''}</strong><span>{photo.photo}, photo {index + 1} of {report.photos.length}. {photo.placed_in_3d ? 'Used in the 3D model.' : 'Could not be placed in the 3D model.'}</span></figcaption>
    </figure>
    <div className="vehicle-strip">{report.photos.map((item, position) => <button key={item.photo} className={position === index ? 'selected' : ''} aria-label={`Show ${item.photo}`} aria-current={position === index} onClick={() => setIndex(position)}>
      <img src={api.runArtifact(runId, item.small_image)} alt="" loading="lazy" decoding="async" /><span>{item.vehicles.length}</span>
    </button>)}</div>
  </section>
}
