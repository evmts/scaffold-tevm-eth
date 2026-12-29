# Release the Bun starter

The public source repository and the npm initializer have different roles. Keep the root workspace private in `package.json`. Only `create-scaffold-tevm-eth` from this directory goes to npm.

## Prepare a candidate

Bump `creator/package.json`. In a clean Cloudflare Sandbox with Bun 1.4.1 or later and npm 11, run these commands on the release commit.

```sh
bun creator/pack.ts candidate
bun creator/smoke.ts candidate/*.tgz --full
```

Keep the tarball and the SHA-256 and SHA-512 integrity values printed by the first command. The second starts a temporary loopback registry in the sandbox. A fresh Bun consumer must resolve the package by name, match all four source previews, create and verify a project, reject an occupied destination, and preserve an edit through upgrade review. No tokens enter the sandbox. Smithers runs the same rehearsal on every factory commit.

## Publish

1. Verify all three Smithers push statuses for the commit on `main`. Attach the tested archive to the GitHub Release tagged `v<version>` at that commit.
2. The GitHub environment `npm` allows only `main`. On npm configure the GitHub trusted publisher for `evmts/scaffold-tevm-eth`, workflow `release.yml`, environment `npm`, with direct publishing enabled. For a brand-new npm name, [stage the initial package](https://docs.npmjs.com/staged-publishing/) with an authorized npm session to create it. Approve the staged version using npm's maintainer flow. Never upload credentials to GitHub or Cloudflare Sandboxes.
3. Dispatch [Publish the verified factory to npm](https://github.com/evmts/scaffold-tevm-eth/actions/workflows/release.yml) with the version and SHA-256. Leave publish unchecked first. The job checks the tag, branch, Smithers publisher and results, and downloaded bytes. It does not check out or execute repository code. For a new version, repeat with publish enabled. An already approved initial version cannot be published again.
4. From another fresh sandbox check `npm view create-scaffold-tevm-eth@latest version dist.integrity` against the receipt. Run `bun create scaffold-tevm-eth` with the public registry, run `bun run dev` in the result, check the studio, and review an edited previous starter with `bun create scaffold-tevm-eth --review <folder>`. Rehearse `--github` with the approved test repository and verify push and PR statuses on their exact SHAs. Use the [installation guide](../ci/README.md).

## Recovery

Stop on a digest mismatch or a failed check. Preserve the previous release and never replace a published tarball. Fix the source, increase the version and repeat. Existing starters keep their own files, lockfiles and enrollment. Users can keep working in those directories during a registry outage.
