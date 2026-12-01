NestBest — MAIN branch gate-health v2 (nestworth-dev repo, `main` branch)

Unzip over your nestworth-dev checkout root on `main`, replacing/adding same-named files and PRESERVING
the fixtures/persistence-http/ subfolder. SUPERSEDES the earlier main gate-health zip.

App fixes (app.html, on top of main 0.68.131) — both close PRE-EXISTING false-confirm / lost-retry bugs
present on .131 main and the .134 candidate:
  _writeMetaImpl readback  confirm edited CORE metadata (_metaCoreLanded; normalized JSON, key order
                           immaterial, array order preserved) AND snapshots (_snapMapLanded) landed, with a
                           newer-schema guard, before advancing the baseline or clearing the pending retry.
  Mirror confirmation      forward + reverse: confirm stored amount + normalized date before clearing a
                           pending edit; delete-replay stays queued until source Meta confirms the pair is
                           gone (forward delete still retries after an unlink).

Tests:
  verify-meta-readback-contract.js   NEW 8-case metadata readback contract
  verify-linked-executor-http.js     forward-mirror HTTP contract (both workbooks modeled)
  verify-reverse-mirror-http.js      reverse-mirror HTTP contract
  verify-snapshot-backfill-http.js   snapshot backfill (HTTP readback)
  verify-snapshot-history-http.js    snapshot history (HTTP readback, both cash gates)
  fixtures/persistence-http/*.cjs    shared fixtures for the HTTP suites
  verify-reconcile.js                month-padding fix
  verify-wren-analyze3.js            clock pin + December $732 case

Verified: git apply --check on pristine main; 55/55.

NOTE: the four ARCHIVED persistence suites (verify-linked-executor / verify-reverse-mirror /
verify-snapshot-backfill / verify-snapshot-history) are LEFT IN PLACE and still fail on their old
single-workbook fixtures. They're superseded by the -http suites above and should be retired for a
green sweep (separate step).

Keep verify-write-contract OPEN. Hold production clearance until this set is carried into a REBUILT
candidate (past 0.68.134/20261129.1) and re-verified there. 20261129.1 staging is unchanged.
