import test from 'node:test'
import assert from 'node:assert/strict'
import {promises as fs} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import AdmZip from 'adm-zip'
import {rar4} from './helpers/rar4.mjs'
import {parseManifest} from '../electron/curseforge-manifest.mjs'
import {officialDownload,resolveCurseFiles} from '../electron/curseforge.mjs'
import {inspectArchive,importArchive} from '../electron/archive-import.mjs'
import {configureNetwork} from '../electron/sources.mjs'
import {Downloads} from '../electron/downloads.mjs'
import {Store} from '../electron/store.mjs'

const manifest={name:'Test CF',manifestType:'minecraftModpack',manifestVersion:1,overrides:'custom',
  minecraft:{version:'1.21.1',modLoaders:[{id:'neoforge-21.1.264',primary:true}]},
  files:[{projectID:1,fileID:33,required:true},{projectID:2,fileID:44,required:true},{projectID:3,fileID:55,required:false}]}
const sha1=data=>createHash('sha1').update(data).digest('hex')
const files=manifest.files.map(({fileID:id,projectID:modId},i)=>{
  const fileName=['Example.jar','Shaders.zip','Textures.zip'][i]
  return {id,modId,gameId:432,isAvailable:true,fileName,fileLength:fileName.length,hashes:[{algo:1,value:sha1(fileName)}],downloadUrl:'https://edge.forgecdn.net/files/123/4/'+fileName}
})
const projects=manifest.files.map(({projectID:id},i)=>({id,gameId:432,classId:[6,6552,12][i],slug:'sample-'+id}))
const task=()=>({progress(){},signal:new AbortController().signal,bytes(){}})
function mock(t,list=files,mods=projects,serve=()=>{throw Error('unexpected request')}){
  t.after(()=>configureNetwork({fetch:(...a)=>globalThis.fetch(...a)}))
  const calls=[]
  configureNetwork({fetch:async(url,opts)=>{
    calls.push({url,...opts})
    if(url.endsWith('/mods/files'))return Response.json({data:list.slice().reverse()})
    if(url.endsWith('/mods'))return Response.json(mods)
    return serve(url,opts)
  }})
  return calls
}
async function fixture(t,rar=false){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cm-cf-'))
  t.after(()=>fs.rm(root,{recursive:true,force:true}))
  const file=path.join(root,rar?'test.rar':'test.zip')
  const entries=Object.entries({'folder/manifest.json':'\uFEFF'+JSON.stringify(manifest),'folder/custom/kubejs/test.js':'script','folder/custom/mods/bundled.jar':'included','folder/modlist.html':'no','folder/custom/launcher_accounts.json':'no','folder/custom/versions/x/x.json':'{}'}).map(([name,data])=>({name,data}))
  if(rar)await fs.writeFile(file,rar4(entries))
  else{const zip=new AdmZip();for(const {name,data} of entries)zip.addFile(name,Buffer.from(data));await fs.writeFile(file,zip.toBuffer())}
  const store=new Store(path.join(root,'.minecraft'))
  return {root,file,pack:await inspectArchive(file),store}
}

test('manifest validates paths, ids, versions and the primary loader',()=>{
  const withLoaders=modLoaders=>parseManifest({...manifest,minecraft:{version:'1.20.1',modLoaders}})
  assert.equal(withLoaders([]).loader,'vanilla')
  assert.equal(withLoaders([{id:'fabric-loader-0.16.0'}]).loaderVersion,'0.16.0')
  assert.equal(withLoaders([{id:'fabric-0.16.0'},{id:'forge-1.20.1-47.2.0',primary:true}]).loaderVersion,'47.2.0')
  assert.throws(()=>withLoaders([{id:'quilt-0.1'}]))
  assert.throws(()=>withLoaders([{id:'forge-1'},{id:'fabric-1'}]))
  for(const data of [{overrides:'../bad'},{overrides:''},{manifestType:'other'},{files:[{fileID:0,projectID:2}]},{files:manifest.files.concat(manifest.files)}])assert.throws(()=>parseManifest({...manifest,...data}))
})
for(const rar of [false,true])test('CurseForge '+(rar?'RAR':'ZIP')+' uses exact pins, class directories, overrides and optional flag',async t=>{
  const {store,file,pack}=await fixture(t,rar),calls=mock(t)
  assert.equal(pack.loader,'neoforge');assert.equal(pack.loaderVersion,'21.1.264');assert.equal(pack.type,'curseforge')
  const steps=[]
  const instance=await importArchive(store,file,pack,{...task(),progress:n=>steps.push(n),async download(url,target,checks){
    assert.match(url,/^https:\/\/mod\.mcimirror\.top\/files\//)
    const data=path.basename(url)
    assert.deepEqual(checks,{size:data.length,sha1:sha1(data)})
    await fs.mkdir(path.dirname(target),{recursive:true})
    await fs.writeFile(target,data)
  }},rar)
  assert.deepEqual(steps,steps.slice().sort((a,b)=>a-b))
  assert.deepEqual(JSON.parse(calls[0].body).fileIds,rar?[33,44,55]:[33,44])
  assert.equal(calls[0].headers['x-api-key'],undefined)
  const dir=store.directory(instance.id),read=rel=>fs.readFile(path.join(dir,rel),'utf8')
  assert.equal(await read('kubejs/test.js'),'script')
  assert.equal(await read('mods/bundled.jar'),'included')
  assert.equal(await read('mods/Example.jar'),'Example.jar')
  assert.equal(await read('shaderpacks/Shaders.zip'),'Shaders.zip')
  if(rar)assert.equal(await read('resourcepacks/Textures.zip'),'Textures.zip')
  else await assert.rejects(read('resourcepacks/Textures.zip'))
  for(const name of ['modlist.html','manifest.json','launcher_accounts.json','versions/x/x.json'])await assert.rejects(read(name))
})
test('restricted file can be supplied manually by digest, other files are cached on retry',async t=>{
  const {root,store,file,pack}=await fixture(t),before=structuredClone(store.data)
  let downloads=0
  mock(t,files,[projects[0],{...projects[1],allowModDistribution:false}],url=>{downloads++;return new Response(path.basename(url))})
  const context=task(),queue=new Downloads(()=>({}),()=>{})
  context.download=(url,destination,checks)=>queue.file(url,destination,checks,context)
  const run=localFiles=>importArchive(store,file,pack,context,false,{localFiles})
  await assert.rejects(run([]),e=>e.manualFiles?.[0].page.endsWith('/shaders/sample-2/files/44'))
  const local=path.join(root,'renamed.zip')
  await fs.writeFile(local,'bad content')
  await assert.rejects(run([local]),/手动补齐/)
  assert.deepEqual(store.data,before)
  assert.deepEqual(await fs.readdir(path.join(store.root,'imports')),[])
  await fs.writeFile(local,'Shaders.zip')
  const instance=await run([local])
  assert.equal(downloads,1)
  assert.equal(await fs.readFile(path.join(store.directory(instance.id),'shaderpacks/Shaders.zip'),'utf8'),'Shaders.zip')
})
test('fail closed on missing metadata, mismatched pins, bad hashes or untrusted locations',async t=>{
  for(const partial of [{id:11},{gameId:123},{modId:9},{fileName:'../test.jar'},{hashes:[]},{downloadUrl:'https://evil.example/files/x.jar'}]){
    mock(t,[{...files[0],...partial}])
    await assert.rejects(resolveCurseFiles(manifest.files.slice(0,1),task()))
  }
  const {store,file,pack}=await fixture(t),before=structuredClone(store.data)
  mock(t)
  await assert.rejects(importArchive(store,file,pack,{...task(),async download(url,target){await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,'bad')}}),/校验失败/)
  assert.deepEqual(store.data,before)
  assert.deepEqual(await fs.readdir(path.join(store.root,'imports')),[])
})
test('official key never follows a cross-origin redirect or enters the stored metadata',async t=>{
  const calls=mock(t,files,projects,url=>url.startsWith('https://edge.')?Response.redirect('https://mediafilez.forgecdn.net/files/1/2/Example.jar'):new Response('ok'))
  const [file]=await resolveCurseFiles(manifest.files.slice(0,1),task(),'secret-key')
  assert(!JSON.stringify(file).includes('secret-key'))
  assert.equal(await (await officialDownload(file.url,{headers:{}},'secret-key')).text(),'ok')
  assert(calls.slice(0,3).every(c=>c.headers['x-api-key']==='secret-key' && ['manual','error'].includes(c.redirect)))
  assert.equal(calls[3].headers['x-api-key'],undefined)
})
test('offline instance uses exact IDs, ignores embedded paths and download URLs, and needs no network',async t=>{
  const {root,store,file,pack}=await fixture(t),calls=mock(t)
  const directory=path.join(root,'existing')
  const installedAddons=files.slice(0,2).map((f,i)=>({addonID:f.modId,gameID:432,categoryClassID:projects[i].classId,
    fileNameOnDisk:'local-'+f.fileName,modFolderPath:'../wrong',installedFile:{...f,downloadUrl:'https://evil.example/test',hashes:[{type:1,value:sha1(f.fileName)}]}}))
  for(const [i,folder] of ['mods','shaderpacks'].entries()){
    await fs.mkdir(path.join(directory,folder),{recursive:true})
    await fs.writeFile(path.join(directory,folder,installedAddons[i].fileNameOnDisk),files[i].fileName)
  }
  const run=async()=>{
    await fs.writeFile(path.join(directory,'minecraftinstance.json'),JSON.stringify({installedAddons}))
    return importArchive(store,file,pack,task(),false,{directory})
  }
  installedAddons[1].addonID=17
  await assert.rejects(run(),/缺少指定版本/)
  installedAddons[1].addonID=2
  const result=await run()
  assert.equal(await fs.readFile(path.join(store.directory(result.id),'mods/Example.jar'),'utf8'),'Example.jar')
  assert.equal(calls.length,0)
  assert(!JSON.stringify(result.packFiles).includes('local-'))
})
