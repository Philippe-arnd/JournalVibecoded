# GitHub Actions Workflows

Jobs live in [reusable-workflow-vibecoded](https://github.com/Philippe-arnd/reusable-workflow-vibecoded), called at `@v1`.

```
PR → CI (validation, security-performance, dependency-review, docker-build) → gate → Auto-Merge → main → Coolify
```

| File | Trigger | Purpose |
|------|---------|---------|
| `ci.yml` | pull request to `main`, drafts included | Every PR check, ending with `gate` |
| `auto-merge.yml` | `CI` completed | Squash-merges a non-draft PR whose `gate` passed; files an issue for a failing Renovate PR |
| `security-performance.yml` | push to `main` | Security scan of what landed |
| `weekly-full-pipeline.yml` | Sunday 03:00 UTC, manual | Everything, with Docker and Trivy |
| `openlens-release.yml` | after auto-merge, push, manual | Records the release in OpenLens |
| `release.yml` | manual | Tag and GitHub release |

## Gate

`gate` fails if any other job of `ci.yml` failed or was cancelled; skipped jobs pass. **A new job must be added to `gate.needs`**, or auto-merge ignores it.

`docker-build` only runs when a Dockerfile, a compose file, `.dockerignore` or `ci.yml` changes.

A PR labelled `needs-manual-migration` is never auto-merged.

## Branch ruleset

Settings → Rules → Main still requires the individual checks (`validation / …`, `security-performance / …`, `dependency-review / …`). Renaming a job in `ci.yml` means updating the ruleset. Those entries can be replaced by the single check `gate`.

## Bundle baselines

`bundle-js-baseline-kb` and `bundle-css-baseline-kb` are in `ci.yml` and `weekly-full-pipeline.yml`.
