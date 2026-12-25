# Stop importing HP Colors v2 saves and codes

v3 no longer reads v2 saves. Pasting a v2 code (HPCR2 or HPCRP1) is refused with "This is an HP Colors v2 code; v3 cannot read it." The user approved this on 2026-12-24.

We rejected keeping the converter until v4, the earlier plan. Public v3 releases since 3.2.1 write record version 14 or later. v2 leftovers in a v3 save could only fill slots added in record versions 2 to 13, so those saves have nothing left to fill. Keeping the converter would keep its code and test corpus for no v3 save that needs it.

Consequences:

- Codes from the web preset builder, which only makes v2 codes, no longer import.
- A player who moves from v2 straight to this release starts with v3 defaults. v3 never writes v2 keys, so the v2 save stays on the store page.
- Older v3 saves and `HPC3` codes still read through the versioned upgrades ([ADR 0001](0001-versioned-sparse-records.md)).

See [codec](../../panorama/scripts/hp_colors_v3_codec.js) and [record upgrade tests](../../tests/record-upgrade.property.test.js).
