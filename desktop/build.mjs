import { build } from 'esbuild';
await build({
  entryPoints: ['server/index.mjs'], outfile: 'desktop/service.cjs',
  platform: 'node', target: 'node22', format: 'cjs', bundle: true,
  external: ['ffmpeg-static'], define: { 'import.meta.url': 'undefined' },
  legalComments: 'eof',
});
