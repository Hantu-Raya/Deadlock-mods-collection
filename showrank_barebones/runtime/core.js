var SETTLE_DELAY = 0.05;

function isValid(panel) {
    return !!(panel && panel.IsValid && panel.IsValid());
}
function findChild(panel, id) {
    return isValid(panel) ? panel.FindChildTraverse(id) : null;
}
function findByClass(panel, className) {
    return isValid(panel) ? panel.FindChildrenWithClassTraverse(className) || [] : [];
}
function hasClass(panel, className) {
    return isValid(panel) && panel.BHasClass(className);
}
// Panorama sends StyleClassesChanged for every write, so an observer would wake itself for ever.
function setClass(panel, className, on) {
    if (isValid(panel) && panel.BHasClass(className) !== !!on) {
        panel.SetHasClass(className, !!on);
    }
}
function readText(label) {
    return isValid(label) && typeof label.text === "string" ? label.text.replace(/^\s+|\s+$/g, "") : "";
}
function setText(label, text) {
    if (isValid(label) && label.text !== text) {
        label.text = text;
    }
}
// Panorama reads visible as true on a panel its layout collapses.
function setShown(panel, shown) {
    if (isValid(panel) && panel.__showrankShown !== !!shown) {
        panel.visible = panel.__showrankShown = !!shown;
    }
}
function windowRoot(panel) {
    while (isValid(panel) && isValid(panel.GetParent())) {
        panel = panel.GetParent();
    }
    return panel;
}
function closest(panel, test) {
    while (isValid(panel) && !test(panel)) {
        panel = panel.GetParent();
    }
    return isValid(panel) ? panel : null;
}
function inHideout(panel) {
    return !!closest(panel, function (ancestor) {
        return hasClass(ancestor, "connectedToHideout");
    });
}
function dispatch() {
    try {
        $.DispatchEvent.apply($, arguments);
    } catch (ignore) {
        // DispatchEvent can throw.
    }
}
function openPlayerProfile(account) {
    if (account) {
        dispatch("CitadelShowProfilePageForAccount", Number(account));
    }
}
function canonicalAccount(value) {
    return viewedProfileIdentityPolicy.canonicalAccount(String(value)) || "";
}
function after(seconds, callback) {
    $.Schedule(seconds, callback);
}
// Panorama has no event for text changes, but Deadlock changes classes with them. Never observe a top bar card: the game
// changes classes below it about ten times a second.
function observe(panel, look) {
    var waiting = false;
    function wake() {
        if (!waiting) {
            waiting = true;
            after(SETTLE_DELAY, function () {
                waiting = false;
                if (isValid(panel)) {
                    look();
                }
            });
        }
    }
    $.RegisterEventHandler("StyleClassesChanged", panel, wake);
    return wake;
}
// PanelStyleChanged bubbles, so the panel must have no children. Its style must depend on the ancestor's class.
function sense(panel, changed) {
    $.RegisterEventHandler("PanelStyleChanged", panel, changed);
}
