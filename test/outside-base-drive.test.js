const fs = require('fs');
const os = require('os');
const path = require('path');
const { nodeFileTrace } = require('../out/node-file-trace');

// Only Windows with the temp directory on another drive than the repository
// (true for GitHub's windows runners) can produce an absolute relative() path.
const root = (p) => path.parse(path.resolve(p)).root.toLowerCase();
const crossDrive = root(os.tmpdir()) !== root(__dirname);

(crossDrive ? it : it.skip)(
  'does not trace files on another drive than base',
  async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'nft-outside-'));
    const base = fs.mkdtempSync(path.join(__dirname, 'tmp-cross-drive-'));
    try {
      fs.writeFileSync(path.join(outside, 'leak.txt'), 'leak');
      const input = path.join(base, 'input.js');
      fs.writeFileSync(
        input,
        `const fs = require('fs');
const path = require('path');
fs.readFileSync(path.join(${JSON.stringify(outside)}, process.env.NAME));
fs.readFileSync(${JSON.stringify(path.join(outside, 'leak.txt'))});
`,
      );
      const { fileList } = await nodeFileTrace([input], { base });
      expect([...fileList]).toEqual(['input.js']);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
      fs.rmSync(base, { recursive: true, force: true });
    }
  },
);
