var resolveFrom = require('resolve-from');
var x = resolveFrom(__dirname, './dep.js');
require(x);
require(resolveFrom(__dirname + '/missing', '../fallback.js'));
