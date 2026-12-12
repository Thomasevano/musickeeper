## Project guardrails

- **Generated changelog:** `CHANGELOG.md` belongs exclusively to the autorelease (`release-please`) workflow. Agents must not hand-edit it or add release notes; use Conventional Commit/PR metadata as release input. Reviewers must flag hand-authored changelog changes.
- **Public documentation:** document analytics usage, privacy and limitations without publishing private infrastructure hostnames, dashboard/admin links or internal operational runbooks. The maintainer's self-hosted Plausible instance is private; a browser-visible collector endpoint is not permission to advertise it.

- **File scope:** When creating or substantially changing a long file, look for responsibilities that change independently. Extract one when you can name its job and give it a small interface. Keep state with the code that owns its lifetime. Do not split a cohesive file just to meet a line count.
- **Test scope:** Group tests by the behavior under test. Split a spec when a group covers a distinct feature or user journey, not merely because the same journey runs at different screen sizes.
- **PR history:** Fold corrections and their tests into the commit they correct. Keep independently useful changes separate. During review, use fixup commits so reviewers can see what changed. Autosquash a published PR branch only when authorized to rewrite it. For a history-only rewrite, verify the final tree matches the previous tip and push with an explicit `--force-with-lease` against the expected remote commit. Stop if the lease fails; never rewrite a shared base branch.

## Code Review Rules

Read root `REVIEW.md` for MusicKeeper's review priorities, including security boundaries.
