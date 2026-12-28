import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,mkdir,rm,readFile,unlink} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import {Store} from '../electron/store.mjs'
import {prepare} from '../electron/vanilla.mjs'
import {loaderReceipt} from '../electron/loaders.mjs'
import {hashFile} from '../electron/util.mjs'
import {configureNetwork} from '../electron/sources.mjs'

const sha=text=>createHash('sha1').update(text).digest('hex')
async function setup(t,loader='vanilla'){
  const root=await mkdtemp(path.join(os.tmpdir(),'chenmeng-launch-'))
  t.after(async()=>{await rm(root,{recursive:true,force:true})})
  const store=new Store(root)
  const instance=loader==='vanilla'?store.instance(store.data.selectedId):store.create({name:'Test',version:'1.21.1',loader,loaderVersion:'21.1.268'})
  const data=new Map(),checked=[],stages=[],executions=[]
  const file=(text,name)=>{
    data.set(sha(text),text)
    return {sha1:sha(text),size:text.length,url:'https://example.org/'+name}
  }
  const asset='audio',assetPath=path.join(root,'assets/objects',sha(asset).slice(0,2),sha(asset))
  const index=JSON.stringify({objects:{sound:{hash:sha(asset),size:asset.length}}})
  data.set(sha(asset),asset)
  const base={id:instance.version,type:'release',mainClass:'Game',arguments:{jvm:['-cp','${classpath}'],game:['--username','${auth_player_name}']},assets:'1',
    libraries:[],downloads:{client:file('game','client')},assetIndex:{...file(index,'index'),id:'1'},javaVersion:{majorVersion:21}}
  const metadata=store.versionMetadataPath(instance.id)
  await mkdir(path.dirname(metadata),{recursive:true})
  await writeFile(metadata,JSON.stringify(base))
  instance.metadataHash=await hashFile(metadata)
  const task={
    quick:true,signal:new AbortController().signal,
    ensureJava:async major=>{executions.push(major);return 'java'},
    progress:(val,msg)=>stages.push(msg),
    download:async(url,dest,checks)=>{
      checked.push(dest)
      if(await hashFile(dest).catch(()=>null)===checks.sha1)return
      const text=data.get(checks.sha1)
      assert(text,'Unexpected download '+url)
      await mkdir(path.dirname(dest),{recursive:true})
      await writeFile(dest,text)
    }
  }
  const run=async(overrides={})=>{
    checked.length=0;stages.length=0;executions.length=0
    return prepare(store,instance,{...task,...overrides})
  }
  return {root,store,instance,assetPath,checked,stages,executions,run}
}

test('only unchanged assets skip hashing on repeated launches, manual verification still checks everything',async t=>{
  const {root,instance,store,run,assetPath,checked,stages,executions}=await setup(t)
  const first=await run()
  assert(checked.includes(assetPath))
  assert.equal(first.verifiedJava,'java')
  assert.deepEqual(executions,[21])
  const second=await run()
  assert.deepEqual(second.args,first.args)
  assert.deepEqual(executions,[21])
  assert(!checked.includes(assetPath))
  assert(checked.includes(store.versionClientPath(instance.id)))
  assert(stages.some(s=>s.includes('快速检查')))
  await writeFile(assetPath,'wrong')
  await run()
  assert.equal(await readFile(assetPath,'utf8'),'audio')
  await unlink(assetPath)
  await run()
  assert.equal(await readFile(assetPath,'utf8'),'audio')
  await run({quick:false})
  assert(checked.includes(assetPath))
  await writeFile(path.join(root,'assets/.chenmeng/1.json'),'{')
  await run()
  assert(checked.includes(assetPath))
  await assert.rejects(run({signal:AbortSignal.abort()}),{name:'AbortError'})
})

test('verified NeoForge launches locally and regenerates arguments, changes and manual repair rerun installer',async t=>{
  const {root,instance,store,run,stages,executions}=await setup(t,'neoforge')
  const id=instance.directoryName
  const profile={id,inheritsFrom:instance.version,mainClass:'NeoGame',libraries:[],arguments:{
    game:['--fml.neoForgeVersion',instance.loaderVersion,'--fml.neoFormVersion','sample','--fml.mcVersion',instance.version],jvm:[]}}
  const profileFile=path.join(store.profileDirectory(instance.id),id+'.json')
  await writeFile(profileFile,JSON.stringify(profile))
  const outputs=['net/neoforged/neoforge/21.1.268/neoforge-21.1.268-client.jar','net/neoforged/neoforge/21.1.268/neoforge-21.1.268-universal.jar','net/minecraft/client/1.21.1-sample/client-1.21.1-sample-extra.jar'].map(s=>path.join(root,'libraries',s))
  for(const output of outputs){
    await mkdir(path.dirname(output),{recursive:true})
    await writeFile(output,'valid')
  }
  instance.versionId=id
  instance.status='installed'
  instance.loaderReceipt=await loaderReceipt(root,instance,id)
  assert.equal(instance.loaderReceipt.hashes.length,4)
  configureNetwork({fetch:async()=>{throw Error('installer requested')}})
  t.after(()=>configureNetwork({fetch:(...args)=>globalThis.fetch(...args)}))
  const plan=await run()
  assert.deepEqual(executions,[21])
  assert(plan.args.includes('NeoGame'))
  assert(stages.some(s=>s.includes('检查已安装')))
  store.data.account.name='NewPlayer'
  const next=await run()
  assert(next.args.includes('NewPlayer'))
  await assert.rejects(run({quick:false}),/installer requested/)
  await writeFile(outputs[0],'other')
  await assert.rejects(run(),/installer requested/)
  await writeFile(outputs[0],'valid')
  await writeFile(profileFile,JSON.stringify({...profile,mainClass:'Changed'}))
  await assert.rejects(run(),/installer requested/)
  await writeFile(profileFile,JSON.stringify(profile))
  await unlink(outputs[2])
  await assert.rejects(run(),/installer requested/)
})
