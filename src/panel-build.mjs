// Build the single-file HTML resource at packaging time, never download scripts at runtime.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const out = await build({ entryPoints: [fileURLToPath(new URL('./panel-view.mjs', import.meta.url))],
  bundle: true, platform: 'browser', format: 'iife', write: false, minify: true,
  legalComments: 'inline', target: 'es2022' });
const js = out.outputFiles[0].text;
if (out.outputFiles.length !== 1 || /<\/script/i.test(js)) throw Error('Unsafe inline panel bundle');
const template = readFileSync(new URL('./panel-template.html', import.meta.url), 'utf8');
if (template.split('<!--PANEL_SCRIPT-->').length !== 2) throw Error('Panel template changed');
const html = template.replace('<!--PANEL_SCRIPT-->', () => '<script>' + js + '</script>');
if (Buffer.byteLength(html) > 10 * 1024 * 1024) throw Error('Panel bundle exceeds host limit');
writeFileSync(new URL('./panel.html', import.meta.url), html);
