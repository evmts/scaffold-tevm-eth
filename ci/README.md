# Smithers CI on Cloudflare

## Connect a generated project

From a full factory checkout, generate, verify and publish a private project in
one command. Pick an unused `evmts` repository name.

```sh
bun run bootstrap ../town --addon ballot --github evmts/town
```

Use `--profile app`, `--profile minimal` or the default full profile in place
of `--addon ballot`. The same `--github` option works with `bun run create`.
Local generation stays offline. `--dry-run` previews files and the repository
name without changing GitHub.

The publishing step needs Git, a configured commit identity and GitHub CLI
authenticated for repository creation and webhook administration. The hosted
Worker serves generated projects under `evmts`. It uses the existing Smithers
App installation. No Cloudflare login, GitHub Actions workflow, repository
secret or local runner is needed. Run setup from a trusted checkout.

| Starting point | What to run inside the project |
| --- | --- |
| Fresh unchanged generation, no Git repository yet | `bun run ci:connect evmts/town --publish` |
| Already using Git with `origin` pointing to GitHub | `bun run ci:connect evmts/town`, then commit `.scaffold-tevm.json` on the default branch |
| Replace a signing key or repair a mismatched hook | `bun run ci:connect evmts/town --rotate`, then commit the updated manifest on the default branch |

Publishing creates a private repository, installs the signed webhook and
requires a successful ping before the first push. Only the verified generated files and manifest enter that
commit. Connect without `--publish` leaves the index, commits and remote
unchanged. Repeated connections reuse a matching active hook. If publishing
stops after creating the repository, check `git remote -v` and finish in the
same directory with the existing-repository command. If the initial commit
already exists, retry `git push -u origin main`.

Keep `.scaffold-tevm.json` on the default branch. Its `github` field contains
only the numeric repository ID and a public enrollment ID. The signing key
goes to GitHub over the setup client's standard input. Never copy another
project's enrollment or include a signing key in the manifest. The factory
ignores this project-specific field during upgrade review. Removing the
webhook stops future deliveries. Remove the enrollment from the default
branch to revoke it. No generated project inherits its parent's enrollment.

## Reading checks

Open the commit or the PR checks panel. The Smithers App publishes commit
statuses under `smithers/push/` or `smithers/pr-<number>/`. A branch with
an open PR runs both sets. Every profile runs `scaffold` and `budget`.
The third job is `factory` for full projects and `graph` for the other profiles.

Each job gets an isolated Linux x86-64 Playwright sandbox with four vCPUs,
pinned Bun 1.4.1 and Node 26.15.1. GitHub gets a pending status and then
success, failure or error with the cfbox job ID. Branch and tag pushes check
the pushed commit. Deleted refs have no revision to test. PR checks run on
the head SHA on open, synchronize, reopen and ready for review, including
drafts and fork heads. Each checkout includes the first parent when available.

A repository admin can inspect the webhook's recent deliveries in GitHub.
Expect HTTP 200 for a ping, 202 for admitted work and 204 for ignored events.
For 401 check the signing key. For 403 check the repository, default-branch
manifest and hook URL. For 503 retry delivery after the service recovers.
An identical payload within seven days is deduplicated. To repeat an admitted
run, push a fresh commit. For diagnostics use `cfbox attach <job-id>` from
a trusted, authenticated account. Do not publish private logs. Application
output never appears in the status text.

### scaffold

Ten-minute deadline. [Direct checks](verify.sh) recompile with the pinned
Solidity compiler, compare generated output, build, check types and run
native, web, ABI, watcher, performance, Chromium and standalone console tests.
The ballot add-on also runs its voting journey.

### graph

Ten-minute deadline. Runs the uncached Smithers CI graph with bubblewrap.
[The targets](../.smithers/targets.ts) cover installation, setup, bundle,
static site, native tests, scenarios, HTTP, browser helpers and type checks.
Keep `.smithers/inputs.ts` in sync with application changes.

### factory

Twelve-minute deadline. Full projects run the graph with the additional
factory projection, factory tests, contract reproducibility and starter
rehearsals. The source factory also tests the Worker. [The Smithers
plan](../.smithers/ci.ts) orders every step.

### budget

Five-minute deadline. A clean production build must fit the
[raw, compressed and parse CPU limits](../bench/frontend.md).

## Reproduction

Use cfbox on a trusted host to send only a clean Git archive to each
sandbox. Never pass host credentials or shared caches.

```sh
stage=$(mktemp -d)
git archive HEAD | tar -x -C "$stage"
middle=graph
test ! -f "$stage/.smithers/FACTORY.ts" || middle=factory
for job in scaffold "$middle" budget; do
  cfbox run --image playwright --cpu 4 "$stage" -- "
    set -e
    git init -q
    git add -f .
    git -c user.name=CI -c user.email=ci@example.invalid commit -qm snapshot
    bash ci/run.sh $job
  " || exit 1
done
```

This snapshot has no parent. The deployed Worker sends a depth-two Git pack
and verifies the requested commit after checkout. See the [operator
guide](https://github.com/evmts/scaffold-tevm-eth/blob/main/ci/operations.md)
for deployment details and other GitHub organizations.
