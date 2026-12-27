export default {
  categories: {
    correctness: "off",
  },
  plugins: ["eslint"],
  rules: {
    "eslint/complexity": ["error", { max: 15, variant: "modified" }],
    "eslint/no-var": "error",
    "eslint/prefer-const": "error",
    "eslint/prefer-arrow-callback": "error",
    "eslint/object-shorthand": "error",
    "eslint/prefer-rest-params": "error",
    "eslint/prefer-spread": "error",
  },
};
