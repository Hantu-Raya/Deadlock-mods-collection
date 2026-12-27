    const viewedProfileIdentityPolicy = (() => {
        const STEAM_ID_BASE = 76561197960265728n;
        const MAX_ACCOUNT_ID = 4294967295;

        // Accounts, Steam64 and Steam3 IDs come in as text; every answer is the account ID as text, or "".
        function normalizeAccount(text) {
            const account = /^\d{1,20}$/.test(text) ? Number(text) : 0;
            return account >= 1 && account <= MAX_ACCOUNT_ID ? String(account) : "";
        }
        function normalizeIdentity(text) {
            const steam3 = /^(?:\[U:1:([1-9]\d*)\]|U:1:([1-9]\d*))$/.exec(text);
            if (steam3) return normalizeAccount(steam3[1] || steam3[2]);
            const digits = text.replace(/^0+(?=\d)/, "");
            return normalizeAccount(digits) || (/^\d{17}$/.test(digits) ? normalizeAccount(String(BigInt(digits) - STEAM_ID_BASE)) : "");
        }
        function normalize(witness) {
            const text = witness.value.trim();
            return witness.format === "identity" ? normalizeIdentity(text) : normalizeAccount(text);
        }
        // Blank corroborators say nothing; one that disagrees or cannot be read rejects the account.
        function resolve(primary, corroborators) {
            const account = typeof primary.value === "string" ? normalize(primary) : "";
            if (!account) return {state: "missing", account: ""};
            const agrees = corroborators.every((witness) => typeof witness.value === "string" &&
                (!witness.value.trim() || normalize(witness) === account));
            return {state: agrees ? "valid" : "mismatch", account};
        }

        return {
            resolve,
            canonicalAccount: (value) => value && normalizeAccount(value) === value ? value : "",
            same: (left, right) => !!left && !!right && left.state === right.state && left.account === right.account,
            payloadMatches: (value, account) => Number.isInteger(value) && value > 0 && String(value) === account,
            accountNumber: (account) => Number(normalizeAccount(account)) || null
        };
    })();
