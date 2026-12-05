# The admin panel

**Live: https://thrift-shop-admin.vercel.app**

The panel is the shop's own back office — products, orders, videos, reviews,
categories, and the **looks** (the outfits on the "Wear the whole look" runway
of the storefront). It used to live on the Fly host that was suspended for
non-payment, so it was gone; it is built from `admin-panel/src` and deployed on
Vercel (free) against the live API.

| | |
| --- | --- |
| URL | `https://thrift-shop-admin.vercel.app` |
| API it talks to | `https://thrift-shop-api.vercel.app/api` |
| Sign in | the admin account of company 2 (the shop) |
| Vercel project | `thrift-shop-admin`, root directory `admin-panel` |

## Signing in

An admin account has to be an `ADMIN` whose `admin_company_id` points at the
shop (company 2). The storefront is company 2; a plain `USER` account of
company 1 sees an empty shop.

The account lives in the `users` table of both databases (`neondb` and the
copy `thrift_shop_backup`), so signing in works whichever backend answers.

## Adding the photograph of a look

This is what the runway needs: a photograph of the **model wearing the whole
outfit**.

1. Open the panel → **Shop the Look** (the side menu entry).
2. Choose the look.
3. **Upload photo** — an iPhone photo (HEIC) is fine; the panel sends it to
   the API, which converts it to an ordinary image.
4. **Remove background** (optional) — the panel cuts the model out in the
   browser, exactly like the original photographs (white background, the
   person only). Nothing is uploaded for this step.
5. **Save**. The photo is stored on the server and the storefront picks it up
   at once — a look with a photograph goes onto the runway, and one without is
   left out rather than shown as a pile of garments.

The same thing can be done without the panel:

```bash
# put the file in supabase-backup/recovered/look-photos/look<id>_worn-image.png
node --env-file=thrift-shop/.env.local backend/scripts/publish-look-worn-images.js
```

That publishes the file to the Blob store and points `looks.worn_image` at it
in both databases.

## The side menu

The menu has thirteen entries. On a short window the last three — **Shop the
Look**, **Videos** and **Theme Settings** — used to fall off the bottom of the
panel with no way to reach them, because the menu itself could not scroll. The
menu is now a scroll box (`min-h-0 overflow-y-auto`), so every entry can be
reached at any window height. On a phone, open it with the ☰ button at the top
left.

If an entry ever looks missing again, look at the page before rebuilding
anything: an entry that is in the page but cannot be seen is a layout problem,
not a missing screen.

## Notes

- `admin-panel/.env.production` used to carry a Gemini API key. It has been
  removed from the file (the key was public and is rejected by the API anyway)
  and `.env` files are excluded from every upload.
- The build never puts anything but the API URL into the browser bundle.
- The panel is a static build of `admin-panel/src`; `npm run build` in that
  folder produces `admin-panel/dist`.
