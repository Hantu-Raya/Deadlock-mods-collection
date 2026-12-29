// Only what Oxlint cannot check. ESLint stays untyped; TypeScript is its own gate. run.js adds the mod's own bans.
// Reports each file's comment and total characters; run.js adds them up for "maxComments". A generated file has none.
const comments = {
    create: context => ({
        Program(node) {
            const code = context.sourceCode, all = code.getAllComments(), skip = process.env.GATES_CODE_COMMENTS;
            if (/^\s*GENERATED\b/.test(all[0]?.value || "")) return;
            const counted = all.filter(comment => !skip || !comment.value.includes(skip));
            context.report({node, message: `${counted.reduce((sum, {range}) => sum + range[1] - range[0], 0)} of ${code.text.length}`});
        }
    })
};
export default [{
    files: ["**/*.js"],
    languageOptions: {ecmaVersion: 2021, sourceType: "script"},
    linterOptions: {noInlineConfig: true},
    plugins: {gates: {rules: {comments}}},
    rules: {
        ...(process.env.GATES_COMMENTS ? {"gates/comments": "error"} : {}),
        "no-nested-ternary": "error",
        "no-restricted-syntax": ["error", {
            selector: ":not(CallExpression[callee.property.name='assign']) > ObjectExpression[properties.length=0]",
            message: "An empty {} used as a map inherits keys such as \"constructor\": use Object.create(null) or a Map."
        }, ...JSON.parse(process.env.GATES_RULES || "[]")]
    }
}];
