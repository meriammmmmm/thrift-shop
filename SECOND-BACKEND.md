# The second backend

The shop runs on **two free backends**. The first one holds the live database;
the second one holds a copy of it and answers when the first is unreachable.

| | first backend | second backend |
|---|---|---|
| API | `https://thrift-shop-api.vercel.app/api` | `https://thrift-shop-api-backup.vercel.app/api` |
| Vercel project | `thrift-shop-api` (`prj_A5Zz0e1mQMPAADJkcolrGYiIZkMj`) | `thrift-shop-api-backup` (`prj_xVnje8jZiFYOHtEa3nbFPFq7zxaM`) |
| Vercel plan | Hobby — free | Hobby — free |
| database | Neon `neondb` (live) | Neon `thrift_shop_backup` (copy) |
| root directory | `.` | `backend` |

Both run the same Express app (`backend/server.js`), so both serve the
catalogue, the clips (with range support) and the posters in exactly the same
way.

## Why a second one

The Fly.io host that used to answer was suspended for non-payment, and the
whole shop went dark with it. Two free backends mean a suspension, a region
outage or a deployment gone wrong takes the shop down for minutes, not for
days.

## What may fail over, and what may not

The second database is a **copy**, so only reads may be answered by it:

* reads — the catalogue, the clip list, a clip itself — are tried again on
  the second backend when the first one never answers (dropped connection,
  DNS failure, timeout);
* writes — orders, cart, wishlist, admin changes — are **not** retried. An
  order placed against the copy would never reach the live database.

A request that reached the shop and was refused (a 404, a 401) stays refused;
only a request that never reached a server is tried again.

The code lives in `thrift-shop/lib/backupApi.ts` and is used by
`lib/api.ts`, `lib/videos.ts` and `lib/supabaseProducts.ts`.

## Refreshing the copy

The copy is a snapshot taken when it was made. To bring it up to date:

```bash
cd /Users/macmini/Desktop/thriftShop
node --env-file=thrift-shop/.env.local backend/scripts/clone-database.js
```

The script creates the database if it is missing, dumps the live database,
empties the copy and restores the dump into it, then prints what landed
(tables, categories, products, clips and their bytes).

It needs a `pg_dump` as new as the server: Neon runs PostgreSQL 18, so the
script looks for the newest client it can find
(`/opt/homebrew/opt/libpq/bin` first — `brew install libpq`).

Neon refuses `CREATE DATABASE ... WITH TEMPLATE` (it keeps internal sessions
on the source database), which is why the copy is made with a dump and a
restore instead.

## Deploying the second backend

Its root directory is `backend`, so only the API is built — `backend/vercel.json`
is the whole configuration. To deploy it again:

```bash
cd /Users/macmini/Desktop/thriftShop
# point the root link at the second project
node -e 'const f=".vercel/project.json";const j=require("fs").readFileSync(f,"utf8");const o=JSON.parse(j);o.projectId="prj_xVnje8jZiFYOHtEa3nbFPFq7zxaM";require("fs").writeFileSync(f,JSON.stringify(o,null,2))'
vercel deploy --prod --yes
# and point it back at the storefront
node -e 'const f=".vercel/project.json";const o=JSON.parse(require("fs").readFileSync(f,"utf8"));o.projectId="prj_G8yhhK00tRJtKuW8G3VGRmx9tiJD";require("fs").writeFileSync(f,JSON.stringify(o,null,2))'
```

## Cost

Nothing. Vercel Hobby is free, and the copy lives inside the free Neon
project the shop already pays nothing for.
