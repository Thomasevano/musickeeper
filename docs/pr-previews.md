# Pull request previews on Coolify

This document is the reproducible record for the MusicKeeper pull-request
preview system. It describes the implementation, the Coolify configuration,
the GitHub configuration, the verification path, and the failures encountered
while bringing it online.

The canonical workflow is
[`.github/workflows/pr-preview.yml`](../.github/workflows/pr-preview.yml).

## Outcome

For every eligible pull request, GitHub Actions now:

1. Builds the same production Dockerfile used by the release image.
2. Pushes a PR-specific image to GHCR.
3. Deploys that exact image to a dedicated Coolify Docker Image application.
4. Waits for Coolify to finish the deployment.
5. Waits for the preview URL to answer HTTP 200.
6. Comments the preview URL and image tag on the pull request.
7. Checks public HTTPS routes, the deployed worker and assets, and an online save to the Listen Later List.
8. Deletes the Coolify preview when the pull request closes or merges.

The full Playwright suite runs on a local production build on a separate runner.
It starts in parallel with the image build and does not wait for the deployment.
The hosted tests check the actual production image behind the preview proxy.
For PRs that change how the app is built, configured, or served, the hosted
job also runs the rest of the browser tests that can target a deployed image.

## Architecture

```mermaid
graph LR
  A[PR opened / pushed] --> B[Build Dockerfile]
  B --> C[Push ghcr.io image pr-N-sha]
  C --> D[POST Coolify deploy API with pr and docker_tag]
  D --> E[Poll deployment status]
  E --> F[Wait for preview HTTPS 200]
  F --> H[Comment URL on PR]
  H --> G[Run browser tests on the deployed preview]
  A --> K[Playwright against runner-local production build]
  I[PR closed / merged] --> J[DELETE Coolify preview]
```

The preview image uses the repository `Dockerfile` and the same production
build path as the release image. Release builds produce `linux/amd64` and
`linux/arm64`; previews produce `linux/amd64` because the Coolify preview host
only needs that architecture.

Coolify creates the preview deployment when both `pr` and `docker_tag` are
provided. Nothing has to be manually created for each pull request. This API
path requires the Coolify application to use the **Docker Image** build pack.

## Repository changes

### `.github/workflows/pr-preview.yml`

The workflow:

- [Required checks](../.github/workflows/checks.yml) compares the whole PR with
  its base on open, update and reopen. It calls this workflow only for same-repository
  PRs that need browser tests. Closing the PR triggers cleanup directly.
- Changes to application code or the preview workflow run browser tests and deploy
  a preview. An E2E spec alone runs browser tests without deployment, except for
  `pwa_precache.spec.ts`, which also runs against the deployed preview.
- Markdown, `.editorconfig`, Dependabot configuration, release workflows and
  unit or functional tests alone need neither browser tests nor a preview.
- A Release Please PR that only bumps the stable `package.json` version, with
  or without `CHANGELOG.md`, skips browser tests and deployment. The selector
  compares both manifests. Other `package.json` changes run the full pipeline.
- Each PR update enters the per-PR concurrency group before selecting checks.
  A later update or the close job cancels pending work, even if the new
  changes need no preview. Cancellation cannot recall a deployment already sent.
- Builds and pushes `pr-<number>-<short-head-sha>` to GHCR.
- Exports final image layers to the `musickeeper-preview-min` cache. Release
  builds keep their separate caches for intermediate build stages.
- Calls Coolify's deployment API with the PR number and Docker tag.
- Polls the deployment API for `queued`, `in_progress`, `finished`, `failed`,
  and `cancelled-by-user`.
- Waits for the resolved preview URL to return HTTP 200.
- Runs the full Playwright suite, including rollback and the test-only error route,
  on a runner-local production build in parallel with build and deployment.
- After deployment, checks public HTTPS route responses, confirms the test-only
  route is absent, and tests service-worker precaching and offline startup.
- Exercises an online save through the preview: open Listen Later from Home,
  submit a Source URL to the real metadata API, save the item, and reload.
- Updates one marked preview comment instead of creating a comment for every
  push.
- Deletes the preview through Coolify's API when the PR closes.

The image tag contains the commit SHA intentionally. Reusing a mutable tag
could make Coolify restart an old image from its cache.

The E2E job pins `ubuntu-26.04` rather than following `ubuntu-latest`.
Playwright 1.64.1 supports this LTS; 1.58.2 failed during browser dependency
installation before any tests ran. Keep `@playwright/test` and the explicit
`playwright-core` peer used by `@axe-core/playwright` aligned when upgrading,
then reinstall Chromium and run the suite. The lockfile records the tested
versions; runner upgrades must also pass the preview E2E job.

### `playwright.config.ts`

Playwright supports two targets:

- Without `PLAYWRIGHT_BASE_URL`, it starts a local server on
  `127.0.0.1:63136` with `E2E_TEST_ROUTES` enabled. The default is the
  development server; `PLAYWRIGHT_BUILT_SERVER=true` runs the production build.
  The error fixture requires both the flag and a server bound to `127.0.0.1`.
  Leave the flag unset on the deployed preview.
- With `PLAYWRIGHT_BASE_URL`, it runs against the deployed Coolify preview.

The local job runs the rollback test against two local builds, then runs the
remaining local tests against the current production build. On every eligible
PR, the hosted job runs `tests/e2e/pwa_precache.spec.ts` and
`tests/e2e/preview_journey.spec.ts`. The latter calls `/api/platform-metadata`
through the preview proxy. The server fetches album metadata from Apple Music.
An Apple Music outage or a removed album can fail this check even when
MusicKeeper has not changed.

For changes to deployment inputs (for example the Dockerfile, lockfile, server
configuration, or routes), the hosted job runs the broader suite instead of
running those two files twice. The workflow checks the whole PR diff. The rollback test and the deliberate
500-page tests stay on the runner; they require a second build or a route that
must not exist on the preview.

### `docs/pr-previews.md`

This document is the setup and recovery reference for the feature.

## Coolify setup

Create a dedicated Coolify application for previews. Keeping it separate from
the production application prevents preview-specific domains, image tags, and
environment settings from changing production.

### Application type

Configure the application as:

| Setting                | Value                                          |
| ---------------------- | ---------------------------------------------- |
| Build pack             | `Docker Image`                                 |
| Image                  | `ghcr.io/thomasevano/musickeeper`              |
| Exposed/container port | `8080`                                         |
| FQDN                   | The base domain used to generate preview hosts |

The exposed port must match the application container. The repository
Dockerfile exposes port `8080`. The local `docker-compose.yml` port mapping is
not used by this Docker Image deployment.

Coolify's predefined `HOST` value defaults to `0.0.0.0`. It can be set
explicitly in the preview environment if needed:

```text
HOST=0.0.0.0
```

### Preview URL template

In the Coolify application's **Preview Deployments** settings, configure a
deterministic template:

```text
pr-{{pr_id}}.{{domain}}
```

Do not use `{{random}}`. GitHub Actions must be able to derive the same URL
from the PR number.

The repository variable contains the scheme:

```text
https://pr-{{pr_id}}.musickeeper.app
```

Coolify's template and the GitHub variable must produce the same URL. A
template mismatch causes deployment to finish while the workflow polls the
wrong hostname.

### DNS and HTTPS

Create a wildcard DNS record covering the generated hosts:

```text
*.musickeeper.app → the Coolify Cloud DNS target
```

Use the exact target shown by Coolify Cloud for the application. Do not
guess an IP or use the public Coolify website domain.

Coolify must be able to issue a valid certificate for the preview hostname.
A self-signed certificate is not a successful preview; the workflow uses
normal TLS verification and will fail rather than hide that problem.

### Environment variables

This is the most important Coolify detail.

The application has two separate collections:

- **Production Environment Variables**
- **Preview Deployments Environment Variables**

The workflow sends `pr=<number>` to Coolify. That makes the deployment a
Coolify preview deployment, which reads the preview collection. Copy the
required variables into the **Preview Deployments Environment Variables**
section of the dedicated preview application.

Required runtime values:

```text
APP_KEY=<stable-preview-secret>
LOG_LEVEL=info
MB_APP_CONTACT_EMAIL=preview@example.com
SESSION_DRIVER=cookie
PORT=8080
NODE_ENV=production
HOST=0.0.0.0
```

Keep `APP_KEY` stable across redeployments, but use a preview-specific value
instead of sharing the production encryption key. `APP_KEY`, `LOG_LEVEL`,
`MB_APP_CONTACT_EMAIL`, and `SESSION_DRIVER` must be enabled as runtime
variables. They do not need to be build-time variables.

The application validates these values during startup in
`src/infrastructure/env.ts`. If they are absent from the preview collection,
the container exits before it can serve traffic.

The application stores user data in browser IndexedDB and has no runtime
database configuration. A preview therefore needs no database, migrations, or
seed data.

### GHCR access

The Coolify host must be able to pull the preview image:

```text
ghcr.io/thomasevano/musickeeper:pr-<number>-<short-sha>
```

Either make the package public or configure GHCR registry credentials in
Coolify with permission to read packages.

## GitHub configuration

Add these under **Settings → Secrets and variables → Actions**.

### Secrets

| Name                | Value                                                         |
| ------------------- | ------------------------------------------------------------- |
| `COOLIFY_API_URL`   | Base Coolify API host, without `/api/v1`                      |
| `COOLIFY_API_TOKEN` | Coolify API token for the team owning the preview application |
| `COOLIFY_APP_UUID`  | UUID of the dedicated Coolify preview application             |

`COOLIFY_API_URL` must be the Coolify dashboard/API host, not the deployed
preview domain. The workflow appends `/api/v1` itself.

The API token needs permission to:

- Trigger deployments.
- Read deployment status.
- Delete application previews.

### Repository variable

Add this under the **Variables** tab:

| Name                           | Value                                  |
| ------------------------------ | -------------------------------------- |
| `COOLIFY_PREVIEW_URL_TEMPLATE` | `https://pr-{{pr_id}}.musickeeper.app` |

The template must match the Coolify preview template after substituting the
same PR number.

## Reproduction procedure

1. Build or reuse the release-compatible `Dockerfile`.
2. Create a dedicated Coolify **Docker Image** application.
3. Set its image repository to `ghcr.io/thomasevano/musickeeper`.
4. Set the exposed port to `8080`.
5. Configure the application FQDN.
6. Configure the deterministic preview URL template.
7. Configure wildcard DNS for the preview hosts.
8. Configure valid HTTPS/certificate issuance.
9. Add the required variables to **Preview Deployments Environment
   Variables**, not only the production section.
10. Make the GHCR image readable by Coolify.
11. Create the GitHub secrets and repository variable listed above.
12. Open or update a same-repository pull request.
13. Confirm the build, deployment, HTTPS, and end-to-end jobs pass.
14. Confirm the workflow comment contains the preview URL and image tag.
15. Close the pull request and confirm the Coolify preview is deleted.

## Behaviour and lifecycle

- A PR push builds a fresh image and redeploys the preview.
- The image tag is immutable per commit: `pr-<number>-<short-sha>`.
- A later push cancels an in-progress run for the same PR.
- Fork PRs are skipped because they cannot access deployment secrets.
- The preview URL is deterministic: `pr-<number>.musickeeper.app`.
- Closing or merging a PR deletes the Coolify preview record and container.
- Preview image tags remain in GHCR after cleanup because the default
  `GITHUB_TOKEN` cannot delete package versions. Package cleanup requires a
  separate scheduled job and a token with `delete:packages`.

## Failure modes and diagnosis

| Symptom                                                      | Likely cause                                                              | Check                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `docker_tag requires pull_request_id`                        | The API request omitted `pr`                                              | Check the deploy URL in the workflow                                      |
| `docker_tag can only be used with Docker Image applications` | Wrong Coolify build pack                                                  | Change the application to **Docker Image**                                |
| Missing `APP_KEY`, `LOG_LEVEL`, or other startup variables   | Values exist only in the production variable section                      | Copy them into **Preview Deployments Environment Variables** and redeploy |
| Preview container restarts immediately                       | AdonisJS startup validation failed                                        | Read Coolify container logs and compare with `src/infrastructure/env.ts`  |
| Deployment finishes but URL returns `502`                    | Container exited, wrong exposed port, or proxy cannot reach the container | Check container logs and confirm the exposed port is `8080`               |
| `self-signed certificate`                                    | Coolify has not issued the public certificate for the preview hostname    | Check wildcard DNS, domain attachment, and certificate status             |
| URL never returns `200`                                      | DNS or URL template mismatch                                              | Compare the Coolify template, GitHub variable, and resolved DNS record    |
| Image does not change after a push                           | A mutable image tag or stale cache was reused                             | Confirm the tag contains the current PR head SHA                          |
| GHCR pull fails                                              | Package is private and Coolify has no registry credentials                | Make the package public or add a read-only registry credential            |
| Fork PR does not deploy                                      | Expected security behavior                                                | Use a same-repository PR or provide a separate trusted deployment path    |

When debugging, distinguish these states:

1. **Build failed**: GitHub could not create or push the image.
2. **Deployment failed**: Coolify rejected the request or the container failed.
3. **Deployment finished but HTTP failed**: DNS, TLS, port, or proxy routing.
4. **HTTP passed but a hosted test failed**: open the Playwright trace. For a
   failed save, check the response to `POST /api/platform-metadata` before
   investigating browser storage. For an offline failure, check the deployed
   assets and service worker.
5. **Runner-local E2E failed**: check the production build and test diagnostics
   independently of deployment.

## Verification record

The implementation was verified with:

- The preview Docker image build and GHCR push.
- Coolify deployment status polling.
- HTTPS readiness polling against the generated preview URL.
- The full Playwright suite against the deployed production image.
- Preview cleanup through the PR close path.

The initial deployment failure was useful: Coolify reported a finished
deployment, but the container logs showed missing preview environment
variables. The fix was to populate the dedicated application's
**Preview Deployments Environment Variables** section. After that correction,
the complete workflow became green.

## Useful references

- [Coolify environment variables](https://coolify.io/docs/knowledge-base/environment-variables)
- [Coolify API authorization](https://coolify.io/docs/api-reference/authorization)
- [Coolify GitHub integration](https://coolify.io/docs/applications/ci-cd/github/overview)
- [Workflow implementation](../.github/workflows/pr-preview.yml)
- [Playwright configuration](../playwright.config.ts)
