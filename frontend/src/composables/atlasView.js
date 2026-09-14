export function clampAtlasZoom(value) {
  const zoom = Number(value)
  return Number.isFinite(zoom) ? Math.min(2.5, Math.max(1, zoom)) : 1
}

export function atlasViewBox(value) {
  const zoom = clampAtlasZoom(value)
  const width = 1000 / zoom, height = 560 / zoom
  return `${(1000 - width) / 2} ${(560 - height) / 2} ${width} ${height}`
}
