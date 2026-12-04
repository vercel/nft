const path = 123;
const loaded = [];
for (const path of ['./first.js', './second.js']) {
  loaded.push(require(path));
}
exports.loaded = loaded;
for (const path of ['./unused.js']) {
  function load(path) {
    return require(path);
  }
  void load;
}
for (const path of ['./dynamic.mjs']) {
  exports.loadDynamic = () => import(path);
}
for (const specifier of ['#dual', '#dual']) {
  require(specifier);
  require(specifier);
  import(specifier);
  import(specifier);
}
