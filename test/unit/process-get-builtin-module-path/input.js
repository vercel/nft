const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('node:path');

console.log(fs.readFileSync(path.join(__dirname, 'asset.txt'), 'utf8'));
