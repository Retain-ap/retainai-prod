# Dependency checks

The required backend CI job now runs `pip-audit` against `backend/requirements.txt` on Linux using the same Python 3.12 job runtime as the regression tests. The scanner is pinned to 2.10.1 and installed into a separate temporary virtual environment, so it does not change the application's test dependencies. `--strict` rejects dependency-collection failures; vulnerability-service errors and findings also fail the command. No automatic upgrade, ignore list or `continue-on-error` is used.

This audits the dependency set resolved from the requirements on that run. It is not a frozen inventory of an already-running Render instance: several transitive dependencies and two top-level ranges remain unpinned. A deployment still needs its exact release and health checks verified. A successful audit means no findings in the queried vulnerability database at that time, not that every package is proven secure.

The frontend CI separately checks production dependencies at moderate severity and above, and development tools at critical severity. Historically, on November 13, PR68 updated compatible development dependencies Express, qs and node-forge, reducing the full frontend audit from 37 to 34 findings (16 low, 5 moderate, 13 high, zero critical); the production audit remained zero. Those counts describe that dated audit, not the current vulnerability database. Do not use the misleading `react-scripts@0.0.0` major audit fix or override incompatible dependency majors to make the count disappear.

The November 18 refresh of the [frontend toolchain migration](FRONTEND_TOOLCHAIN_MIGRATION.md) removed the vulnerable CRA build/dev-server chains while retaining the 333 baseline tests, existing lint rules and 105 runtime package versions. GitHub subsequently marked the [picomatch advisory](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) as withdrawn. Keep both existing audit gates active. The critical-only development gate can still pass with lower-severity findings. Deprecated CRA-derived ESLint configuration packages remain pending a separate rule-preserving migration.

The December 16 lockfile refresh updates development-only `semver` copies to
6.3.2 and 7.8.6 for [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6).
Each update stays within the requesting package's declared range. Verify the
resolved versions with `npm ls semver` after a clean install.

A separate Windows/Python 3.13 requirements audit found zero known vulnerabilities across 46 resolved backend dependencies on November 13. Linux CI is the acceptance check for this workflow change; that Windows result alone does not establish the deployed environment's inventory.

## Temporary ESLint cache override

The frontend pins `flat-cache@4.0.1` only under `file-entry-cache@6.0.1`.
The default ESLint 8 cache chain pulls in `rimraf@3`, which requires `glob@7`.
Changing the cache implementation removes both packages without forcing a
different glob API into rimraf. This deliberately crosses the cache package's
declared major range. Node 24 meets its engine requirement, and
`npm run test:tooling` counts rule runs to verify cache hits across fresh
ESLint instances and checks that edits with identical size and modification
time invalidate the content cache.
CI still lints with caching disabled. Remove the override when the ESLint
toolchain is upgraded and verify the result with `npm ls flat-cache rimraf glob`.

## Ongoing security update proposals

The default branch's .github/dependabot.yml configures security-only proposals. The zero open-pull-requests-limit disables routine version-update PRs, not security fixes. Minor and patch security fixes are grouped per ecosystem; necessary major fixes remain individual proposals for review. No target branch, automatic merge, deploy, privileged workflow, private registry credential or larger runner is configured. Security checks still need to pass before any dependency update is accepted.

Repository dependency alerts and security-update settings must also be enabled; the YAML alone does not enable them. Record the provider setting verification in the dated release log. GitHub can open security proposals immediately after enablement and has a separate security-PR limit. The weekly schedule is required configuration metadata, not a promise that security checks happen only weekly.

Reference: [GitHub security-update configuration](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/configure-security-updates).
