/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** ArcGIS key for the sharp satellite picture. Without it a coarser free picture is used. */
  readonly VITE_ARCGIS_KEY?: string
}
