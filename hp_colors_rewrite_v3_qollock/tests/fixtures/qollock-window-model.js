// Test model of QOLLOCK 4.1.0 (26 Nov) ui/window.js, used when the pinned pak03 is absent. It mirrors
// the exported surface and wiring of the pinned decompile: windowApi on QOL.ui.window with setOpen,
// toggle, toggleSettingsWindow, forceCloseModSettings, isOpen and handleCustomizeCancel (lines
// 1049-1229, 2294-2343); $.ToggleSettingsWindow delegating to windowApi.toggleSettingsWindow, the global
// binding to the closure and $.HandleCustomizeCancel (2349-2357); the 220 ms debounce and 350 ms open
// guard; the CitadelResumePlaying close (2255-2280); and the delayed boot that rebinds #EscapeBackground
// with SetPanelEvent, ignoring the click while the customize editor or preset preview runs (2200-2227).
// The model has no customize editor, so it is never running.
(function () {
  "use strict";
  var Q = globalThis.QOL = globalThis.QOL || {};
  Q.ui = Q.ui || {};
  var debounceUntil = 0, guardUntil = 0;
  function win() { return $.GetContextPanel().FindChildTraverse("SettingsWindow"); }
  function isOpen() { var w = win(); return !!(w && w.IsValid() && w.BHasClass("Visible")); }
  function forceCloseModSettings(ignoreGuard) {
    if (!ignoreGuard && Date.now() < guardUntil) return;
    var w = win(); if (w) w.RemoveClass("Visible");
  }
  function toggleSettingsWindow() {
    var now = Date.now();
    if (now < debounceUntil) return;
    debounceUntil = now + 220;
    var w = win(); if (!w) return;
    w.ToggleClass("Visible");
    if (w.BHasClass("Visible")) guardUntil = Date.now() + 350;
  }
  function setOpen(open) {
    if (open) { if (!isOpen()) win().SetHasClass("Visible", true); }
    else forceCloseModSettings(true);
  }
  function toggle() { if (isOpen()) forceCloseModSettings(true); else setOpen(true); }
  function customizeRunning() { return !!(Q.ui.customize && Q.ui.customize.isRunning()) || !!(Q.ui.presetPreview && Q.ui.presetPreview.isRunning()); }
  function handleCustomizeCancel() { return customizeRunning(); }
  var windowApi = { setOpen: setOpen, toggle: toggle, isOpen: isOpen, toggleSettingsWindow: toggleSettingsWindow, forceCloseModSettings: forceCloseModSettings, handleCustomizeCancel: handleCustomizeCancel };
  Q.ui.window = windowApi;
  $.ToggleSettingsWindow = function () { return windowApi.toggleSettingsWindow(); };
  $.ForceCloseModSettings = function (ignoreGuard) { return windowApi.forceCloseModSettings(ignoreGuard); };
  $.IsModSettingsOpen = function () { return windowApi.isOpen(); };
  $.HandleCustomizeCancel = function () { return windowApi.handleCustomizeCancel(); };
  $.BuildUI = function () {};
  globalThis.ToggleSettingsWindow = toggleSettingsWindow;
  globalThis.ForceCloseModSettings = forceCloseModSettings;
  $.Schedule(0.2, function boot() {
    var ctx = $.GetContextPanel(), root = ctx;
    while (root.GetParent && root.GetParent()) root = root.GetParent();
    var bg = root.FindChildTraverse("EscapeBackground");
    if (bg) bg.SetPanelEvent("onactivate", function () {
      if (customizeRunning()) return;
      if (isOpen()) setOpen(false);
      else $.DispatchEvent("CitadelResumePlaying", ctx);
    });
  });
  $.RegisterForUnhandledEvent("CitadelResumePlaying", function () { forceCloseModSettings(false); });
})();
