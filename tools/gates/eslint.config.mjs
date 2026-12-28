// Only what Oxlint cannot check. ESLint stays untyped; TypeScript is its own gate. run.js adds the mod's own bans.
export default [{
    files: ["**/*.js"],
    languageOptions: {ecmaVersion: 2021, sourceType: "script"},
    linterOptions: {noInlineConfig: true},
    rules: {
        "no-nested-ternary": "error",
        "no-restricted-syntax": ["error", {
            selector: ":not(CallExpression[callee.property.name='assign']) > ObjectExpression[properties.length=0]",
            message: "An empty {} used as a map inherits keys such as \"constructor\": use Object.create(null) or a Map."
        }, ...JSON.parse(process.env.GATES_RULES || "[]")]
    }
}];
