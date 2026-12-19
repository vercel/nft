const fs = require('fs');
const path = require('path');

fs.readFileSync(path.join(__dirname, 'assets', '!' + unknown));
fs.readFileSync(path.join(__dirname, 'assets', '[id]' + unknown));
fs.readFileSync(path.join(__dirname, 'assets', unknown, '(group)', 'file.txt'));
