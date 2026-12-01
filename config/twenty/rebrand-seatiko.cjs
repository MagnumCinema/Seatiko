// The team sees "Seatiko", not "Twenty", in the browser tab, the installed app and page titles
// ("Компании | Seatiko"). Only names change; the Twenty code and logo stay as they are.
const fs = require('node:fs');
const path = require('node:path');

const front = '/app/packages/twenty-server/dist/front';
const NAME = 'Seatiko';
let files = 0;

const rewrite = (file, edit) => {
  const before = fs.readFileSync(file, 'utf8');
  const after = edit(before);
  if (after !== before) {
    fs.writeFileSync(file, after);
    files++;
  }
};

rewrite(path.join(front, 'index.html'), (s) => s.replace('<title>Twenty</title>', `<title>${NAME}</title>`).replace(/(og:title|twitter:title)" content="Twenty"/g, `$1" content="${NAME}"`));
rewrite(path.join(front, 'manifest.json'), (s) => s.replace(/"(short_name|name)": "Twenty"/g, `"$1": "${NAME}"`));
for (const name of fs.readdirSync(path.join(front, 'assets'))) {
  if (name.endsWith('.js')) rewrite(path.join(front, 'assets', name), (s) => s.replaceAll(' | Twenty"', ` | ${NAME}"`).replaceAll(' | Twenty`', ` | ${NAME}\``));
}
if (files < 3) throw new Error(`Seatiko rebrand changed only ${files} files: the Twenty front build changed, check rebrand-seatiko.cjs`);
console.log(`Seatiko rebrand: ${files} files`);
