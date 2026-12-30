# dukto-usage

The service that receives daily usage totals from people who agree to
share them. It runs only on a local computer for now: nothing is published,
and the app does not send anything yet.

The promise in the app is: "We never keep your name, files, file names,
devices or IP address." This service makes that true by its structure:
there is no field to put a name, a file, a device, or an address in.

## What it keeps

One `usage` table, one row per dimension of a report, never combined:

| `name` | `value` | Meaning |
| --- | --- | --- |
| `version` | the app version, or `other` | one row per version, at most 40 distinct versions per day; later new versions go under `other` |
| `system` | `macos`, `windows`, `linux`, `android`, `ios` | operating system |
| `day_use` | `all` | reports on that day, at most one for each device |
| `month_use` | `all` | the first report of a device in a month |
| `found_device` | `yes` or `no` | whether a device was found |
| `transfers` | `completed` or `canceled` | transfer counts; the failed ones are in `failure` |
| `failure` | the failure reason | failure counts by reason |
| `route` | `local`, `direct`, or `relay` | transfer counts by route |

`day` is the server date in UTC. No time of day is kept. Rows are added
together in one transaction, and rows older than 24 months are deleted
every day by a scheduled task.

D1 can restore the database to any minute of the last days ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)).
That is a function of Cloudflare for the owner of the account, and it holds the same totals.

## What it never keeps

- Names, file names, file contents, device identifiers, or IP addresses.
  The address is used only as the key of the rate-limit call; it is never
  written, logged, or returned, not even as a hash.
- Anything that combines two dimensions into one row.
- Logs: `wrangler.jsonc` turns observability off, and the code has no
  `console` call.
- Data about anyone who did not agree. The numbers sent can be invented
  by anybody who sends requests, because the service identifies nobody.

## The address

`POST /v1/daily` with a JSON body:

```json
{
  "list": 1,
  "version": "0.4.0",
  "system": "macos",
  "first_of_month": true,
  "found_device": true,
  "transfers": { "completed": 3, "canceled": 1, "failed": { "connection_lost": 1 } },
  "routes": { "local": 3, "direct": 1, "relay": 0 }
}
```

Any other path is 404 and any other method is 405. A success is 204 with
no body. Errors are a short fixed text and nothing else.

One address can send 3 requests in 60 seconds, and more than that gives 429.
The count is approximate and separate in each location of Cloudflare. Devices
that share an address must try again later.

## Run and test on a computer

```sh
bunx bun@1.4.0 test --isolate services/dukto-usage
bunx tsc -p services/dukto-usage
node services/dukto-usage/check-local.mjs
```

`check-local.mjs` starts `wrangler dev --local` with its own temporary
state and a free port, applies the migration, sends valid, invalid, and
oversized reports, reads the rows back, runs the scheduled task, and
checks the request limit. It needs no Cloudflare account and is not part
of CI.

## Read the totals

There is no address that returns the totals. The owner of the account reads
them in the D1 console of the Cloudflare dashboard, for example:

```sql
-- Devices in each month
SELECT substr(day, 1, 7) AS month, SUM(count) AS devices
FROM usage WHERE name = 'month_use' GROUP BY month ORDER BY month DESC;

-- Devices in each day of the last 30 days
SELECT day, count AS devices
FROM usage WHERE name = 'day_use' AND day >= date('now', '-30 days') ORDER BY day DESC;

-- Any other total of the last 30 days: 'version', 'system', 'found_device',
-- 'transfers', 'failure', or 'route'
SELECT value, SUM(count) AS total
FROM usage WHERE name = 'failure' AND day >= date('now', '-30 days')
GROUP BY value ORDER BY total DESC;
```

`version`, `system`, and `found_device` count reports, not devices: a device
that is used on 10 days counts 10 times.

## Publishing

Publishing needs the owner. The `database_id` in `wrangler.jsonc` is a
placeholder: no report can be stored until the owner creates the database.
