async function main() {
  const fs = require('fs');
  const path = await import('node:path');
  fs.readFileSync(path.join(__dirname, 'asset.txt'));
}

main();
