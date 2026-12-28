# Smithers CI on Cloudflare

## Publish in one command

From a full factory checkout with Bun, Git and [GitHub CLI](https://cli.github.com)
signed in, run

```sh
bun run bootstrap ../town --github
```

The factory verifies the project, creates a private `town` repository under your
signed-in GitHub.com account and sets up the signed webhook. If the Smithers
App needs access, setup opens [GitHub's installation page](https://github.com/apps/smitherspreviewrelease/installations/new)
and prints the link for headless terminals. Choose your account, **Only select
repositories**, then the new repository. If Smithers is already installed,
choose **Configure** and add the repository. GitHub may require organization
approval. Setup verifies the connection before the first push.

GitHub displays the shared app as **SmithersPreviewRelease**, published by
**smithersai**. Review its permissions before installing. The shared app
requests broader permissions than CI uses. This Worker requests only contents
read and commit statuses write, scoped to the repository being checked.
GitHub CLI needs repository creation and webhook administration for new
projects. Use `gh auth login` to sign in. No Cloudflare login, Actions runner,
manual webhook setup, app private key or repository secrets are needed.

| Starting point | Command |
| --- | --- |
| Organization or custom GitHub repository name | `bun run bootstrap ../town --github your-org/town` |
| Already generated locally with no Git repository | `bun run ci:connect --publish` |
| Waiting for an administrator after publishing started | Once approved, resume with `bun run ci:connect --publish` in the generated folder |
| Existing GitHub origin | `bun run ci:connect`, then commit the updated manifest on the default branch |
| Replace a signing key or repair a mismatched hook | `bun run ci:connect --rotate`, then commit the updated manifest on the default branch |

All profiles and the ballot add-on support `--github` with both `bootstrap` and
`create`. Plain generation stays offline. `--dry-run` never contacts GitHub.
The app installation grants access. Each generated repository also needs the
signed webhook and opt-in that these commands create. Installing the App by
itself leaves your other repositories untouched.

Only verified generated files and the manifest enter the initial commit.
Reconnecting checks the active webhook without duplicating it. If a push fails
after the initial commit, correct Git authentication and retry `git push -u origin main`.
For an older generated project, use `bun run factory:review` in the latest
factory to identify updated files. Upgrade the client and CI files together.
Existing connected repositories keep their enrollment without migration.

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
manifest and hook URL. A 428 means the App needs access to this repository
or its permissions need approval. For 503 retry delivery after the service recovers.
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
rehearsals. The minimal rehearsal uses Bun 1.5.0 instead of the pinned
release. The source factory also tests the Worker. [The Smithers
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
for deployment details.
