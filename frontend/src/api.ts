export type PipelineStage = {
  name: string
  status: 'succeeded' | 'failed' | 'running' | 'skipped' | 'pending' | string
  duration_s?: number | null
  error?: string | null
}

export type RunSummary = {
  run_id: string
  status: string
  dataset: string
  dataset_id: string | null
  started_at_epoch_s: number | null
  finished_at_epoch_s: number | null
  duration_s: number | null
  registered_images: number | null
  mesh_vertices: number | null
  mesh_faces: number | null
  simulation_steps: number | null
  mujoco_load_seconds: number | null
  probe_contact_steps: number | null
  max_probe_contact_force_n: number | null
  simulation_passed: boolean
  dense_point_count: number | null
  sparse_point_count: number | null
  registration_rate: number | null
  reprojection_error_px: { mean?: number; median?: number; sample_count?: number } | null
  current_stage: string | null
  stage_count: number
  stages: PipelineStage[]
  warnings: number
  errors: number
  available_artifacts: string[]
}

export type DashboardData = {
  generated_at_utc: string
  statistics: {
    projects: number | null
    projects_note: string
    tracked_runs: number
    successful_reconstructions: number
    processed_images: number
    generated_meshes: number
    simulation_runs: number
  }
  latest_run: RunSummary | null
  recent_runs: RunSummary[]
}

export type DependencyState = {
  available: boolean
  version?: string | null
  path?: string | null
  model_path?: string | null
  model_available?: boolean
  runtime?: string | null
  implementation?: string
  interface_colmap?: string | null
  densify_point_cloud?: string | null
  cli_available?: boolean
}

export type HealthData = {
  status: string
  python: string
  dependencies: Record<string, DependencyState>
  optional_limitations: string[]
}

export type RealScale = {
  metres_per_unit: number
  known_distance_m: number
  /** Width, depth and height of the whole model. */
  size_m: number[]
  points_model: number[][]
  simulation: Record<string, any>
}

export type SplatState = {
  status: 'none' | 'queued' | 'running' | 'failed' | 'ready'
  /** False when the tool that makes splats is missing. */
  available: boolean
  progress?: number
  error?: string | null
  result: { file: string; sha256: string; splat_count: number; photos: number; size_bytes: number; duration_s: number } | null
}

export type RunDetails = {
  run: RunSummary
  manifest: Record<string, any>
  real_scale?: RealScale | null
}

export type LiveSimulationState = {
  run_id: string
  status: string
  steps_completed: number
  simulation_time_s: number
  timestep_s: number
  state_finite: boolean
  contact_count: number
  probe_contact_steps: number
  max_probe_contact_force_n: number
  /** True when lengths are metres and forces are newtons. */
  calibrated?: boolean
  metres_per_unit?: number
  probe_start_height?: number | null
  qpos: number[]
  qvel: number[]
  probe_position: number[] | null
  probe_orientation_wxyz: number[] | null
}

export type DroneDetail = {
  available: true
  reason?: string
  run_id: string
  manifest: Record<string, any>
  predictions: {
    detections: Array<{
      class_id: number
      class_name: string
      confidence: number
      bbox_xyxy_pixels: number[]
    }>
  } | null
  artifacts: Record<string, string>
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const body = await response.json() as { detail?: string }
      if (body.detail) message = body.detail
    } catch {
      // The original status text is enough when the server returned no JSON body.
    }
    throw Object.assign(new Error(message), { status: response.status })
  }
  return await response.json() as T
}

export const api = {
  dashboard: () => request<DashboardData>('/api/dashboard'),
  health: () => request<HealthData>('/api/health'),
  defaultConfig: () => request<Record<string, unknown>>('/api/config/default'),
  run: (runId: string) => request<RunDetails>(`/api/runs/${encodeURIComponent(runId)}`),
  logs: (runId: string) => request<{ run_id: string; logs: Array<Record<string, unknown>> }>(
    `/api/runs/${encodeURIComponent(runId)}/logs`,
  ),
  runArtifact: (runId: string, path: string) =>
    `/api/runs/${encodeURIComponent(runId)}/artifacts/${path.split('/').map(encodeURIComponent).join('/')}`,
  latestDrone: () => request<DroneDetail | { available: false; reason: string }>(
    '/api/experiments/drone-inference/latest',
  ),
  uploadDrone: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<DroneDetail>('/api/experiments/drone-inference', { method: 'POST', body: form })
  },
  droneArtifact: (url: string) => url,
  createJob: (files: File[]) => {
    const form = new FormData()
    files.forEach((file) => form.append('files', file))
    return request<{ job_id: string; status: string; input_files: number }>(
      '/api/jobs', { method: 'POST', body: form },
    )
  },
  startJob: (jobId: string, config: Record<string, unknown>) =>
    request<{ job_id: string; status: string }>(`/api/jobs/${encodeURIComponent(jobId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    }),
  /** Runs the job again from its uploaded files, with the settings it was started with. */
  restartJob: (jobId: string) =>
    request<{ job_id: string; status: string }>(`/api/jobs/${encodeURIComponent(jobId)}/run`, { method: 'POST' }),
  jobStatus: (jobId: string) => request<{
    job_id: string; status: string; current_stage: string; error?: string | null
  }>(`/api/jobs/${encodeURIComponent(jobId)}`),
  setRealScale: (runId: string, points: number[][], distanceM: number) =>
    request<RealScale>(`/api/runs/${encodeURIComponent(runId)}/real-scale`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points, distance_m: distanceM }),
    }),
  removeRealScale: (runId: string) =>
    request<unknown>(`/api/runs/${encodeURIComponent(runId)}/real-scale`, { method: 'DELETE' }),
  splats: (runId: string) => request<SplatState>(`/api/runs/${encodeURIComponent(runId)}/splats`),
  makeSplats: (runId: string) => request<SplatState>(`/api/runs/${encodeURIComponent(runId)}/splats`, { method: 'POST' }),
  simulate: (runId: string, steps = 500) => request<Record<string, any>>(
    `/api/runs/${encodeURIComponent(runId)}/simulate?steps=${steps}`, { method: 'POST' },
  ),
  startLiveSimulation: (runId: string) => request<LiveSimulationState>(
    `/api/runs/${encodeURIComponent(runId)}/simulation/live/start`, { method: 'POST' },
  ),
  pauseLiveSimulation: (runId: string) => request<LiveSimulationState>(
    `/api/runs/${encodeURIComponent(runId)}/simulation/live/pause`, { method: 'POST' },
  ),
  resetLiveSimulation: (runId: string) => request<LiveSimulationState>(
    `/api/runs/${encodeURIComponent(runId)}/simulation/live/reset`, { method: 'POST' },
  ),
  stepLiveSimulation: (runId: string, steps: number) => request<LiveSimulationState>(
    `/api/runs/${encodeURIComponent(runId)}/simulation/live/step?steps=${steps}`, { method: 'POST' },
  ),
}

export function prettyStage(name: string): string {
  const known: Record<string, string> = {
    input_validation_and_preprocessing: 'Dataset input',
    camera_registration_and_sparse_sfm: 'COLMAP / SfM',
    dense_mvs: 'OpenMVS dense',
    point_cloud_processing: 'Open3D geometry',
    mesh_reconstruction_and_cleanup: 'Mesh processing',
    coordinate_and_scale_normalization: 'Coordinate normalization',
    blender_headless_geometry_processing: 'Blender processing',
    collision_geometry_generation: 'CoACD collision',
    mjcf_generation_and_load: 'MuJoCo model',
    mujoco_physics_validation: 'Physics validation',
  }
  return known[name] ?? name.replaceAll('_', ' ')
}
