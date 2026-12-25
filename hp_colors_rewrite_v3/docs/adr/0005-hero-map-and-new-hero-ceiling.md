# Use an explicit hero map and one fallback preset

A bundle maps known heroes to preset identities and optionally selects one hero default, rather than retaining Selected/Except/All modes on every preset. The active source identity is retained separately so automatic routing to the same preset does not discard edits, including after restart.

This removes competing per-preset routing modes, but intentionally has a ceiling: heroes added to a later catalog fall to `heroDefault`, not to an older All-Except preset. Reintroducing dynamic per-preset exclusions would change the persisted routing model. The v2 importer that mapped Selected, Except and All presets onto the hero map was removed ([ADR 0007](0007-drop-v2-import.md)). See [ticket 23](../../../_archive/hp_colors_rewrite_v3/issues/23-hero-detection-and-hero-preset-routing.md), [routing tests](../../tests/hero-routing.test.js).
