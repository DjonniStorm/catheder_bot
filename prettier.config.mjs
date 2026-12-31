export default {
  plugins: ["prettier-plugin-svelte", "@trivago/prettier-plugin-sort-imports"],
  printWidth: 100,
  tabWidth: 2,
  importOrder: ["^(node|bun):", "<THIRD_PARTY_MODULES>", "^@catheder/", "^\\$lib(?:/|$)", "^\\."],
  importOrderSeparation: true,
  importOrderSortSpecifiers: true,
  importOrderSideEffects: false,
};
