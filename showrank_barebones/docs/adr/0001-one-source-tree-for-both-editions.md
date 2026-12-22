# One source tree for both editions

`showrank_barebones/` is the only source for the missing and no-missing editions. The build derives the no-missing edition by dropping cut regions, so a change cannot reach one edition and miss the other.

## Considered options

- **A committed `showrank_barebones_no_missing/` tree.** We did this and dropped it. It was committed because Show-rank-merger downloaded it from GitHub. The merger now pins the released GameBanana archives by hash, so the copy only added a tree that could go stale.
- **A runtime setting.** The no-missing edition would still ship the missing lane's code and clock polling.

## Consequences

The single-tree build reproduced both 1.0.3 VPKs byte for byte on 2026-12-22. The no-missing VPK's SHA-256 starts with `d2d6e808f61f`.
