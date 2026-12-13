import process from 'node:process';

export const releaseBranch = 'nekori/v3';
export const indexFile = '.dist/index.min.json';

export function releaseBase(
  repo = process.env.GITHUB_REPOSITORY || 'Yuneko-dev/Nekori-plugins',
) {
  if (!/^[a-zA-Z0-9_-][\w.-]*\/[a-zA-Z0-9_-][\w.-]*$/.test(repo))
    throw new Error('Invalid release repository');
  return 'https://raw.githubusercontent.com/' + repo + '/' + releaseBranch;
}

const escaped = value => value.split('/').map(encodeURIComponent).join('/');

export function catalogEntry({ file, plugin }, base = releaseBase()) {
  const { assets, ...metadata } = plugin;
  const urls = {};
  for (const [key, relative] of Object.entries(assets))
    urls[key + 'Url'] = base + '/public/static/' + escaped(relative);
  return { ...metadata, url: base + '/' + escaped(file), assets: urls };
}
