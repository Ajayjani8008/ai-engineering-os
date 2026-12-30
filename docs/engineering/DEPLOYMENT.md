# ai-engineering-os: deployment and operations

## Environments and release steps

There is no hosted environment. Users install from the GitHub repository's marketplace file. To release: pass all gates, run `tests/live/e2e.sh` and the evaluations, raise `version` in `plugin.json` (users stay on their version until it changes), update CHANGELOG.md, then have the owner approve the push.

## Rollback and recovery

Revert the commit and raise the version. Users can disable the plugin at once with `/plugin`. State files stay readable, because the format carries a version. Rollback has not been rehearsed.

## Monitoring

None, by design: the plugin sends nothing. Problems surface as hook errors in the user's session and as GitHub issues.
