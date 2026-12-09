const sharp = require('sharp');

sharp(Buffer.from('<svg></svg>')).resize(200, 200).png().toBuffer();
