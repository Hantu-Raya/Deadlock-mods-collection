// Detailed Post Scoreboard Menu (pak11): page-context loader. Runs in CitadelPostGameNew (our override of
// post_game/citadel_db_page_post_game_new.xml). Loads the board layout into #ScoreboardScreen, the MATCH REPLAY
// layout into our own #ReplayScreen (the carousel's last screen), and puts the Play Again flame video back (its src
// attribute cannot be compiled from a mod, see ENGINE.md).
(() => {
  "use strict";

  const TAG = "[DPS]";
  const BOARD = "file://{resources}/layout/detailed_postgame/pg_board.xml";
  const REPLAY = "file://{resources}/layout/detailed_postgame/pg_replay.xml";
  const FLAME = "file://{resources}/videos/pick_screen/play_btn_grn_flame.webm";
  const ctx = $.GetContextPanel();
  const ok = (p) => !!(p && p.IsValid && p.IsValid());

  // The flame does not depend on the board: it comes back even when the board cannot load.
  function flame(attempt) {
    const fx = ctx.FindChildTraverse("PlayButtonFX");
    if (!ok(fx)) {
      if (attempt < 40) $.Schedule(0.5, () => flame(attempt + 1));
      return;
    }
    if (typeof fx.SetMovie !== "function") return;
    try {
      fx.SetMovie(FLAME);
      if (typeof fx.Play === "function") fx.Play();
    } catch (e) {
      $.Msg(`${TAG} flame video: ${e}`);
    }
  }

  // One layout into one screen, once: the board into #ScoreboardScreen (host NSHost), the replay into
  // #ReplayScreen (RPHost).
  function boot(screenId, hostId, layout, attempt) {
    const screen = ctx.FindChildTraverse(screenId);
    if (!ok(screen)) {
      if (attempt < 40) $.Schedule(0.5, () => boot(screenId, hostId, layout, attempt + 1));
      return;
    }
    if (ok(screen.FindChild(hostId))) return;
    const host = $.CreatePanel("Panel", screen, hostId, { hittest: "false" });
    // the replay fills its screen; the board's host keeps the size it always had (its own layout sizes it)
    if (hostId === "RPHost") { host.style.width = "100%"; host.style.height = "100%"; }
    if (!host.BLoadLayout(layout, false, false)) {
      $.Msg(`${TAG} could not load ${layout}`);
      host.DeleteAsync(0);
    }
  }

  flame(0);
  boot("ScoreboardScreen", "NSHost", BOARD, 0);
  boot("ReplayScreen", "RPHost", REPLAY, 0);
})();
