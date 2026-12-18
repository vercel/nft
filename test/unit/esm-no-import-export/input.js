// valid ESM without import/export statements: must not warn about script parsing
const dep = await import('./dep.js');
console.log(dep, import.meta.url);
