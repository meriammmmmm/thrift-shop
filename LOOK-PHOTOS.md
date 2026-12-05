# The look photographs ("Wear the whole look")

The runway section on the homepage shows the merchant wearing each look. That
photograph used to live on the old Fly host, which was suspended for
non-payment, and every link to it pointed at a dead server — so the section
either showed nothing or fell back to a stock photograph of a clothes rail.

## What is in place now

| Looks | Photograph | Where it lives |
| --- | --- | --- |
| 47–54 | The merchant's own photographs, recovered | `supabase-backup/recovered/look-photos/look<id>_worn-image.png`, published to the Blob store |
| 90–95 | **Missing** — see below | — |

The eight recovered photographs are committed in this repository and published
to the Blob store, and `looks.worn_image` points at them in **both** databases
(`neondb`, the live one, and `thrift_shop_backup`, the copy). The file names in
the Blob store look like `look47_worn-image-<suffix>.png`.

A look only goes on the runway when it has this photograph — see
`thrift-shop/app/components/LookbookRunway.tsx`. The section therefore shows
eight looks, and every one of them is a person wearing the outfit. A look
without the photograph is left out rather than shown as a pile of garments.

## Adding a photograph

Put the file in `supabase-backup/recovered/look-photos/` with the name
`look<id>_worn-image.png` (`look90_worn-image.png`, `look91_worn-image.png`, …)
and run:

```bash
node --env-file=thrift-shop/.env.local backend/scripts/publish-look-worn-images.js
```

The script uploads the file to the Blob store and points `looks.worn_image` at
it in both databases. It skips a look that already has a photograph, so it is
safe to run again.

## The six missing photographs

Looks 90–95 were created on 18 November 2026, a different batch from the eight
that were recovered. Their photographs existed only on the suspended Fly host
and no copy survives on this machine. Everything was checked:

- the Fly host and its organisation (suspended for non-payment, so the volume
  cannot be read),
- every browser cache on this machine (Chrome, Brave, Edge, Firefox, Safari and
  the app's own profiles) — only the eight recovered pictures are in them,
- the shop's Blob store, the Vercel image cache, the local Next.js image
  cache, the repository's own backups and every folder of photos on this
  machine — nothing at the right size for those six,
- the product photographs in the catalogue — every one of them is a flat lay or
  a mannequin; there is no photograph of a person in the catalogue at all.

The merchant still has them, in her phone's photo library. The outfit to look
for:

| Look | Name in the panel | Outfit |
| --- | --- | --- |
| 90 | Denim halter dress & ballet flats | Distressed denim halter mini dress with gingham trim + cream ballet flats |
| 91 | Ruched crop top & flag shorts | Cream ruched halter crop top + American flag denim shorts + cowboy boots |
| 92 | Peach floral ruffle dress & tiara | Peach floral asymmetrical ruffle mini dress + rhinestone tiara |
| 93 | Navy patent dress, horns & cross | Navy blue patent costume dress + rhinestone cross necklace + devil horns |
| 94 | Floral mesh corset & green maxi skirt | Nude floral mesh corset top + dark green flocked maxi skirt + cross necklace |
| 95 | Black leather dress, jacket & boots | Black faux leather halter mini dress + studded biker jacket + cowboy boots + devil horns |

Every look has a name (the eight recovered ones are named after their pieces
too), so the rows in the panel can be told apart. To set them again:

```bash
node --env-file=thrift-shop/.env.local backend/scripts/name-looks.js
```

## If they cannot be found

`backend/scripts/generate-look-model-photo.js` builds a picture of the outfit
on the same model, from the shop's real garment photographs and the recovered
photograph of the merchant as the reference:

```bash
node --env-file=backend/.env backend/scripts/generate-look-model-photo.js 90 91 92 93 94 95
```

The result is a generated picture, not one the merchant took, and the free
tier of the shop's Gemini key currently allows no image generations at all
(the answer is a 429), so it needs a key with billing before it can run. The
files it writes are named `look<id>_model-photo.png` and the publish script
takes them exactly like a real photograph.
