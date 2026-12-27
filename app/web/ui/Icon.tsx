import type { ComponentType, SVGProps } from 'react'

/** An icon of lucide, taken from its own file: `import House from 'lucide-react/icons/house'`. */
export type IconType = ComponentType<Omit<SVGProps<SVGSVGElement>, 'ref'>>

/**
 * An icon beside words that say the same, so a screen reader passes it over.
 * An icon that stands alone is a Button with `isIconOnly`, not this.
 */
export function Icon({ of: Drawn }: { of: IconType }) {
  return <Drawn className="ui-icon" strokeWidth={1.8} aria-hidden="true" />
}
