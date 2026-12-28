const SETTLE_DELAY = 0.05;

/** @param {any} panel @returns {panel is Panel} */
const isValid = (panel) => !!panel?.IsValid?.();
// FindChildTraverse and FindChildrenWithClassTraverse walk every panel below, so a panel keeps what was found in it.
/** @param {unknown} panel @param {string} id @returns {Panel | null} */
function findChild(panel, id) {
    if (!isValid(panel)) return null;
    const found = panel.__showrankIds ??= Object.create(null);
    return isValid(found[id]) ? found[id] : found[id] = panel.FindChildTraverse(id);
}
/** @type {(panel: unknown, className: string) => Panel[]} */
const findByClass = (panel, className) => isValid(panel) ? panel.FindChildrenWithClassTraverse(className) || [] : [];
/** @returns {Panel | null | undefined} */
function firstByClass(panel, className) {
    if (!isValid(panel)) return null;
    const found = panel.__showrankClasses ??= Object.create(null);
    return hasClass(found[className], className) ? found[className] : found[className] = findByClass(panel, className)[0];
}
/** @type {(panel: unknown, className: string) => boolean} */
const hasClass = (panel, className) => isValid(panel) && panel.BHasClass(className);
function setClass(panel, className, on) {
    if (isValid(panel) && panel.BHasClass(className) !== !!on) panel.SetHasClass(className, !!on);
}
function setStyle(panel, name, value) {
    const written = panel.__showrankStyles ??= Object.create(null);
    if (written[name] !== value) panel.style[name] = written[name] = value;
}
const readText = (label) => isValid(label) && typeof label.text === "string" ? label.text.trim() : "";
function setText(label, text) {
    if (isValid(label) && label.text !== text) label.text = text;
}
// Panorama reads visible as true on a panel its layout collapses.
function setShown(panel, shown) {
    if (isValid(panel) && panel.__showrankShown !== !!shown) panel.visible = panel.__showrankShown = !!shown;
}
function windowRoot(panel) {
    for (let up = panel; isValid(up); up = up.GetParent()) panel = up;
    return panel;
}
/** @param {Panel | null} panel @param {(panel: Panel) => boolean} test @returns {Panel | null} */
function closest(panel, test) {
    while (isValid(panel) && !test(panel)) panel = panel.GetParent();
    return isValid(panel) ? panel : null;
}
const inHideout = (panel) => isValid(panel) && panel.BAscendantHasClass("connectedToHideout");
// DispatchEvent, SetURL and RegisterEventHandler can throw.
function attempt(run) {
    try {
        return run();
    } catch {
        return undefined;
    }
}
/** @type {(event: string, ...args: unknown[]) => unknown} */
const dispatch = (...args) => attempt(() => $.DispatchEvent(...args));
function openPlayerProfile(account) {
    if (account) dispatch("CitadelShowProfilePageForAccount", Number(account));
}
const canonicalAccount = (value) => viewedProfileIdentityPolicy.canonicalAccount(String(value)) || "";
const after = (seconds, callback) => $.Schedule(seconds, callback);
function observe(panel, look) {
    let waiting = false;
    function wake() {
        if (waiting) return;
        waiting = true;
        after(SETTLE_DELAY, () => {
            waiting = false;
            if (isValid(panel)) look();
        });
    }
    $.RegisterEventHandler("StyleClassesChanged", panel, wake);
    return wake;
}
const sense = (panel, changed) => $.RegisterEventHandler("PanelStyleChanged", panel, changed);
