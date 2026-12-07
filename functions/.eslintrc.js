module.exports = {
  env: {
    es2022: true,
    node: true,
  },
  parserOptions: {
    // index.js uses optional chaining and object spread (ES2020+); Node 22 supports ES2022.
    "ecmaVersion": 2022,
  },
  extends: [
    "eslint:recommended",
    "google",
  ],
  rules: {
    "no-restricted-globals": ["error", "name", "length"],
    "prefer-arrow-callback": "error",
    "quotes": ["error", "double", { "allowTemplateLiterals": true }],
    // Match the code's established style instead of reformatting it to google's defaults.
    "indent": ["error", 4, { "SwitchCase": 1 }],
    "object-curly-spacing": ["error", "always"],
    "max-len": ["error", { "code": 140, "ignoreStrings": true, "ignoreTemplateLiterals": true }],
    "comma-dangle": "off",
    "require-jsdoc": "off",
    "valid-jsdoc": "off",
    "operator-linebreak": "off",
    // Git on Windows checks files out with CRLF (core.autocrlf), so a line-ending
    // rule fails on every Windows machine without saying anything about the code.
    "linebreak-style": "off",
  },
  overrides: [
    {
      // This config file itself is written in google's 2-space style.
      files: [".eslintrc.js"],
      rules: { "indent": ["error", 2] },
    },
  ],
  globals: {},
};
