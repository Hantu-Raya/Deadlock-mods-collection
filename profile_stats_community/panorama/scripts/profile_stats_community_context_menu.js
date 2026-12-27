(() => {
    "use strict";
    /* VIEWED_PROFILE_IDENTITY_POLICY: scripts/viewed-profile-identity-policy.js */

    function selectedAccount() {
        const card = $.GetContextPanel().FindChildTraverse("ProfileCard");
        const witness = card.FindChildTraverse("ProfileStatsCommunityContextAccount");
        const identity = viewedProfileIdentityPolicy.resolve({value: witness.text, format: "account"}, [
            {value: card.GetAttributeString("accountid", ""), format: "account"},
            {value: card.GetAttributeString("steamid", ""), format: "identity"}
        ]);
        return identity.state === "valid" ? viewedProfileIdentityPolicy.accountNumber(identity.account) : null;
    }

    // A menu that is closing has no card or witness any more, and DispatchEvent can throw: both leave the menu as it is.
    $.ProfileStatsCommunityOpenPlayerProfile = () => {
        try {
            const account = selectedAccount();
            if (account) $.DispatchEvent("CitadelShowProfilePageForAccount", account);
            return !!account;
        } catch {
            return false;
        }
    };
})();
