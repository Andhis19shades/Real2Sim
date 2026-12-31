// Night footage of Dubai for the opening shot. Without the file, the page opens on the 3D city.
const files = import.meta.glob<string>('../assets/scene/dubai-night.mp4', { query: '?url', import: 'default', eager: true })
export const footageUrl: string | undefined = Object.values(files)[0]
