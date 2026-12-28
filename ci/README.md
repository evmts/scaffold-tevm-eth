# Smithers CI on Cloudflare

GitHub sends signed `push` and `pull_request` deliveries to a dedicated Worker.
The Worker admits this repository by name and numeric ID, checks out the event
SHA and its first parent, and runs three independent Smithers jobs in isolated
Cloudflare Sandboxes. Each job starts in a clean Linux x86-64 Playwright image
with four vCPUs. It installs Bun 1.4.1 and Node 26.15.1 from pinned archives.
The Worker never executes code from the repository.

## Reading checks

Open a commit or the PR checks panel. Expect `smithers/push/` or
`smithers/pr-<number>/` followed by each job name below. A branch with an
open PR runs both sets. Each status goes from pending to success, failure
or error and includes a cfbox job ID. Pushes include tags and all branches.
Deleted refs have no revision to test. Pull request checks use the head SHA on
open, update, reopen and ready for review, including drafts and fork heads.
The Smithers App has commit-status write access and read-only Checks API access.
No GitHub Actions workflow, runner, repository secret or Mac relay participates.

Use the ID in the status to read logs with the authenticated cfbox client
on a trusted machine, for example `cfbox attach <job-id>`. Logs include
the contract diff, benchmark results and the failing command. Keep logs
private. The status description never renders project output. A nonzero
exit fails that job. If an input transfer or sandbox is interrupted, check
the job and webhook delivery before sending a new push. A failed status
write retries independently of the recorded test result.

### scaffold

Ten-minute command deadline. Checks native Solidity 0.8.30 against the
published SHA-256, recompiles and requires identical generated TypeScript.
Runs doctor, build, type checks, application and web tests, contract and
ABI integration, payload measurements, watcher recovery, Chromium and the
standalone console. See [the verification script](verify.sh).

### factory

Twelve-minute command deadline. Runs controller tests, factory type
checks and tests, compiler reproducibility, and the uncached Smithers CI
graph under bubblewrap. It generates, verifies and extends a full project,
then checks app, nested minimal and ballot projects and browser journeys.
See [the Smithers plan](../.smithers/ci.ts) and [the rehearsals](../.smithers/starters.sh).

### budget

Five-minute command deadline. A clean production build must fit the
[raw, compressed and parse CPU limits](../bench/frontend.md).

## Reproduction

Run `cfbox run --image playwright --cpu 4 <clean-directory> -- 'bash ci/run.sh budget'`
for a clean production measurement. For all three jobs start from a clean
Git archive containing only the revision under review. cfbox excludes
`.git`, so initialize Git **inside** each box before running a checkout job.
For example, from a clean checkout on a host with cfbox configured, run

```sh
stage=$(mktemp -d)
git archive HEAD | tar -x -C "$stage"
for job in scaffold factory budget; do
  cfbox run --image playwright --cpu 4 "$stage" -- "
    set -e
    git init -q
    git add -f .
    git -c user.name=CI -c user.email=ci@example.invalid commit -qm snapshot
    bash ci/run.sh $job
  " || exit 1
done
```

This snapshot has no parent. The deployed controller sends a depth-two Git
pack and verifies the requested commit after checkout, so the hosted
report also includes parent comparisons. Never pass credentials or shared
caches to a sandbox. Generated full projects include the job scripts and
the Smithers flow. App and minimal projects retain `ci/verify.sh` and
`ci/solc.sh`. No generated project inherits the upstream webhook or Worker.

## Operating the Worker

The dedicated `scaffold-tevm-smithers-ci` Worker is maintained separately
from application pushes. Its source is [controller.mjs](controller.mjs) and
the Workers multipart upload metadata is [worker.json](worker.json).
Review controller changes on the trusted deployment host before uploading
the exact reviewed module. Test with `node --test ci/controller.test.mjs`
in a sandbox first. Never automatically deploy a pull request's controller.

1. Upload the ES module as `controller.mjs` with the metadata to the
   Workers Scripts API. Include `migrations` only on initial creation.
   Keep the SQLite Durable Object binding `RUNS`, the `CFBOX` service
   binding to the existing cfbox Worker, and encrypted secrets on updates.
2. Bind `APP_KEY` for the installed Smithers GitHub App, `CFBOX_TOKEN`
   and an independent high-entropy `WEBHOOK_SECRET` as Worker secrets.
   The short-lived installation token is limited to this repository with
   contents read and commit statuses write. Only Git data crosses into
   the sandbox. No controller secrets are stored in Durable Objects.
3. Configure the repository webhook at the Worker's HTTPS `/github` path
   with the matching signing secret, TLS verification, JSON, push and pull
   request events. Check for a 200 ping and 202 admissions. Invalid signatures
   return 401. Replaying an identical signed body within seven days does
   not enqueue the same work again.
4. Confirm a branch push and a PR each return all three statuses on the
   head SHA. Confirm the main push after merging. Check the publisher is
   `smitherspreviewrelease[bot]`. No other service should use those contexts.

For recovery, use Cloudflare's version history to restore the prior reviewed
Worker, preserving the bindings and current secrets. Rotate webhook secrets
on both sides together. After a failed admission redeliver the original
event in GitHub. Push a fresh commit to repeat an already admitted check.
Do not mark a failed check green manually.
