export const coverPresets = [
  { id: 'circuit-paths', title: 'Circuit paths' },
  { id: 'cobalt-blocks', title: 'Cobalt blocks' },
  { id: 'data-waves', title: 'Data waves' },
  { id: 'wireframe', title: 'Wireframe' },
  { id: 'amber-rings', title: 'Amber rings' },
  { id: 'glass-prisms', title: 'Glass prisms' },
  { id: 'nebula', title: 'Nebula' },
  { id: 'ringed-planet', title: 'Ringed planet' },
  { id: 'lunar-crescent', title: 'Lunar crescent' },
  { id: 'spiral-galaxy', title: 'Spiral galaxy' },
  { id: 'aurora', title: 'Aurora' },
  { id: 'eclipse', title: 'Eclipse' },
] as const;

export type CoverPresetId = (typeof coverPresets)[number]['id'];

export function coverPresetUrl(id: CoverPresetId) {
  return `/images/course-covers/${id}.jpg`;
}
