const fs=require('node:fs'),path=require('node:path')
const project=path.resolve(__dirname,'../..')
const esbuild=require(path.join(project,'node_modules/esbuild'))
const nodeModules=path.resolve(__dirname,'node_modules')
esbuild.buildSync({entryPoints:[path.join(__dirname,'World.js')],nodePaths:[nodeModules],bundle:true,minify:true,format:'esm',target:'es2022',platform:'browser',outfile:path.resolve(project,'src/platform/islandCore.js'),banner:{js:'/*! '+fs.readFileSync(path.join(nodeModules,'three/LICENSE'),'utf8')+' */'}})

