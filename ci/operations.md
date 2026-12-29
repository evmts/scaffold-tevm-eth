# Operating the Worker

The dedicated `scaffold-tevm-smithers-ci` Worker is maintained separately
from application pushes. It runs the reviewed [controller](controller.mjs)
with [this multipart metadata](worker.json). Before updating it, run
`node --test ci/*.test.mjs` inside a sandbox. Never automatically deploy
a pull request's controller.

To update the Worker, set `CLOUDFLARE_API_TOKEN` with the Workers Scripts
Write permission and `CLOUDFLARE_ACCOUNT_ID`, then run this from a landed
checkout of the current `ci/` on origin/main. Preview shows which modules
or compatibility settings differ from the live Worker. Use `--check` for
a read-only comparison with a nonzero exit on drift. Use `--apply` only
after reviewing the differences. It preserves secrets, verifies the uploaded
bytes and required bindings, tests an unsigned delivery, and prints the
rollback command. It skips an identical deployment and refuses a split
release or a version change during inspection.

```sh
node ci/deploy.mjs
node ci/deploy.mjs --check
node ci/deploy.mjs --apply
```

To create the Worker for the first time:

1. Upload `controller.mjs` and `github.mjs` as ES modules with the metadata to the Workers
   Scripts API. Include `migrations` only this once.
2. Bind `APP_KEY` for the installed Smithers GitHub App, `CFBOX_TOKEN`
   and an independent high-entropy `WEBHOOK_SECRET` as Worker secrets.
   Keep all credentials outside repositories, sandboxes and Durable Objects.
3. The source factory uses `/github` and the matching signing secret.
   Generated repositories use [the setup client](connect.mjs). Both request
   JSON, TLS verification, push and pull request events.
4. Confirm an initial push, a branch push, a PR and the main push after
   merge. Check all three contexts on the correct SHA with publisher
   `smitherspreviewrelease[bot]`. No other service should use those contexts.

## Enrollment and isolation

`POST /connect/<repository-id>` issues a fresh random enrollment ID and its
derived signing key. It has no GitHub or sandbox access and cannot retrieve
the key of an existing enrollment. The public ID goes in the manifest. The
key goes into the matching GitHub webhook. The setup client never sends its
GitHub token to the Worker.

The Worker checks the raw payload HMAC bound to the full route, repository
ID, owner ID, repository name and GitHub delivery network before using the
App. It refreshes the [GitHub webhook ranges](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)
on an hourly schedule. During an API outage it retains the last known list, seeded from the
reviewed snapshot in the controller, and retries after five minutes.
For every signed installation ping and runnable event the Worker looks up
the [repository installation](https://docs.github.com/en/rest/apps/apps#get-a-repository-installation-for-the-authenticated-app)
using the App JWT. It verifies the owner login and numeric ID, App ID, active
state and permission grants. It ignores installation IDs in webhook payloads.
Missing access returns 428 so setup can open GitHub and wait. A contents-only
token for that single repository reads the default branch manifest. The ID, enrollment, profile and CI inputs must match.
A fork head or unmerged branch cannot select the profile or authorize
itself. Only then can the Worker enqueue work or request a token with
contents read and commit statuses write. The Worker never imports repository
code. Only a Git pack travels to the isolated sandbox.

One Durable Object serializes each repository, revision and status context.
Source-factory object names stay compatible with existing queues. Replays
are deduplicated for seven days. Retries use the same cfbox ID and preserve
completed results across a reporting failure.

## Diagnose a delayed check

Use Workers Logs for the deployed controller version. Confirm log collection
and sampling before interpreting an empty search. The controller writes one JSON
record for each publication or retry and one summary when the queue commits a
finished run. Use the generated cfbox `jobId` from a pending or terminal status
to follow an individual check. Do not use that ID as a metric label.

| Event | What to check |
| --- | --- |
| `ci.run.waiting` | A transition into an account wait, daily limit or unavailable limit service. `queueDepth` counts deliveries in this revision's queue, including its active run. |
| `ci.account.failed` | `admit` failures can delay all three checks. On `release` failure the lease expires on its own. |
| `ci.check.retry` | Group by `check`, `phase` and `issue`. Look for repeated checkout, submission, polling, storage or GitHub publication failures. |
| `ci.check.published` | The controller saved the publication receipt. `result` distinguishes test failure from a sandbox or admission error. |
| `ci.run.finished` | The run left the queue. Compare `ageMs`, cumulative retries, failed checks and errors. A finished run can contain failed checks. |
| `ci.alarm.failed` | Check Durable Object storage and alarm retries. The controller rethrows the original error to the runtime. |

`resultAgeMs` measures the time since the controller first recorded the
terminal result. It includes subsequent attempts to publish that result.
A high value during `publish` calls for checking GitHub status delivery.
Avoid resubmitting a completed sandbox. Run age starts at enqueue and includes
the admission wait. Unknown timestamps produce null, including for work
recorded by older versions. An age is a snapshot at the time of an event.

Count retry events for attempt volume. For retries per check use the last
published `retries` value, which is cumulative across phases and restarts.
Never sum successive snapshots. Track publication latency separately from test
runtime and queue age. A process can stop between a state write and a log
event, so use GitHub statuses and stored receipts to confirm recovery.

The application events omit repository names, commit hashes, exception names,
stacks and provider response text. The platform may separately record uncaught
exceptions. Restrict access and check retention before sharing diagnostics.
Reproduce retry, restart and logging failure scenarios in an offline sandbox
with `node --test ci/*.test.mjs`. These tests never deploy the Worker.

## Account limits

Every account shares the sandbox pool with your own work. One GitHub account
can run four check sets at once and start 100 a day, across all its
repositories. Each set uses three sandboxes. A fifth set shows a pending
status that names the reason and starts when another finishes. Past the
daily limit each check reports an error with the reset time. A pull request
from a fork counts against the account that owns the base repository. The
source factory has no limit. Change `limits` in [the controller](controller.mjs)
and update its test. A run that never reports back frees its place after 30 minutes.

## Recovery and hosting elsewhere

Restore a prior reviewed Worker version with Cloudflare version history
while preserving its bindings. Rotating the master signing key requires
updating the source webhook and rotating each generated hook as described
in [the project guide](README.md). Check GitHub deliveries after recovery.

Personal accounts and organizations use the same service. No operator
allowlist or deployment is required to onboard a new GitHub.com owner.
The original installation ID is retained for source-factory jobs and
already queued work. To operate a separate instance, use your own Cloudflare
bindings and secrets, GitHub App ID and installation URL in `github.mjs`,
source project identity and setup service origin. Update the tests together.
