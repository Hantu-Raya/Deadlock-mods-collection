(function () {
  "use strict";
  // World layouts are engine-created dialogs: boot by include order (world_settings, bridge, renderer, timers_world,
  // world_boot), not onload. HPColorsV3Timers is not required: it subscribes to the renderer.
  var missing = !$.HPColorsV3WorldSettings ? "HPColorsV3WorldSettings" : !$.HPColorsV3Bridge ? "HPColorsV3Bridge" : !$.HPColorsV3Renderer ? "HPColorsV3Renderer" : "";
  if (missing) throw new Error("world_boot: $." + missing + " is missing; include order is world_settings, bridge, renderer, timers_world, world_boot");
  $.HPColorsV3Renderer.start();
})();
