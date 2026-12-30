# dukto-usage

A small Rust program that receives daily usage totals from people who agree
to share them. It runs on a server behind a reverse proxy, next to the
gateway, and stores the totals in a SQLite file.

The promise in the app is: "We never keep your name, files, file names,
devices or IP address." This service makes that true by its structure:
there is no field to put a name, a file, a device, or an address in.

## What it keeps

One `usage` table, one row per dimension of a report, never combined:

| `name` | `value` | Meaning |
| --- | --- | --- |
| `version` | the app version, or `other` | one row per version, at most 40 distinct versions per day; later new versions go under `other` |
| `system` | `macos`, `windows`, `linux`, `android`, `ios` | operating system |
| `day_use` | `all` | reports on that day |
| `month_use` | `all` | reports that the app marks as its first of the month |
| `found_device` | `yes` or `no` | whether a device was found |
| `transfers` | `completed` or `canceled` | transfer counts; the failed ones are in `failure` |
| `failure` | the failure reason | failure counts by reason |
| `route` | `local`, `direct`, or `relay` | transfer counts by route |

`day` is the server date in UTC. No time of day is kept. Rows are added
together in one transaction, and rows older than 24 months are deleted
at startup and once a day.

## What it never keeps

- Names, file names, file contents, device identifiers, or IP addresses.
  The address is used only in memory, as the key of the request limit;
  it is never written, logged, or returned, not even as a hash. The
  address is kept in memory for at most 2 minutes after the last request.
- Anything that combines two dimensions into one row.
- Logs of requests. The program logs only its start, its stop, and
  failures of the storage, and never a body, a header, a request path,
  or an address.
- Data about anyone who did not agree. The numbers sent can be invented
  by anybody who sends requests, because the service identifies nobody.

The reverse proxy in front must not write an access log for this address,
and it must set the `X-Real-Ip` header itself, replacing what the client
sends. A request with no `X-Real-Ip`, or with one that is not an
address, shares one key with every other such request.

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

Any other path is 404 and any other method is 405. `GET /healthz`
answers 200 `ok`. A success is 204 with no body. Errors are a short
fixed text and nothing else.

One address can send 3 requests in 60 seconds, and more than that
gives 429. Clients that share an address must try again later.

## Run

```sh
DUKTO_USAGE_DATABASE=/path/to/usage.db cargo run --manifest-path services/dukto-usage/Cargo.toml
```

The database folder must exist. Settings:

| Variable | Default | Meaning |
| --- | --- | --- |
| `DUKTO_USAGE_BIND` | `127.0.0.1:8091` | address and port the program listens on |
| `DUKTO_USAGE_ALLOW_PROXY_BIND` | unset | set to `1` or `true` only when the address is not loopback, behind a proxy |
| `DUKTO_USAGE_DATABASE` | required | path of the SQLite file |

A person can read the file with `sqlite3` while the program runs.

## Test

```sh
cargo test --manifest-path services/dukto-usage/Cargo.toml --locked
cargo fmt --manifest-path services/dukto-usage/Cargo.toml -- --check
cargo clippy --manifest-path services/dukto-usage/Cargo.toml --locked --all-targets -- -D warnings
```

## Read the totals

There is no address that returns the totals. The owner reads them with
`sqlite3`, for example:

```sql
-- Reports in each month
SELECT substr(day, 1, 7) AS month, SUM(count) AS reports
FROM usage WHERE name = 'month_use' GROUP BY month ORDER BY month DESC;

-- Reports in each day of the last 30 days
SELECT day, count AS reports
FROM usage WHERE name = 'day_use' AND day >= date('now', '-30 days') ORDER BY day DESC;

-- Any other total of the last 30 days: 'version', 'system', 'found_device',
-- 'transfers', 'failure', or 'route'
SELECT value, SUM(count) AS total
FROM usage WHERE name = 'failure' AND day >= date('now', '-30 days')
GROUP BY value ORDER BY total DESC;
```

`version`, `system`, and `found_device` count reports, not devices:
the service identifies nobody, so a person who sends reports on 10
days counts 10 times.
