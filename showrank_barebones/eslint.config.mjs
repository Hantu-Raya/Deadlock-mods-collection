// Only what tests/lint.js (Oxlint) cannot check. ESLint stays untyped; TypeScript is its own gate.
export default [{
    files: ["runtime/*.js"],
    languageOptions: {ecmaVersion: 2021, sourceType: "script"},
    linterOptions: {noInlineConfig: true},
    rules: {
        "no-nested-ternary": "error",
        "no-restricted-syntax": ["error", {
            selector: "ObjectExpression[properties.length=0]",
            message: "An empty {} used as a map inherits keys such as \"constructor\": use Object.create(null) or a Map."
        }, {
            selector: "CallExpression[callee.name='setStyle'][arguments.1.value='position']",
            message: "Deadlock moves panels back by itself, and setStyle skips a value it wrote before: write style.position directly."
        }]
    }
}];
