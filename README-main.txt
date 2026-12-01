NestBest — MAIN branch gate-health (nestworth-dev repo, `main` branch)

Unzip over your nestworth-dev checkout root on `main`, replacing same-named files.
SUPERSEDES the earlier calendar-only main zip — adds the metadata-readback fix on top.

  app.html                          main 0.68.131 + _writeMetaImpl readback fix: before advancing the
                                    local baseline or clearing the pending retry, confirm the edited CORE
                                    metadata landed (_metaCoreLanded — normalized JSON, key order ignored,
                                    array order preserved) AND the intended snapshots landed (_snapMapLanded),
                                    with a newer-schema guard; mismatch falls through to the existing bounded
                                    re-merge/retry. Fixes a PRE-EXISTING false-confirm / lost-retry bug that
                                    affected both .131 main and the .134 candidate.
  verify-meta-readback-contract.js  NEW 8-case behavioral suite for the readback contract
  verify-reconcile.js               month-padding fix (two-digit month)
  verify-wren-analyze3.js           clock pinned + December $732 case alongside the $650 two-year case

Verified: `git apply --check` passes on pristine main; 33/33 (meta 8/8, reconcile 5/5, wren 20/20);
no regression in adjacent meta/snapshot/mirror suites.

Keep verify-write-contract OPEN. Hold production clearance until this fix is carried into a REBUILT
candidate (a build past 0.68.134/20261129.1) and re-verified there. 20261129.1 staging is unchanged.
