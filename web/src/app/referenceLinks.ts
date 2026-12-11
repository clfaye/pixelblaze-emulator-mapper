// The Reference panel's links (reference.ts draws them): ElectroMage's documentation and the Pixelblaze's own page.
// No page here, so it can be tested on its own.

export interface RefLink {
  text: string
  href: string
  note: string
  /** ElectroMage's page name, for pages the app can show in the pane (docs.py PAGES). */
  slug?: string
}

const DOCS = 'https://electromage.com/docs'

/** The Reference panel's links. `fw4`: the picked emulator mode or Pixelblaze speaks firmware 4. */
export function referenceLinks(
  which: string,
  ctx: { fw4: boolean; device: { name: string; address: string } | null }
): { title: string; links: RefLink[] } {
  const v4: RefLink = {
    text: 'Pixelblaze Language Reference (firmware 4)',
    href: `${DOCS}/language-reference`,
    slug: 'language-reference',
    note: 'ElectroMage’s reference for Pixelblaze 4.0: every function, variable and export.',
  }
  const v3: RefLink = {
    text: 'Pixelblaze Language Reference (firmware 3)',
    href: `${DOCS}/language-reference-v3`,
    slug: 'language-reference-v3',
    note: 'For firmware 3 and 2.x Pixelblazes, and the emulator in firmware 3 mode.',
  }
  const device = ctx.device
    ? [
        {
          text: `${ctx.device.name}’s own page`,
          href: `http://${ctx.device.address}/`,
          note:
            which === 'mapper'
              ? 'Its Mapper tab has the Pixel Mapper Reference for its firmware.'
              : 'Its Edit tab has the language reference for its firmware.',
        },
      ]
    : []
  if (which === 'mapper')
    return {
      title: 'Pixel Mapper Reference',
      links: [
        {
          text: 'Introduction to mapping',
          href: `${DOCS}/intro-to-mapping`,
          slug: 'intro-to-mapping',
          note: 'ElectroMage’s guide: how maps work, 2D and 3D, the map formats and the mapping functions.',
        },
        ...device,
      ],
    }
  return { title: 'Pixelblaze Language Reference', links: [...(ctx.fw4 ? [v4, v3] : [v3, v4]), ...device] }
}
