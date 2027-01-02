async function main() {
  const fs = require('fs');
  const { join } = await import('path');
  fs.readFileSync(join(__dirname, 'asset.txt'));
}

main();
