import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises'
import {parse,compileScript} from '@vue/compiler-sfc'
import {Window} from 'happy-dom'
import AdmZip from 'adm-zip'
import {registerContent} from '../electron/content-ipc.mjs'
import {collectDiagnostics} from '../electron/diagnostics.mjs'
import {configureNetwork} from '../electron/sources.mjs'
import {Downloads} from '../electron/downloads.mjs'
import {Store} from '../electron/store.mjs'

const dom=new Window({url:'http://localhost/',width:1180,height:760})
for(const k of ['window','document','navigator','HTMLElement','SVGElement','Element','Node','sessionStorage','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom:dom[k],configurable:true})
const temporary=await mkdtemp(new URL('./.vue-curse-test-',import.meta.url))
const {createApp,nextTick}=await import('vue')
const root=document.createElement('div')
document.body.append(root)
let app
async function waitFor(predicate){
  for(let i=0;i<200;i++){
    await new Promise(r=>setTimeout(r,15))
    await nextTick()
    if(predicate())return
  }
  throw Error('Timed out: '+root.textContent.slice(-700))
}
try{
  for(const name of ['App','Diagnostics','DirectoryImport']){
    const source=await readFile('src/'+name+'.vue','utf8')
    const {descriptor}=parse(source)
    const compiled=compileScript(descriptor,{id:name,inlineTemplate:true})
    const content=compiled.content.replaceAll(/from ['"]\.\/([\w-]+\.mjs)['"]/g,'from "../../src/$1"')
      .replaceAll(/import (.+?) from ['"]\.\/.+?\.webp['"]/g,"const $1=''")
      .replace("import packageInfo from '../package.json'","const packageInfo={version:'test'}")
      .replaceAll(".vue'",".mjs'")
    await writeFile(path.join(temporary,name+'.mjs'),content)
  }
  const store=new Store(path.join(temporary,'.minecraft')),handlers=new Map()
  const file=path.join(temporary,'demo.zip'),local=path.join(temporary,'manual.jar')
  const zip=new AdmZip()
  const manifest={manifestType:'minecraftModpack',manifestVersion:1,name:'Sample',minecraft:{version:'1.21.1',modLoaders:[{id:'neoforge-21.1.264',primary:true}]},files:[{projectID:123,fileID:321,required:true}]}
  zip.addFile('manifest.json',Buffer.from(JSON.stringify(manifest)))
  await writeFile(file,zip.toBuffer())
  await writeFile(local,'jar')
  let publish=()=>{},opened=''
  const queue=new Downloads(()=>store.data.settings,(event,data)=>{if(event==='jobs')publish(structuredClone(data))})
  const dialog={
    showOpenDialog:async(_,opts)=>({canceled:false,filePaths:[opts.properties.includes('multiSelections')?local:file]}),
    showMessageBox:async(_,opts)=>{
      assert.match(opts.detail,/CurseForge 清单.*必选 1/)
      assert.match(opts.detail,/21\.1\.264/)
      return {response:0,checkboxChecked:false}
    }
  }
  registerContent({store,queue,dialog,ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},shell:{openExternal:async url=>{opened=url}},isBusy:()=>false})
  configureNetwork({fetch:async(url,opts)=>{
    assert(url.startsWith('https://api.curseforge.com/v1/'))
    assert.equal(opts.headers['x-api-key'],'fixture-key')
    if(url.endsWith('/mods/files'))return Response.json({data:[{id:321,modId:123,gameId:432,fileName:'fixture.jar',fileLength:3,hashes:[{algo:1,value:createHash('sha1').update('jar').digest('hex')}],downloadUrl:null}]})
    return Response.json({data:[{id:123,gameId:432,classId:6,slug:'sample',allowModDistribution:false}]})
  }})
  window.launcher={...Object.fromEntries([...handlers].map(([name,fn])=>[name,async(...args)=>fn(null,...args)])),
    state:async()=>structuredClone(store.snapshot()),cover:async()=>'',versions:async()=>['1.21.1'],jobs:async()=>[],
    gameStatus:async()=>({busy:false}),
    diagnostics:async(id,detailed)=>({...await collectDiagnostics(store,id,{detailed}),ai:{baseURL:''}})}
  window.onJobs=fn=>publish=fn
  window.onGameStatus=window.onPackReady=()=>{}
  assert.equal(await window.launcher.curseSessionKey('fixture-key'),true)
  const {default:App}=await import(pathToFileURL(path.join(temporary,'App.mjs')).href)
  app=createApp(App)
  app.mount(root)
  await waitFor(()=>root.textContent.includes('原野生存'))
  const button=text=>[...root.querySelectorAll('button')].find(b=>b.textContent===text)
  const nav=name=>root.querySelector('nav [title="'+name+'"]').click()
  nav('实例')
  await nextTick()
  root.querySelector('.pack-import button').click()
  await waitFor(()=>button('选择文件并重试'))
  assert(root.querySelector('.manual-files').textContent.includes('fixture.jar'))
  button('打开文件页 ↗').click()
  assert.equal(opened,'https://www.curseforge.com/minecraft/mc-mods/sample/files/321')
  button('选择文件并重试').click()
  await waitFor(()=>queue.snapshot()[0]?.status==='completed')
  const dir=store.directory(store.data.selectedId)
  assert.equal(await readFile(path.join(dir,'mods/fixture.jar'),'utf8'),'jar')
  assert(!JSON.stringify([store.snapshot(),queue.snapshot()]).includes('fixture-key'))
  await writeFile(path.join(dir,'launcher.log'),"Mod 'Demo' (demo) 1.0 requires version 1 or later of mod 'Core' (core), which is missing!")
  await writeFile(path.join(dir,'launcher.previous.log'),'java.lang.OutOfMemoryError: HISTORICAL')
  nav('诊断')
  await waitFor(()=>root.textContent.includes('demo 需要 core'))
  const select=root.querySelector('[aria-label="选择日志"]')
  select.value='launcher.previous.log'
  select.dispatchEvent(new dom.Event('change'))
  await nextTick()
  assert(root.textContent.includes('Java 内存耗尽'))
  assert(!root.querySelector('[aria-label="AI 诊断报告预览"]').value.includes('HISTORICAL'))
  console.log('PASS Vue, IPC, queue, manual download, checksum, history and preview')
}finally{
  app?.unmount()
  await rm(temporary,{recursive:true,force:true,maxRetries:4})
}
