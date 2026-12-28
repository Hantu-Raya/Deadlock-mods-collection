const MISSING_END_SECONDS = 8 * 60;
const MISSING_EXPIRED = "ShowRankBarebonesMissingWindowExpired";
const MISSING_TOAST_VISIBLE = "ShowRankBarebonesToastVisible";
const MISSING_TOAST_AGED = "ShowRankBarebonesToastAged";
const MISSING_TOAST_EXPIRED = "ShowRankBarebonesToastExpired";

function installMissing(topbar) {
    let cards = [];
    let listed = [];
    /** @type {Panel | null} */
    let toast = null;
    let announcement = 0;
    let waitingForEnd = false;

    function matchSeconds() {
        const time = /^(-)?(\d+):([0-5]\d)$/.exec(readText(findChild(topbar, "GameTime")));
        // The clock counts down with a leading minus before the match starts.
        if (!time) return null;
        return time[1] ? 0 : Number(time[2]) * 60 + Number(time[3]);
    }
    function updateCard(entry, hideout, open, expired) {
        const visible = hasClass(entry.card, "HealthVisible");
        const out = hasClass(entry.card, "Dead") || hasClass(entry.card, "Disconnected");
        setClass(entry.card, MISSING_EXPIRED, expired);
        const left = !hideout && !visible && !out && entry.seen;
        if (!open || visible || out) entry.hero = 0;
        if (hideout || left) entry.seen = false;
        else if (visible) entry.seen = true;
        if (left && open) entry.hero = findChild(entry.card, "HeroBadge")?.heroid;
        return left && open;
    }
    function look() {
        const hideout = inHideout(topbar);
        const seconds = hideout ? null : matchSeconds();
        const open = seconds !== null && seconds < MISSING_END_SECONDS;
        cards = cards.filter((entry) => isValid(entry.card));
        let joined = false;
        cards.forEach((entry) => {
            if (updateCard(entry, hideout, open, seconds !== null && !open)) joined = true;
        });
        list(joined);
        if (!open || waitingForEnd) return;
        waitingForEnd = true;
        after(MISSING_END_SECONDS - seconds, () => {
            waitingForEnd = false;
            look();
        });
    }
    function list(joined) {
        const heroes = cards.map((entry) => entry.hero);
        const next = [...new Set([...listed, ...heroes])].filter((hero) => hero && heroes.includes(hero));
        const changed = next.join() !== listed.join();
        listed = next;
        if (next.length && (changed || joined)) announce(joined);
        else if (!next.length && changed) dismiss();
    }
    function createToast() {
        toast = $.CreatePanel("Panel", findChild(topbar, "ShowRankBarebonesNotificationRoot"), "ShowRankBarebonesMissingToast");
        toast.AddClass("GenericAnnouncement");
        toast.hittest = false;
        const title = $.CreatePanel("Label", toast, "");
        title.AddClass("AnnouncementTitle");
        title.text = "ENEMY MISSING";
        $.CreatePanel("Panel", toast, "").AddClass("ShowRankBarebonesMissingToastIcons");
        return true;
    }
    function addIcon(row, hero) {
        const icon = $.CreatePanelWithProperties("CitadelHeroImage", row, "", {"heroimagestyle": "small"});
        icon.AddClass("ShowRankBarebonesMissingToastIcon");
        icon.hittest = false;
        icon.SetHeroID(hero);
    }
    function announce(joined) {
        const fresh = !isValid(toast);
        if (fresh && !attempt(createToast)) {
            // DeleteAsync leaves the panel valid until the next frame, so drop the reference too.
            if (isValid(toast)) toast.DeleteAsync(0);
            toast = null;
            return;
        }
        const row = toast?.GetChild(1);
        if (!row) return;
        row.Children().forEach((icon) => icon.DeleteAsync(0));
        listed.forEach((hero) => attempt(() => addIcon(row, hero)));
        setClass(toast, MISSING_TOAST_EXPIRED, false);
        // A new toast is transparent until it is revealed.
        if (!fresh && !joined) return;
        announcement += 1;
        setClass(toast, MISSING_TOAST_AGED, false);
        if (!hasClass(toast, MISSING_TOAST_VISIBLE)) markToast(0.03, MISSING_TOAST_VISIBLE);
        markToast(3, MISSING_TOAST_AGED);
    }
    function markToast(seconds, className) {
        const current = announcement;
        after(seconds, () => current === announcement && setClass(toast, className, true));
    }
    function dismiss() {
        const current = announcement += 1;
        setClass(toast, MISSING_TOAST_AGED, false);
        setClass(toast, MISSING_TOAST_EXPIRED, true);
        after(0.4, () => {
            if (current !== announcement || !toast) return;
            toast.DeleteAsync(0);
            toast = null;
        });
    }

    return {
        cardAdded: (card) => {
            const sensor = findChild(card, "ShowRankBarebonesMissingIndicator");
            let entry = cards.find((known) => known.card === card);
            if (!entry) cards.push(entry = {card, sensor: null, seen: false, hero: 0});
            // A card that loads its layout again has a new sensor, without our handler.
            if (entry.sensor !== sensor) sense(entry.sensor = sensor, look);
            look();
        },
        reset: () => {
            cards.forEach((entry) => Object.assign(entry, {seen: false, hero: 0}));
            look();
        }
    };
}
