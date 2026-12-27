const fs = require('fs');
const path = require('path');
const { Parser } = require('htmlparser2');
const { marked } = require('marked');
const { Compilation, sources } = require('webpack');

function packageImages(compilation) {
  const asset = compilation.getAsset('README.md');
  if (!asset) return;
  const original = asset.source.source().toString();
  let readme = original;

  function includeImage(src, markdown) {
    if (!src || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(src)) return;
    let name;
    try {
      name = decodeURIComponent(src.split(/[?#]/, 1)[0]).replace(/^\/+/, '');
    } catch {
      compilation.warnings.push(new Error('Invalid README image path: ' + src));
      return;
    }
    if (!/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(name)) return;
    if (/[\\:\0]/.test(name) || name.split('/').includes('..')) return;
    name = path.posix.normalize(name);
    if (/^(?:\.git|node_modules|dist)\//i.test(name)) return;

    // CopyPlugin already wrote public/ at the root. Adjust only unambiguous inline
    // destinations in the built README. Keep reference links and examples intact.
    if (
      markdown &&
      name.startsWith('public/') &&
      compilation.getAsset(name.slice('public/'.length)) &&
      original.indexOf(markdown) === original.lastIndexOf(markdown)
    ) {
      const updated = markdown.replace(/(\]\(\s*<?)(?:\.\/|\/)?public\//, '$1');
      if (updated !== markdown) {
        readme = readme.replace(markdown, () => updated);
        return;
      }
    }

    if (compilation.getAsset(name)) return;
    const file = path.resolve(compilation.compiler.context, name);
    if (!fs.existsSync(file)) {
      compilation.missingDependencies.add(file);
      compilation.warnings.push(new Error('README image not found: ' + src));
      return;
    }
    // Don't publish files reached through a symlink outside the project.
    if (fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) return;
    compilation.fileDependencies.add(file);
    compilation.emitAsset(name, new sources.RawSource(fs.readFileSync(file)));
  }

  marked.walkTokens(marked.lexer(original), (token) => {
    if (token.type === 'image') includeImage(token.href, token.raw);
    if (token.type === 'html') {
      new Parser({
        onopentag(tag, attrs) {
          if (tag === 'img') includeImage(attrs.src);
        },
      }).end(token.raw);
    }
  });
  if (readme !== original) compilation.updateAsset('README.md', new sources.RawSource(readme));
}

module.exports = {
  apply(compiler) {
    compiler.hooks.thisCompilation.tap('ReadmeImages', (compilation) => {
      compilation.hooks.processAssets.tap(
        { name: 'ReadmeImages', stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL + 1 },
        () => packageImages(compilation)
      );
    });
  },
};
