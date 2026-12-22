var MISSING_END_SECONDS = 8 * 60;
var MISSING_EXPIRED = "ShowRankBarebonesMissingWindowExpired";
var MISSING_TOAST_VISIBLE = "ShowRankBarebonesToastVisible";
var MISSING_TOAST_AGED = "ShowRankBarebonesToastAged";
var MISSING_TOAST_EXPIRED = "ShowRankBarebonesToastExpired";

function installMissing(topbar) {
    var cards = [];
    var listed = [];
    var toast = null;
    var announcement = 0;
    var waitingForEnd = false;

    function matchSeconds() {
        var time = /^(-)?(\d+):([0-5]\d)$/.exec(readText(findChild(topbar, "GameTime")));
        if (!time) {
            return null;
        }
        // The clock counts down with a leading minus before the match starts.
        return time[1] ? 0 : Number(time[2]) * 60 + Number(time[3]);
    }

    function look() {
        var hideout = inHideout(topbar);
        var seconds = hideout ? null : matchSeconds();
        var open = seconds !== null && seconds < MISSING_END_SECONDS;
        var joined = false;
        cards = cards.filter(function (entry) { return isValid(entry.card); });
        cards.forEach(function (entry) {
            var visible = hasClass(entry.card, "HealthVisible");
            var out = hasClass(entry.card, "Dead") || hasClass(entry.card, "Disconnected");
            setClass(entry.card, MISSING_EXPIRED, seconds !== null && !open);
            if (!open || visible || out) {
                entry.hero = 0;
            }
            if (hideout) {
                entry.seen = false;
            } else if (visible) {
                entry.seen = true;
            } else if (!out && entry.seen) {
                entry.seen = false;
                if (open) {
                    entry.hero = findChild(entry.card, "HeroBadge").heroid;
                    joined = true;
                }
            }
        });
        list(joined);
        if (open && !waitingForEnd) {
            waitingForEnd = true;
            after(MISSING_END_SECONDS - seconds, function () {
                waitingForEnd = false;
                look();
            });
        }
    }

    function list(joined) {
        var heroes = cards.map(function (entry) { return entry.hero; });
        var next = listed.concat(heroes).filter(function (hero, index, all) {
            return hero && heroes.indexOf(hero) >= 0 && all.indexOf(hero) === index;
        });
        var changed = next.join() !== listed.join();
        listed = next;
        if (next.length && (changed || joined)) {
            announce(joined);
        } else if (!next.length && changed) {
            dismiss();
        }
    }

    function announce(prominent) {
        if (!isValid(toast)) {
            try {
                toast = $.CreatePanel("Panel", findChild(topbar, "ShowRankBarebonesNotificationRoot"), "ShowRankBarebonesMissingToast");
                toast.AddClass("GenericAnnouncement");
                toast.hittest = false;
                var title = $.CreatePanel("Label", toast, "");
                title.AddClass("AnnouncementTitle");
                title.text = "ENEMY MISSING";
                $.CreatePanel("Panel", toast, "").AddClass("ShowRankBarebonesMissingToastIcons");
            } catch (ignore) {
                // DeleteAsync leaves the panel valid until the next frame, so drop the reference too.
                if (isValid(toast)) {
                    toast.DeleteAsync(0);
                }
                toast = null;
                return;
            }
            // A new toast is transparent until it is revealed.
            prominent = true;
        }
        var row = toast.GetChild(1);
        row.Children().forEach(function (icon) { icon.DeleteAsync(0); });
        listed.forEach(function (hero) {
            try {
                var icon = $.CreatePanelWithProperties("CitadelHeroImage", row, "", { "heroimagestyle": "small" });
                icon.AddClass("ShowRankBarebonesMissingToastIcon");
                icon.hittest = false;
                icon.SetHeroID(hero);
            } catch (ignore) {
                // One icon must not cost the others.
            }
        });
        setClass(toast, MISSING_TOAST_EXPIRED, false);
        if (prominent) {
            announcement += 1;
            setClass(toast, MISSING_TOAST_AGED, false);
            if (!hasClass(toast, MISSING_TOAST_VISIBLE)) {
                markToast(0.03, MISSING_TOAST_VISIBLE);
            }
            markToast(3, MISSING_TOAST_AGED);
        }
    }

    function markToast(seconds, className) {
        var current = announcement;
        after(seconds, function () {
            if (current === announcement) {
                setClass(toast, className, true);
            }
        });
    }

    function dismiss() {
        announcement += 1;
        var current = announcement;
        setClass(toast, MISSING_TOAST_AGED, false);
        setClass(toast, MISSING_TOAST_EXPIRED, true);
        after(0.4, function () {
            if (current === announcement && toast) {
                toast.DeleteAsync(0);
                toast = null;
            }
        });
    }

    return {
        cardAdded: function (card) {
            if (!cards.some(function (entry) { return entry.card === card; })) {
                cards.push({ card: card, seen: false, hero: 0 });
            }
            sense(findChild(card, "ShowRankBarebonesMissingIndicator"), look);
            look();
        },
        reset: function () {
            cards.forEach(function (entry) {
                entry.seen = false;
                entry.hero = 0;
            });
            look();
        }
    };
}
